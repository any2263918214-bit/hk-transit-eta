import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedRoute } from '../types/transit';
import {
  EMPTY_FARES,
  buildFaresUrl,
  clearFaresCache,
  formatAdultFullFare,
  formatAdultFullFareSubtitle,
  formatFareFootnote,
  getRouteAdultFullFare,
  isAdultFullFareEligible,
  loadFares,
  parseFaresPayload,
  type FaresMap,
  type FaresPayload,
} from './fares';

const route = (overrides: Partial<NormalizedRoute> = {}): NormalizedRoute => ({
  id: 'KMB:1:O:1',
  operator: 'KMB',
  mode: 'bus',
  routeNumber: '1',
  bound: 'O',
  serviceType: '1',
  origin: { zhHant: '竹園邨', zhHans: '竹园邨', en: 'CHUK YUEN ESTATE' },
  dest: { zhHant: '尖沙咀碼頭', zhHans: '尖沙咀码头', en: 'STAR FERRY' },
  stopIds: [],
  dataClass: 'B_STATIC',
  ...overrides,
});

const validPayload: FaresPayload = {
  meta: {
    asOf: '2026-12-21',
    source: 'data.gov.hk hk-td-tis_14-routes-fares-xml: ROUTE_BUS.xml + ROUTE_GMB.xml',
    currency: 'HKD',
    fareType: 'FULL_FARE',
    schemaVersion: 1,
  },
  data: {
    'KMB:1:O:1': 6.7,
    'LWB:A30:I:1': 19.8,
    'CTB:101:O': 12.9,
    'NLB:11:UNKNOWN:13': 23.3,
    'MTR_BUS:506:O': 5.1,
    'GMB:2000410:O': 14.5,
    'GMB:2006612:O': 0,
  },
};

beforeEach(() => {
  clearFaresCache();
});

describe('fares URL 与懒加载缓存', () => {
  it('buildFaresUrl 兼容根路径与 GitHub Pages / Capacitor 子路径', () => {
    expect(buildFaresUrl('/')).toBe('/data/fares.json');
    expect(buildFaresUrl('/hk-transit-eta/')).toBe('/hk-transit-eta/data/fares.json');
    expect(buildFaresUrl('/hk-transit-eta')).toBe('/hk-transit-eta/data/fares.json');
  });

  it('loadFares 首次请求后缓存 Promise/结果，后续调用不再发请求', async () => {
    const calls: string[] = [];
    const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
      calls.push(String(input));
      return new Response(JSON.stringify(validPayload), { status: 200 });
    };

    const first = await loadFares({ baseUrl: '/hk-transit-eta/', fetchImpl });
    const second = await loadFares({ baseUrl: '/another-base/', fetchImpl });

    expect(first).toBe(second);
    expect(calls).toEqual(['/hk-transit-eta/data/fares.json']);
    expect(first.meta.asOf).toBe('2026-12-21');
    expect(first.data['KMB:1:O:1']).toBe(6.7);
    expect(first.data['GMB:2006612:O']).toBe(0);
  });

  it('并发调用共享同一个在途 Promise', async () => {
    let calls = 0;
    const fetchImpl = async (): Promise<Response> => {
      calls += 1;
      await Promise.resolve();
      return new Response(JSON.stringify(validPayload), { status: 200 });
    };
    const [a, b] = await Promise.all([
      loadFares({ baseUrl: '/repo/', fetchImpl }),
      loadFares({ baseUrl: '/repo/', fetchImpl }),
    ]);
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });

  it('网络异常 / 非 2xx / 非法 JSON / 结构异常均静默回退为空表，不抛错', async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => {
        throw new TypeError('network down');
      },
      async () => new Response('not found', { status: 404 }),
      async () => new Response('{broken json', { status: 200 }),
      async () => new Response(JSON.stringify({ meta: {}, data: {} }), { status: 200 }),
      async () =>
        new Response(
          JSON.stringify({
            meta: validPayload.meta,
            data: { 'KMB:1:O:1': -1 },
          }),
          { status: 200 },
        ),
      async () =>
        new Response(
          JSON.stringify({
            meta: validPayload.meta,
            data: { 'KMB:1:O:1': '6.7' },
          }),
          { status: 200 },
        ),
    ];

    for (const makeResponse of cases) {
      clearFaresCache();
      const result = await loadFares({
        baseUrl: '/hk-transit-eta/',
        fetchImpl: async () => makeResponse(),
      });
      expect(result).toEqual(EMPTY_FARES);
      expect(result.data).toEqual({});
    }
  });

  it('parseFaresPayload 拒绝数组/缺字段/非有限值，接受合法结构', () => {
    expect(parseFaresPayload(null)).toBe(EMPTY_FARES);
    expect(parseFaresPayload({ meta: validPayload.meta, data: [] })).toBe(EMPTY_FARES);
    expect(
      parseFaresPayload({
        meta: { ...validPayload.meta, asOf: '' },
        data: { 'KMB:1:O:1': 6.7 },
      }),
    ).toBe(EMPTY_FARES);
    expect(
      parseFaresPayload({
        meta: validPayload.meta,
        data: { 'KMB:1:O:1': Number.POSITIVE_INFINITY },
      }),
    ).toBe(EMPTY_FARES);
    expect(parseFaresPayload(validPayload)).toEqual(validPayload);
  });
});

