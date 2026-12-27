import type { AppTab } from './hashRoute';

export interface TabScrollMemory {
  get: (tab: AppTab) => number;
  set: (tab: AppTab, scrollY: number) => void;
  reset: () => void;
}

/** 为 3 个主 Tab 分别记忆滚动位置（仅内存态，不污染持久化存储） */
export function createTabScrollMemory(): TabScrollMemory {
  const positions = new Map<AppTab, number>();
  return {
    get: (tab) => positions.get(tab) ?? 0,
    set: (tab, scrollY) => {
      positions.set(tab, Number.isFinite(scrollY) ? Math.max(0, scrollY) : 0);
    },
    reset: () => positions.clear(),
  };
}

export const tabScrollMemory = createTabScrollMemory();
