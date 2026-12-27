import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteItem, LocalizedText } from '../types/transit';
import {
  MAX_FAVORITES_IMPORT_BYTES,
  MAX_FAVORITES_IMPORT_ITEMS,
  MAX_FAVORITE_LABEL_LENGTH,
  useFavoritesStore,
  sanitizeFavorites,
} from './favoritesStore';
import {
  DEFAULT_NEARBY_MODE,
  sanitizeModeFilter,
  sanitizeNearbyMode,
  useFilterStore,
  type ModeFilter,
} from './filterStore';
import { useLocaleStore } from './localeStore';
import {
  MAX_SEARCH_HISTORY,
  searchHistoryEntryKey,
  useSearchHistoryStore,
  sanitizeSearchHistory,
  type SearchHistoryEntry,
} from './searchHistoryStore';

const text = (value: string): LocalizedText => ({ zhHant: value, zhHans: value, en: value });

const routeStopFavorite = (id: string): FavoriteItem => ({
  id,
  kind: 'route_stop',
  createdAt: 1_700_000_000_000,
  operator: 'KMB',
  mode: 'bus',
  routeId: 'KMB:1:O:1',
  routeNumber: '1',
  stopId: 'KMB:S1',
  serviceType: '1',
  bound: 'O',
  dest: text('尖沙咀碼頭'),
  stopName: text('竹園邨總站'),
});

const stopFavorite = (id: string): FavoriteItem => ({
  id,
  kind: 'stop',
  createdAt: 1_700_000_000_001,
  operator: 'MTR',
  mode: 'mtr',
  stopId: 'MTR:TSW',
  stopName: text('荃灣'),
});

