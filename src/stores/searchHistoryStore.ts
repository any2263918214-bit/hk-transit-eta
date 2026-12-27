import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  OPERATOR_CODES,
  type LocalizedText,
  type OperatorCode,
  type TransportMode,
} from '../types/transit';
import { createSafePersistStorage, isPlainRecord } from './storage';

export const MAX_SEARCH_HISTORY = 12;
export const SEARCH_HISTORY_STORAGE_KEY = 'hk-transit-eta.search-history';

const TRANSPORT_MODES: readonly TransportMode[] = ['bus', 'minibus', 'mtr', 'lrt'];

export interface SearchHistoryRouteEntry {
  kind: 'route';
  /** 搜索索引里的唯一路线 ID */
  id: string;
  routeNumber: string;
  operator: OperatorCode;
  mode: TransportMode;
  dest: LocalizedText;
}

export interface SearchHistoryStopEntry {
  kind: 'stop';
  /** 搜索索引里的全局站点 ID */
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  name: LocalizedText;
}

/**
 * 最近搜索项：
 * - string：旧版纯关键词，或字段不全时的安全降级
 * - route / stop：点击搜索结果后写入的结构化元数据
 */
export type SearchHistoryEntry = string | SearchHistoryRouteEntry | SearchHistoryStopEntry;

export function searchHistoryEntryKey(entry: SearchHistoryEntry): string {
  if (typeof entry === 'string') return `text:${entry}`;
  return `${entry.kind}:${entry.id}`;
}

function isOperatorCode(value: unknown): value is OperatorCode {
  return typeof value === 'string' && (OPERATOR_CODES as readonly string[]).includes(value);
}

function isTransportMode(value: unknown): value is TransportMode {
  return typeof value === 'string' && (TRANSPORT_MODES as readonly string[]).includes(value);
}

function parseLocalizedText(value: unknown): LocalizedText | null {
  if (!isPlainRecord(value)) return null;
  const zhHant = typeof value.zhHant === 'string' ? value.zhHant.trim() : '';
  const zhHans = typeof value.zhHans === 'string' ? value.zhHans.trim() : '';
  const en = typeof value.en === 'string' ? value.en.trim() : '';
  if (!zhHant || !zhHans || !en) return null;
  return { zhHant, zhHans, en };
}

function parseNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/** 从字段不全的对象里尽量保留用户原始关键词，降级为纯字符串历史 */
function extractLegacyKeyword(value: unknown): string | null {
  if (!isPlainRecord(value)) return null;
  for (const key of ['query', 'routeNumber', 'name', 'stopName', 'dest'] as const) {
    const candidate = value[key];
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed) return trimmed;
      continue;
    }
    if (isPlainRecord(candidate)) {
      for (const lang of ['zhHant', 'zhHans', 'en'] as const) {
        const localized = candidate[lang];
        if (typeof localized === 'string' && localized.trim()) return localized.trim();
      }
    }
  }
  return null;
}

function normalizeEntry(value: unknown): SearchHistoryEntry | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (!isPlainRecord(value)) return null;

  if (value.kind === 'route') {
    const id = parseNonEmptyString(value.id);
    const routeNumber = parseNonEmptyString(value.routeNumber);
    const dest = parseLocalizedText(value.dest);
    if (
      id &&
      routeNumber &&
      dest &&
      isOperatorCode(value.operator) &&
      isTransportMode(value.mode)
    ) {
      return {
        kind: 'route',
        id,
        routeNumber,
        operator: value.operator,
        mode: value.mode,
        dest,
      };
    }
  }

  if (value.kind === 'stop') {
    const id = parseNonEmptyString(value.id);
    const name = parseLocalizedText(value.name);
    if (id && name && isOperatorCode(value.operator) && isTransportMode(value.mode)) {
      return {
        kind: 'stop',
        id,
        operator: value.operator,
        mode: value.mode,
        name,
      };
    }
  }

  const fallback = extractLegacyKeyword(value);
  return fallback;
}

/** 清洗最近搜索：去空、去重、兼容旧字符串与结构不完整的对象，最多 12 条 */
export function sanitizeSearchHistory(value: unknown): SearchHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const result: SearchHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const rawEntry of value) {
    const entry = normalizeEntry(rawEntry);
    if (!entry) continue;
    const key = searchHistoryEntryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
    if (result.length >= MAX_SEARCH_HISTORY) break;
  }
  return result;
}

function structuredLegacyKeywords(entry: SearchHistoryEntry): string[] {
  if (typeof entry === 'string') return [];
  if (entry.kind === 'route') return [entry.routeNumber.trim().toLowerCase()];
  return [entry.name.zhHant, entry.name.zhHans, entry.name.en]
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

export interface SearchHistoryState {
  queries: SearchHistoryEntry[];
  addQuery: (query: string) => void;
  addHistoryEntry: (entry: SearchHistoryEntry) => void;
  removeQuery: (query: string) => void;
  removeEntry: (entry: SearchHistoryEntry) => void;
  clearHistory: () => void;
}

export const useSearchHistoryStore = create<SearchHistoryState>()(
  persist(
    (set) => ({
      queries: [],
      addQuery: (query) =>
        set((state) => {
          const trimmed = query.trim();
          if (!trimmed) return state;
          const next = [
            trimmed,
            ...state.queries.filter((item) => item !== trimmed),
          ].slice(0, MAX_SEARCH_HISTORY);
          return { queries: next };
        }),
      addHistoryEntry: (entry) =>
        set((state) => {
          const normalized = normalizeEntry(entry);
          if (!normalized) return state;
          const key = searchHistoryEntryKey(normalized);
          const legacyKeywords = structuredLegacyKeywords(normalized);
          const next = [
            normalized,
            ...state.queries.filter((item) => {
              if (searchHistoryEntryKey(item) === key) return false;
              if (
                typeof item === 'string' &&
                legacyKeywords.includes(item.trim().toLowerCase())
              ) {
                return false;
              }
              return true;
            }),
          ].slice(0, MAX_SEARCH_HISTORY);
          return { queries: next };
        }),
      removeQuery: (query) =>
        set((state) => ({
          queries: state.queries.filter((item) => item !== query),
        })),
      removeEntry: (entry) =>
        set((state) => {
          const key = searchHistoryEntryKey(entry);
          return { queries: state.queries.filter((item) => searchHistoryEntryKey(item) !== key) };
        }),
      clearHistory: () => set({ queries: [] }),
    }),
    {
      name: SEARCH_HISTORY_STORAGE_KEY,
      version: 1,
      storage: createSafePersistStorage<SearchHistoryState>(),
      merge: (persistedState, currentState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return { ...currentState, queries: sanitizeSearchHistory(persisted.queries) };
      },
    },
  ),
);