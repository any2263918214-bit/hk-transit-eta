import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta, type EtaQuery } from '../adapters/registry';
import { BottomSheet } from '../components/BottomSheet';
import { EtaCountdown, type EtaCountdownState } from '../components/EtaCountdown';
import { ArchiveIcon, ChevronRightIcon, MoreIcon, RefreshIcon } from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { RouteBadge } from '../components/RouteBadge';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { TopBar, topBarIconButtonClass } from '../components/TopBar';
import { EmptyState } from '../components/StatusViews';
import type { ArrivalEtaEntry } from '../components/TransitArrivalRow';
import { loadOperatorRoutes } from '../data/loader';
import { loadMtrStopLookup } from '../data/mtrStops';
import { favoriteToEtaQuery, stopRefFromFavorite, type StopRef } from '../data/query';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate, type TranslationKey } from '../i18n';
import { MAX_FAVORITES_IMPORT_BYTES, MAX_FAVORITE_LABEL_LENGTH, useFavoritesStore } from '../stores/favoritesStore';
import { useLocaleStore } from '../stores/localeStore';
import type { EtaFetchResult, FavoriteItem, FavoriteRouteStop, FavoriteStop, Locale } from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { formatHkClock, formatHkClockFromMs, isDelayedRemark, pickLocalized } from '../utils/timeFormat';

type EtaEntry = ArrivalEtaEntry;

interface BackupMessage {
  tone: 'ok' | 'error';
  text: string;
}

function isFailure(result: { status: string }): boolean {
  return result.status === 'error' || result.status === 'timeout' || result.status === 'cors_blocked';
}

