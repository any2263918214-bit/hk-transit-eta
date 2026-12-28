import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  BusIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  LrtIcon,
  MtrIcon,
  SearchIcon,
} from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { ModeFilterPills } from '../components/ModeFilterPills';
import { RouteBadge } from '../components/RouteBadge';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { TopBar } from '../components/TopBar';
import { EmptyState, ErrorState, LoadingSkeleton } from '../components/StatusViews';
import {
  loadManifest,
  loadSearchIndex,
  type SearchIndex,
  type SearchIndexRoute,
  type SearchIndexStop,
} from '../data/loader';
import { prepareSearchIndex, searchTransitIndex, stopRefFromSearchStop, type StopRef } from '../data/query';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import {
  sanitizeSearchHistory,
  searchHistoryEntryKey,
  useSearchHistoryStore,
  type SearchHistoryEntry,
} from '../stores/searchHistoryStore';
import {
  OPERATOR_CODES,
  type Locale,
  type StaticIndexManifest,
} from '../types/transit';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';

const RESULT_LIMIT_STEP = 30;

export interface SearchInputBarProps {
  value: string;
  locale: Locale;
  onChange: (value: string) => void;
  onClear: () => void;
  onSubmit: (trimmed: string) => void;
}

/** 搜索输入框：纯白微浮雕胶囊，仅在有内容时显示清空按钮 */
export function SearchInputBar({
  value,
  locale,
  onChange,
  onClear,
  onSubmit,
}: SearchInputBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const clearAndFocus = (): void => {
    onClear();
    inputRef.current?.focus();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape' && value) {
      event.preventDefault();
      clearAndFocus();
    }
  };

  return (
    <form
      role="search"
      onSubmit={handleSubmit}
      className={`search-field flex h-[46px] w-full items-center gap-2 rounded-full pl-4 ${
        value ? 'pr-1' : 'pr-4'
      }`}
    >
      <SearchIcon className="h-[18px] w-[18px] shrink-0 text-[var(--color-text-muted)]" />
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={translate(locale, 'search.placeholder')}
        aria-label={translate(locale, 'search.placeholder')}
        className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0 text-[15px] font-medium text-[var(--color-text)] outline-none placeholder:text-[var(--color-placeholder)] focus:outline-none focus-visible:outline-none"
      />
      {value ? (
        <button
          type="button"
          aria-label={translate(locale, 'search.clearInput')}
          onClick={clearAndFocus}
          className="tap-44 pressable inline-flex h-11 min-h-11 w-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] outline-none focus:outline-none focus-visible:outline-none"
        >
          <CloseIcon className="h-[18px] w-[18px]" />
        </button>
      ) : null}
    </form>
  );
}

function getSearchHistoryEntryTitle(entry: SearchHistoryEntry, locale: Locale): string {
  if (typeof entry === 'string') return entry;
  if (entry.kind === 'route') {
    return `${translate(locale, 'eta.towards')} ${pickLocalized(entry.dest, locale)}`;
  }
  return pickLocalized(entry.name, locale);
}

export interface SearchHistoryCardProps {
  entries: SearchHistoryEntry[];
  locale: Locale;
  onSelectEntry: (entry: SearchHistoryEntry) => void;
  onRemoveEntry: (entry: SearchHistoryEntry) => void;
  onClearHistory: () => void;
}

