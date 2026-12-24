import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta, type EtaQuery } from '../adapters/registry';
import { BottomSheet } from '../components/BottomSheet';
import { EtaDisplay } from '../components/EtaDisplay';
import { ArchiveIcon, ChevronRightIcon, MoreIcon, RefreshIcon } from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { RouteBadge } from '../components/RouteBadge';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { EmptyState } from '../components/StatusViews';
import { TransitArrivalRow, type ArrivalEtaEntry } from '../components/TransitArrivalRow';
import { loadOperatorRoutes } from '../data/loader';
import { loadMtrStopLookup } from '../data/mtrStops';
import {
  favoriteToEtaQuery,
  stopRefFromFavorite,
  type StopRef,
} from '../data/query';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate, type TranslationKey } from '../i18n';
import {
  MAX_FAVORITES_IMPORT_BYTES,
  MAX_FAVORITE_LABEL_LENGTH,
  useFavoritesStore,
} from '../stores/favoritesStore';
import { useLocaleStore } from '../stores/localeStore';
import type {
  FavoriteItem,
  FavoriteRouteStop,
  FavoriteStop,
} from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { formatHkClockFromMs, pickLocalized } from '../utils/timeFormat';

type EtaEntry = ArrivalEtaEntry;

interface BackupMessage {
  tone: 'ok' | 'error';
  text: string;
}

function isFailure(result: { status: string }): boolean {
  return result.status === 'error' || result.status === 'timeout' || result.status === 'cors_blocked';
}

