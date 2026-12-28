import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import { loadMtrStopLookup } from '../data/mtrStops';
import {
  createRouteStopFavorite,
  createStopFavorite,
  routeStopFavoriteId,
  routeToEtaQuery,
  stopFavoriteId,
  type RouteStopRef,
  type StopRef,
} from '../data/query';
import { getRoutesForStop } from '../data/stopRoutes';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import type { Locale, NormalizedRoute } from '../types/transit';
import { sortRoutesByLiveEta } from '../utils/etaSort';
import { hasLastGoodEta, mergeEtaResultWithFallback } from '../utils/etaFallback';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';
import { BottomSheet } from './BottomSheet';
import { EtaCountdown } from './EtaCountdown';
import { EtaDisplay } from './EtaDisplay';
import { FavoriteStarButton } from './FavoriteStarButton';
import { ChevronRightIcon, CloseIcon } from './icons';
import { ModeBadge } from './ModeBadge';
import { RouteBadge } from './RouteBadge';
import { EmptyState, ErrorState, LoadingSkeleton } from './StatusViews';
import { StopTitleMarquee } from './StopTitleMarquee';
import { resolveArrivalCountdown, type ArrivalEtaEntry } from './TransitArrivalRow';

export interface StopDetailSheetProps {
  stop: StopRef;
  locale: Locale;
  onClose: () => void;
  /** 展开班次详情内「查看沿途各站」入口，打开路线时间轴（自动带上当前站点高亮） */
  onOpenRoute?: (route: NormalizedRoute) => void;
}

export interface StopDetailRouteRowProps {
  route: NormalizedRoute;
  eta: ArrivalEtaEntry | undefined;
  locale: Locale;
  expanded: boolean;
  favoriteActive: boolean;
  onToggle: () => void;
  onToggleFavorite: () => void;
  onOpenRoute?: (route: NormalizedRoute) => void;
  /** 展开后的班次详情（EtaDisplay / loading 骨架） */
  expandedPanel?: ReactNode;
  expandedPanelId: string;
}