/** 最近搜索分组卡：仅展示真实历史；旧字符串安全降级为时钟图标 + 原始关键词 */
export function SearchHistoryCard({
  entries,
  locale,
  onSelectEntry,
  onRemoveEntry,
  onClearHistory,
}: SearchHistoryCardProps) {
  const validEntries = sanitizeSearchHistory(entries);
  if (validEntries.length === 0) return null;
  return (
    <section aria-label={translate(locale, 'search.history')} className="search-history space-y-2">
      <div className="flex min-h-11 items-center justify-between pl-1">
        <h2 className="text-[13px] font-semibold tracking-[0.005em] text-[var(--color-text-muted)]">
          {translate(locale, 'search.history')}
        </h2>
        <button
          type="button"
          aria-label={translate(locale, 'search.clearHistoryAria')}
          onClick={onClearHistory}
          className="tap-44 pressable inline-flex min-h-11 items-center justify-center rounded-full px-3 text-[13px] font-semibold text-[var(--color-tint-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)]"
        >
          {translate(locale, 'search.clearHistory')}
        </button>
      </div>

      <ul className="overflow-hidden rounded-[24px] border border-[var(--color-border)] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
        {validEntries.map((entry) => {
          const historyKind = typeof entry === 'string' ? 'legacy' : entry.kind;
          const title = getSearchHistoryEntryTitle(entry, locale);
          const operatorLabel =
            typeof entry === 'string'
              ? ''
              : translate(locale, OPERATOR_LABEL_KEYS[entry.operator]);

          return (
            <li
              key={searchHistoryEntryKey(entry)}
              data-history-kind={historyKind}
              className="search-history-divider flex min-h-[64px] items-center"
            >
              <button
                type="button"
                onClick={() => onSelectEntry(entry)}
                className="pressable-row flex min-h-[64px] min-w-0 flex-1 items-center gap-3 self-stretch py-3 pr-1 pl-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-tint)]"
              >
                {typeof entry === 'string' ? (
                  <>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--color-fill)] text-[var(--color-text-muted)]">
                      <ClockIcon className="h-5 w-5" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col justify-center">
                      <span className="block break-words text-[16px] leading-snug font-semibold tracking-[-0.01em] text-[var(--color-text)]">
                        {entry}
                      </span>
                    </span>
                  </>
                ) : entry.kind === 'route' ? (
                  <>
                    <RouteBadge
                      operator={entry.operator}
                      mode={entry.mode}
                      routeNumber={entry.routeNumber}
                    />
                    <span className="flex min-w-0 flex-1 flex-col justify-center">
                      <span className="text-route-dest block break-words text-[var(--color-text)]">
                        {translate(locale, 'eta.towards')} {pickLocalized(entry.dest, locale)}
                      </span>
                      <span className="text-caption-optical mt-1 block truncate text-[var(--color-text-muted)]">
                        {translate(locale, 'search.historyRouteMeta', {
                          operator: operatorLabel,
                        })}
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--color-fill)] text-[var(--color-text)]">
                      {entry.mode === 'mtr' ? (
                        <MtrIcon className="h-5 w-5" />
                      ) : entry.mode === 'lrt' ? (
                        <LrtIcon className="h-5 w-5" />
                      ) : (
                        <BusIcon className="h-5 w-5" />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col justify-center">
                      <span className="block break-words text-[16px] leading-snug font-semibold tracking-[-0.01em] text-[var(--color-text)]">
                        {title}
                      </span>
                      <span className="text-caption-optical mt-1 block truncate text-[var(--color-text-muted)]">
                        {translate(locale, 'search.historyStopMeta', {
                          operator: operatorLabel,
                        })}
                      </span>
                    </span>
                  </>
                )}
              </button>
              <button
                type="button"
                aria-label={`${translate(locale, 'search.removeHistory')}: ${title}`}
                onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  onRemoveEntry(entry);
                }}
                className="tap-44 pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)]"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SearchEmptyHint({ locale }: { locale: Locale }) {
  return (
    <p className="text-balance px-4 py-10 text-center text-[13px] leading-relaxed font-medium text-[var(--color-text-muted)]">
      {translate(locale, 'search.emptyHint')}
    </p>
  );
}

export interface SearchIdleStateProps {
  entries: SearchHistoryEntry[];
  locale: Locale;
  onSelectEntry: (entry: SearchHistoryEntry) => void;
  onRemoveEntry: (entry: SearchHistoryEntry) => void;
  onClearHistory: () => void;
}

/** 空闲态：有真实历史显示最近搜索，否则只显示一行克制的引导文案 */
export function SearchIdleState({
  entries,
  locale,
  onSelectEntry,
  onRemoveEntry,
  onClearHistory,
}: SearchIdleStateProps) {
  const validEntries = sanitizeSearchHistory(entries);
  if (validEntries.length === 0) return <SearchEmptyHint locale={locale} />;
  return (
    <SearchHistoryCard
      entries={validEntries}
      locale={locale}
      onSelectEntry={onSelectEntry}
      onRemoveEntry={onRemoveEntry}
      onClearHistory={onClearHistory}
    />
  );
}

export function SearchPage() {
  const locale = useLocaleStore((state) => state.locale);
  const searchMode = useFilterStore((state) => state.searchMode);
  const setSearchMode = useFilterStore((state) => state.setSearchMode);
  const rawQueries = useSearchHistoryStore((state) => state.queries);
  const queries = useMemo(() => sanitizeSearchHistory(rawQueries), [rawQueries]);
  const addQuery = useSearchHistoryStore((state) => state.addQuery);
  const addHistoryEntry = useSearchHistoryStore((state) => state.addHistoryEntry);
  const removeEntry = useSearchHistoryStore((state) => state.removeEntry);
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

  const hasInput = input.trim().length > 0;

  const applyQuery = (value: string): void => {
    setInput(value);
    setDebounced(value);
  };

  const clearInput = (): void => {
    setInput('');
    setDebounced('');
  };

  const handleSubmitQuery = (trimmed: string): void => {
    addQuery(trimmed);
    setDebounced(trimmed);
  };

  const handleSelectHistoryEntry = (entry: SearchHistoryEntry): void => {
    if (typeof entry === 'string') {
      applyQuery(entry);
    } else if (entry.kind === 'route') {
      applyQuery(entry.routeNumber);
    } else {
      applyQuery(pickLocalized(entry.name, locale));
    }
  };

  const handleRemoveHistoryEntry = (entry: SearchHistoryEntry): void => {
    removeEntry(entry);
  };

  const handleClearHistory = (): void => {
    clearHistory();
  };

  const handleOpenRouteResult = (route: SearchIndexRoute): void => {
    addHistoryEntry({
      kind: 'route',
      id: route.id,
      routeNumber: route.routeNumber,
      operator: route.operator,
      mode: route.mode,
      dest: route.dest,
    });
    setSelectedRoute({
      id: route.id,
      operator: route.operator,
      routeNumber: route.routeNumber,
    });
  };

  const handleOpenStopResult = (stop: SearchIndexStop): void => {
    addHistoryEntry({
      kind: 'stop',
      id: stop.id,
      operator: stop.operator,
      mode: stop.mode,
      name: stop.name,
    });
    setSelectedStop(stopRefFromSearchStop(stop));
  };

  const hasMoreResults = result
    ? result.totalMatches > result.routes.length + result.stops.length
    : false;

  return (
    <>
      <TopBar title={translate(locale, 'nav.search')} locale={locale} />
      <section aria-label={translate(locale, 'nav.search')} className="space-y-3 px-4 pt-2 pb-[calc(104px+env(safe-area-inset-bottom))]">
        <SearchInputBar
          value={input}
          locale={locale}
          onChange={setInput}
          onClear={clearInput}
          onSubmit={handleSubmitQuery}
        />

        <ModeFilterPills value={searchMode} onChange={setSearchMode} locale={locale} />

        {!hasInput ? (
          <SearchIdleState
            entries={queries}
            locale={locale}
            onSelectEntry={handleSelectHistoryEntry}
            onRemoveEntry={handleRemoveHistoryEntry}
            onClearHistory={handleClearHistory}
          />
        ) : loadState === 'loading' ? (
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
                          onClick={() => handleOpenRouteResult(route)}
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
                          onClick={() => handleOpenStopResult(stop)}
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
        ) : null}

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