function resolveFavoriteRowCountdown(entry: EtaEntry | undefined, locale: Locale): { state: EtaCountdownState; delayed: boolean } {
  if (entry === undefined || entry === 'loading') {
    return { state: { kind: 'loading', pulse: entry === 'loading' }, delayed: false };
  }
  if (entry.status === 'ended') {
    return { state: { kind: 'none', label: translate(locale, 'eta.endedShort') }, delayed: false };
  }
  if (entry.status === 'empty') {
    return { state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') }, delayed: false };
  }
  if (entry.status !== 'ok' && entry.status !== 'stale') {
    return { state: { kind: 'none', label: translate(locale, 'eta.errorShort') }, delayed: false };
  }
  const first = entry.items[0];
  if (!first) {
    return { state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') }, delayed: false };
  }
  if (first.isDeparted === true) {
    return { state: { kind: 'none', label: translate(locale, 'eta.departedShort') }, delayed: false };
  }
  const minutes = first.minutesLeft;
  if (minutes === null) {
    return { state: { kind: 'none', label: '--' }, delayed: false };
  }
  if (minutes <= 0) {
    return { state: { kind: 'arriving' }, delayed: false };
  }
  return {
    state: { kind: 'minutes', minutes, scheduled: first.isScheduled === true },
    delayed: isDelayedRemark(first.remark),
  };
}

/** 收藏列表路线行：上车站名作为主标题，静音灰的「往 终点站」作为副行，其余结构与共用班次行保持一致 */
export function FavoriteRouteStopRow({
  item,
  entry,
  locale,
  onSelect,
}: {
  item: FavoriteRouteStop;
  entry: EtaEntry | undefined;
  locale: Locale;
  onSelect: () => void;
}) {
  const { state, delayed } = resolveFavoriteRowCountdown(entry, locale);
  const stopName = pickLocalized(item.stopName, locale).trim();
  const dest = pickLocalized(item.dest, locale).trim() || '—';

  return (
    <button
      type="button"
      onClick={onSelect}
      className="pressable-row flex min-h-[76px] w-full min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 text-left"
    >
      <RouteBadge operator={item.operator} mode={item.mode} routeNumber={item.routeNumber} />
      <div className="min-w-0 flex-1">
        {stopName ? (
          <p className="text-route-dest text-eta-dest min-w-0 break-words">{stopName}</p>
        ) : null}
        <p
          className={`text-eta-sub flex min-w-0 items-center gap-1.5 ${
            stopName ? 'mt-1' : ''
          }`}
        >
          {item.label ? (
            <span className="inline-flex max-w-[5.5rem] shrink-0 items-center truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
              {item.label}
            </span>
          ) : null}
          <span className="min-w-0 truncate">
            {translate(locale, 'eta.towards')} {dest}
          </span>
          {delayed ? (
            <span className="shrink-0 rounded-full bg-warning-soft px-1.5 py-0.5 text-[11px] leading-none font-bold text-warning">
              {translate(locale, 'eta.delayedShort')}
            </span>
          ) : null}
        </p>
      </div>
      <EtaCountdown state={state} locale={locale} />
    </button>
  );
}

const FAVORITE_DRAWER_LABEL_COPY: Record<Locale, { label: string; placeholder: string }> = {
  'zh-HK': { label: '備註', placeholder: '例如：上班' },
  'zh-CN': { label: '备注', placeholder: '例如：上班' },
  en: { label: 'Label', placeholder: 'e.g. Commute' },
};

const DRAWER_CARD_CLASS =
  'overflow-hidden rounded-[20px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]';

export function FavoriteDrawerEtaCard({
  result,
  locale,
  onRetry,
}: {
  result: EtaFetchResult | null;
  locale: Locale;
  onRetry: () => void;
}) {
  if (result === null) {
    return (
      <section aria-busy="true" aria-label={translate(locale, 'status.loading')} className={DRAWER_CARD_CLASS}>
        <div className="grid grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={`flex flex-col items-center justify-start px-1 py-3 ${
                index > 0 ? 'border-l-[0.5px] border-[var(--color-separator)]' : ''
              }`}
            >
              <span className="h-3 w-14 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-2 h-[26px] w-10 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-1.5 h-2.5 w-6 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-2.5 h-3 w-9 animate-pulse rounded bg-[var(--color-fill)]" />
            </div>
          ))}
        </div>
        <p className="border-t border-[var(--color-separator)] px-3 py-2 text-center text-[11.5px] leading-none font-medium text-[var(--color-text-muted)]">
          {translate(locale, 'status.loading')}
        </p>
      </section>
    );
  }
  const hasTrips = (result.status === 'ok' || result.status === 'stale') && result.items.length > 0;
  const footer = (
    <p className="border-t border-[var(--color-separator)] px-3 py-2 text-center text-[11.5px] leading-none font-medium text-[var(--color-text-muted)] tabular-nums">
      {translate(locale, 'eta.footer', { time: formatHkClockFromMs(result.fetchedAt), n: 30 })}
    </p>
  );
  if (hasTrips) {
    return (
      <section className={DRAWER_CARD_CLASS}>
        <div className="grid grid-cols-3">
          {result.items.slice(0, 3).map((item, index) => {
            const departed = item.isDeparted === true;
            const minutes = item.minutesLeft;
            const arriving = !departed && minutes !== null && minutes <= 0;
            const stateLabel = departed
              ? translate(locale, 'eta.departedShort')
              : arriving
                ? translate(locale, 'eta.arrivingTop')
                : minutes === null
                  ? translate(locale, 'eta.noServiceShort')
                  : String(minutes);
            return (
              <div
                key={`${item.seq}-${index}`}
                data-fav-eta-cell="true"
                className={`flex min-w-0 flex-col items-center justify-start px-1 py-3 text-center ${
                  index > 0 ? 'border-l-[0.5px] border-[var(--color-separator)]' : ''
                }`}
              >
                <div
                  data-fav-eta-meta="true"
                  className="flex h-4 w-full items-center justify-center text-[11px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                >
                  {translate(locale, item.isScheduled ? 'eta.tripScheduled' : 'eta.tripLive', {
                    n: index + 1,
                  })}
                </div>
                <div
                  data-fav-eta-number="true"
                  className="mt-1 flex h-[30px] w-full items-center justify-center"
                >
                  {departed || (minutes === null && !arriving) ? (
                    <span className="text-[13px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)]">
                      {stateLabel}
                    </span>
                  ) : (
                    <span
                      className={`${
                        arriving
                          ? 'text-[23px]'
                          : 'text-[26px]'
                      } leading-none font-extrabold tabular-nums text-[var(--color-eta-blue)]`}
                    >
                      {stateLabel}
                    </span>
                  )}
                </div>
                <div
                  data-fav-eta-unit="true"
                  className="flex h-4 w-full items-center justify-center"
                >
                  {departed || (minutes === null && !arriving) ? null : (
                    <span className="text-[12px] leading-none font-bold whitespace-nowrap text-[var(--color-text)]">
                      {translate(locale, arriving ? 'eta.arrivingBottom' : 'eta.unit')}
                    </span>
                  )}
                </div>
                <div
                  data-fav-eta-time="true"
                  className="mt-1 flex h-4 w-full items-center justify-center text-[12px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)] tabular-nums"
                >
                  {formatHkClock(item.etaTimestamp)}
                </div>
              </div>
            );
          })}
        </div>
        {result.status === 'stale' ? (
          <p role="status" className="border-t border-[var(--color-separator)] bg-warning-soft px-3 py-1.5 text-center text-[11px] leading-none font-medium text-warning">
            {translate(locale, 'eta.stale')}
          </p>
        ) : null}
        {footer}
      </section>
    );
  }
  const isEnded = result.status === 'ended';
  const isEmpty = result.status === 'empty';
  const failureMessage = isEnded
    ? translate(locale, 'eta.ended')
    : isEmpty
      ? translate(locale, 'eta.empty')
      : translate(locale, 'eta.unavailable');
  return (
    <section className={DRAWER_CARD_CLASS}>
      <div
        role={isEnded || isEmpty ? 'status' : 'alert'}
        className="flex min-h-[92px] flex-col items-center justify-center gap-2 px-4 py-4 text-center"
      >
        <p className="text-[13px] font-medium text-[var(--color-text-muted)]">{failureMessage}</p>
        {!isEnded && !isEmpty ? (
          <button
            type="button"
            onClick={onRetry}
            className="pressable inline-flex h-11 items-center rounded-full bg-[var(--color-fill)] px-3.5 text-[12px] font-semibold text-[var(--color-text)]"
          >
            {translate(locale, 'common.retry')}
          </button>
        ) : null}
      </div>
      {footer}
    </section>
  );
}

export function FavoritesPage() {
  const locale = useLocaleStore((state) => state.locale);
  const favorites = useFavoritesStore((state) => state.favorites);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);
  const restoreFavorite = useFavoritesStore((state) => state.restoreFavorite);
  const updateLabel = useFavoritesStore((state) => state.updateLabel);
  const moveFavorite = useFavoritesStore((state) => state.moveFavorite);
  const exportJson = useFavoritesStore((state) => state.exportJson);
  const importJson = useFavoritesStore((state) => state.importJson);
  const [etaMap, setEtaMap] = useState<Record<string, EtaEntry>>({});
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RouteDetailTarget | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [backupMessage, setBackupMessage] = useState<BackupMessage | null>(null);
  const [copied, setCopied] = useState(false);
  const [labelSaved, setLabelSaved] = useState(false);
  const [drawerRefreshing, setDrawerRefreshing] = useState(false);
  const [drawerRefreshed, setDrawerRefreshed] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [removedToast, setRemovedToast] = useState<{ item: FavoriteItem; index: number } | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const requestRef = useRef(0);
  const aliveRef = useRef(true);
  const oneSeqRef = useRef<Map<string, number>>(new Map());
  const copyTimerRef = useRef<number | null>(null);
  const labelSavedTimerRef = useRef<number | null>(null);
  const drawerRefreshedTimerRef = useRef<number | null>(null);
  const removedToastTimerRef = useRef<number | null>(null);
  const moveNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestRef.current += 1;
      for (const timerRef of [
        copyTimerRef,
        labelSavedTimerRef,
        drawerRefreshedTimerRef,
        removedToastTimerRef,
        moveNoticeTimerRef,
      ]) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }
    };
  }, []);

  const routeStops = useMemo(
    () => favorites.filter((item): item is FavoriteRouteStop => item.kind === 'route_stop'),
    [favorites],
  );
  const routeStopsRef = useRef(routeStops);
  useEffect(() => {
    routeStopsRef.current = routeStops;
  }, [routeStops]);

  const routeStopIdsKey = useMemo(
    () => routeStops.map((item) => item.id).sort().join('|'),
    [routeStops],
  );

  useEffect(() => {
    const ids = new Set(routeStops.map((item) => item.id));
    setEtaMap((previous) => {
      let changed = false;
      const next: Record<string, EtaEntry> = {};
      for (const [id, entry] of Object.entries(previous)) {
        if (ids.has(id)) next[id] = entry;
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [routeStops]);

  const stopFavorites = useMemo(
    () => favorites.filter((item): item is FavoriteStop => item.kind === 'stop'),
    [favorites],
  );
  const activeItem = useMemo(
    () => (activeId ? favorites.find((item) => item.id === activeId) ?? null : null),
    [favorites, activeId],
  );
  const activeRouteFavorite = activeItem && activeItem.kind === 'route_stop' ? activeItem : null;
  const hasMtrFavorite = useMemo(
    () => favorites.some((item) => item.operator === 'MTR'),
    [favorites],
  );

  useEffect(() => {
    let cancelled = false;
    if (hasMtrFavorite) {
      loadMtrStopLookup()
        .then((lookup) => {
          if (!cancelled) setMtrLookup(lookup);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [hasMtrFavorite]);

  const buildQuery = useCallback(async (favorite: FavoriteRouteStop): Promise<EtaQuery | null> => {
    if (favorite.operator !== 'GMB' && favorite.operator !== 'MTR') {
      return favoriteToEtaQuery(favorite);
    }
    try {
      const routes = await loadOperatorRoutes(favorite.operator);
      return favoriteToEtaQuery(favorite, routes);
    } catch {
      return null;
    }
  }, []);

  const refreshAll = useCallback(
    async (bypassCache: boolean): Promise<void> => {
      const requestId = ++requestRef.current;
      const items = routeStopsRef.current;
      if (items.length === 0) return;
      setEtaMap((previous) => {
        const next = { ...previous };
        for (const item of items) {
          if (next[item.id] === undefined || next[item.id] === 'loading') {
            next[item.id] = 'loading';
          }
        }
        return next;
      });
      let newest = 0;
      await Promise.all(
        items.map(async (favorite) => {
          try {
            const query = await buildQuery(favorite);
            const result = query
              ? await fetchEta(query, { bypassCache })
              : createErrorResult('error', 'client', '', Date.now());
            if (!aliveRef.current || requestRef.current !== requestId) return;
            if (!isFailure(result)) newest = Math.max(newest, result.fetchedAt);
            setEtaMap((previous) => ({ ...previous, [favorite.id]: result }));
          } catch (error) {
            if (!aliveRef.current || requestRef.current !== requestId) return;
            const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
            setEtaMap((previous) => ({
              ...previous,
              [favorite.id]: createErrorResult('error', 'client', message, Date.now()),
            }));
          }
        }),
      );
      if (!aliveRef.current || requestRef.current !== requestId) return;
      if (newest > 0) setLastUpdated(newest);
    },
    [buildQuery],
  );

  const refreshOne = useCallback(
    async (favorite: FavoriteRouteStop): Promise<boolean> => {
      const requestId = requestRef.current;
      const token = (oneSeqRef.current.get(favorite.id) ?? 0) + 1;
      oneSeqRef.current.set(favorite.id, token);
      const isCurrent = (): boolean =>
        aliveRef.current && requestRef.current === requestId && oneSeqRef.current.get(favorite.id) === token;
      setEtaMap((previous) => ({ ...previous, [favorite.id]: 'loading' }));
      let succeeded = false;
      try {
        const query = await buildQuery(favorite);
        const result = query
          ? await fetchEta(query, { bypassCache: true })
          : createErrorResult('error', 'client', '', Date.now());
        if (!isCurrent()) return false;
        setEtaMap((previous) => ({ ...previous, [favorite.id]: result }));
        if (!isFailure(result)) {
          succeeded = true;
          setLastUpdated(result.fetchedAt);
        }
      } catch (error) {
        if (!isCurrent()) return false;
        const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        setEtaMap((previous) => ({
          ...previous,
          [favorite.id]: createErrorResult('error', 'client', message, Date.now()),
        }));
      } finally {
        if (isCurrent()) {
          setEtaMap((previous) =>
            previous[favorite.id] === 'loading'
              ? { ...previous, [favorite.id]: createErrorResult('error', 'client', 'ETA 请求已中断', Date.now()) }
              : previous,
          );
        }
      }
      return succeeded;
    },
    [buildQuery],
  );

  useEffect(() => {
    if (routeStopIdsKey === '') {
      void refreshAll(false);
      return;
    }
    void refreshAll(false);
  }, [routeStopIdsKey, refreshAll]);

  usePolling(() => refreshAll(true), { intervalMs: 30_000, enabled: routeStops.length > 0 });

  const openActions = (item: FavoriteItem): void => {
    setActiveId(item.id);
    setLabelDraft(item.label ?? '');
    setLabelSaved(false);
    setDrawerRefreshed(false);
    setMoveNotice(null);
  };
  const activeLabelUnchanged =
    activeItem !== null && labelDraft.trim() === (activeItem.label ?? '').trim();

  const submitLabel = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!activeItem || activeLabelUnchanged) return;
    updateLabel(activeItem.id, labelDraft);
    setLabelDraft(labelDraft.trim());
    setLabelSaved(true);
    if (labelSavedTimerRef.current !== null) window.clearTimeout(labelSavedTimerRef.current);
    labelSavedTimerRef.current = window.setTimeout(() => {
      labelSavedTimerRef.current = null;
      setLabelSaved(false);
    }, 1200);
  };

  const handleDrawerRefresh = async (): Promise<void> => {
    if (!activeRouteFavorite || drawerRefreshing) return;
    setDrawerRefreshing(true);
    setDrawerRefreshed(false);
    try {
      const ok = await refreshOne(activeRouteFavorite);
      if (ok) {
        setDrawerRefreshed(true);
        if (drawerRefreshedTimerRef.current !== null) {
          window.clearTimeout(drawerRefreshedTimerRef.current);
        }
        drawerRefreshedTimerRef.current = window.setTimeout(() => {
          drawerRefreshedTimerRef.current = null;
          setDrawerRefreshed(false);
        }, 1200);
      }
    } finally {
      setDrawerRefreshing(false);
    }
  };

  const handleRefreshAll = async (): Promise<void> => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    try {
      await refreshAll(true);
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRemoveWithUndo = (item: FavoriteItem): void => {
    const index = favorites.findIndex((entry) => entry.id === item.id);
    if (index < 0) return;
    removeFavorite(item.id);
    setActiveId(null);
    setRemovedToast({ item, index });
    if (removedToastTimerRef.current !== null) window.clearTimeout(removedToastTimerRef.current);
    removedToastTimerRef.current = window.setTimeout(() => {
      removedToastTimerRef.current = null;
      setRemovedToast(null);
    }, 4000);
  };

  const handleUndoRemove = (): void => {
    if (!removedToast) return;
    restoreFavorite(removedToast.item, removedToast.index);
    setRemovedToast(null);
    if (removedToastTimerRef.current !== null) {
      window.clearTimeout(removedToastTimerRef.current);
      removedToastTimerRef.current = null;
    }
  };
  const sameKind = useCallback(
    (kind: FavoriteItem['kind']): FavoriteItem[] => favorites.filter((item) => item.kind === kind),
    [favorites],
  );
  const canMove = useCallback(
    (item: FavoriteItem, direction: -1 | 1): boolean => {
      const list = sameKind(item.kind);
      const position = list.findIndex((entry) => entry.id === item.id);
      return position >= 0 && position + direction >= 0 && position + direction < list.length;
    },
    [sameKind],
  );
  const moveWithinKind = useCallback(
    (item: FavoriteItem, direction: -1 | 1): void => {
      const list = sameKind(item.kind);
      const position = list.findIndex((entry) => entry.id === item.id);
      const target = list[position + direction];
      if (!target) return;
      const from = favorites.findIndex((entry) => entry.id === item.id);
      const to = favorites.findIndex((entry) => entry.id === target.id);
      moveFavorite(from, to);
      setMoveNotice(
        translate(locale, direction < 0 ? 'favorites.moveUp' : 'favorites.moveDown'),
      );
      if (moveNoticeTimerRef.current !== null) window.clearTimeout(moveNoticeTimerRef.current);
      moveNoticeTimerRef.current = window.setTimeout(() => {
        moveNoticeTimerRef.current = null;
        setMoveNotice(null);
      }, 1200);
    },
    [favorites, locale, sameKind, moveFavorite],
  );

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(exportJson());
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.copyError') });
    }
  };
  const handleDownload = (): void => {
    const blob = new Blob([exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'hk-transit-favorites.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };
  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FAVORITES_IMPORT_BYTES) {
      setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importTooLarge') });
      event.target.value = '';
      return;
    }
    file
      .text()
      .then((text) => {
        setImportText(text);
        setBackupMessage(null);
      })
      .catch(() => setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importError') }));
    event.target.value = '';
  };
  const handleImport = (): void => {
    const result = importJson(importText);
    if (result.ok) {
      setBackupMessage({ tone: 'ok', text: translate(locale, 'favorites.importSuccess', { n: result.imported }) });
      setImportText('');
    } else {
      let errorKey: TranslationKey = 'favorites.importError';
      if (result.error === 'TOO_LARGE') errorKey = 'favorites.importTooLarge';
      else if (result.error === 'TOO_MANY_ITEMS') errorKey = 'favorites.importTooMany';
      setBackupMessage({ tone: 'error', text: translate(locale, errorKey) });
    }
  };

  const exportText = backupOpen ? exportJson() : '';
  const subtitle = `${translate(locale, 'favorites.count', { n: favorites.length })} · ${translate(locale, 'favorites.lastUpdated', { time: formatHkClockFromMs(lastUpdated) })}`;
  const activeEtaRaw = activeRouteFavorite ? etaMap[activeRouteFavorite.id] : undefined;
  const activeEtaResult =
    activeRouteFavorite && activeEtaRaw && activeEtaRaw !== 'loading'
      ? localizeMtrEtaResult(activeEtaRaw, activeRouteFavorite.operator, mtrLookup, locale)
      : null;
  const labelCopy = FAVORITE_DRAWER_LABEL_COPY[locale];

  return (
    <>
      <TopBar
        title={translate(locale, 'nav.favorites')}
        subtitle={subtitle}
        locale={locale}
        actions={
          <>
            <button
              type="button"
              aria-label={translate(locale, 'favorites.refreshAll')}
              title={translate(locale, 'favorites.refreshAll')}
              aria-busy={refreshingAll}
              onClick={() => void handleRefreshAll()}
              disabled={routeStops.length === 0 || refreshingAll}
              className={topBarIconButtonClass}
            >
              <RefreshIcon className={`h-[18px] w-[18px] ${refreshingAll ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              aria-label={translate(locale, 'favorites.backupTitle')}
              title={translate(locale, 'favorites.backup')}
              onClick={() => {
                setBackupOpen(true);
                setBackupMessage(null);
              }}
              className={topBarIconButtonClass}
            >
              <ArchiveIcon className="h-[18px] w-[18px]" />
            </button>
          </>
        }
      />
      <section aria-label={translate(locale, 'nav.favorites')} className="space-y-3 px-4 pt-2">
        {favorites.length === 0 ? (
          <EmptyState
            locale={locale}
            title={translate(locale, 'favorites.empty')}
            description={translate(locale, 'favorites.emptyHint')}
          >
            <a
              href="#/nearby"
              className="pressable inline-flex min-h-11 items-center rounded-full bg-[var(--color-text)] px-5 text-sm font-semibold text-[var(--color-bg)]"
            >
              {translate(locale, 'nav.nearby')}
            </a>
            <a
              href="#/search"
              className="pressable inline-flex min-h-11 items-center rounded-full bg-[var(--color-fill)] px-5 text-sm font-semibold text-[var(--color-text)]"
            >
              {translate(locale, 'nav.search')}
            </a>
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {routeStops.length > 0 ? (
              <ul className="card-flat overflow-hidden rounded-[24px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
                {routeStops.map((item) => (
                  <li key={item.id} className="inset-divider inset-divider-route">
                    <FavoriteRouteStopRow
                      item={item}
                      entry={etaMap[item.id]}
                      locale={locale}
                      onSelect={() => openActions(item)}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            {stopFavorites.length > 0 ? (
              <section aria-label={translate(locale, 'favorites.stopsSection')} className="space-y-3">
                <h2 className="px-1 text-[12.5px] font-semibold tracking-[0.005em] text-[var(--color-text-muted)]">
                  {translate(locale, 'favorites.stopsSection')}
                </h2>
                <ul className="space-y-3">
                  {stopFavorites.map((item) => (
                    <li
                      key={item.id}
                      className="card-flat flex items-center gap-1 overflow-hidden rounded-[24px] bg-[var(--color-surface)] pr-1 pl-4 [box-shadow:var(--color-card-shadow)]"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedStop(stopRefFromFavorite(item))}
                        className="pressable-row flex min-h-[64px] min-w-0 flex-1 items-center gap-2 py-2.5 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <ModeBadge mode={item.mode} locale={locale} />
                            {item.label ? (
                              <span className="truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
                                {item.label}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-stop-title mt-1 truncate text-[var(--color-text)]">
                            {pickLocalized(item.stopName, locale)}
                          </p>
                          <p className="text-caption-optical mt-0.5 truncate text-[var(--color-text-muted)]">
                            {showOperatorLabel(item.operator, item.mode)
                              ? `${translate(locale, OPERATOR_LABEL_KEYS[item.operator])} · `
                              : ''}
                            {translate(locale, 'favorites.stopEta')}
                          </p>
                        </div>
                        <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                      </button>
                      <button
                        type="button"
                        aria-label={translate(locale, 'favorites.moreActions')}
                        onClick={() => openActions(item)}
                        className="pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)]"
                      >
                        <MoreIcon className="h-5 w-5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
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

        <BottomSheet
          open={backupOpen}
          onClose={() => setBackupOpen(false)}
          title={translate(locale, 'favorites.backupTitle')}
          locale={locale}
        >
          <div className="space-y-3">
            <section className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
              <h3 className="text-[14px] font-bold text-[var(--color-text)]">
                {translate(locale, 'favorites.export')}
              </h3>
              <p className="mt-1 text-[12px] text-[var(--color-text-muted)]">
                {translate(locale, 'favorites.exportHint')}
              </p>
              <textarea
                readOnly
                rows={6}
                value={exportText}
                aria-label={translate(locale, 'favorites.export')}
                className="mt-2 w-full resize-none rounded-2xl border border-[var(--color-divider)] bg-[var(--color-bg)] p-3 font-mono text-xs text-[var(--color-text)]"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="pressable min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, copied ? 'common.copied' : 'common.copy')}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="pressable min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, 'common.download')}
                </button>
              </div>
            </section>
            <section className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
              <h3 className="text-[14px] font-bold text-[var(--color-text)]">
                {translate(locale, 'favorites.import')}
              </h3>
              <p className="mt-1 text-[12px] text-[var(--color-text-muted)]">
                {translate(locale, 'favorites.importHint')}
              </p>
              <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]">
                {translate(locale, 'favorites.chooseFile')}
                <input type="file" accept="application/json,.json" onChange={handleFileChange} className="sr-only" />
              </label>
              <textarea
                rows={5}
                value={importText}
                maxLength={MAX_FAVORITES_IMPORT_BYTES}
                onChange={(event) => setImportText(event.target.value)}
                placeholder={translate(locale, 'favorites.importPlaceholder')}
                aria-label={translate(locale, 'favorites.import')}
                className="mt-2 w-full resize-none rounded-2xl border border-[var(--color-divider)] bg-[var(--color-bg)] p-3 font-mono text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-muted)]"
              />
              <button
                type="button"
                onClick={handleImport}
                className="pressable mt-2 min-h-11 rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
              >
                {translate(locale, 'favorites.importButton')}
              </button>
              {backupMessage ? (
                <p
                  role={backupMessage.tone === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-sm ${backupMessage.tone === 'error' ? 'text-danger' : 'text-[var(--color-accent-teal)]'}`}
                >
                  {backupMessage.text}
                </p>
              ) : null}
            </section>
          </div>
        </BottomSheet>

        <BottomSheet
          open={activeItem !== null}
          onClose={() => setActiveId(null)}
          title={translate(locale, 'favorites.manageTitle')}
          locale={locale}
          header={
            activeItem
              ? (titleId, closeButton) => (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {activeItem.kind === 'route_stop' ? (
                        <RouteBadge operator={activeItem.operator} mode={activeItem.mode} routeNumber={activeItem.routeNumber} />
                      ) : (
                        <ModeBadge mode={activeItem.mode} locale={locale} />
                      )}
                      <div className="min-w-0 flex-1">
                        <h2
                          id={titleId}
                          className="min-w-0 truncate text-[17px] leading-tight font-bold tracking-[-0.015em] text-[var(--color-text)]"
                        >
                          {activeItem.kind === 'route_stop'
                            ? `${translate(locale, 'eta.towards')} ${pickLocalized(activeItem.dest, locale)}`
                            : pickLocalized(activeItem.stopName, locale)}
                        </h2>
                        <p className="mt-0.5 truncate text-[12.5px] leading-tight font-medium text-[var(--color-text-muted)]">
                          {activeItem.kind === 'route_stop'
                            ? pickLocalized(activeItem.stopName, locale)
                            : `${showOperatorLabel(activeItem.operator, activeItem.mode) ? `${translate(locale, OPERATOR_LABEL_KEYS[activeItem.operator])} · ` : ''}${translate(locale, 'favorites.stopEta')}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {activeRouteFavorite ? (
                        <button
                          type="button"
                          aria-label={translate(locale, 'common.refresh')}
                          title={translate(locale, 'common.refresh')}
                          aria-busy={drawerRefreshing}
                          disabled={drawerRefreshing}
                          onClick={() => void handleDrawerRefresh()}
                          className="tap-44 pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-fill)] text-[var(--color-text)] disabled:opacity-50"
                        >
                          {drawerRefreshed ? (
                            <span aria-hidden="true" className="text-[13px] font-bold text-[var(--color-accent-teal)]">✓</span>
                          ) : (
                            <RefreshIcon className={`h-4 w-4 ${drawerRefreshing ? 'animate-spin' : ''}`} />
                          )}
                        </button>
                      ) : null}
                      {closeButton}
                    </div>
                  </div>
                )
              : undefined
          }
        >
          {activeItem ? (
            <div className="space-y-3">
              {activeItem.kind === 'route_stop' ? (
                <FavoriteDrawerEtaCard
                  result={activeEtaResult}
                  locale={locale}
                  onRetry={() => {
                    void handleDrawerRefresh();
                  }}
                />
              ) : null}
              <form onSubmit={submitLabel} className="rounded-[18px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="favorite-label-input" className="block text-[11px] leading-none font-medium text-[var(--color-text-muted)]">
                      {labelCopy.label}
                    </label>
                    <input
                      id="favorite-label-input"
                      type="text"
                      value={labelDraft}
                      maxLength={MAX_FAVORITE_LABEL_LENGTH}
                      onChange={(event) => {
                        setLabelDraft(event.target.value);
                        setLabelSaved(false);
                      }}
                      placeholder={labelCopy.placeholder}
                      className="mt-1.5 h-7 w-full min-w-0 appearance-none border-0 bg-transparent p-0 text-[15px] leading-none font-medium text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus-visible:rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={activeLabelUnchanged || labelSaved}
                    className={`tap-44 pressable h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold ${
                      labelSaved
                        ? 'bg-[var(--color-accent-teal)] text-white'
                        : 'bg-[var(--color-segment-active)] text-[var(--color-surface)] disabled:cursor-not-allowed disabled:opacity-40'
                    }`}
                    aria-live="polite"
                  >
                    {labelSaved ? `✓ ${translate(locale, 'favorites.saved')}` : translate(locale, 'common.save')}
                  </button>
                </div>
              </form>
              <button
                type="button"
                onClick={() => {
                  if (activeItem.kind === 'stop') {
                    setSelectedStop(stopRefFromFavorite(activeItem));
                  } else {
                    setSelectedRoute({
                      id: activeItem.routeId,
                      operator: activeItem.operator,
                      routeNumber: activeItem.routeNumber,
                      highlightedStopId: activeItem.stopId,
                    });
                  }
                  setActiveId(null);
                }}
                className="pressable h-12 w-full rounded-full bg-[var(--color-segment-active)] text-[15px] font-semibold text-[var(--color-surface)]"
              >
                {translate(locale, activeItem.kind === 'stop' ? 'favorites.openStopEta' : 'route.viewStops')} ›
              </button>
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => moveWithinKind(activeItem, -1)}
                  disabled={!canMove(activeItem, -1)}
                  className="pressable inline-flex h-11 min-w-0 items-center justify-center rounded-full bg-[var(--color-fill)] px-2 text-[13px] font-semibold whitespace-nowrap text-[var(--color-text)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-35"
                >
                  ↑ {translate(locale, 'favorites.moveUp')}
                </button>
                <button
                  type="button"
                  onClick={() => moveWithinKind(activeItem, 1)}
                  disabled={!canMove(activeItem, 1)}
                  className="pressable inline-flex h-11 min-w-0 items-center justify-center rounded-full bg-[var(--color-fill)] px-2 text-[13px] font-semibold whitespace-nowrap text-[var(--color-text)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-35"
                >
                  ↓ {translate(locale, 'favorites.moveDown')}
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveWithUndo(activeItem)}
                  className="pressable inline-flex h-11 min-w-0 items-center justify-center rounded-full bg-[#FEECEC] px-2 text-[13px] font-semibold whitespace-nowrap text-[#D02A1F] dark:bg-[#2E1517] dark:text-[#FF6B6B]"
                >
                  {translate(locale, 'favorites.remove')}
                </button>
              </div>
              <p
                role="status"
                aria-live="polite"
                className="min-h-4 text-center text-[12px] font-medium text-[var(--color-text-muted)]"
              >
                {moveNotice ? translate(locale, 'favorites.orderUpdated') : ''}
              </p>
            </div>
          ) : null}
        </BottomSheet>

        {removedToast ? (
          <div
            role="status"
            aria-live="polite"
            className="toast-in fixed bottom-[calc(86px+env(safe-area-inset-bottom))] left-1/2 z-[70] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-full bg-[var(--color-text)] py-1 pr-1 pl-4 text-[13px] font-semibold whitespace-nowrap text-[var(--color-bg)] shadow-[0_8px_28px_rgba(0,0,0,0.22)]"
          >
            <span className="truncate">{translate(locale, 'favorites.removed')}</span>
            <button
              type="button"
              onClick={handleUndoRemove}
              className="pressable min-h-11 shrink-0 rounded-full bg-[var(--color-bg)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
            >
              {translate(locale, 'common.undo')}
            </button>
          </div>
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
    </>
  );
}