beforeEach(() => {
  useFavoritesStore.setState({ favorites: [] });
  useSearchHistoryStore.setState({ queries: [] });
  useFilterStore.setState({ nearbyMode: DEFAULT_NEARBY_MODE, searchMode: 'all' });
  useLocaleStore.setState({ locale: 'zh-HK' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('favoritesStore', () => {
  it('新增去重、移除与 isFavorite', () => {
    const store = useFavoritesStore.getState();
    const item = routeStopFavorite('f1');
    store.addFavorite(item);
    useFavoritesStore.getState().addFavorite(item);
    useFavoritesStore.getState().addFavorite(stopFavorite('f2'));
    expect(useFavoritesStore.getState().favorites).toHaveLength(2);
    expect(useFavoritesStore.getState().isFavorite('f1')).toBe(true);
    expect(useFavoritesStore.getState().isFavorite('missing')).toBe(false);
    useFavoritesStore.getState().removeFavorite('f1');
    expect(useFavoritesStore.getState().favorites.map((entry) => entry.id)).toEqual(['f2']);
  });

  it('updateLabel 写入并去除首尾空白，空备注会移除 label 字段', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('f1'));
    useFavoritesStore.getState().updateLabel('f1', '  上班  ');
    expect(useFavoritesStore.getState().favorites[0]?.label).toBe('上班');
    useFavoritesStore.getState().updateLabel('f1', 'x'.repeat(MAX_FAVORITE_LABEL_LENGTH + 5));
    expect(useFavoritesStore.getState().favorites[0]?.label).toBe(
      'x'.repeat(MAX_FAVORITE_LABEL_LENGTH),
    );
    useFavoritesStore.getState().updateLabel('f1', '   ');
    expect(useFavoritesStore.getState().favorites[0]?.label).toBeUndefined();
    expect('label' in (useFavoritesStore.getState().favorites[0] ?? {})).toBe(false);
  });

  it('moveFavorite 调整顺序，越界索引不产生变化', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('a'));
    useFavoritesStore.getState().addFavorite(stopFavorite('b'));
    useFavoritesStore.getState().addFavorite(stopFavorite('c'));
    useFavoritesStore.getState().moveFavorite(2, 0);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual(['c', 'a', 'b']);
    useFavoritesStore.getState().moveFavorite(0, 2);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    useFavoritesStore.getState().moveFavorite(-1, 2);
    useFavoritesStore.getState().moveFavorite(0, 9);
    useFavoritesStore.getState().moveFavorite(1, 1);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('restoreFavorite 撤销移除时按原索引恢复且不重复插入', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('a'));
    useFavoritesStore.getState().addFavorite(stopFavorite('b'));
    useFavoritesStore.getState().addFavorite(stopFavorite('c'));
    const removed = useFavoritesStore.getState().favorites[1]!;
    useFavoritesStore.getState().removeFavorite('b');
    useFavoritesStore.getState().restoreFavorite(removed, 1);
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    useFavoritesStore.getState().restoreFavorite(removed, 0);
    expect(useFavoritesStore.getState().favorites.filter((item) => item.id === 'b')).toHaveLength(1);
  });

  it('exportJson → importJson 往返，重复导入不重复添加', () => {
    useFavoritesStore.getState().addFavorite(routeStopFavorite('f1'));
    useFavoritesStore.getState().addFavorite(stopFavorite('f2'));
    const exported = useFavoritesStore.getState().exportJson();
    const parsed = JSON.parse(exported) as { version: number; items: FavoriteItem[] };
    expect(parsed.version).toBe(1);
    expect(parsed.items).toHaveLength(2);

    useFavoritesStore.setState({ favorites: [] });
    const first = useFavoritesStore.getState().importJson(exported);
    expect(first).toEqual({ ok: true, imported: 2 });
    expect(useFavoritesStore.getState().favorites).toHaveLength(2);

    const second = useFavoritesStore.getState().importJson(exported);
    expect(second).toEqual({ ok: true, imported: 0 });
    expect(useFavoritesStore.getState().favorites).toHaveLength(2);
  });

  it('importJson 也接受纯数组格式，并与现有收藏按 id 合并', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('existing'));
    const result = useFavoritesStore.getState().importJson(
      JSON.stringify([stopFavorite('existing'), stopFavorite('new-one')]),
    );
    expect(result).toEqual({ ok: true, imported: 1 });
    expect(useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual([
      'existing',
      'new-one',
    ]);
  });

  it('importJson 限制体积、条目数与单条备注长度', () => {
    const tooLarge = 'x'.repeat(MAX_FAVORITES_IMPORT_BYTES + 1);
    expect(useFavoritesStore.getState().importJson(tooLarge)).toEqual({
      ok: false,
      error: 'TOO_LARGE',
    });

    const tooMany = Array.from({ length: MAX_FAVORITES_IMPORT_ITEMS + 1 }, (_, index) =>
      stopFavorite(`s${index}`),
    );
    expect(useFavoritesStore.getState().importJson(JSON.stringify({ items: tooMany }))).toEqual({
      ok: false,
      error: 'TOO_MANY_ITEMS',
    });

    const tooLongLabel = {
      ...stopFavorite('long-label'),
      label: 'x'.repeat(MAX_FAVORITE_LABEL_LENGTH + 1),
    };
    expect(useFavoritesStore.getState().importJson(JSON.stringify([tooLongLabel]))).toEqual({
      ok: false,
      error: 'INVALID_ITEM',
    });
    expect(sanitizeFavorites([tooLongLabel])).toEqual([]);

    const maxLabel = {
      ...stopFavorite('max-label'),
      label: 'x'.repeat(MAX_FAVORITE_LABEL_LENGTH),
    };
    expect(useFavoritesStore.getState().importJson(JSON.stringify([maxLabel]))).toEqual({
      ok: true,
      imported: 1,
    });
  });

  it('非法 JSON / 结构 / 字段一律拒绝，且不污染现有收藏', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('keep'));
    const before = useFavoritesStore.getState().favorites;
    expect(useFavoritesStore.getState().importJson('{not-json').ok).toBe(false);
    expect(useFavoritesStore.getState().importJson(JSON.stringify({ foo: [] })).ok).toBe(false);
    expect(useFavoritesStore.getState().importJson(JSON.stringify({ items: 'x' })).ok).toBe(false);
    // 一条合法 + 一条非法：整包拒绝
    const mixed = JSON.stringify({
      items: [stopFavorite('ok'), { ...stopFavorite('bad'), operator: 'UNKNOWN' }],
    });
    expect(useFavoritesStore.getState().importJson(mixed).ok).toBe(false);
    const missingName = JSON.stringify({
      items: [{ ...stopFavorite('bad2'), stopName: { zhHant: '', zhHans: '', en: '' } }],
    });
    expect(useFavoritesStore.getState().importJson(missingName).ok).toBe(false);
    const badCreatedAt = JSON.stringify({
      items: [{ ...stopFavorite('bad3'), createdAt: Number.NaN }],
    });
    expect(useFavoritesStore.getState().importJson(badCreatedAt).ok).toBe(false);
    expect(useFavoritesStore.getState().favorites).toBe(before);
    expect(useFavoritesStore.getState().favorites).toHaveLength(1);
  });

  it('sanitizeFavorites 清洗非法项并按 id 去重（本地脏数据兜底）', () => {
    const dirty: unknown[] = [
      stopFavorite('ok'),
      { id: 'broken', kind: 'stop' },
      stopFavorite('ok'),
      { ...routeStopFavorite('bad'), kind: 'route_stop', bound: 'SIDEWAYS' },
      routeStopFavorite('ok2'),
      null,
    ];
    const cleaned = sanitizeFavorites(dirty);
    expect(cleaned.map((item) => item.id)).toEqual(['ok', 'ok2']);
    expect(sanitizeFavorites('not-array')).toEqual([]);
  });

  it('localStorage 中损坏 JSON 或脏结构不会让 Store 崩溃，并清洗为可用数据', async () => {
    const memory = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
      removeItem: (key: string) => {
        memory.delete(key);
      },
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    });

    memory.set('hk-transit-eta.favorites', '{broken-json');
    vi.resetModules();
    const brokenMod = await import('./favoritesStore');
    expect(brokenMod.useFavoritesStore.getState().favorites).toEqual([]);
    expect(memory.has('hk-transit-eta.favorites')).toBe(false);

    memory.set(
      'hk-transit-eta.favorites',
      JSON.stringify({
        state: { favorites: [stopFavorite('good'), { id: 'bad', kind: 'stop' }, stopFavorite('good')] },
        version: 1,
      }),
    );
    vi.resetModules();
    const dirtyMod = await import('./favoritesStore');
    expect(dirtyMod.useFavoritesStore.getState().favorites.map((item) => item.id)).toEqual(['good']);
  });

  it('localStorage 中非法持久化结构（缺少 state）会被自动清理', async () => {
    const memory = new Map<string, string>([
      ['hk-transit-eta.favorites', JSON.stringify({ foo: 'bar' })],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
      removeItem: (key: string) => {
        memory.delete(key);
      },
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    });
    vi.resetModules();
    const mod = await import('./favoritesStore');
    expect(mod.useFavoritesStore.getState().favorites).toEqual([]);
    expect(memory.has('hk-transit-eta.favorites')).toBe(false);
  });
});