/** 站点详情路线行：整行按钮负责展开/收起；右侧仅保留 ETA 与裸线框收藏星标 */
export function StopDetailRouteRow({
  route,
  eta,
  locale,
  expanded,
  favoriteActive,
  onToggle,
  onToggleFavorite,
  onOpenRoute,
  expandedPanel,
  expandedPanelId,
}: StopDetailRouteRowProps) {
  const { state } = resolveArrivalCountdown(eta, locale);
  const dest = pickLocalized(route.dest, locale) || '—';

  return (
    <li data-route-id={route.id} data-stop-route-row="true">
      <div className="flex items-center pr-0.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expandedPanelId}
          onClick={onToggle}
          className="pressable-row flex min-h-[76px] min-w-0 flex-1 items-center gap-1.5 py-3 pr-1 pl-3 text-left"
        >
          <RouteBadge
            operator={route.operator}
            mode={route.mode}
            routeNumber={route.routeNumber}
          />
          <span className="flex min-w-0 flex-1 items-baseline gap-x-0.5">
            <span className="text-eta-towards shrink-0">{translate(locale, 'eta.towards')}</span>
            <span className="text-route-dest text-eta-dest line-clamp-2 min-w-0 flex-1 break-words">
              {dest}
            </span>
          </span>
          <EtaCountdown state={state} locale={locale} />
        </button>
        <FavoriteStarButton
          active={favoriteActive}
          onToggle={onToggleFavorite}
          size="sm"
          label={translate(
            locale,
            favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
          )}
        />
      </div>
      {expanded ? (
        <div
          id={expandedPanelId}
          className="border-t border-[var(--color-divider)] bg-[var(--color-surface)] px-4 pt-3 pb-4"
        >
          {expandedPanel}
          {onOpenRoute ? (
            <div className="mt-1 flex justify-end">
              <button
                type="button"
                onClick={() => onOpenRoute(route)}
                className="tap-44 pressable inline-flex min-h-11 items-center gap-1 rounded-full px-1 text-[13px] font-semibold text-[var(--color-tint-strong)]"
              >
                {translate(locale, 'route.viewStops')}
                <ChevronRightIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * 站点详情抽屉（当前 Tab 内 BottomSheet）：
 * - 懒加载该运营商路线并瞬间列出停靠路线（反向索引缓存）
 * - 每行展示路线徽章、目的地、首班蓝色倒计时与裸线框收藏星标
 * - 点击路线行展开/收起 EtaDisplay（全部班次时间、月台、計劃/延誤提示）
 * - 打开期间每 45s 自动刷新（仅页面可见且在线时，由 usePolling 保证）
 * - 支持整站收藏与单条 route_stop 收藏
 */
export function StopDetailSheet({ stop, locale, onClose, onOpenRoute }: StopDetailSheetProps) {
  const [routes, setRoutes] = useState<NormalizedRoute[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [etaState, setEtaState] = useState<Record<string, ArrivalEtaEntry>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);

  const routesRef = useRef<NormalizedRoute[]>([]);
  const routesByIdRef = useRef<Map<string, NormalizedRoute>>(new Map());
  const requestRef = useRef(0);
  /** 单路线按钮刷新独立序号：按 route.id 拦截乱序回包，不影响 refreshAll 的全局序号 */
  const oneSeqRef = useRef<Map<string, number>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  /** 当前可见的路线行（IntersectionObserver 维护），供懒加载与刷新使用 */
  const visibleIdsRef = useRef<Set<string>>(new Set());
  /** 每个路线当前在途请求数，避免观察器重连时重复发起同一路线 */
  const inFlightCountsRef = useRef<Map<string, number>>(new Map());
  const etaStateRef = useRef<Record<string, ArrivalEtaEntry>>({});
  const pendingUpdatesRef = useRef<Record<string, ArrivalEtaEntry>>({});
  const flushHandleRef = useRef<number | null>(null);

  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);
  const stopFavoriteKey = stopFavoriteId(stop.id);
  const stopFavoriteActive = favorites.some((item) => item.id === stopFavoriteKey);

  const queryTarget = useMemo<RouteStopRef>(
    () => ({
      id: stop.id,
      operator: stop.operator,
      rawStopId: stop.rawStopId,
      ...(stop.stationCode !== undefined ? { stationCode: stop.stationCode } : {}),
    }),
    [stop.id, stop.operator, stop.rawStopId, stop.stationCode],
  );

  /** 把逐条 ETA 回包合并到下一帧统一写入 state，避免 42 次整表重渲染 */
  const flushEtaUpdates = useCallback((): void => {
    const pending = pendingUpdatesRef.current;
    pendingUpdatesRef.current = {};
    if (Object.keys(pending).length === 0) return;
    setEtaState((previous) => {
      const next = { ...previous, ...pending };
      etaStateRef.current = next;
      return next;
    });
  }, []);

  const queueEtaUpdate = useCallback(
    (routeId: string, entry: ArrivalEtaEntry): void => {
      pendingUpdatesRef.current[routeId] = entry;
      if (flushHandleRef.current !== null) return;
      const run = (): void => {
        flushHandleRef.current = null;
        flushEtaUpdates();
      };
      flushHandleRef.current =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(run)
          : window.setTimeout(run, 16);
    },
    [flushEtaUpdates],
  );

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    abortRef.current = controller;
    setRoutes(null);
    setLoadError(null);
    setEtaState({});
    setExpandedId(null);
    routesRef.current = [];
    routesByIdRef.current = new Map();
    etaStateRef.current = {};
    visibleIdsRef.current = new Set();
    inFlightCountsRef.current = new Map();
    oneSeqRef.current = new Map();
    pendingUpdatesRef.current = {};
    getRoutesForStop(stop.operator, stop.id)
      .then((list) => {
        if (cancelled) return;
        routesRef.current = list;
        routesByIdRef.current = new Map(list.map((route) => [route.id, route]));
        setRoutes(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : null);
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
      requestRef.current += 1;
      visibleIdsRef.current.clear();
      pendingUpdatesRef.current = {};
      if (flushHandleRef.current !== null) {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(flushHandleRef.current);
        } else {
          window.clearTimeout(flushHandleRef.current);
        }
        flushHandleRef.current = null;
      }
    };
  }, [stop.operator, stop.id, reloadToken]);

  useEffect(() => {
    let cancelled = false;
    if (stop.operator === 'MTR') {
      loadMtrStopLookup()
        .then((lookup) => {
          if (!cancelled) setMtrLookup(lookup);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [stop.operator]);

  const fetchRouteEntry = useCallback(
    async (
      route: NormalizedRoute,
      bypassCache: boolean,
      requestId: number,
      token?: number,
    ): Promise<void> => {
      const controller = abortRef.current;
      if (!controller || controller.signal.aborted) return;
      const counts = inFlightCountsRef.current;
      counts.set(route.id, (counts.get(route.id) ?? 0) + 1);
      if (token === undefined && etaStateRef.current[route.id] === undefined) {
        queueEtaUpdate(route.id, 'loading');
      }
      const isCurrent = (): boolean =>
        requestRef.current === requestId &&
        (token === undefined || oneSeqRef.current.get(route.id) === token);
      let entry: ArrivalEtaEntry;
      try {
        const query = routeToEtaQuery(route, queryTarget, routesRef.current);
        entry = query
          ? await fetchEta(query, { bypassCache, signal: controller.signal })
          : createErrorResult('error', 'client', '', Date.now());
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        entry = createErrorResult('error', 'client', message, Date.now());
      } finally {
        const remaining = (counts.get(route.id) ?? 1) - 1;
        if (remaining <= 0) counts.delete(route.id);
        else counts.set(route.id, remaining);
      }
      if (!isCurrent()) return;
      const previous = pendingUpdatesRef.current[route.id] ?? etaStateRef.current[route.id];
      queueEtaUpdate(route.id, mergeEtaResultWithFallback(previous, entry));
    },
    [queryTarget, queueEtaUpdate],
  );

  const refreshAll = useCallback(
    (bypassCache: boolean): Promise<void> => {
      const list = routesRef.current;
      if (list.length === 0) return Promise.resolve();
      const targets = list.filter(
        (route) =>
          etaStateRef.current[route.id] !== undefined || visibleIdsRef.current.has(route.id),
      );
      if (targets.length === 0) return Promise.resolve();
      const requestId = ++requestRef.current;
      pendingUpdatesRef.current = {};
      setEtaState((previous) => {
        const next = { ...previous };
        for (const route of targets) {
          if (next[route.id] === undefined) next[route.id] = 'loading';
        }
        etaStateRef.current = next;
        return next;
      });
      return Promise.all(
        targets.map((route) => fetchRouteEntry(route, bypassCache, requestId)),
      ).then(() => undefined);
    },
    [fetchRouteEntry],
  );

  const refreshOne = useCallback(
    async (route: NormalizedRoute): Promise<void> => {
      const requestId = requestRef.current;
      const token = (oneSeqRef.current.get(route.id) ?? 0) + 1;
      oneSeqRef.current.set(route.id, token);
      delete pendingUpdatesRef.current[route.id];
      setEtaState((previous) => {
        if (hasLastGoodEta(previous[route.id])) return previous;
        const next: Record<string, ArrivalEtaEntry> = { ...previous, [route.id]: 'loading' };
        etaStateRef.current = next;
        return next;
      });
      await fetchRouteEntry(route, true, requestId, token);
    },
    [fetchRouteEntry],
  );

  const toggleExpanded = useCallback(
    (route: NormalizedRoute): void => {
      setExpandedId((previous) => (previous === route.id ? null : route.id));
      if (etaStateRef.current[route.id] === undefined) {
        void fetchRouteEntry(route, false, requestRef.current);
      }
    },
    [fetchRouteEntry],
  );

  const sortedRoutes = useMemo(
    () => sortRoutesByLiveEta(routes ?? [], (route) => etaState[route.id]),
    [routes, etaState],
  );

  // 仅加载当前视口内可见路线；滚动时由观察器按需补拉，绝不一打开枢纽站就全量发包
  useEffect(() => {
    if (routes === null || routes.length === 0) return;
    const list = listRef.current;
    if (!list) return;
    const elements = Array.from(list.querySelectorAll<HTMLElement>('[data-route-id]'));
    const counts = inFlightCountsRef.current;
    const requestVisible = (routeId: string): void => {
      if (etaStateRef.current[routeId] !== undefined) return;
      if ((counts.get(routeId) ?? 0) > 0) return;
      const route = routesByIdRef.current.get(routeId);
      if (route) void fetchRouteEntry(route, false, requestRef.current);
    };

    if (typeof IntersectionObserver === 'undefined') {
      for (const element of elements.slice(0, 10)) {
        const routeId = element.getAttribute('data-route-id');
        if (routeId) requestVisible(routeId);
      }
      return;
    }

    visibleIdsRef.current.clear();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const routeId = entry.target.getAttribute('data-route-id');
          if (!routeId) continue;
          if (entry.isIntersecting) {
            visibleIdsRef.current.add(routeId);
            requestVisible(routeId);
          } else {
            visibleIdsRef.current.delete(routeId);
          }
        }
      },
      { rootMargin: '0px' },
    );
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [routes, sortedRoutes, fetchRouteEntry]);

  usePolling(() => refreshAll(true), {
    intervalMs: 45_000,
    enabled: routes !== null && routes.length > 0,
  });

  const toggleRouteFavorite = (route: NormalizedRoute): void => {
    const id = routeStopFavoriteId(route.id, stop.id);
    if (favorites.some((item) => item.id === id)) {
      removeFavorite(id);
      return;
    }
    addFavorite(createRouteStopFavorite(route, stop));
  };

  const title = pickLocalized(stop.name, locale);

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={title}
      locale={locale}
      header={(titleId, _closeButton, requestClose) => (
        <div className="flex min-w-0 items-center gap-2 pt-0.5">
          <div className="min-w-0 flex-1 overflow-hidden">
            <StopTitleMarquee id={titleId} text={title} locale={locale} />
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
              <ModeBadge mode={stop.mode} locale={locale} />
              {showOperatorLabel(stop.operator, stop.mode) ? (
                <span className="truncate text-[12px] text-[var(--color-text-muted)]">
                  {translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <FavoriteStarButton
              active={stopFavoriteActive}
              label={translate(
                locale,
                stopFavoriteActive ? 'nearby.unfavoriteStop' : 'nearby.favoriteStop',
              )}
              onToggle={() => {
                if (stopFavoriteActive) {
                  removeFavorite(stopFavoriteKey);
                } else {
                  addFavorite(createStopFavorite(stop));
                }
              }}
            />
            <button
              type="button"
              data-sheet-autofocus="true"
              onClick={requestClose}
              aria-label={translate(locale, 'common.close')}
              title={translate(locale, 'common.close')}
              className="tap-44 pressable -mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)]"
            >
              <CloseIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    >
      {loadError ? (
        <ErrorState locale={locale} onRetry={() => setReloadToken((value) => value + 1)} />
      ) : routes === null ? (
        <LoadingSkeleton locale={locale} rows={3} />
      ) : routes.length === 0 ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'nearby.routesAtStop')}
          description={translate(locale, 'nearby.noRoutes')}
        />
      ) : (
        <div>
          <h3 className="px-1 pb-2 text-[12px] font-semibold text-[var(--color-text-muted)]">
            {translate(locale, 'nearby.routesAtStop')}
          </h3>
          <ul
            ref={listRef}
            className="divide-y divide-[var(--color-divider)] overflow-hidden rounded-[22px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]"
          >
            {sortedRoutes.map((route) => {
              const eta = etaState[route.id];
              const expanded = expandedId === route.id;
              const favoriteId = routeStopFavoriteId(route.id, stop.id);
              const favoriteActive = favorites.some((item) => item.id === favoriteId);
              const panelId = `stop-route-panel-${route.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
              return (
                <StopDetailRouteRow
                  key={route.id}
                  route={route}
                  eta={eta}
                  locale={locale}
                  expanded={expanded}
                  favoriteActive={favoriteActive}
                  expandedPanelId={panelId}
                  onToggle={() => toggleExpanded(route)}
                  onToggleFavorite={() => toggleRouteFavorite(route)}
                  onOpenRoute={onOpenRoute}
                  expandedPanel={
                    eta === undefined || eta === 'loading' ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <RouteBadge
                              operator={route.operator}
                              mode={route.mode}
                              routeNumber={route.routeNumber}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[20px] leading-tight font-bold text-[var(--color-text)]">
                                {translate(locale, 'eta.towards')}{' '}
                                {pickLocalized(route.dest, locale) || '—'}
                              </p>
                              <p className="mt-0.5 truncate text-[13px] text-[var(--color-text-muted)]">
                                {translate(locale, OPERATOR_LABEL_KEYS[route.operator])} ·{' '}
                                {translate(locale, 'eta.realtimeTitle')}
                              </p>
                            </div>
                          </div>
                        </div>
                        <div
                          role="status"
                          aria-label={translate(locale, 'status.loading')}
                          className="mt-3 rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] px-4 py-6"
                        >
                          <div className="h-4 w-24 animate-pulse rounded bg-[var(--color-divider)]" />
                        </div>
                      </>
                    ) : (
                      <EtaDisplay
                        result={localizeMtrEtaResult(eta, route.operator, mtrLookup, locale)}
                        locale={locale}
                        header={{
                          operator: route.operator,
                          mode: route.mode,
                          routeNumber: route.routeNumber,
                          dest: route.dest,
                        }}
                        onRefresh={() => refreshOne(route)}
                        pollIntervalSec={45}
                      />
                    )
                  }
                />
              );
            })}
          </ul>
        </div>
      )}
    </BottomSheet>
  );
}
