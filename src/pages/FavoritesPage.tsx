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
import { ModeBadge } from '../components/ModeBadge';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { EmptyState } from '../components/StatusViews';
import { RefreshIcon } from '../components/icons';
import { loadOperatorRoutes } from '../data/loader';
import { loadMtrStopLookup } from '../data/mtrStops';
import {
  favoriteToEtaQuery,
  stopRefFromFavorite,
  type StopRef,
} from '../data/query';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import { useLocaleStore } from '../stores/localeStore';
import type {
  EtaFetchResult,
  FavoriteRouteStop,
  Locale,
  OperatorCode,
} from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import { showOperatorLabel } from '../utils/operatorLabel';
import { formatHkClockFromMs, pickLocalized } from '../utils/timeFormat';

type EtaEntry = EtaFetchResult | 'loading';

interface BackupMessage {
  tone: 'ok' | 'error';
  text: string;
}

function compactResult(result: EtaFetchResult, max = 3): EtaFetchResult {
  if (result.items.length <= max) return result;
  return { ...result, items: result.items.slice(0, max) };
}

function isFailureStatus(status: EtaFetchResult['status']): boolean {
  return status === 'error' || status === 'timeout' || status === 'cors_blocked';
}

interface RouteStopEtaProps {
  entry: EtaEntry | undefined;
  operator: OperatorCode;
  mtrLookup: MtrStopLookup | null;
  locale: Locale;
  onRetry: () => void;
}

function RouteStopEta({ entry, operator, mtrLookup, locale, onRetry }: RouteStopEtaProps) {
  if (entry === undefined || entry === 'loading') {
    return (
      <div role="status" aria-label={translate(locale, 'status.loading')} className="py-2">
        <div className="h-4 w-24 animate-pulse rounded bg-surface-muted" />
      </div>
    );
  }
  return (
    <EtaDisplay
      result={compactResult(localizeMtrEtaResult(entry, operator, mtrLookup, locale))}
      locale={locale}
      onRetry={onRetry}
    />
  );
}

interface CardActionsProps {
  locale: Locale;
  index: number;
  total: number;
  onEdit: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

function CardActions({
  locale,
  index,
  total,
  onEdit,
  onMoveUp,
  onMoveDown,
  onRemove,
}: CardActionsProps) {
  const buttonClass =
    'inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink hover:border-muted disabled:opacity-40';
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
      <button type="button" onClick={onEdit} className={buttonClass}>
        {translate(locale, 'favorites.editLabel')}
      </button>
      <button type="button" onClick={onMoveUp} disabled={index === 0} className={buttonClass}>
        {translate(locale, 'favorites.moveUp')}
      </button>
      <button
        type="button"
        onClick={onMoveDown}
        disabled={index >= total - 1}
        className={buttonClass}
      >
        {translate(locale, 'favorites.moveDown')}
      </button>
      <button
        type="button"
        onClick={onRemove}
        className={`${buttonClass} border-danger/40 text-danger`}
      >
        {translate(locale, 'favorites.remove')}
      </button>
    </div>
  );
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [backupMessage, setBackupMessage] = useState<BackupMessage | null>(null);
  const [copied, setCopied] = useState(false);