describe('searchHistoryStore', () => {
  it('addQuery 去重前置、忽略空白，超出 12 条丢弃最旧记录', () => {
    useSearchHistoryStore.getState().addQuery('  荃灣  ');
    useSearchHistoryStore.getState().addQuery('1A');
    useSearchHistoryStore.getState().addQuery('荃灣');
    useSearchHistoryStore.getState().addQuery('   ');
    expect(useSearchHistoryStore.getState().queries).toEqual(['荃灣', '1A']);

    for (let index = 0; index < 15; index += 1) {
      useSearchHistoryStore.getState().addQuery(`q-${index}`);
    }
    const queries = useSearchHistoryStore.getState().queries;
    expect(queries).toHaveLength(MAX_SEARCH_HISTORY);
    expect(queries[0]).toBe('q-14');
    expect(queries).not.toContain('q-0');
    expect(queries).not.toContain('荃灣');
  });

  it('removeQuery 与 clearHistory', () => {
    useSearchHistoryStore.getState().addQuery('A');
    useSearchHistoryStore.getState().addQuery('B');
    useSearchHistoryStore.getState().removeQuery('A');
    expect(useSearchHistoryStore.getState().queries).toEqual(['B']);
    useSearchHistoryStore.getState().clearHistory();
    expect(useSearchHistoryStore.getState().queries).toEqual([]);
  });

  it('sanitizeSearchHistory 清洗脏数据并截断到上限', () => {
    const dirty: unknown[] = [1, '  ', 'a', 'a', ...Array.from({ length: 20 }, (_, i) => `q${i}`)];
    const cleaned = sanitizeSearchHistory(dirty);
    expect(cleaned).toHaveLength(MAX_SEARCH_HISTORY);
    expect(cleaned[0]).toBe('a');
    expect(cleaned[1]).toBe('q0');
    expect(sanitizeSearchHistory({})).toEqual([]);
  });

  it('结构化路线/站点历史写入、去重、删除，并保留旧纯字符串兼容', () => {
    const routeEntry: SearchHistoryEntry = {
      kind: 'route',
      id: 'CTB:930:O:default',
      routeNumber: '930',
      operator: 'CTB',
      mode: 'bus',
      dest: text('中環'),
    };
    const stopEntry: SearchHistoryEntry = {
      kind: 'stop',
      id: 'MTR:TWW',
      operator: 'MTR',
      mode: 'mtr',
      name: text('荃灣西'),
    };

    useSearchHistoryStore.getState().addQuery('930');
    useSearchHistoryStore.getState().addHistoryEntry(routeEntry);
    expect(useSearchHistoryStore.getState().queries).toEqual([routeEntry]);
    useSearchHistoryStore.getState().addHistoryEntry(stopEntry);
    useSearchHistoryStore.getState().addQuery('舊關鍵詞');
    expect(useSearchHistoryStore.getState().queries).toEqual([
      '舊關鍵詞',
      stopEntry,
      routeEntry,
    ]);

    useSearchHistoryStore.getState().removeEntry(stopEntry);
    expect(useSearchHistoryStore.getState().queries).toEqual(['舊關鍵詞', routeEntry]);
    useSearchHistoryStore.getState().removeQuery('舊關鍵詞');
    expect(useSearchHistoryStore.getState().queries).toEqual([routeEntry]);
    expect(searchHistoryEntryKey(routeEntry)).toBe('route:CTB:930:O:default');
  });

  it('sanitizeSearchHistory 对字段不全对象降级为关键词，不伪造徽章且不崩溃', () => {
    const dirty: unknown[] = [
      '930',
      { kind: 'route', routeNumber: '86M' },
      { kind: 'stop', name: { zhHant: '荃灣西' } },
      { kind: 'unknown', query: '旺角' },
      {
        kind: 'route',
        id: 'CTB:930:O:default',
        routeNumber: '930',
        operator: 'CTB',
        mode: 'bus',
        dest: text('中環'),
      },
      {
        kind: 'stop',
        id: 'MTR:TWW',
        operator: 'MTR',
        mode: 'mtr',
        name: text('荃灣西'),
      },
      { kind: 'route', id: 123, routeNumber: '壞資料', operator: 'BAD', mode: 'bus' },
      null,
      42,
    ];
    const cleaned = sanitizeSearchHistory(dirty);
    expect(cleaned).toEqual([
      '930',
      '86M',
      '荃灣西',
      '旺角',
      {
        kind: 'route',
        id: 'CTB:930:O:default',
        routeNumber: '930',
        operator: 'CTB',
        mode: 'bus',
        dest: text('中環'),
      },
      {
        kind: 'stop',
        id: 'MTR:TWW',
        operator: 'MTR',
        mode: 'mtr',
        name: text('荃灣西'),
      },
      '壞資料',
    ]);
  });
});

