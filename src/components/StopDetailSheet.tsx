import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';
import { BottomSheet } from './BottomSheet';
import { EtaDisplay } from './EtaDisplay';
import { FavoriteStarButton } from './FavoriteStarButton';
import { ChevronDownIcon, RefreshIcon } from './icons';
import { ModeBadge } from './ModeBadge';
import { RouteBadge } from './RouteBadge';
import { EmptyState, ErrorState, LoadingSkeleton } from './StatusViews';
import { TransitArrivalRow, type ArrivalEtaEntry } from './TransitArrivalRow';

export interface StopDetailSheetProps {
  stop: StopRef;
  locale: Locale;
  onClose: () => void;
  /** 点击路线行时打开沿途各站时间轴（自动带上当前站点高亮） */
  onOpenRoute?: (route: NormalizedRoute) => void;
}

/**
 * 站点详情抽屉（当前 Tab 内 BottomSheet）：
 * - 懒加载该运营商路线并瞬间列出停靠路线（反向索引缓存）
 * - 每行复用 TransitArrivalRow 展示首班蓝色倒计时
 * - 点击路线行展开 EtaDisplay（全部班次时间、月台、計劃/延誤提示）
 * - 打开期间每 45s 自动刷新（仅页面可见且在线时，由 usePolling 保证）
 * - 支持一键刷新全部 ETA、整站收藏与单条 route_stop 收藏
 */