  const requestRef = useRef(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  const routeStops = useMemo(
    () => favorites.filter((item): item is FavoriteRouteStop => item.kind === 'route_stop'),
    [favorites],
  );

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
    if (favorite.operator !== 'GMB') return favoriteToEtaQuery(favorite);
    try {
      const routes = await loadOperatorRoutes('GMB');
      return favoriteToEtaQuery(favorite, routes);
    } catch {
      return null;
    }
  }, []);

  const refreshAll = useCallback(
    async (bypassCache: boolean): Promise<void> => {
      if (routeStops.length === 0) return;
      const requestId = ++requestRef.current;
      setEtaMap((previous) => {
        const next = { ...previous };
        for (const item of routeStops) {
          const current = next[item.id];
          if (current === undefined || current === 'loading') next[item.id] = 'loading';
        }
        return next;
      });

      let newest = 0;
      await Promise.all(
        routeStops.map(async (favorite) => {
          const query = await buildQuery(favorite);
          const result = query
            ? await fetchEta(query, { bypassCache })
            : createErrorResult('error', 'client', '', Date.now());
          if (!aliveRef.current || requestRef.current !== requestId) return;
          if (!isFailureStatus(result.status)) newest = Math.max(newest, result.fetchedAt);
          setEtaMap((previous) => ({ ...previous, [favorite.id]: result }));
        }),
      );
      if (!aliveRef.current || requestRef.current !== requestId) return;
      if (newest > 0) setLastUpdated(newest);
    },
    [routeStops, buildQuery],
  );

  const refreshOne = useCallback(
    async (favorite: FavoriteRouteStop): Promise<void> => {
      const requestId = requestRef.current;
      setEtaMap((previous) => ({ ...previous, [favorite.id]: 'loading' }));
      const query = await buildQuery(favorite);
      const result = query
        ? await fetchEta(query, { bypassCache: true })
        : createErrorResult('error', 'client', '', Date.now());
      if (!aliveRef.current || requestRef.current !== requestId) return;
      setEtaMap((previous) => ({ ...previous, [favorite.id]: result }));
      if (!isFailureStatus(result.status)) setLastUpdated(result.fetchedAt);
    },
    [buildQuery],
  );

  useEffect(() => {
    void refreshAll(false);
  }, [refreshAll]);

  usePolling(() => refreshAll(true), {
    intervalMs: 30_000,
    enabled: routeStops.length > 0,
  });

  const startEditing = (id: string, currentLabel: string | undefined): void => {
    setEditingId(id);
    setLabelDraft(currentLabel ?? '');
  };

  const submitLabel = (event: FormEvent<HTMLFormElement>, id: string): void => {
    event.preventDefault();
    updateLabel(id, labelDraft);
    setEditingId(null);
  };

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(exportJson());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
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
      setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importError') });
    }
  };

  const exportText = backupOpen ? exportJson() : '';

  const renderLabelEditor = (id: string) => (
    <form onSubmit={(event) => submitLabel(event, id)} className="mt-3 flex items-center gap-2">
      <input
        type="text"
        autoFocus
        value={labelDraft}
        maxLength={24}
        onChange={(event) => setLabelDraft(event.target.value)}
        placeholder={translate(locale, 'favorites.labelPlaceholder')}
        aria-label={translate(locale, 'favorites.editLabel')}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-sm text-ink focus:border-accent focus:outline-none"
      />
      <button
        type="submit"
        className="min-h-11 shrink-0 rounded-full bg-ink px-3 text-xs font-medium text-surface"
      >
        {translate(locale, 'common.save')}
      </button>
      <button
        type="button"
        onClick={() => setEditingId(null)}
        className="min-h-11 shrink-0 rounded-full border border-line px-3 text-xs font-medium text-ink"
      >
        {translate(locale, 'common.cancel')}
      </button>
    </form>
  );

  return (
    <section aria-label={translate(locale, 'nav.favorites')} className="space-y-3">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
        <div className="min-w-0 text-xs tabular-nums text-muted">
          {translate(locale, 'favorites.lastUpdated', {
            time: formatHkClockFromMs(lastUpdated),
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void refreshAll(true)}
            disabled={routeStops.length === 0}
            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink hover:border-muted disabled:opacity-40"
          >
            <RefreshIcon className="h-4 w-4" />
            {translate(locale, 'favorites.refreshAll')}
          </button>
          <button
            type="button"
            onClick={() => {
              setBackupOpen(true);
              setBackupMessage(null);
            }}
            className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink hover:border-muted"
          >
            {translate(locale, 'favorites.backup')}
          </button>
        </div>
      </div>

      {favorites.length === 0 ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'favorites.empty')}
          description={translate(locale, 'favorites.emptyHint')}
        >
          <a
            href="#/nearby"
            className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-medium text-surface"
          >
            {translate(locale, 'nav.nearby')}
          </a>
          <a
            href="#/search"
            className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-5 text-sm font-medium text-ink"
          >
            {translate(locale, 'nav.search')}
          </a>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {favorites.map((item, index) =>
            item.kind === 'route_stop' ? (
              <li key={item.id} className="rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-start gap-3">
                  <span className="shrink-0 rounded-md bg-surface-muted px-2 py-0.5 text-base font-bold tabular-nums text-ink">
                    {item.routeNumber}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.label ? (
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                          {item.label}
                        </span>
                      ) : null}
                      <ModeBadge mode={item.mode} locale={locale} />
                      {showOperatorLabel(item.operator, item.mode) ? (
                        <span className="text-xs text-muted">
                          {translate(locale, OPERATOR_LABEL_KEYS[item.operator])}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 break-words text-sm font-medium text-ink">
                      → {pickLocalized(item.dest, locale)}
                    </p>
                    <p className="mt-0.5 break-words text-xs text-muted">
                      {pickLocalized(item.stopName, locale)}
                    </p>
                  </div>
                </div>

                <div className="mt-2">
                  <RouteStopEta
                    entry={etaMap[item.id]}
                    operator={item.operator}
                    mtrLookup={mtrLookup}
                    locale={locale}
                    onRetry={() => void refreshOne(item)}
                  />
                </div>

                {editingId === item.id ? renderLabelEditor(item.id) : null}
                <CardActions
                  locale={locale}
                  index={index}
                  total={favorites.length}
                  onEdit={() => startEditing(item.id, item.label)}
                  onMoveUp={() => moveFavorite(index, index - 1)}
                  onMoveDown={() => moveFavorite(index, index + 1)}
                  onRemove={() => removeFavorite(item.id)}
                />
              </li>
            ) : (
              <li key={item.id} className="rounded-2xl border border-line bg-surface p-4">
                <button
                  type="button"
                  onClick={() => setSelectedStop(stopRefFromFavorite(item))}
                  className="flex min-h-14 w-full items-center gap-3 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.label ? (
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                          {item.label}
                        </span>
                      ) : null}
                      <span className="break-words text-base font-semibold text-ink">
                        {pickLocalized(item.stopName, locale)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <ModeBadge mode={item.mode} locale={locale} />
                      {showOperatorLabel(item.operator, item.mode) ? (
                        <>
                          <span>{translate(locale, OPERATOR_LABEL_KEYS[item.operator])}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : null}
                      <span>{translate(locale, 'favorites.stopEta')}</span>
                    </div>
                  </div>
                  <span aria-hidden="true" className="shrink-0 text-lg text-muted">
                    ›
                  </span>
                </button>

                {editingId === item.id ? renderLabelEditor(item.id) : null}
                <CardActions
                  locale={locale}
                  index={index}
                  total={favorites.length}
                  onEdit={() => startEditing(item.id, item.label)}
                  onMoveUp={() => moveFavorite(index, index - 1)}
                  onMoveDown={() => moveFavorite(index, index + 1)}
                  onRemove={() => removeFavorite(item.id)}
                />
              </li>
            ),
          )}
        </ul>
      )}

      {selectedStop ? (
        <StopDetailSheet
          key={selectedStop.id}
          stop={selectedStop}
          locale={locale}
          onClose={() => setSelectedStop(null)}
        />
      ) : null}

      <BottomSheet
        open={backupOpen}
        onClose={() => setBackupOpen(false)}
        title={translate(locale, 'favorites.backupTitle')}
        locale={locale}
      >
        <div className="space-y-6">
          <section>
            <h3 className="text-sm font-semibold text-ink">
              {translate(locale, 'favorites.export')}
            </h3>
            <p className="mt-1 text-xs text-muted">
              {translate(locale, 'favorites.exportHint')}
            </p>
            <textarea
              readOnly
              rows={6}
              value={exportText}
              aria-label={translate(locale, 'favorites.export')}
              className="mt-2 w-full resize-none rounded-xl border border-line bg-bg p-3 font-mono text-xs text-ink"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="min-h-11 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:border-muted"
              >
                {translate(locale, copied ? 'common.copied' : 'common.copy')}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-11 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:border-muted"
              >
                {translate(locale, 'common.download')}
              </button>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-ink">
              {translate(locale, 'favorites.import')}
            </h3>
            <p className="mt-1 text-xs text-muted">
              {translate(locale, 'favorites.importHint')}
            </p>
            <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:border-muted">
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
              onChange={(event) => setImportText(event.target.value)}
              placeholder={translate(locale, 'favorites.importPlaceholder')}
              aria-label={translate(locale, 'favorites.import')}
              className="mt-2 w-full resize-none rounded-xl border border-line bg-bg p-3 font-mono text-xs text-ink placeholder:text-muted"
            />
            <button
              type="button"
              onClick={handleImport}
              className="mt-2 min-h-11 rounded-full bg-ink px-5 text-sm font-medium text-surface"
            >
              {translate(locale, 'favorites.importButton')}
            </button>
            {backupMessage ? (
              <p
                role={backupMessage.tone === 'error' ? 'alert' : 'status'}
                className={`mt-2 text-sm ${
                  backupMessage.tone === 'error' ? 'text-danger' : 'text-accent'
                }`}
              >
                {backupMessage.text}
              </p>
            ) : null}
          </section>
        </div>
      </BottomSheet>
    </section>
  );
}
