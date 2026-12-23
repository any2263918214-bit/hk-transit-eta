import { useEffect, useRef, useState } from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import {
  createRouteStopFavorite,
  rawStopIdFromGlobalId,
  routeStopFavoriteId,
  routeToEtaQuery,
  type StopRef,
} from '../data/query';
import { loadOperatorRoutes, loadOperatorStops } from '../data/loader';
import { loadMtrStopLookup } from '../data/mtrStops';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import type {
  EtaFetchResult,
  Locale,
  NormalizedRoute,
  NormalizedStop,
  OperatorCode,
} from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';
import { BottomSheet } from './BottomSheet';
import { EtaDisplay } from './EtaDisplay';
import { FavoriteStarButton } from './FavoriteStarButton';
import { ChevronDownIcon, RefreshIcon } from './icons';
import { RouteBadge } from './RouteBadge';
import { EmptyState, ErrorState, LoadingSkeleton } from './StatusViews';

type EtaEntry = EtaFetchResult | 'loading';

export interface RouteDetailTarget {
  id: string;
  operator: OperatorCode;
  routeNumber: string;
}

export interface RouteDetailSheetProps {
  target: RouteDetailTarget;
  locale: Locale;
  onClose: () => void;
}

function fallbackStopRef(route: NormalizedRoute, stopId: string): StopRef {
  return {
    id: stopId,
    operator: route.operator,
    mode: route.mode,
    rawStopId: rawStopIdFromGlobalId(stopId, route.operator),
    name: { zhHant: stopId, zhHans: stopId, en: stopId },
  };
}

/**
 * 路线站序抽屉：方向/变体切换 + 完整站序 + 点击任意站展开实时 ETA 与收藏。
 */
