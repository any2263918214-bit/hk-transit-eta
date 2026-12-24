import type { PersistStorage, StateStorage, StorageValue } from 'zustand/middleware';

/**
 * 安全存储包装：
 * - 无 localStorage（隐私模式 / 测试 / SSR）时退回内存 Map，不抛异常
 * - 损坏的 JSON 或非法持久化结构会被自动移除（自愈），避免反复读取坏数据
 * - 配额异常一律安静降级（由各 Store 的 merge 再做结构校验）
 */
const memoryStorage = new Map<string, string>();

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const safeStorage: StateStorage = {
  getItem: (name: string): string | null => {
    try {
      if (hasLocalStorage()) {
        const value = localStorage.getItem(name);
        if (value !== null) return value;
      }
    } catch {
      // 忽略存储访问异常，退回内存副本
    }
    return memoryStorage.get(name) ?? null;
  },
  setItem: (name: string, value: string): void => {
    memoryStorage.set(name, value);
    try {
      if (hasLocalStorage()) localStorage.setItem(name, value);
    } catch {
      // 配额已满或隐私模式：保留内存副本即可
    }
  },
  removeItem: (name: string): void => {
    memoryStorage.delete(name);
    try {
      if (hasLocalStorage()) localStorage.removeItem(name);
    } catch {
      // 忽略
    }
  },
};

function isStorageValue(value: unknown): value is StorageValue<unknown> {
  return isPlainRecord(value) && 'state' in value;
}

export function createSafePersistStorage<S>(): PersistStorage<S> {
  return {
    getItem: (name: string): StorageValue<S> | null => {
      const raw = safeStorage.getItem(name);
      if (typeof raw !== 'string') return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isStorageValue(parsed)) {
          safeStorage.removeItem(name);
          return null;
        }
        return parsed as StorageValue<S>;
      } catch {
        safeStorage.removeItem(name);
        return null;
      }
    },
    setItem: (name: string, value: StorageValue<S>): void => {
      try {
        safeStorage.setItem(name, JSON.stringify(value));
      } catch {
        // 序列化失败（异常结构）时不写入，避免污染存储
      }
    },
    removeItem: (name: string): void => {
      safeStorage.removeItem(name);
    },
  };
}