export function FavoritesPage() {
  const locale = useLocaleStore((state) => state.locale);
  const favorites = useFavoritesStore((state) => state.favorites);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);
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

  const requestRef = useRef(0);
  const aliveRef = useRef(true);
  const oneSeqRef = useRef<Map<string, number>>(new Map());
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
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

  // 仅以「排序后的 route_stop 稳定 ID 签名」驱动自动全量刷新：
  // 改备注 / 移动顺序 / 增删站点收藏不会改变签名，不触发全量 ETA 刷新。
  const routeStopIdsKey = useMemo(
    () =>
      routeStops
        .map((item) => item.id)
        .sort()
        .join('|'),
    [routeStops],
  );

  // 收藏列表变化时清理已删除 route_stop 的旧 ETA，避免已删条目继续占内存或被渲染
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

  const activeRouteFavorite =
    activeItem && activeItem.kind === 'route_stop' ? activeItem : null;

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
      // GMB 需站序推导 stopSeq；MTR 支线需终点码 destCodes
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
            const message =
              error instanceof Error && error.message ? error.message : 'ETA 请求异常';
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
    async (favorite: FavoriteRouteStop): Promise<void> => {
      const requestId = requestRef.current;
      const token = (oneSeqRef.current.get(favorite.id) ?? 0) + 1;
      oneSeqRef.current.set(favorite.id, token);
      const isCurrent = (): boolean =>
        aliveRef.current &&
        requestRef.current === requestId &&
        oneSeqRef.current.get(favorite.id) === token;

      setEtaMap((previous) => ({ ...previous, [favorite.id]: 'loading' }));
      try {
        const query = await buildQuery(favorite);
        const result = query
          ? await fetchEta(query, { bypassCache: true })
          : createErrorResult('error', 'client', '', Date.now());
        if (!isCurrent()) return;
        setEtaMap((previous) => ({ ...previous, [favorite.id]: result }));
        if (!isFailure(result)) setLastUpdated(result.fetchedAt);
      } catch (error) {
        if (!isCurrent()) return;
        const message =
          error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        setEtaMap((previous) => ({
          ...previous,
          [favorite.id]: createErrorResult('error', 'client', message, Date.now()),
        }));
      } finally {
        if (isCurrent()) {
          setEtaMap((previous) =>
            previous[favorite.id] === 'loading'
              ? {
                  ...previous,
                  [favorite.id]: createErrorResult('error', 'client', 'ETA 请求已中断', Date.now()),
                }
              : previous,
          );
        }
      }
    },
    [buildQuery],
  );

  useEffect(() => {
    if (routeStopIdsKey === '') {
      // 列表清空时也调用 refreshAll，确保 requestRef 自增并作废在途旧请求
      void refreshAll(false);
      return;
    }
    void refreshAll(false);
  }, [routeStopIdsKey, refreshAll]);

  usePolling(() => refreshAll(true), {
    intervalMs: 30_000,
    enabled: routeStops.length > 0,
  });

  const openActions = (item: FavoriteItem): void => {
    setActiveId(item.id);
    setLabelDraft(item.label ?? '');
  };

  const submitLabel = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!activeItem) return;
    updateLabel(activeItem.id, labelDraft);
    setActiveId(null);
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
    },
    [favorites, sameKind, moveFavorite],
  );

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(exportJson());
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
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
      .catch(() => {
        setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importError') });
      });
    event.target.value = '';
  };

  const handleImport = (): void => {
    const result = importJson(importText);
    if (result.ok) {
      setBackupMessage({
        tone: 'ok',
        text: translate(locale, 'favorites.importSuccess', { n: result.imported }),
      });
      setImportText('');
    } else {
      let errorKey: TranslationKey = 'favorites.importError';
      if (result.error === 'TOO_LARGE') errorKey = 'favorites.importTooLarge';
      else if (result.error === 'TOO_MANY_ITEMS') errorKey = 'favorites.importTooMany';
      setBackupMessage({ tone: 'error', text: translate(locale, errorKey) });
    }
  };

  const exportText = backupOpen ? exportJson() : '';

  return (
    <section aria-label={translate(locale, 'nav.favorites')} className="space-y-3">
      <header className="flex items-center justify-between gap-2 px-1 pt-1">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-medium text-[var(--color-text-muted)]">
            <span className="tabular-nums">
              {translate(locale, 'favorites.count', { n: favorites.length })}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {translate(locale, 'favorites.lastUpdated', {
                time: formatHkClockFromMs(lastUpdated),
              })}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={translate(locale, 'favorites.refreshAll')}
            title={translate(locale, 'favorites.refreshAll')}
            onClick={() => void refreshAll(true)}
            disabled={routeStops.length === 0}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] text-[var(--color-text)] disabled:opacity-40"
          >
            <RefreshIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            aria-label={translate(locale, 'favorites.backupTitle')}
            title={translate(locale, 'favorites.backup')}
            onClick={() => {
              setBackupOpen(true);
              setBackupMessage(null);
            }}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] text-[var(--color-text)]"
          >
            <ArchiveIcon className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      {favorites.length === 0 ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'favorites.empty')}
          description={translate(locale, 'favorites.emptyHint')}
        >
          <a
            href="#/nearby"
            className="inline-flex min-h-11 items-center rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
          >
            {translate(locale, 'nav.nearby')}
          </a>
          <a
            href="#/search"
            className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-5 text-sm font-semibold text-[var(--color-text)]"
          >
            {translate(locale, 'nav.search')}
          </a>
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {routeStops.length > 0 ? (
            <ul className="divide-y divide-[var(--color-divider)] overflow-hidden rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]">
              {routeStops.map((item) => (
                <li key={item.id}>
                  <TransitArrivalRow
                    operator={item.operator}
                    mode={item.mode}
                    routeNumber={item.routeNumber}
                    dest={item.dest}
                    stopName={item.stopName}
                    label={item.label}
                    entry={etaMap[item.id]}
                    locale={locale}
                    onSelect={() => openActions(item)}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {stopFavorites.length > 0 ? (
            <section aria-label={translate(locale, 'favorites.stopsSection')} className="space-y-2">
              <h2 className="px-1 text-[12px] font-semibold text-[var(--color-text-muted)]">
                {translate(locale, 'favorites.stopsSection')}
              </h2>
              <ul className="space-y-2.5">
                {stopFavorites.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-1 overflow-hidden rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] pr-1 pl-4 shadow-[0_1px_3px_rgba(17,24,39,0.04)]"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedStop(stopRefFromFavorite(item))}
                      className="flex min-h-[64px] min-w-0 flex-1 items-center gap-2 py-2.5 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <ModeBadge mode={item.mode} locale={locale} />
                          {item.label ? (
                            <span className="truncate rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10.5px] leading-none font-semibold text-[var(--color-accent-teal)]">
                              {item.label}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 truncate text-[17px] leading-tight font-bold text-[var(--color-text)]">
                          {pickLocalized(item.stopName, locale)}
                        </p>
                        <p className="mt-0.5 truncate text-[12px] font-medium text-[var(--color-text-muted)]">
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
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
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
                className="min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
              >
                {translate(locale, copied ? 'common.copied' : 'common.copy')}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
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
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleFileChange}
                className="sr-only"
              />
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
              className="mt-2 min-h-11 rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
            >
              {translate(locale, 'favorites.importButton')}
            </button>
            {backupMessage ? (
              <p
                role={backupMessage.tone === 'error' ? 'alert' : 'status'}
                className={`mt-2 text-sm ${
                  backupMessage.tone === 'error' ? 'text-danger' : 'text-[var(--color-accent-teal)]'
                }`}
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
      >
        {activeItem ? (
          <div className="space-y-3">
            {activeItem.kind === 'route_stop' ? (
              <section className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <RouteBadge
                      operator={activeItem.operator}
                      mode={activeItem.mode}
                      routeNumber={activeItem.routeNumber}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[20px] leading-tight font-bold text-[var(--color-text)]">
                        {translate(locale, 'eta.towards')} {pickLocalized(activeItem.dest, locale)}
                      </p>
                      <p className="mt-0.5 truncate text-[13px] text-[var(--color-text-muted)]">
                        {pickLocalized(activeItem.stopName, locale)} ·{' '}
                        {translate(locale, 'eta.realtimeTitle')}
                      </p>
                    </div>
                  </div>
                  {activeRouteFavorite ? (
                    <button
                      type="button"
                      aria-label={translate(locale, 'common.refresh')}
                      title={translate(locale, 'common.refresh')}
                      onClick={() => void refreshOne(activeRouteFavorite)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[var(--color-surface)] text-[var(--color-text)] dark:border-white/10"
                    >
                      <RefreshIcon className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
                <div className="mt-3">
                  {etaMap[activeItem.id] === undefined || etaMap[activeItem.id] === 'loading' ? (
                    <div
                      role="status"
                      aria-label={translate(locale, 'status.loading')}
                      className="py-2"
                    >
                      <div className="h-4 w-24 animate-pulse rounded bg-[var(--color-divider)]" />
                    </div>
                  ) : activeRouteFavorite ? (
                    <EtaDisplay
                      result={localizeMtrEtaResult(
                        etaMap[activeRouteFavorite.id] as Exclude<EtaEntry, 'loading'>,
                        activeRouteFavorite.operator,
                        mtrLookup,
                        locale,
                      )}
                      locale={locale}
                      showHeader={false}
                      onRetry={() => void refreshOne(activeRouteFavorite)}
                      pollIntervalSec={30}
                    />
                  ) : null}
                </div>
              </section>
            ) : (
              <section className="flex items-center gap-2.5 rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
                <ModeBadge mode={activeItem.mode} locale={locale} />
                <p className="min-w-0 flex-1 truncate text-[17px] font-bold text-[var(--color-text)]">
                  {pickLocalized(activeItem.stopName, locale)}
                </p>
              </section>
            )}

            <form
              onSubmit={submitLabel}
              className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4"
            >
              <label
                htmlFor="favorite-label-input"
                className="text-[12px] font-semibold text-[var(--color-text-muted)]"
              >
                {translate(locale, 'favorites.editLabel')}
              </label>
              <div className="mt-2 flex items-center gap-2">
                <input
                  id="favorite-label-input"
                  type="text"
                  value={labelDraft}
                  maxLength={MAX_FAVORITE_LABEL_LENGTH}
                  onChange={(event) => setLabelDraft(event.target.value)}
                  placeholder={translate(locale, 'favorites.labelPlaceholder')}
                  className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--color-divider)] bg-[var(--color-bg)] px-4 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-eta-primary)] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-11 shrink-0 rounded-full bg-[var(--color-segment-active)] px-4 text-sm font-semibold text-[var(--color-surface)]"
                >
                  {translate(locale, 'common.save')}
                </button>
              </div>
            </form>


            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => moveWithinKind(activeItem, -1)}
                disabled={!canMove(activeItem, -1)}
                className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)] disabled:opacity-40"
              >
                {translate(locale, 'favorites.moveUp')}
              </button>
              <button
                type="button"
                onClick={() => moveWithinKind(activeItem, 1)}
                disabled={!canMove(activeItem, 1)}
                className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)] disabled:opacity-40"
              >
                {translate(locale, 'favorites.moveDown')}
              </button>
              {activeItem.kind === 'stop' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStop(stopRefFromFavorite(activeItem));
                    setActiveId(null);
                  }}
                  className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, 'favorites.openStopEta')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRoute({
                      id: activeItem.routeId,
                      operator: activeItem.operator,
                      routeNumber: activeItem.routeNumber,
                      highlightedStopId: activeItem.stopId,
                    });
                    setActiveId(null);
                  }}
                  className="inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, 'route.viewStops')}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  removeFavorite(activeItem.id);
                  setActiveId(null);
                }}
                className="inline-flex min-h-11 items-center rounded-full border border-danger/40 bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-danger"
              >
                {translate(locale, 'favorites.remove')}
              </button>
            </div>
          </div>
        ) : null}
      </BottomSheet>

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
