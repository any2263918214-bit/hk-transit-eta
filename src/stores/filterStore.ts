import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { TransportMode } from '../types/transit';
import { createSafePersistStorage, isPlainRecord } from './storage';

export type ModeFilter = 'all' | TransportMode;

export const MODE_FILTER_VALUES: readonly ModeFilter[] = ['all', 'bus', 'minibus', 'mtr', 'lrt'];
export const FILTER_STORAGE_KEY = 'hk-transit-eta.filters';

export function sanitizeModeFilter(value: unknown): ModeFilter {
  return MODE_FILTER_VALUES.includes(value as ModeFilter) ? (value as ModeFilter) : 'all';
}

export interface FilterState {
  /** 附近页当前制式筛选 */
  nearbyMode: ModeFilter;
  /** 搜索页当前制式筛选 */
  searchMode: ModeFilter;
  setNearbyMode: (mode: ModeFilter) => void;
  setSearchMode: (mode: ModeFilter) => void;
}

export const useFilterStore = create<FilterState>()(
  persist(
    (set) => ({
      nearbyMode: 'all',
      searchMode: 'all',
      setNearbyMode: (mode) => set({ nearbyMode: sanitizeModeFilter(mode) }),
      setSearchMode: (mode) => set({ searchMode: sanitizeModeFilter(mode) }),
    }),
    {
      name: FILTER_STORAGE_KEY,
      version: 1,
      storage: createSafePersistStorage<FilterState>(),
      merge: (persistedState, currentState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return {
          ...currentState,
          nearbyMode: sanitizeModeFilter(persisted.nearbyMode),
          searchMode: sanitizeModeFilter(persisted.searchMode),
        };
      },
    },
  ),
);