export function RouteDetailSheet({ target, locale, onClose }: RouteDetailSheetProps) {
  const [variants, setVariants] = useState<NormalizedRoute[] | null>(null);
  const [stopsById, setStopsById] = useState<Map<string, NormalizedStop> | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);
  const [etaByStop, setEtaByStop] = useState<Record<string, EtaEntry>>({});
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);
  const generationRef = useRef(0);

  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);

  useEffect(() => {
    let cancelled = false;
    setVariants(null);
    setStopsById(null);
    setLoadError(null);
    setExpandedStopId(null);
    setEtaByStop({});
    Promise.all([loadOperatorRoutes(target.operator), loadOperatorStops(target.operator)])
      .then(([routes, stops]) => {
        if (cancelled) return;
        const matching = routes
          .filter(
            (route) =>
              route.operator === target.operator && route.routeNumber === target.routeNumber,
          )
          .sort(
            (a, b) =>
              a.bound.localeCompare(b.bound) ||
              (a.serviceType ?? '').localeCompare(b.serviceType ?? '') ||
              a.id.localeCompare(b.id),
          );
        const stopMap = new Map<string, NormalizedStop>();
        for (const stop of stops) stopMap.set(stop.id, stop);
        const initial = matching.find((route) => route.id === target.id) ?? matching[0];
        setVariants(matching);
        setStopsById(stopMap);
        setActiveId(initial ? initial.id : null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : null);
      });
    return () => {
      cancelled = true;
      generationRef.current += 1;
    };
  }, [target.operator, target.routeNumber, target.id, reloadToken]);

  useEffect(() => {
    generationRef.current += 1;
    setExpandedStopId(null);
    setEtaByStop({});
    return () => {
      generationRef.current += 1;
    };
  }, [activeId]);

  useEffect(() => {
    let cancelled = false;
    if (target.operator === 'MTR') {
      loadMtrStopLookup()
        .then((lookup) => {
          if (!cancelled) setMtrLookup(lookup);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [target.operator]);

  const activeRoute = (variants ? variants.find((route) => route.id === activeId) : null) ?? (variants ? variants[0] : null) ?? null;

  const loadStopEta = async (
    stop: StopRef,
    route: NormalizedRoute,
    bypassCache: boolean,
  ): Promise<void> => {
    const generation = generationRef.current;
    setEtaByStop((previous) => ({ ...previous, [stop.id]: 'loading' }));
    const query = routeToEtaQuery(route, stop);
    const result = query
      ? await fetchEta(query, { bypassCache })
      : createErrorResult('error', 'client', '', Date.now());
    if (generationRef.current !== generation) return;
    setEtaByStop((previous) => ({ ...previous, [stop.id]: result }));
  };

  const handleToggleStop = (stop: StopRef): void => {
    if (!activeRoute) return;
    if (expandedStopId === stop.id) {
      setExpandedStopId(null);
      return;
    }
    setExpandedStopId(stop.id);
    if (etaByStop[stop.id] === undefined) void loadStopEta(stop, activeRoute, false);
  };

  const title = activeRoute
    ? `${activeRoute.routeNumber} · ${pickLocalized(activeRoute.dest, locale)}`
    : target.routeNumber;

  return (
    <BottomSheet open onClose={onClose} title={title} locale={locale}>
      {loadError ? (
        <ErrorState locale={locale} onRetry={() => setReloadToken((value) => value + 1)} />
      ) : variants === null || stopsById === null ? (
        <LoadingSkeleton locale={locale} rows={4} />
      ) : !activeRoute ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'search.routeDetail')}
          description={translate(locale, 'search.noResults')}
        />
      ) : (
        <div>
          <div className="rounded-[22px] border border-black/[0.03] bg-[var(--color-surface)] p-4 shadow-[0_1px_3px_rgba(17,24,39,0.04)]">
            <div className="flex items-center gap-2.5">
              <RouteBadge
                operator={activeRoute.operator}
                mode={activeRoute.mode}
                routeNumber={activeRoute.routeNumber}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[16px] leading-snug font-bold text-[var(--color-text)]">
                  {pickLocalized(activeRoute.origin, locale)} → {pickLocalized(activeRoute.dest, locale)}
                </p>
                {showOperatorLabel(activeRoute.operator, activeRoute.mode) ? (
                  <p className="mt-0.5 text-[12px] text-[var(--color-text-muted)]">
                    {translate(locale, OPERATOR_LABEL_KEYS[activeRoute.operator])}
                  </p>
                ) : null}
              </div>
            </div>

            {variants.length > 1 ? (
              <div
                role="group"
                aria-label={translate(locale, 'search.direction')}
                className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1"
              >
                {variants.map((variant) => {
                  const destination = pickLocalized(variant.dest, locale);
                  const duplicateDest =
                    variants.filter((item) => pickLocalized(item.dest, locale) === destination)
                      .length > 1;
                  const label =
                    duplicateDest && variant.serviceType
                      ? `${destination} · ${variant.serviceType}`
                      : destination;
                  const active = variant.id === activeRoute.id;
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveId(variant.id)}
                      className={`min-h-11 shrink-0 rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors ${
                        active
                          ? 'border-transparent bg-[var(--color-segment-active)] text-[var(--color-surface)]'
                          : 'border-[var(--color-divider)] bg-[var(--color-surface)] text-[var(--color-text)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <p className="mt-3 px-1 text-[12px] font-medium text-[var(--color-text-muted)]">
            {translate(locale, 'search.tapStopForEta')}
          </p>

          <ol className="mt-2 divide-y divide-[var(--color-divider)] overflow-hidden rounded-[22px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]">
            {activeRoute.stopIds.map((stopId, index) => {
              const normalized = stopsById.get(stopId);
              const stopRef = normalized ? normalized : fallbackStopRef(activeRoute, stopId);
              const expanded = expandedStopId === stopId;
              const eta = etaByStop[stopId];
              const favoriteId = routeStopFavoriteId(activeRoute.id, stopRef.id);
              const favoriteActive = favorites.some((item) => item.id === favoriteId);
              return (
                <li key={`${stopId}-${index}`}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => handleToggleStop(stopRef)}
                    className="flex min-h-[50px] w-full items-center gap-3 px-4 py-2.5 text-left"
                  >
                    <span className="w-5 shrink-0 text-right text-[12px] font-semibold tabular-nums text-[var(--color-text-muted)]">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[var(--color-text)]">
                      {pickLocalized(stopRef.name, locale)}
                    </span>
                    <ChevronDownIcon
                      className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-transform ${
                        expanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {expanded ? (
                    <div className="border-t border-[var(--color-divider)] bg-[var(--color-surface-subtle)] px-4 pt-1 pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-[var(--color-text-muted)]">
                          {translate(locale, 'eta.realtimeTitle')}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={translate(locale, 'common.refresh')}
                            onClick={() => void loadStopEta(stopRef, activeRoute, true)}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                          >
                            <RefreshIcon className="h-4 w-4" />
                          </button>
                          <FavoriteStarButton
                            active={favoriteActive}
                            label={translate(
                              locale,
                              favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
                            )}
                            onToggle={() => {
                              if (favoriteActive) {
                                removeFavorite(favoriteId);
                              } else {
                                addFavorite(createRouteStopFavorite(activeRoute, stopRef));
                              }
                            }}
                          />
                        </div>
                      </div>
                      {eta === undefined || eta === 'loading' ? (
                        <div
                          role="status"
                          aria-label={translate(locale, 'status.loading')}
                          className="py-2"
                        >
                          <div className="h-4 w-24 animate-pulse rounded bg-[var(--color-divider)]" />
                        </div>
                      ) : (
                        <EtaDisplay
                          result={localizeMtrEtaResult(
                            eta,
                            activeRoute.operator,
                            mtrLookup,
                            locale,
                          )}
                          locale={locale}
                          onRetry={() => void loadStopEta(stopRef, activeRoute, true)}
                        />
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </BottomSheet>
  );
}
