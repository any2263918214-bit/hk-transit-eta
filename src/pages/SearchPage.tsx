import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ChevronRightIcon, CloseIcon, SearchIcon } from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { ModeFilterPills } from '../components/ModeFilterPills';
import { RouteBadge } from '../components/RouteBadge';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { TopBar } from '../components/TopBar';
import { EmptyState, ErrorState, LoadingSkeleton } from '../components/StatusViews';
import { loadManifest, loadSearchIndex, type SearchIndex } from '../data/loader';
import { prepareSearchIndex, searchTransitIndex, stopRefFromSearchStop, type StopRef } from '../data/query';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import { useSearchHistoryStore } from '../stores/searchHistoryStore';
import { OPERATOR_CODES, type StaticIndexManifest } from '../types/transit';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';
import { runViewTransition } from '../utils/viewTransition';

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
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    Promise.all([loadManifest(), loadSearchIndex()])
      .then(([nextManifest, nextIndex]) => {
        if (cancelled) return;
        prepareSearchIndex(nextIndex);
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
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape' && input) {
      event.preventDefault();
      clearInput();
    }
  };

  const handleRemoveQuery = (query: string): void => {
    runViewTransition(() => removeQuery(query));
  };

  const handleClearHistory = (): void => {
    runViewTransition(() => clearHistory());
  };

  const hasMoreResults = result
    ? result.totalMatches > result.routes.length + result.stops.length
    : false;

  return (
    <>
      <TopBar title={translate(locale, 'nav.search')} locale={locale} />
      <section aria-label={translate(locale, 'nav.search')} className="space-y-3 px-4 pt-2">
      <form role="search" onSubmit={handleSubmit} className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-[18px] w-[18px] -translate-y-1/2 text-[var(--color-text-muted)]" />
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={translate(locale, 'search.placeholder')}
          aria-label={translate(locale, 'search.placeholder')}
          className="h-11 w-full rounded-full bg-[var(--color-fill)] pr-12 pl-11 text-[15px] font-medium text-[var(--color-text)] placeholder:text-[var(--color-placeholder)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)]"
        />
        {input ? (
          <button
            type="button"
            aria-label={translate(locale, 'search.clearInput')}
            onClick={clearInput}
            className="pressable absolute top-1/2 right-0 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-[var(--color-text-muted)]"
          >
            <CloseIcon className="h-[18px] w-[18px]" />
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
          <div className="space-y-4">
            {result.routes.length > 0 ? (
              <section aria-label={translate(locale, 'search.routes')}>
                <h2 className="flex items-baseline gap-2 px-1 text-[13px] font-bold text-[var(--color-text)]">
                  {translate(locale, 'search.routes')}
                  <span className="text-[12px] font-semibold tabular-nums text-[var(--color-text-muted)]">
                    {result.routes.length}
                  </span>
                </h2>
                <ul className="card-flat mt-2 overflow-hidden rounded-[24px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
                  {result.routes.map((route) => (
                    <li key={route.id} className="inset-divider inset-divider-route">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRoute({
                            id: route.id,
                            operator: route.operator,
                            routeNumber: route.routeNumber,
                          })
                        }
                        className="pressable-row flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left"
                      >
                        <RouteBadge
                          operator={route.operator}
                          mode={route.mode}
                          routeNumber={route.routeNumber}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-route-dest break-words text-[var(--color-text)]">
                            {translate(locale, 'eta.towards')} {pickLocalized(route.dest, locale)}
                          </p>
                          <p className="text-caption-optical mt-1 truncate text-[var(--color-text-muted)]">
                            {pickLocalized(route.origin, locale)} → {pickLocalized(route.dest, locale)}
                          </p>
                        </div>
                        <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {result.stops.length > 0 ? (
              <section aria-label={translate(locale, 'search.stops')}>
                <h2 className="flex items-baseline gap-2 px-1 text-[13px] font-bold text-[var(--color-text)]">
                  {translate(locale, 'search.stops')}
                  <span className="text-[12px] font-semibold tabular-nums text-[var(--color-text-muted)]">
                    {result.stops.length}
                  </span>
                </h2>
                <ul className="card-flat mt-2 overflow-hidden rounded-[24px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
                  {result.stops.map((stop) => (
                    <li key={stop.id} className="inset-divider inset-divider-route">
                      <button
                        type="button"
                        onClick={() => setSelectedStop(stopRefFromSearchStop(stop))}
                        className="pressable-row flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-left"
                      >
                        <span className="flex h-[30px] w-[52px] shrink-0 items-center justify-center rounded-[8px] bg-[var(--color-fill)]">
                          <ModeBadge mode={stop.mode} locale={locale} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-stop-title break-words text-[var(--color-text)]">
                            {pickLocalized(stop.name, locale)}
                          </p>
                          {showOperatorLabel(stop.operator, stop.mode) ? (
                            <p className="text-caption-optical mt-1 truncate text-[var(--color-text-muted)]">
                              {translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}
                            </p>
                          ) : null}
                        </div>
                        <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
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
                className="pressable min-h-12 w-full rounded-full bg-[var(--color-fill)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
              >
                {translate(locale, 'nearby.showMore')}
              </button>
            ) : null}
          </div>
        )
      ) : queries.length > 0 ? (
        <section aria-label={translate(locale, 'search.history')} className="search-history space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[13px] font-bold tracking-[0.005em] text-[var(--color-text)]">
              {translate(locale, 'search.history')}
            </h2>
            <button
              type="button"
              onClick={handleClearHistory}
              className="pressable min-h-11 px-2 text-[13px] font-semibold text-[var(--color-tint-strong)]"
            >
              {translate(locale, 'search.clearHistory')}
            </button>
          </div>
          <ul className="flex flex-wrap gap-2">
            {queries.map((query) => (
              <li
                key={query}
                className="flex items-center rounded-full bg-[var(--color-fill)] pr-0.5 pl-0.5"
              >
                <button
                  type="button"
                  onClick={() => applyQuery(query)}
                  className="pressable min-h-11 max-w-[60vw] truncate rounded-full px-3 text-[13px] font-medium text-[var(--color-text)]"
                >
                  {query}
                </button>
                <button
                  type="button"
                  aria-label={`${translate(locale, 'search.removeHistory')}: ${query}`}
                  onClick={() => handleRemoveQuery(query)}
                  className="pressable inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--color-text-muted)]"
                >
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="py-6 text-center text-sm text-[var(--color-text-muted)]">
          {translate(locale, 'search.placeholder')}
        </p>
      )}

      {skippedOperators.length > 0 ? (
        <p className="px-1 pt-1 text-[11.5px] leading-relaxed text-[var(--color-text-muted)]">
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
      </section>
    </>
  );
}
