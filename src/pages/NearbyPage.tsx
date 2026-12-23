import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearEtaCache } from '../adapters/core/cache';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import { LocateIcon, RefreshIcon } from '../components/icons';
import { ModeSegmentedControl } from '../components/ModeSegmentedControl';
import { NearbyStopCard, type StopCardEta } from '../components/NearbyStopCard';
import { StopDetailSheet } from '../components/StopDetailSheet';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  LocationDeniedView,
} from '../components/StatusViews';
import { loadManifest, loadOperatorStops } from '../data/loader';
import {
  createStopFavorite,
  haversineMeters,
  routeToEtaQuery,
  stopFavoriteId,
  type StopRef,
} from '../data/query';
import { getRoutesForStop } from '../data/stopRoutes';
import { useGeolocation } from '../hooks/useGeolocation';
import { usePolling } from '../hooks/usePolling';
import { translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import {
  OPERATOR_CODES,
  type NormalizedStop,
  type OperatorCode,
} from '../types/transit';
import { pickLocalized } from '../utils/timeFormat';

const PAGE_SIZE = 25;
const AUTO_ETA_CARDS = 4;

/**
 * 定位被拒时的快捷站：仅使用官方 stationCode，坐标从已加载的真实 stops-mtr.json 读取。
 * 这些站只作为「参考锚点」，UI 会明确标注非 GPS 定位。
 */
const QUICK_STATION_CODES = ['TSW', 'MOK', 'CEN', 'CAB', 'SHT', 'TUM', 'YUL', 'ADM'] as const;

export function NearbyPage() {
  const locale = useLocaleStore((state) => state.locale);
  const nearbyMode = useFilterStore((state) => state.nearbyMode);
  const setNearbyMode = useFilterStore((state) => state.setNearbyMode);
  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);

  const [stops, setStops] = useState<NormalizedStop[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [quickStationId, setQuickStationId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [cardEta, setCardEta] = useState<Record<string, StopCardEta>>({});

  const cardEtaRef = useRef<Record<string, StopCardEta>>({});
  const loadedStopsRef = useRef<Map<string, NormalizedStop>>(new Map());
  const pendingRef = useRef<Set<string>>(new Set());
  const generationRef = useRef<Record<string, number>>({});

  const { status: geoStatus, coords, requestLocation } = useGeolocation();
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
        const manifest = await loadManifest();
        const available = OPERATOR_CODES.filter((code): code is OperatorCode => {
          const summary = manifest.operators[code];
          return Boolean(summary && summary.status !== 'skipped' && summary.stops > 0);
        });
        const lists = await Promise.all(available.map((code) => loadOperatorStops(code)));
        if (cancelled) return;
        setStops(lists.flat());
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
      if (bypassCache === false && existing && existing.failed === false) return;

      pendingRef.current.add(stopId);
      loadedStopsRef.current.set(stopId, stop);
      const generation = (generationRef.current[stopId] ?? 0) + 1;
      generationRef.current[stopId] = generation;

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
        if (generationRef.current[stopId] !== generation) return;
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
            const query = routeToEtaQuery(route, stop);
            const result = query
              ? await fetchEta(query, { bypassCache })
              : createErrorResult('error', 'client', '', Date.now());
            if (generationRef.current[stopId] !== generation) return;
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
        if (generationRef.current[stopId] !== generation) return;
        loadedStopsRef.current.delete(stopId);
        commitCard(stopId, () => ({
          loading: false,
          failed: true,
          routeTotal: null,
          rows: [],
        }));
      } finally {
        pendingRef.current.delete(stopId);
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

  const handleRefreshAll = (): void => {
    clearEtaCache();
    refreshLoadedCards(true);
    if (!gpsCoords) requestLocation();
  };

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
  const locationText = locating
    ? translate(locale, 'nearby.locating')
    : gpsCoords
      ? translate(locale, 'nearby.accuracy', { m: Math.round(gpsCoords.accuracy) })
      : quickStation
        ? pickLocalized(quickStation.name, locale)
        : translate(locale, 'status.locationDeniedTitle');

  return (
    <section aria-label={translate(locale, 'nav.nearby')} className="space-y-3">
      <ModeSegmentedControl value={nearbyMode} onChange={setNearbyMode} locale={locale} />

      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-[var(--color-text-muted)]">
          <LocateIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{locationText}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={requestLocation}
            className="min-h-11 rounded-full px-2.5 text-[12px] font-semibold text-[var(--color-accent-teal)]"
          >
            {translate(locale, 'status.locationRetry')}
          </button>
          <button
            type="button"
            aria-label={translate(locale, 'common.refresh')}
            title={translate(locale, 'common.refresh')}
            onClick={handleRefreshAll}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <RefreshIcon className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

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
              <div className="flex items-center justify-between gap-2 px-1 pt-1">
                <h2 className="text-[15px] font-extrabold tracking-tight text-[var(--color-text)]">
                  {translate(locale, 'nearby.stationCount', {
                    n: Math.min(visibleCount, ranked.length),
                  })}
                </h2>
                <button
                  type="button"
                  onClick={handleRefreshLive}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-2 text-[12px] font-bold text-[var(--color-text)]"
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full bg-[var(--color-live-dot)]"
                  />
                  {translate(locale, 'nearby.live')}
                </button>
              </div>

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
        />
      ) : null}
    </section>
  );
}
