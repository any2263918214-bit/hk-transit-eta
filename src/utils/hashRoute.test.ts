import { describe, expect, it } from 'vitest';
import { DEFAULT_TAB, APP_TABS, parseTabFromHash, toTabHash } from './hashRoute';

describe('hashRoute', () => {
  it('锁定为恰好 3 个主页面，底栏顺序：附近 / 收藏 / 搜索', () => {
    expect(APP_TABS).toEqual(['nearby', 'favorites', 'search']);
    expect(DEFAULT_TAB).toBe('nearby');
  });

  it('解析合法 hash，并容忍大小写、尾斜杠与查询串', () => {
    expect(parseTabFromHash('#/nearby')).toBe('nearby');
    expect(parseTabFromHash('#/search')).toBe('search');
    expect(parseTabFromHash('#/favorites/')).toBe('favorites');
    expect(parseTabFromHash('#/SEARCH?q=1')).toBe('search');
  });

  it('未知、空值或不存在的第 4 个 Tab 一律回退附近页', () => {
    expect(parseTabFromHash('')).toBe('nearby');
    expect(parseTabFromHash('#/')).toBe('nearby');
    expect(parseTabFromHash('#/settings')).toBe('nearby');
    expect(parseTabFromHash('#/map')).toBe('nearby');
  });

  it('toTabHash 可往返解析', () => {
    for (const tab of APP_TABS) {
      expect(parseTabFromHash(toTabHash(tab))).toBe(tab);
    }
  });
});