export function StopDetailSheet({ stop, locale, onClose, onOpenRoute }: StopDetailSheetProps) {
  const [routes, setRoutes] = useState<NormalizedRoute[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [etaState, setEtaState] = useState<Record<string, ArrivalEtaEntry>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);

  const routesRef = useRef<NormalizedRoute[]>([]);
  const requestRef = useRef(0);
  /** 单路线按钮刷新独立序号：按 route.id 拦截乱序回包，不影响 refreshAll 的全局序号 */
  const oneSeqRef = useRef<Map<string, number>>(new Map());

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

  useEffect(() => {
    let cancelled = false;
    setRoutes(null);
    setLoadError(null);
    setEtaState({});
    setExpandedId(null);
    routesRef.current = [];
    getRoutesForStop(stop.operator, stop.id)
      .then((list) => {
        if (cancelled) return;
        routesRef.current = list;
        setRoutes(list);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : null);
      });
    return () => {
      cancelled = true;
      requestRef.current += 1;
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

  const refreshAll = useCallback(
    (bypassCache: boolean): Promise<void> => {
      const list = routesRef.current;
      if (list.length === 0) return Promise.resolve();
      const requestId = ++requestRef.current;
      setEtaState((previous) => {
        const next = { ...previous };
        for (const route of list) {
          if (next[route.id] === undefined) next[route.id] = 'loading';
        }
        return next;
      });
      return Promise.all(
        list.map(async (route) => {
          try {
            const query = routeToEtaQuery(route, queryTarget, list);
            const result = query
              ? await fetchEta(query, { bypassCache })
              : createErrorResult('error', 'client', '', Date.now());
            if (requestRef.current !== requestId) return;
            setEtaState((previous) => ({ ...previous, [route.id]: result }));
          } catch (error) {
            if (requestRef.current !== requestId) return;
            const message =
              error instanceof Error && error.message ? error.message : 'ETA 请求异常';
            setEtaState((previous) => ({
              ...previous,
              [route.id]: createErrorResult('error', 'client', message, Date.now()),
            }));
          }
        }),
      ).then(() => undefined);
    },
    [queryTarget],
  );

  const refreshOne = useCallback(
    async (route: NormalizedRoute): Promise<void> => {
      const requestId = requestRef.current;
      const token = (oneSeqRef.current.get(route.id) ?? 0) + 1;
      oneSeqRef.current.set(route.id, token);
      const isCurrent = (): boolean =>
        requestRef.current === requestId && oneSeqRef.current.get(route.id) === token;

      setEtaState((previous) => ({ ...previous, [route.id]: 'loading' }));
      try {
        const query = routeToEtaQuery(route, queryTarget, routesRef.current);
        const result = query
          ? await fetchEta(query, { bypassCache: true })
          : createErrorResult('error', 'client', '', Date.now());
        if (!isCurrent()) return;
        setEtaState((previous) => ({ ...previous, [route.id]: result }));
      } catch (error) {
        if (!isCurrent()) return;
        const message =
          error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        setEtaState((previous) => ({
          ...previous,
          [route.id]: createErrorResult('error', 'client', message, Date.now()),
        }));
      } finally {
        // 保证无论成功/失败/过期都能退出 loading（失败态已写入 error，可点击重试）
        if (isCurrent()) {
          setEtaState((previous) =>
            previous[route.id] === 'loading'
              ? {
                  ...previous,
                  [route.id]: createErrorResult('error', 'client', 'ETA 请求已中断', Date.now()),
                }
              : previous,
          );
        }
      }
    },
    [queryTarget],
  );


  useEffect(() => {
    if (routes && routes.length > 0) void refreshAll(false);
  }, [routes, refreshAll]);

  const sortedRoutes = useMemo(
    () => sortRoutesByLiveEta(routes ?? [], (route) => etaState[route.id]),
    [routes, etaState],
  );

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
    <BottomSheet open onClose={onClose} title={title} locale={locale}>
      <div className="flex items-center justify-between gap-2 pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ModeBadge mode={stop.mode} locale={locale} />
          {showOperatorLabel(stop.operator, stop.mode) ? (
            <span className="text-[12px] text-[var(--color-text-muted)]">
              {translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {routes && routes.length > 0 ? (
            <button
              type="button"
              aria-label={translate(locale, 'common.refresh')}
              title={translate(locale, 'common.refresh')}
              onClick={() => void refreshAll(true)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            >
              <RefreshIcon className="h-[18px] w-[18px]" />
            </button>
          ) : null}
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
        </div>
      </div>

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
          <ul className="divide-y divide-[var(--color-divider)] overflow-hidden rounded-[22px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]">
            {sortedRoutes.map((route) => {
              const eta = etaState[route.id];
              const expanded = expandedId === route.id;
              const favoriteId = routeStopFavoriteId(route.id, stop.id);
              const favoriteActive = favorites.some((item) => item.id === favoriteId);
              return (
                <li key={route.id}>
                  {expanded ? (
                    <div className="border-t border-[var(--color-divider)] bg-[var(--color-surface)] px-4 pt-3 pb-4">
                      {eta === undefined || eta === 'loading' ? (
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
                          onRefresh={() => void refreshOne(route)}
                          pollIntervalSec={45}
                        />
                      )}
                      <div className="mt-1 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          aria-label={translate(locale, 'common.collapse')}
                          title={translate(locale, 'common.collapse')}
                          onClick={() => setExpandedId(null)}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                        >
                          <ChevronDownIcon className="h-4 w-4 rotate-180" />
                        </button>
                        <FavoriteStarButton
                          active={favoriteActive}
                          onToggle={() => toggleRouteFavorite(route)}
                          className="h-8 w-8"
                          label={translate(
                            locale,
                            favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
                          )}
                        />
                      </div>
                    </div>
                  ) : (
                    <TransitArrivalRow
                      operator={route.operator}
                      mode={route.mode}
                      routeNumber={route.routeNumber}
                      dest={route.dest}
                      entry={eta}
                      locale={locale}
                      onSelect={() => {
                        if (onOpenRoute) onOpenRoute(route);
                        else setExpandedId(expanded ? null : route.id);
                      }}
                      trailing={
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-label={translate(locale, 'search.tapStopForEta')}
                            aria-expanded={expanded}
                            onClick={() => setExpandedId(expanded ? null : route.id)}
                            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                          >
                            <ChevronDownIcon
                              className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                            />
                          </button>
                          <FavoriteStarButton
                            active={favoriteActive}
                            onToggle={() => toggleRouteFavorite(route)}
                            label={translate(
                              locale,
                              favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
                            )}
                          />
                        </div>
                      }
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </BottomSheet>
  );
}