describe('filterStore / localeStore', () => {
  it('附近页制式默认巴士，旧 minibus 与非法值回退；搜索页旧 minibus 迁移 bus', () => {
    expect(DEFAULT_NEARBY_MODE).toBe('bus');
    useFilterStore.getState().setNearbyMode('mtr');
    useFilterStore.getState().setSearchMode('minibus' as unknown as ModeFilter);
    expect(useFilterStore.getState().nearbyMode).toBe('mtr');
    expect(useFilterStore.getState().searchMode).toBe('bus');
    useFilterStore.getState().setNearbyMode('minibus' as unknown as 'bus');
    expect(useFilterStore.getState().nearbyMode).toBe('bus');
    useFilterStore.getState().setNearbyMode('bogus' as unknown as 'mtr');
    expect(useFilterStore.getState().nearbyMode).toBe('bus');
    expect(sanitizeNearbyMode('all')).toBe('bus');
    expect(sanitizeNearbyMode('minibus')).toBe('bus');
    expect(sanitizeNearbyMode('lrt')).toBe('lrt');
    expect(sanitizeNearbyMode(123)).toBe('bus');
    expect(sanitizeModeFilter('lrt')).toBe('lrt');
    expect(sanitizeModeFilter('minibus')).toBe('bus');
    expect(sanitizeModeFilter(123)).toBe('all');
    expect(sanitizeModeFilter('bogus' as ModeFilter)).toBe('all');
  });

  it('旧 localStorage 中的 minibus 会自动迁移为 bus，不落入空白筛选', async () => {
    const memory = new Map<string, string>([
      [
        'hk-transit-eta.filters',
        JSON.stringify({
          state: { nearbyMode: 'minibus', searchMode: 'minibus' },
          version: 2,
        }),
      ],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
      removeItem: (key: string) => {
        memory.delete(key);
      },
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    });
    vi.resetModules();
    const mod = await import('./filterStore');
    expect(mod.useFilterStore.getState().nearbyMode).toBe('bus');
    expect(mod.useFilterStore.getState().searchMode).toBe('bus');
  });

  it('语言 Store 只接受受支持语言', () => {
    useLocaleStore.getState().setLocale('en');
    expect(useLocaleStore.getState().locale).toBe('en');
    useLocaleStore.getState().setLocale('fr' as unknown as 'en');
    expect(useLocaleStore.getState().locale).toBe('zh-HK');
  });
});
