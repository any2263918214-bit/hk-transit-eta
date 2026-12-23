import { describe, expect, it } from 'vitest';
import type { Locale } from '../types/transit';
import { DEFAULT_LOCALE, dictionaries, translate } from './index';

const LOCALES: Locale[] = ['zh-HK', 'zh-CN', 'en'];

describe('i18n dictionaries', () => {
  it('默认语言为 zh-HK', () => {
    expect(DEFAULT_LOCALE).toBe('zh-HK');
  });

  it('三种语言的键集合完全一致', () => {
    const baseKeys = Object.keys(dictionaries['zh-HK']).sort();
    expect(baseKeys.length).toBeGreaterThan(0);
    for (const locale of LOCALES) {
      expect(Object.keys(dictionaries[locale]).sort()).toEqual(baseKeys);
    }
  });

  it('所有文案均为非空字符串', () => {
    for (const locale of LOCALES) {
      for (const value of Object.values(dictionaries[locale])) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('translate 能读取默认语言与其他语言', () => {
    expect(translate('zh-HK', 'nav.nearby')).toBe('附近');
    expect(translate('en', 'nav.nearby')).toBe('Nearby');
    expect(translate('zh-CN', 'nav.favorites')).toBe('收藏');
  });
});
