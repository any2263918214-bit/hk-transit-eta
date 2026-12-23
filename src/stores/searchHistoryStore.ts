import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createSafePersistStorage, isPlainRecord } from './storage';

export const MAX_SEARCH_HISTORY = 12;
export const SEARCH_HISTORY_STORAGE_KEY = 'hk-transit-eta.search-history';

/** 清洗最近搜索：去空、去重、最多 12 条 */
export function sanitizeSearchHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const query = entry.trim();
    if (!query || result.includes(query)) continue;
    result.push(query);
    if (result.length >= MAX_SEARCH_HISTORY) break;
  }
  return result;
}

export interface SearchHistoryState {
  queries: string[];
  addQuery: (query: string) => void;
  removeQuery: (query: string) => void;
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
          const next = [trimmed, ...state.queries.filter((item) => item !== trimmed)].slice(
            0,
            MAX_SEARCH_HISTORY,
          );
          return { queries: next };
        }),
      removeQuery: (query) =>
        set((state) => ({ queries: state.queries.filter((item) => item !== query) })),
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