describe('getRouteAdultFullFare 查询与排除规则', () => {
  it('6 家运营商正常命中，保留 GMB 0 票价', () => {
    const map = validPayload.data;
    expect(
      getRouteAdultFullFare(route({ id: 'KMB:1:O:1', operator: 'KMB', mode: 'bus' }), map),
    ).toBe(6.7);
    expect(
      getRouteAdultFullFare(route({ id: 'LWB:A30:I:1', operator: 'LWB', mode: 'bus' }), map),
    ).toBe(19.8);
    expect(
      getRouteAdultFullFare(route({ id: 'CTB:101:O', operator: 'CTB', mode: 'bus' }), map),
    ).toBe(12.9);
    expect(
      getRouteAdultFullFare(
        route({ id: 'NLB:11:UNKNOWN:13', operator: 'NLB', mode: 'bus' }),
        map,
      ),
    ).toBe(23.3);
    expect(
      getRouteAdultFullFare(
        route({ id: 'MTR_BUS:506:O', operator: 'MTR_BUS', mode: 'bus' }),
        map,
      ),
    ).toBe(5.1);
    expect(
      getRouteAdultFullFare(route({ id: 'GMB:2000410:O', operator: 'GMB', mode: 'minibus' }), map),
    ).toBe(14.5);
    const zero = getRouteAdultFullFare(
      route({ id: 'GMB:2006612:O', operator: 'GMB', mode: 'minibus' }),
      map,
    );
    expect(zero).toBe(0);
    expect(zero).not.toBeNull();
  });

  it('MTR / LRT 即使传入伪造同名 key 也固定返回 null', () => {
    const forgedMap: FaresMap = {
      'MTR:TWL:DOWN:DT': 99,
      'LRT:505:UP:1': 88,
      'KMB:1:O:1': 6.7,
    };
    expect(
      getRouteAdultFullFare(
        route({ id: 'MTR:TWL:DOWN:DT', operator: 'MTR', mode: 'mtr', routeNumber: 'TWL' }),
        forgedMap,
      ),
    ).toBeNull();
    expect(
      getRouteAdultFullFare(
        route({ id: 'LRT:505:UP:1', operator: 'LRT', mode: 'lrt', routeNumber: '505' }),
        forgedMap,
      ),
    ).toBeNull();
    // 即使 operator 伪装成 KMB，只要 mode 是 mtr/lrt 仍排除
    expect(
      getRouteAdultFullFare(
        route({ id: 'KMB:1:O:1', operator: 'KMB', mode: 'mtr' }),
        forgedMap,
      ),
    ).toBeNull();
    expect(
      getRouteAdultFullFare(
        route({ id: 'KMB:1:O:1', operator: 'KMB', mode: 'lrt' }),
        forgedMap,
      ),
    ).toBeNull();
    expect(isAdultFullFareEligible(route({ operator: 'MTR', mode: 'mtr' }))).toBe(false);
    expect(isAdultFullFareEligible(route({ operator: 'LRT', mode: 'lrt' }))).toBe(false);
  });

  it('缺失 key、空表、非数字、NaN、Infinity、负数均返回 null', () => {
    expect(getRouteAdultFullFare(route({ id: 'KMB:NOT_FOUND:O:1' }), validPayload.data)).toBeNull();
    expect(getRouteAdultFullFare(route(), null)).toBeNull();
    expect(getRouteAdultFullFare(null, validPayload.data)).toBeNull();
    const badMap = {
      'KMB:1:O:1': Number.NaN,
      'KMB:2:O:1': Number.POSITIVE_INFINITY,
      'KMB:3:O:1': -1,
      'KMB:4:O:1': '6.7' as unknown as number,
    } satisfies FaresMap;
    for (const id of ['KMB:1:O:1', 'KMB:2:O:1', 'KMB:3:O:1', 'KMB:4:O:1']) {
      expect(getRouteAdultFullFare(route({ id }), badMap)).toBeNull();
    }
  });
});

