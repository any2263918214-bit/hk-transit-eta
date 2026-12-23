import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import {
  createRouteStopFavorite,
  createStopFavorite,
  routeStopFavoriteId,
  routeToEtaQuery,
  stopFavoriteId,
  type RouteStopRef,
  type StopRef,
} from '../data/query';
import { loadMtrStopLookup } from '../data/mtrStops';
import { getRoutesForStop } from '../data/stopRoutes';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { usePolling } from '../hooks/usePolling';
import { useFavoritesStore } from '../stores/favoritesStore';
import type { EtaFetchResult, Locale, NormalizedRoute } from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';
import { BottomSheet } from './BottomSheet';
import { EtaDisplay } from './EtaDisplay';
import { FavoriteStarButton } from './FavoriteStarButton';
import { RefreshIcon } from './icons';
import { ModeBadge } from './ModeBadge';
import { EmptyState, ErrorState, LoadingSkeleton } from './StatusViews';

type EtaEntry = EtaFetchResult | 'loading';

export interface StopDetailSheetProps {
  stop: StopRef;
  locale: Locale;
  onClose: () => void;
}

/**
 * 站点详情抽屉（当前 Tab 内 BottomSheet）：
 * - 懒加载该运营商路线并瞬间列出停靠路线（反向索引缓存）
 * - 每条路线通过 fetchEta 拉取实时 ETA（队列限流 + 15s 缓存）
 * - 打开期间每 45s 自动刷新（仅页面可见且在线时，由 usePolling 保证）
 * - 支持一键刷新全部 ETA 与单条 route_stop 收藏
 */
export function StopDetailSheet({ stop, locale, onClose }: StopDetailSheetProps) {
  const [routes, setRoutes] = useState<NormalizedRoute[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [etaState, setEtaState] = useState<Record<string, EtaEntry>>({});
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);

  const routesRef = useRef<NormalizedRoute[]>([]);
  const requestRef = useRef(0);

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
          const query = routeToEtaQuery(route, queryTarget);
          const result = query
            ? await fetchEta(query, { bypassCache })
            : createErrorResult('error', 'client', '', Date.now());
          if (requestRef.current !== requestId) return;
          setEtaState((previous) => ({ ...previous, [route.id]: result }));
        }),
      ).then(() => undefined);
    },
    [queryTarget],
  );

  const refreshOne = useCallback(
    async (route: NormalizedRoute): Promise<void> => {
      const requestId = requestRef.current;
      setEtaState((previous) => ({ ...previous, [route.id]: 'loading' }));
      const query = routeToEtaQuery(route, queryTarget);
      const result = query
        ? await fetchEta(query, { bypassCache: true })
        : createErrorResult('error', 'client', '', Date.now());
      if (requestRef.current !== requestId) return;
      setEtaState((previous) => ({ ...previous, [route.id]: result }));
    },
    [queryTarget],
  );

  useEffect(() => {
    if (routes && routes.length > 0) void refreshAll(false);
  }, [routes, refreshAll]);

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
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ModeBadge mode={stop.mode} locale={locale} />
          {showOperatorLabel(stop.operator, stop.mode) ? (
            <span className="text-xs text-muted">{translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {routes && routes.length > 0 ? (
            <button
              type="button"
              onClick={() => void refreshAll(true)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink hover:border-muted"
            >
              <RefreshIcon className="h-4 w-4" />
              {translate(locale, 'common.refresh')}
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
        <LoadingSkeleton locale={locale} rows={3} className="pt-2" />
      ) : routes.length === 0 ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'nearby.routesAtStop')}
          description={translate(locale, 'nearby.noRoutes')}
        />
      ) : (
        <div>
          <h3 className="text-xs font-medium text-muted">
            {translate(locale, 'nearby.routesAtStop')}
          </h3>
          <ul className="divide-y divide-line">
            {routes.map((route) => {
              const eta = etaState[route.id];
              const favoriteId = routeStopFavoriteId(route.id, stop.id);
              const favoriteActive = favorites.some((item) => item.id === favoriteId);
              return (
                <li key={route.id} className="py-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-sm font-bold tabular-nums text-ink">
                          {route.routeNumber}
                        </span>
                        <ModeBadge mode={route.mode} locale={locale} />
                        {showOperatorLabel(route.operator, route.mode) ? (
                          <span className="text-xs text-muted">
                            {translate(locale, OPERATOR_LABEL_KEYS[route.operator])}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 break-words text-sm text-ink">
                        → {pickLocalized(route.dest, locale)}
                      </p>
                    </div>
                    <FavoriteStarButton
                      active={favoriteActive}
                      onToggle={() => toggleRouteFavorite(route)}
                      label={translate(
                        locale,
                        favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
                      )}
                    />
                  </div>
                  <div className="mt-1">
                    {eta === undefined || eta === 'loading' ? (
                      <div
                        role="status"
                        aria-label={translate(locale, 'status.loading')}
                        className="py-2"
                      >
                        <div className="h-4 w-24 animate-pulse rounded bg-surface-muted" />
                      </div>
                    ) : (
                      <EtaDisplay
                        result={localizeMtrEtaResult(eta, route.operator, mtrLookup, locale)}
                        locale={locale}
                        onRetry={() => void refreshOne(route)}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </BottomSheet>
  );
}
