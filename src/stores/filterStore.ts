import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  sanitizeModeFilter,
  UI_MODES,
  type UiModeFilter,
} from '../utils/modeFilter';
import { createSafePersistStorage, isPlainRecord } from './storage';

export { sanitizeModeFilter, UI_MODES, type UiModeFilter } from '../utils/modeFilter';

/** 搜索页制式筛选（all 表示不过滤） */
export type ModeFilter = UiModeFilter;
/** 附近页制式分段：巴士 / 港鐵 / 輕鐵，默认巴士 */
export type NearbyMode = UiModeFilter;

export const MODE_FILTER_VALUES: readonly UiModeFilter[] = ['all', ...UI_MODES];
export const DEFAULT_NEARBY_MODE: NearbyMode = 'bus';
export const FILTER_STORAGE_KEY = 'hk-transit-eta.filters';

/** 附近页不接受 'all'：旧版 'all'、旧 'minibus' 或非法值都平稳迁移为可展示的制式 */
export function sanitizeNearbyMode(value: unknown): NearbyMode {
  const mode = sanitizeModeFilter(value);
  return mode === 'all' ? DEFAULT_NEARBY_MODE : mode;
}

export interface FilterState {
  /** 附近页当前制式筛选 */
  nearbyMode: NearbyMode;
  /** 搜索页当前制式筛选 */
  searchMode: ModeFilter;
  setNearbyMode: (mode: UiModeFilter) => void;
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
      version: 3,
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