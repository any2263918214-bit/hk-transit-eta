import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CloseIcon, SearchIcon } from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { ModeFilterPills } from '../components/ModeFilterPills';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { EmptyState, ErrorState, LoadingSkeleton } from '../components/StatusViews';
import { loadManifest, loadSearchIndex, type SearchIndex } from '../data/loader';
import { searchTransitIndex, stopRefFromSearchStop, type StopRef } from '../data/query';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import { useSearchHistoryStore } from '../stores/searchHistoryStore';
import {
  OPERATOR_CODES,
  type StaticIndexManifest,
} from '../types/transit';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';

const RESULT_LIMIT_STEP = 30;

export function SearchPage() {
  const locale = useLocaleStore((state) => state.locale);
  const searchMode = useFilterStore((state) => state.searchMode);
  const setSearchMode = useFilterStore((state) => state.setSearchMode);
  const queries = useSearchHistoryStore((state) => state.queries);
  const addQuery = useSearchHistoryStore((state) => state.addQuery);
  const removeQuery = useSearchHistoryStore((state) => state.removeQuery);
  const clearHistory = useSearchHistoryStore((state) => state.clearHistory);

  const [index, setIndex] = useState<SearchIndex | null>(null);
  const [manifest, setManifest] = useState<StaticIndexManifest | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [reloadToken, setReloadToken] = useState(0);

  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  const [limit, setLimit] = useState(RESULT_LIMIT_STEP);
  const [selectedRoute, setSelectedRoute] = useState<RouteDetailTarget | null>(null);
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    Promise.all([loadManifest(), loadSearchIndex()])
      .then(([nextManifest, nextIndex]) => {
        if (cancelled) return;
        setManifest(nextManifest);
        setIndex(nextIndex);
        setLoadState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(input), 150);
    return () => window.clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    setLimit(RESULT_LIMIT_STEP);
  }, [debounced, searchMode]);

  const result = useMemo(() => {
    if (!index || !debounced.trim()) return null;
    return searchTransitIndex(index, debounced, searchMode, limit);
  }, [index, debounced, searchMode, limit]);

  const skippedOperators = useMemo(() => {
    if (!manifest) return [];
    return OPERATOR_CODES.filter((code) => manifest.operators[code]?.status === 'skipped');
  }, [manifest]);

  const applyQuery = (value: string): void => {
    setInput(value);
    setDebounced(value);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    addQuery(trimmed);
    setDebounced(trimmed);
  };

  const clearInput = (): void => {
    setInput('');
    setDebounced('');
  };

  const hasMoreResults = result
    ? result.totalMatches > result.routes.length + result.stops.length
    : false;

  return (
    <section aria-label={translate(locale, 'nav.search')} className="space-y-3">
      <form role="search" onSubmit={handleSubmit} className="relative">
        <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={translate(locale, 'search.placeholder')}
          aria-label={translate(locale, 'search.placeholder')}
          className="min-h-12 w-full rounded-2xl border border-line bg-surface pl-11 pr-11 text-base text-ink placeholder:text-muted focus:border-accent focus:outline-none"
        />
        {input ? (
          <button
            type="button"
            aria-label={translate(locale, 'search.clearInput')}
            onClick={clearInput}
            className="absolute right-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-ink"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        ) : null}
      </form>

      <ModeFilterPills value={searchMode} onChange={setSearchMode} locale={locale} />

      {loadState === 'loading' ? (
        <LoadingSkeleton locale={locale} rows={3} />
      ) : loadState === 'error' ? (
        <ErrorState locale={locale} onRetry={() => setReloadToken((value) => value + 1)} />
      ) : result ? (
        result.totalMatches === 0 ? (
          <EmptyState
            locale={locale}
            title={translate(locale, 'search.noResults')}
            description={translate(locale, 'status.emptyDescription')}
          />
        ) : (
          <div className="space-y-5">
            {result.routes.length > 0 ? (
              <section>
                <h2 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                  {translate(locale, 'search.routes')}
                  <span className="text-xs tabular-nums text-muted">
                    {result.routes.length}
                  </span>
                </h2>
                <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                  {result.routes.map((route) => (
                    <li key={route.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRoute({
                            id: route.id,
                            operator: route.operator,
                            routeNumber: route.routeNumber,
                          })
                        }
                        className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left"
                      >
                        <span className="w-14 shrink-0 truncate rounded-md bg-surface-muted px-1.5 py-0.5 text-center text-sm font-bold tabular-nums text-ink">
                          {route.routeNumber}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">
                            → {pickLocalized(route.dest, locale)}
                          </p>
                          <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted">
                            <ModeBadge mode={route.mode} locale={locale} />
                            <span className="truncate">
                              {pickLocalized(route.origin, locale)} → {pickLocalized(route.dest, locale)}
                            </span>
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {result.stops.length > 0 ? (
              <section>
                <h2 className="flex items-baseline gap-2 text-sm font-semibold text-ink">
                  {translate(locale, 'search.stops')}
                  <span className="text-xs tabular-nums text-muted">{result.stops.length}</span>
                </h2>
                <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                  {result.stops.map((stop) => (
                    <li key={stop.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedStop(stopRefFromSearchStop(stop))}
                        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">
                            {pickLocalized(stop.name, locale)}
                          </p>
                          <div className="mt-1 flex items-center gap-2 text-xs text-muted">
                            <ModeBadge mode={stop.mode} locale={locale} />
                            {showOperatorLabel(stop.operator, stop.mode) ? (
                              <span>{translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}</span>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {hasMoreResults ? (
              <button
                type="button"
                onClick={() => setLimit((value) => value + RESULT_LIMIT_STEP)}
                className="min-h-12 w-full rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:border-muted"
              >
                {translate(locale, 'nearby.showMore')}
              </button>
            ) : null}
          </div>
        )
      ) : queries.length > 0 ? (
        <section aria-label={translate(locale, 'search.history')}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">
              {translate(locale, 'search.history')}
            </h2>
            <button
              type="button"
              onClick={clearHistory}
              className="min-h-11 px-2 text-xs text-muted hover:text-ink"
            >
              {translate(locale, 'search.clearHistory')}
            </button>
          </div>
          <ul className="mt-1 flex flex-wrap gap-2">
            {queries.map((query) => (
              <li
                key={query}
                className="flex items-center rounded-full border border-line bg-surface pl-1 pr-1"
              >
                <button
                  type="button"
                  onClick={() => applyQuery(query)}
                  className="min-h-11 max-w-[60vw] truncate rounded-full px-2 text-sm text-ink"
                >
                  {query}
                </button>
                <button
                  type="button"
                  aria-label={`${translate(locale, 'search.removeHistory')}: ${query}`}
                  onClick={() => removeQuery(query)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:text-ink"
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="py-6 text-center text-sm text-muted">
          {translate(locale, 'search.placeholder')}
        </p>
      )}

      {skippedOperators.length > 0 ? (
        <p className="pt-2 text-xs leading-relaxed text-muted">
          {translate(locale, 'search.skippedNote', {
            ops: skippedOperators
              .map((code) => translate(locale, OPERATOR_LABEL_KEYS[code]))
              .join(locale === 'en' ? ', ' : '、'),
          })}
        </p>
      ) : null}

      {selectedRoute ? (
        <RouteDetailSheet
          key={selectedRoute.id}
          target={selectedRoute}
          locale={locale}
          onClose={() => setSelectedRoute(null)}
        />
      ) : null}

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
