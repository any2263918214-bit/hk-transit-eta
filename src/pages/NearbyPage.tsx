import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearEtaCache } from '../adapters/core/cache';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import { LocateIcon, RefreshIcon } from '../components/icons';
import { ModeSegmentedControl } from '../components/ModeSegmentedControl';
import { TopBar, topBarIconButtonClass } from '../components/TopBar';
import { WaterDropPullToRefresh } from '../components/WaterDropPullToRefresh';
import {
  NearbyStopCard,
  type CardRouteRow,
  type StopCardEta,
} from '../components/NearbyStopCard';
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
import type { NormalizedRoute, NormalizedStop } from '../types/transit';
import {
  CARD_DISPLAY_ROUTES,
  MAX_PROBED_ROUTES_PER_CARD,
  PROBE_BATCH_SIZE,
  probeRoutesInBatches,
  sortRoutesByLiveEta,
  type RouteEtaState,
} from '../utils/etaSort';
import { matchesModeFilter } from '../utils/modeFilter';
import { hasLastGoodEta, mergeEtaResultWithFallback } from '../utils/etaFallback';
import { filterBoardableRoutesAtStop } from '../utils/routeDetail';
import { pickLocalized } from '../utils/timeFormat';

const PAGE_SIZE = 25;
const AUTO_ETA_CARDS = 4;

