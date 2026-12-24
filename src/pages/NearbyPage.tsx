import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearEtaCache } from '../adapters/core/cache';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import { RefreshIcon } from '../components/icons';
import { ModeSegmentedControl } from '../components/ModeSegmentedControl';
import { NearbyStopCard, type StopCardEta } from '../components/NearbyStopCard';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  LocationDeniedView,
} from '../components/StatusViews';
import { loadAllAvailableStops } from '../data/loader';
import {
  createStopFavorite,
  haversineMeters,
  routeToEtaQuery,
  stopFavoriteId,
  type StopRef,
} from '../data/query';
import { getRoutesForStop } from '../data/stopRoutes';
import type { GeolocationState } from '../hooks/useGeolocation';
import { usePolling } from '../hooks/usePolling';
import { translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import type { NormalizedStop } from '../types/transit';
import { pickLocalized } from '../utils/timeFormat';

const PAGE_SIZE = 25;
const AUTO_ETA_CARDS = 4;

/**
 * 定位被拒时的快捷站：仅使用官方 stationCode，坐标从已加载的真实 stops-mtr.json 读取。
 * 这些站只作为「参考锚点」，UI 会明确标注非 GPS 定位。
 */
const QUICK_STATION_CODES = ['TSW', 'MOK', 'CEN', 'CAB', 'SHT', 'TUM', 'YUL', 'ADM'] as const;

export interface NearbyPageProps {
  geo: GeolocationState;
}

export function NearbyPage({ geo }: NearbyPageProps) {
  const locale = useLocaleStore((state) => state.locale);
  const nearbyMode = useFilterStore((state) => state.nearbyMode);
  const setNearbyMode = useFilterStore((state) => state.setNearbyMode);
  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);

  const [stops, setStops] = useState<NormalizedStop[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  /** 单个运营商站表重试耗尽后仍失败的数量：其余运营商照常展示，仅低调提示可重试 */
  const [failedOperatorCount, setFailedOperatorCount] = useState(0);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RouteDetailTarget | null>(null);
  const [quickStationId, setQuickStationId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [cardEta, setCardEta] = useState<Record<string, StopCardEta>>({});

  const cardEtaRef = useRef<Record<string, StopCardEta>>({});
  const loadedStopsRef = useRef<Map<string, NormalizedStop>>(new Map());
  const pendingRef = useRef<Set<string>>(new Set());
  const generationRef = useRef<Record<string, number>>({});
  /** 页面会话代际：制式/锚点切换及卸载时自增，用于丢弃过期回包 */
  const sessionGenerationRef = useRef(0);
  /** 当前会话仍允许提交的站点（当前 ranked 首屏范围），跨会话旧请求仅对其中站点有效 */
  const allowedStopIdsRef = useRef<Set<string>>(new Set());

  const { status: geoStatus, coords, requestLocation } = geo;
  const requestedRef = useRef(false);

  useEffect(() => {
    cardEtaRef.current = cardEta;
  }, [cardEta]);

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    requestLocation();
  }, [requestLocation]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    (async () => {
      try {
        // Promise.allSettled：单个运营商重试耗尽后仍失败不拖垮整页，其余运营商站点照常展示
        const { stops: lists, failedOperators } = await loadAllAvailableStops();
        if (cancelled) return;
        setFailedOperatorCount(failedOperators.length);
        if (lists.length === 0 && failedOperators.length > 0) {
          // 所有可用运营商都失败：才降级为整页错误态（提供重试）
          setLoadError(true);
          return;
        }
        setStops(lists);
        setReady(true);
      } catch {
        if (cancelled) return;
        setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const quickStations = useMemo(() => {
    const railStops = stops.filter((stop) => stop.operator === 'MTR');
    const result: NormalizedStop[] = [];
    for (const code of QUICK_STATION_CODES) {
      const hit = railStops.find((stop) => stop.stationCode === code || stop.rawStopId === code);
      if (hit) result.push(hit);
    }
    return result;
  }, [stops]);

  const stopsById = useMemo(() => new Map(stops.map((stop) => [stop.id, stop])), [stops]);

  const quickStation = useMemo(
    () => quickStations.find((stop) => stop.id === quickStationId) ?? null,
    [quickStations, quickStationId],
  );

  const gpsCoords = geoStatus === 'granted' ? coords : null;
  const anchorLat = gpsCoords ? gpsCoords.lat : (quickStation?.lat ?? null);
  const anchorLng = gpsCoords ? gpsCoords.lng : (quickStation?.lng ?? null);
  const hasAnchor = anchorLat !== null && anchorLng !== null;

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [nearbyMode, anchorLat, anchorLng]);

  const ranked = useMemo(() => {
    if (anchorLat === null || anchorLng === null) return [];
    const filtered: NormalizedStop[] = stops.filter((stop) => stop.mode === nearbyMode);
    return filtered
      .map((stop) => ({
        stop,
        distance: haversineMeters(anchorLat, anchorLng, stop.lat, stop.lng),
      }))
      .sort((a, b) => a.distance - b.distance || a.stop.id.localeCompare(b.stop.id));
  }, [anchorLat, anchorLng, stops, nearbyMode]);

  /**
   * 制式/锚点切换（ranked 变化）时开启新会话并收敛轮询池：
   * 只保留当前 ranked 首屏范围内、确实可能继续展示的站点，
   * 历史制式/历史锚点的 loaded/pending/ETA 全部丢弃，避免后台偷刷旧卡片。
   */
  useEffect(() => {
    sessionGenerationRef.current += 1;
    const allowedIds = new Set(
      ranked.slice(0, PAGE_SIZE).map((item) => item.stop.id),
    );
    allowedStopIdsRef.current = allowedIds;

    const invalidatedIds = new Set<string>([
      ...loadedStopsRef.current.keys(),
      ...pendingRef.current,
      ...Object.keys(generationRef.current),
      ...Object.keys(cardEtaRef.current),
    ]);
    for (const id of invalidatedIds) {
      if (allowedIds.has(id)) continue;
      // 代际自增使在途旧请求无论成功/失败/finally 都无法再写入或误删新任务
      generationRef.current[id] = (generationRef.current[id] ?? 0) + 1;
      loadedStopsRef.current.delete(id);
      pendingRef.current.delete(id);
    }

    const previous = cardEtaRef.current;
    const next: Record<string, StopCardEta> = {};
    let changed = false;
    for (const [id, entry] of Object.entries(previous)) {
      if (allowedIds.has(id)) next[id] = entry;
      else changed = true;
    }
    if (changed) {
      cardEtaRef.current = next;
      setCardEta(next);
    }
  }, [ranked]);

  useEffect(() => {
    const pending = pendingRef.current;
    return () => {
      sessionGenerationRef.current += 1;
      allowedStopIdsRef.current = new Set();
      pending.clear();
    };
  }, []);

  const commitCard = useCallback(
    (stopId: string, updater: (previous: StopCardEta | undefined) => StopCardEta): void => {
      setCardEta((previous) => {
        const next = { ...previous, [stopId]: updater(previous[stopId]) };
        cardEtaRef.current = next;
        return next;
      });
    },
    [],
  );

  /**
   * 拉取单张车站卡片前 3 条路线的实时 ETA：
   * - 首次：先标记 loading 占位，再按需加载路由站序分片
   * - 手动刷新（bypassCache）：保留当前数字避免闪烁，拿到新结果后原地替换
   * - 同一站同时只允许一个在途任务（防重复请求）
   */
  const loadStopCard = useCallback(
    async (stop: NormalizedStop, bypassCache: boolean): Promise<void> => {
      const stopId = stop.id;
      if (pendingRef.current.has(stopId)) return;
      const existing = cardEtaRef.current[stopId];
      if (
        bypassCache === false &&
        existing &&
        existing.failed === false &&
        existing.loading === false
      ) {
        return;
      }

      pendingRef.current.add(stopId);
      loadedStopsRef.current.set(stopId, stop);
      const session = sessionGenerationRef.current;
      const generation = (generationRef.current[stopId] ?? 0) + 1;
      generationRef.current[stopId] = generation;
      const isCurrent = (): boolean =>
        generationRef.current[stopId] === generation &&
        (sessionGenerationRef.current === session || allowedStopIdsRef.current.has(stopId));

      if (!existing || existing.failed) {
        commitCard(stopId, () => ({
          loading: true,
          failed: false,
          routeTotal: null,
          rows: [],
        }));
      }

      try {
        const routes = await getRoutesForStop(stop.operator, stop.id);
        if (!isCurrent()) return;
        const top = routes.slice(0, 3);

        commitCard(stopId, (previous) => ({
          loading: false,
          failed: false,
          routeTotal: routes.length,
          rows: top.map((route) => {
            const oldRow = previous?.rows.find((row) => row.route.id === route.id);
            return { route, entry: oldRow?.entry };
          }),
        }));

        await Promise.all(
          top.map(async (route) => {
            const query = routeToEtaQuery(route, stop, routes);
            const result = query
              ? await fetchEta(query, { bypassCache })
              : createErrorResult('error', 'client', '', Date.now());
            if (!isCurrent()) return;
            commitCard(stopId, (previous) => {
              if (!previous) {
                return { loading: false, failed: false, routeTotal: routes.length, rows: [] };
              }
              return {
                ...previous,
                rows: previous.rows.map((row) =>
                  row.route.id === route.id ? { ...row, entry: result } : row,
                ),
              };
            });
          }),
        );
      } catch {
        if (!isCurrent()) return;
        loadedStopsRef.current.delete(stopId);
        commitCard(stopId, () => ({
          loading: false,
          failed: true,
          routeTotal: null,
          rows: [],
        }));
      } finally {
        if (isCurrent()) pendingRef.current.delete(stopId);
      }
    },
    [commitCard],
  );

  const requestCardEta = useCallback(
    (stop: NormalizedStop): void => {
      void loadStopCard(stop, false);
    },
    [loadStopCard],
  );

  useEffect(() => {
    for (const item of ranked.slice(0, AUTO_ETA_CARDS)) {
      void loadStopCard(item.stop, false);
    }
  }, [ranked, loadStopCard]);

  const refreshLoadedCards = useCallback(
    (bypassCache: boolean): void => {
      const ids = new Set<string>([
        ...loadedStopsRef.current.keys(),
        ...Object.keys(cardEtaRef.current),
      ]);
      for (const id of ids) {
        const stop = stopsById.get(id);
        if (stop) void loadStopCard(stop, bypassCache);
      }
    },
    [loadStopCard, stopsById],
  );

  const hasLoadedCards = Object.keys(cardEta).length > 0;
  usePolling(() => refreshLoadedCards(true), {
    intervalMs: 45_000,
    enabled: hasLoadedCards,
  });

  const handleRefreshLive = (): void => {
    clearEtaCache();
    refreshLoadedCards(true);
  };

  const handleOpenStop = useCallback((stop: StopRef): void => {
    setSelectedStop(stop);
  }, []);

  const locating = geoStatus === 'idle' || geoStatus === 'locating';
  const canRetryLocation =
    geoStatus === 'denied' || geoStatus === 'unavailable' || geoStatus === 'timeout';
  const metaSuffix = gpsCoords
    ? `· ⌖ ±${Math.round(gpsCoords.accuracy)}m`
    : quickStation
      ? `· ${translate(locale, 'nearby.anchorMeta', { name: pickLocalized(quickStation.name, locale) })}`
      : locating
        ? `· ${translate(locale, 'nearby.locatingShort')}`
        : '';
  const showMetaRow = hasAnchor || locating;

  return (
    <section aria-label={translate(locale, 'nav.nearby')} className="space-y-3">
      <ModeSegmentedControl value={nearbyMode} onChange={setNearbyMode} locale={locale} />

      {failedOperatorCount > 0 && stops.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-black/[0.05] bg-[var(--color-surface)] px-3 py-2 text-[12px] text-[var(--color-text-muted)] dark:border-white/[0.08]"
        >
          <span className="min-w-0 truncate">
            {translate(locale, 'nearby.partialFail', { n: failedOperatorCount })}
          </span>
          <button
            type="button"
            onClick={() => setReloadToken((value) => value + 1)}
            className="inline-flex h-7 shrink-0 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-2.5 text-[12px] font-semibold text-[var(--color-text)]"
          >
            {translate(locale, 'common.retry')}
          </button>
        </div>
      ) : null}

      {showMetaRow ? (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <p className="flex min-w-0 items-baseline gap-1 truncate">
            <span className="text-[14px] font-bold text-[var(--color-text)]">
              {translate(locale, 'nearby.stationCount', {
                n: Math.min(visibleCount, ranked.length),
              })}
            </span>
            {metaSuffix ? (
              <span className="truncate text-[12px] text-[var(--color-text-muted)] tabular-nums">
                {metaSuffix}
              </span>
            ) : null}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#DC2626]">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[var(--color-live-dot)]"
              />
              {translate(locale, 'nearby.live')}
            </span>
            <button
              type="button"
              aria-label={translate(locale, 'common.refresh')}
              title={translate(locale, 'common.refresh')}
              onClick={handleRefreshLive}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]"
            >
              <RefreshIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

      {loadError && stops.length === 0 ? (
        <ErrorState locale={locale} onRetry={() => setReloadToken((value) => value + 1)} />
      ) : !ready ? (
        <LoadingSkeleton locale={locale} rows={3} />
      ) : (
        <>
          {!gpsCoords && quickStations.length > 0 ? (
            <section
              aria-label={translate(locale, 'nearby.quickStations')}
              className="rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] p-4 shadow-[0_1px_3px_rgba(17,24,39,0.04)]"
            >
              {quickStation ? (
                <p role="status" className="mb-2 text-[12px] text-[var(--color-text-muted)]">
                  {translate(locale, 'nearby.anchorNote', {
                    name: pickLocalized(quickStation.name, locale),
                  })}
                </p>
              ) : null}
              <p className="text-[13px] font-semibold text-[var(--color-text)]">
                {translate(locale, 'nearby.quickStations')}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {quickStations.map((station) => {
                  const active = quickStation?.id === station.id;
                  return (
                    <button
                      key={station.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setQuickStationId(station.id)}
                      className={`min-h-11 rounded-full border px-3.5 text-[13px] font-semibold transition-colors ${
                        active
                          ? 'border-transparent bg-[var(--color-segment-active)] text-[var(--color-surface)]'
                          : 'border-[var(--color-divider)] bg-[var(--color-surface)] text-[var(--color-text)]'
                      }`}
                    >
                      {pickLocalized(station.name, locale)}
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {canRetryLocation && !gpsCoords && !quickStation ? (
            <LocationDeniedView locale={locale} onRetry={requestLocation} />
          ) : null}

          {!hasAnchor ? (
            locating ? (
              <LoadingSkeleton locale={locale} rows={3} />
            ) : null
          ) : (
            <>
              {ranked.length === 0 ? (
                <EmptyState
                  locale={locale}
                  title={translate(locale, 'nearby.noStops')}
                  description={translate(locale, 'status.emptyDescription')}
                />
              ) : (
                <>
                  <div className="space-y-3">
                    {ranked.slice(0, visibleCount).map(({ stop, distance }, index) => {
                      const favoriteId = stopFavoriteId(stop.id);
                      const favoriteActive = favorites.some((item) => item.id === favoriteId);
                      return (
                        <NearbyStopCard
                          key={stop.id}
                          stop={stop}
                          distance={distance}
                          rank={index}
                          locale={locale}
                          eta={cardEta[stop.id]}
                          lazyLoad={index >= AUTO_ETA_CARDS}
                          onRequestEta={requestCardEta}
                          onOpenStop={handleOpenStop}
                          onOpenRoute={(route, stop) => {
                            setSelectedStop(null);
                            setSelectedRoute({
                              id: route.id,
                              operator: route.operator,
                              routeNumber: route.routeNumber,
                              highlightedStopId: stop.id,
                            });
                          }}
                          favoriteActive={favoriteActive}
                          onToggleFavorite={() => {
                            if (favoriteActive) {
                              removeFavorite(favoriteId);
                            } else {
                              addFavorite(createStopFavorite(stop));
                            }
                          }}
                        />
                      );
                    })}
                  </div>

                  {visibleCount < ranked.length ? (
                    <button
                      type="button"
                      onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}
                      className="min-h-12 w-full rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
                    >
                      {translate(locale, 'nearby.showMore')}
                    </button>
                  ) : null}
                </>
              )}
            </>
          )}
        </>
      )}

      {selectedStop ? (
        <StopDetailSheet
          key={selectedStop.id}
          stop={selectedStop}
          locale={locale}
          onClose={() => setSelectedStop(null)}
          onOpenRoute={(route) => {
            setSelectedStop(null);
            setSelectedRoute({
              id: route.id,
              operator: route.operator,
              routeNumber: route.routeNumber,
              highlightedStopId: selectedStop.id,
            });
          }}
        />
      ) : null}

      {selectedRoute ? (
        <RouteDetailSheet
          key={selectedRoute.id + (selectedRoute.highlightedStopId ?? '')}
          target={selectedRoute}
          locale={locale}
          onClose={() => setSelectedRoute(null)}
        />
      ) : null}
    </section>
  );
}
