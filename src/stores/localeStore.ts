import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Locale } from '../types/transit';
import { createSafePersistStorage, isPlainRecord } from './storage';

export const LOCALE_STORAGE_KEY = 'hk-transit-eta.locale';

export function sanitizeLocale(value: unknown): Locale {
  return value === 'zh-CN' || value === 'en' || value === 'zh-HK' ? value : 'zh-HK';
}

interface LocaleState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

/**
 * 界面语言 Store（默认 zh-HK，localStorage 持久化；无 storage 环境回退初始值）。
 */
export const useLocaleStore = create<LocaleState>()(
  persist(
    (set) => ({
      locale: 'zh-HK',
      setLocale: (locale) => set({ locale: sanitizeLocale(locale) }),
    }),
    {
      name: LOCALE_STORAGE_KEY,
      version: 1,
      storage: createSafePersistStorage<LocaleState>(),
      merge: (persistedState, currentState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return { ...currentState, locale: sanitizeLocale(persisted.locale) };
      },
    },
  ),
);