function buildCardRows(
  routes: readonly NormalizedRoute[],
  entries: ReadonlyMap<string, RouteEtaState>,
  fallbackEntries?: ReadonlyMap<string, RouteEtaState>,
): CardRouteRow[] {
  const getEntry = (route: NormalizedRoute): RouteEtaState =>
    entries.get(route.id) ?? fallbackEntries?.get(route.id);
  return sortRoutesByLiveEta(routes, getEntry)
    .slice(0, CARD_DISPLAY_ROUTES)
    .map((route) => ({ route, entry: getEntry(route) }));
}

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
  const setLocale = useLocaleStore((state) => state.setLocale);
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
  const [refreshingLive, setRefreshingLive] = useState(false);

  const cardEtaRef = useRef<Record<string, StopCardEta>>({});
  const loadedStopsRef = useRef<Map<string, NormalizedStop>>(new Map());
  const pendingRef = useRef<Set<string>>(new Set());
  /** 每张卡片当前在途请求的 AbortController，切换会话/卸载/重跑时中止旧请求 */
  const stopAbortRef = useRef<Map<string, AbortController>>(new Map());
  const generationRef = useRef<Record<string, number>>({});
  /** 页面会话代际：制式/锚点切换及卸载时自增，用于丢弃过期回包 */
  const sessionGenerationRef = useRef(0);
  /** 当前会话仍允许提交的站点（当前 ranked 首屏范围），跨会话旧请求仅对其中站点有效 */
  const allowedStopIdsRef = useRef<Set<string>>(new Set());

  const { status: geoStatus, coords, requestLocation, cancelLocation, refreshing: geoRefreshing = false } = geo;
  const requestedRef = useRef(false);

  useEffect(() => {
    cardEtaRef.current = cardEta;
  }, [cardEta]);

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    requestLocation();
    return () => {
      // 离开附近页（切换 Tab / 卸载）时作废在途定位回包；StrictMode 重放时重新发起
      requestedRef.current = false;
      cancelLocation?.();
    };
  }, [requestLocation, cancelLocation]);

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
    const filtered: NormalizedStop[] = stops.filter((stop) =>
      matchesModeFilter(stop.mode, nearbyMode),
    );
    return filtered
      .map((stop) => ({
        stop,
        distance: haversineMeters(anchorLat, anchorLng, stop.lat, stop.lng),
      }))
      .sort((a, b) => a.distance - b.distance || a.stop.id.localeCompare(b.stop.id));
  }, [anchorLat, anchorLng, stops, nearbyMode]);

  /**
   * 制式/锚点切换（ranked 变化）时开启新会话并收敛轮询池：
   * - 所有在途卡片任务立刻失效，确保旧的补探批次不再继续、过期回包被丢弃
   * - 只保留当前 ranked 首屏范围内、确实可能继续展示的站点，
   *   历史制式/历史锚点的 loaded/pending/ETA 全部丢弃，避免后台偷刷旧卡片。
   */
  useEffect(() => {
    sessionGenerationRef.current += 1;
    const allowedIds = new Set(
      ranked.slice(0, PAGE_SIZE).map((item) => item.stop.id),
    );
    allowedStopIdsRef.current = allowedIds;

    const bumpedIds = new Set<string>();
    for (const id of pendingRef.current) {
      generationRef.current[id] = (generationRef.current[id] ?? 0) + 1;
      bumpedIds.add(id);
    }
    pendingRef.current.clear();
    for (const controller of stopAbortRef.current.values()) controller.abort();
    stopAbortRef.current.clear();

    const invalidatedIds = new Set<string>([
      ...loadedStopsRef.current.keys(),
      ...Object.keys(generationRef.current),
      ...Object.keys(cardEtaRef.current),
    ]);
    for (const id of invalidatedIds) {
      if (allowedIds.has(id)) continue;
      if (!bumpedIds.has(id)) {
        generationRef.current[id] = (generationRef.current[id] ?? 0) + 1;
      }
      loadedStopsRef.current.delete(id);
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
    const generations = generationRef.current;
    const stopControllers = stopAbortRef.current;
    return () => {
      sessionGenerationRef.current += 1;
      allowedStopIdsRef.current = new Set();
      for (const id of pending) {
        generations[id] = (generations[id] ?? 0) + 1;
      }
      pending.clear();
      for (const controller of stopControllers.values()) controller.abort();
      stopControllers.clear();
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
   * 拉取单张车站卡片的实时 ETA：
   * - 首次：按自然顺序每批 3 条补探，凑够 3 条有班次或触达 9 条硬上限即停
   * - 手动刷新（bypassCache）：只刷新该卡已探测路线集合（≤9），保留当前数字避免闪烁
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

      const previousProbedIds = existing?.probedRouteIds ?? [];
      const refreshProbedOnly = bypassCache && previousProbedIds.length > 0;

      pendingRef.current.add(stopId);
      stopAbortRef.current.get(stopId)?.abort();
      const controller = new AbortController();
      stopAbortRef.current.set(stopId, controller);
      loadedStopsRef.current.set(stopId, stop);
      const session = sessionGenerationRef.current;
      const generation = (generationRef.current[stopId] ?? 0) + 1;
      generationRef.current[stopId] = generation;
      const isCurrent = (): boolean =>
        generationRef.current[stopId] === generation &&
        sessionGenerationRef.current === session &&
        !controller.signal.aborted;

      if (!existing || existing.failed) {
        commitCard(stopId, () => ({
          loading: true,
          failed: false,
          routeTotal: null,
          rows: [],
          probedRouteIds: [],
        }));
      } else if (!refreshProbedOnly) {
        commitCard(stopId, (previous) => ({
          ...(previous ?? {
            failed: false,
            routeTotal: null,
            rows: [],
            probedRouteIds: [],
          }),
          loading: true,
          failed: false,
        }));
      }

      try {
        const routes = filterBoardableRoutesAtStop(
          await getRoutesForStop(stop.operator, stop.id),
          stop.id,
        );
        if (!isCurrent()) return;
        const routeById = new Map(routes.map((route) => [route.id, route]));
        const oldEntries = new Map<string, RouteEtaState>();
        for (const row of existing?.rows ?? []) {
          if (row.entry !== undefined) oldEntries.set(row.route.id, row.entry);
        }

        if (refreshProbedOnly) {
          const probedRoutes = previousProbedIds
            .map((id) => routeById.get(id))
            .filter((route): route is NormalizedRoute => route !== undefined)
            .slice(0, MAX_PROBED_ROUTES_PER_CARD);
          if (probedRoutes.length > 0) {
            const entries = new Map<string, RouteEtaState>();
            await Promise.all(
              probedRoutes.map(async (route) => {
                const query = routeToEtaQuery(route, stop, routes);
                const rawEntry = query
                  ? await fetchEta(query, { bypassCache: true, signal: controller.signal })
                  : createErrorResult('error', 'client', '', Date.now());
                entries.set(
                  route.id,
                  mergeEtaResultWithFallback(oldEntries.get(route.id), rawEntry),
                );
              }),
            );
            if (!isCurrent()) return;
            commitCard(stopId, () => ({
              loading: false,
              failed: false,
              routeTotal: routes.length,
              rows: buildCardRows(probedRoutes, entries, oldEntries),
              probedRouteIds: probedRoutes.map((route) => route.id),
            }));
            return;
          }
        }

        const initialRows: CardRouteRow[] = routes
          .slice(0, CARD_DISPLAY_ROUTES)
          .map((route) => ({
            route,
            entry: oldEntries.get(route.id),
          }));
        commitCard(stopId, () => ({
          loading: true,
          failed: false,
          routeTotal: routes.length,
          rows: initialRows,
          probedRouteIds: [],
        }));

        const freshEntries = new Map<string, RouteEtaState>();
        const probe = await probeRoutesInBatches({
          routes,
          isCurrent,
          batchSize: PROBE_BATCH_SIZE,
          maxProbedRoutes: MAX_PROBED_ROUTES_PER_CARD,
          requiredLiveRoutes: CARD_DISPLAY_ROUTES,
          runBatch: async (batch) => {
            const batchEntries = new Map<string, RouteEtaState>();
            await Promise.all(
              batch.map(async (route) => {
                const query = routeToEtaQuery(route, stop, routes);
                const rawEntry = query
                  ? await fetchEta(query, { bypassCache, signal: controller.signal })
                  : createErrorResult('error', 'client', '', Date.now());
                batchEntries.set(
                  route.id,
                  mergeEtaResultWithFallback(oldEntries.get(route.id), rawEntry),
                );
              }),
            );
            if (!isCurrent()) return batchEntries;
            for (const [id, entry] of batchEntries) freshEntries.set(id, entry);
            const probedSoFar = routes.filter((route) => freshEntries.has(route.id));
            commitCard(stopId, () => ({
              loading: true,
              failed: false,
              routeTotal: routes.length,
              rows: buildCardRows(probedSoFar, freshEntries, oldEntries),
              probedRouteIds: probedSoFar.map((route) => route.id),
            }));
            return batchEntries;
          },
        });
        if (!isCurrent() || probe.stopReason === 'stale') return;
        commitCard(stopId, () => ({
          loading: false,
          failed: false,
          routeTotal: routes.length,
          rows: buildCardRows(probe.probedRoutes, probe.entries, oldEntries),
          probedRouteIds: probe.probedRoutes.map((route) => route.id),
        }));
      } catch {
        if (!isCurrent()) return;
        loadedStopsRef.current.delete(stopId);
        const fallbackRows =
          existing?.rows.map((row) => {
            const entry = row.entry;
            if (!entry || entry === 'loading' || !hasLastGoodEta(entry)) return row;
            return {
              ...row,
              entry: mergeEtaResultWithFallback(
                entry,
                createErrorResult('error', 'client', '', Date.now()),
              ),
            };
          }) ?? [];
        if (fallbackRows.some((row) => hasLastGoodEta(row.entry))) {
          commitCard(stopId, (previous) => ({
            ...(previous ?? {
              failed: false,
              routeTotal: null,
              rows: [],
              probedRouteIds: [],
            }),
            loading: false,
            failed: false,
            rows: fallbackRows,
            probedRouteIds: previous?.probedRouteIds ?? previousProbedIds,
          }));
        } else {
          commitCard(stopId, () => ({
            loading: false,
            failed: true,
            routeTotal: null,
            rows: [],
            probedRouteIds: [],
          }));
        }
      } finally {
        if (stopAbortRef.current.get(stopId) === controller) {
          stopAbortRef.current.delete(stopId);
        }
        if (generationRef.current[stopId] === generation) {
          pendingRef.current.delete(stopId);
        }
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
    const targets: NormalizedStop[] = [];
    const seen = new Set<string>();
    for (const item of ranked.slice(0, AUTO_ETA_CARDS)) {
      targets.push(item.stop);
      seen.add(item.stop.id);
    }
    // 会话切换中断的已加载/懒加载卡片若仍在当前允许范围内，自动续跑其补探任务
    for (const [id, entry] of Object.entries(cardEtaRef.current)) {
      if (!entry.loading || seen.has(id) || !allowedStopIdsRef.current.has(id)) continue;
      const stop = loadedStopsRef.current.get(id) ?? stopsById.get(id);
      if (stop) {
        targets.push(stop);
        seen.add(id);
      }
    }
    for (const stop of targets) {
      void loadStopCard(stop, false);
    }
  }, [ranked, loadStopCard, stopsById]);

  const refreshLoadedCards = useCallback(
    async (bypassCache: boolean): Promise<void> => {
      const ids = new Set<string>([
        ...loadedStopsRef.current.keys(),
        ...Object.keys(cardEtaRef.current),
      ]);
      const stops = Array.from(ids)
        .map((id) => stopsById.get(id))
        .filter((stop): stop is NormalizedStop => stop !== undefined);
      await Promise.all(stops.map((stop) => loadStopCard(stop, bypassCache)));
    },
    [loadStopCard, stopsById],
  );

  const hasLoadedCards = Object.keys(cardEta).length > 0;
  usePolling(() => refreshLoadedCards(true), {
    intervalMs: 45_000,
    enabled: hasLoadedCards,
  });

  const refreshLivePromiseRef = useRef<Promise<void> | null>(null);
  const handleRefreshLive = (): Promise<void> => {
    if (refreshLivePromiseRef.current) return refreshLivePromiseRef.current;
    setRefreshingLive(true);
    clearEtaCache();
    const task = refreshLoadedCards(true).finally(() => {
      refreshLivePromiseRef.current = null;
      setRefreshingLive(false);
    });
    refreshLivePromiseRef.current = task;
    return task;
  };

  const handleOpenStop = useCallback((stop: StopRef): void => {
    setSelectedStop(stop);
  }, []);

  const handleOpenRoute = useCallback(
    (route: NormalizedRoute, stop: NormalizedStop): void => {
      setSelectedRoute({
        id: route.id,
        operator: route.operator,
        routeNumber: route.routeNumber,
        highlightedStopId: stop.id,
      });
    },
    [],
  );

  const handleToggleFavorite = useCallback(
    (stop: NormalizedStop, favoriteActive: boolean): void => {
      const favoriteId = stopFavoriteId(stop.id);
      if (favoriteActive) removeFavorite(favoriteId);
      else addFavorite(createStopFavorite(stop));
    },
    [addFavorite, removeFavorite],
  );

  const locating = geoStatus === 'idle' || geoStatus === 'locating';
  const locationBusy = locating || geoRefreshing;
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
    <>
      <TopBar
        title={translate(locale, 'nav.nearby')}
        locale={locale}
        onLocaleChange={setLocale}
        showLanguageSwitcher
        actions={
          <button
            type="button"
            aria-label={translate(locale, 'status.locationRetry')}
            title={translate(locale, 'status.locationRetry')}
            aria-busy={locationBusy}
            onClick={requestLocation}
            disabled={locating}
            className={topBarIconButtonClass}
          >
            <LocateIcon className={`h-[18px] w-[18px] ${locationBusy ? 'animate-spin' : ''}`} />
          </button>
        }
      />
      <WaterDropPullToRefresh
        locale={locale}
        onRefresh={handleRefreshLive}
        disabled={selectedStop !== null || selectedRoute !== null}
      >
      <section aria-label={translate(locale, 'nav.nearby')} className="space-y-3 px-4 pt-2">
        <ModeSegmentedControl value={nearbyMode} onChange={setNearbyMode} locale={locale} />

      {failedOperatorCount > 0 && stops.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[20px] bg-[var(--color-surface)] px-4 py-2.5 text-[12px] tracking-[0.005em] text-[var(--color-text-muted)] [box-shadow:var(--color-card-shadow)]"
        >
          <span className="min-w-0 truncate">
            {translate(locale, 'nearby.partialFail', { n: failedOperatorCount })}
          </span>
          <button
            type="button"
            onClick={() => setReloadToken((value) => value + 1)}
            className="pressable inline-flex min-h-11 shrink-0 items-center rounded-full bg-[var(--color-track)] px-3 text-[12px] font-semibold text-[var(--color-text)]"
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
            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--color-live-text)]">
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
              aria-busy={refreshingLive}
              onClick={() => { void handleRefreshLive(); }}
              disabled={refreshingLive}
              className="tap-44 pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshIcon className={`h-4 w-4 ${refreshingLive ? 'animate-spin' : ''}`} />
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
              className="card-flat rounded-[24px] bg-[var(--color-surface)] p-4 [box-shadow:var(--color-card-shadow)]"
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
                      className={`pressable min-h-11 rounded-full px-4 text-[13px] font-semibold tracking-[0.005em] ${
                        active
                          ? 'bg-[var(--color-text)] text-[var(--color-bg)]'
                          : 'bg-[var(--color-fill)] text-[var(--color-text)]'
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
                          onOpenRoute={handleOpenRoute}
                          favoriteActive={favoriteActive}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      );
                    })}
                  </div>

                  {visibleCount < ranked.length ? (
                    <button
                      type="button"
                      onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}
                      className="pressable min-h-12 w-full rounded-full bg-[var(--color-fill)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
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
      </WaterDropPullToRefresh>
    </>
  );
}