describe('成人全程票价三语格式化', () => {
  it('fare === 0 输出免费 / 免費 / Free', () => {
    expect(formatAdultFullFare(0, 'zh-CN')).toBe('免费');
    expect(formatAdultFullFare(0, 'zh-HK')).toBe('免費');
    expect(formatAdultFullFare(0, 'en')).toBe('Free');
  });

  it('fare > 0 统一 $ 符号、最多两位小数并去掉多余尾零，三语一致', () => {
    expect(formatAdultFullFare(12.9, 'zh-CN')).toBe('$12.9');
    expect(formatAdultFullFare(12.9, 'zh-HK')).toBe('$12.9');
    expect(formatAdultFullFare(12.9, 'en')).toBe('$12.9');
    expect(formatAdultFullFare(5, 'zh-HK')).toBe('$5');
    expect(formatAdultFullFare(5.0, 'en')).toBe('$5');
    expect(formatAdultFullFare(12.5, 'en')).toBe('$12.5');
    expect(formatAdultFullFare(12.95, 'en')).toBe('$12.95');
    expect(formatAdultFullFare(-1, 'en')).toBe('');
    expect(formatAdultFullFare(Number.NaN, 'zh-HK')).toBe('');
  });

  it('副标题三语文案与 0 票价文案准确', () => {
    expect(formatAdultFullFareSubtitle(12.9, 'zh-CN')).toBe('· 成人全程 $12.9');
    expect(formatAdultFullFareSubtitle(12.9, 'zh-HK')).toBe('· 成人全程 $12.9');
    expect(formatAdultFullFareSubtitle(12.9, 'en')).toBe('· Adult Full $12.9');
    expect(formatAdultFullFareSubtitle(0, 'zh-CN')).toBe('· 成人全程 免费');
    expect(formatAdultFullFareSubtitle(0, 'zh-HK')).toBe('· 成人全程 免費');
    expect(formatAdultFullFareSubtitle(0, 'en')).toBe('· Adult Full Free');
    expect(formatAdultFullFareSubtitle(null, 'zh-HK')).toBeNull();
  });

  it('底部脚注三语文案动态使用 meta.asOf', () => {
    expect(formatFareFootnote('2026-12-21', 'zh-CN')).toBe('成人参考票价 · 数据更新至 2026-12-21');
    expect(formatFareFootnote('2026-12-21', 'zh-HK')).toBe('成人參考票價 · 資料更新至 2026-12-21');
    expect(formatFareFootnote('2026-12-21', 'en')).toBe('Adult reference fare · Updated 2026-12-21');
  });
});

describe('public/data/fares.json 静态产物契约', () => {
  it('元数据、条数、运营商范围、0 票价均符合锁定口径', () => {
    const rawText = readFileSync(resolve(process.cwd(), 'public/data/fares.json'), 'utf8');
    expect(rawText.includes('\n')).toBe(false);
    const payload = JSON.parse(rawText) as FaresPayload;
    expect(payload.meta).toEqual({
      asOf: '2026-12-21',
      source: 'data.gov.hk hk-td-tis_14-routes-fares-xml: ROUTE_BUS.xml + ROUTE_GMB.xml',
      currency: 'HKD',
      fareType: 'FULL_FARE',
      schemaVersion: 1,
    });

    const entries = Object.entries(payload.data);
    expect(entries.length).toBeGreaterThan(3000);
    expect(Object.keys(payload.data)).toHaveLength(3273);
    for (const [routeId, fare] of entries) {
      expect(routeId.startsWith('MTR:') || routeId.startsWith('LRT:')).toBe(false);
      expect(routeId.split(':')[0]).toMatch(/^(KMB|LWB|CTB|NLB|MTR_BUS|GMB)$/);
      expect(typeof fare === 'number' && Number.isFinite(fare) && fare >= 0).toBe(true);
    }
    expect(payload.data['KMB:1:I:1']).toBe(6.7);
    expect(payload.data['LWB:A30:I:1']).toBe(19.8);
    expect(payload.data['CTB:101:O']).toBe(12.9);
    expect(payload.data['NLB:11:UNKNOWN:13']).toBe(23.3);
    expect(payload.data['MTR_BUS:506:O']).toBe(5.1);
    expect(payload.data['GMB:2000410:O']).toBe(14.5);
    expect(payload.data['GMB:2006612:O']).toBe(0);
    expect(formatAdultFullFare(payload.data['GMB:2006612:O'] ?? Number.NaN, 'zh-HK')).toBe(
      '免費',
    );
  });
});