import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { TransportMode } from '../types/transit';
import { createSafePersistStorage, isPlainRecord } from './storage';

/** 搜索页制式筛选（all 表示不过滤） */
export type ModeFilter = 'all' | TransportMode;
/** 附近页制式分段：固定 4 种，默认巴士 */
export type NearbyMode = TransportMode;

export const TRANSPORT_MODES: readonly TransportMode[] = ['bus', 'minibus', 'mtr', 'lrt'];
export const MODE_FILTER_VALUES: readonly ModeFilter[] = ['all', ...TRANSPORT_MODES];
export const DEFAULT_NEARBY_MODE: NearbyMode = 'bus';
export const FILTER_STORAGE_KEY = 'hk-transit-eta.filters';

export function sanitizeModeFilter(value: unknown): ModeFilter {
  return MODE_FILTER_VALUES.includes(value as ModeFilter) ? (value as ModeFilter) : 'all';
}

/** 附近页仅接受 4 种制式；旧版 'all' 或非法值平稳迁移为默认「巴士」 */
export function sanitizeNearbyMode(value: unknown): NearbyMode {
  return TRANSPORT_MODES.includes(value as TransportMode)
    ? (value as TransportMode)
    : DEFAULT_NEARBY_MODE;
}

export interface FilterState {
  /** 附近页当前制式筛选 */
  nearbyMode: NearbyMode;
  /** 搜索页当前制式筛选 */
  searchMode: ModeFilter;
  setNearbyMode: (mode: TransportMode) => void;
  setSearchMode: (mode: ModeFilter) => void;
}

type PersistedFilterState = Pick<FilterState, 'nearbyMode' | 'searchMode'>;

export const useFilterStore = create<FilterState>()(
  persist<FilterState, [], [], PersistedFilterState>(
    (set) => ({
      nearbyMode: DEFAULT_NEARBY_MODE,
      searchMode: 'all',
      setNearbyMode: (mode) => set({ nearbyMode: sanitizeNearbyMode(mode) }),
      setSearchMode: (mode) => set({ searchMode: sanitizeModeFilter(mode) }),
    }),
    {
      name: FILTER_STORAGE_KEY,
      version: 2,
      storage: createSafePersistStorage<PersistedFilterState>(),
      migrate: (persistedState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return {
          nearbyMode: sanitizeNearbyMode(persisted.nearbyMode),
          searchMode: sanitizeModeFilter(persisted.searchMode),
        };
      },
      merge: (persistedState, currentState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return {
          ...currentState,
          nearbyMode: sanitizeNearbyMode(persisted.nearbyMode),
          searchMode: sanitizeModeFilter(persisted.searchMode),
        };
      },
    },
  ),
);
