import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EtaFetchResult, EtaPrediction, NormalizedRoute } from '../types/transit';
import {
  collectRouteVariants,
  etaCardColumnsClass,
  isCircularRoute,
  limitEtaTrips,
  selectEtaWindowIndices,
  shouldShowDirectionSwitch,
} from './routeDetail';

const text = (value: string) => ({ zhHant: value, zhHans: value, en: value });

const makeRoute = (origin: string, dest: string, bound: NormalizedRoute['bound']): NormalizedRoute => ({
  id: 'KMB:31:O:1',
  operator: 'KMB',
  mode: 'bus',
  routeNumber: '31',
  bound,
  origin: text(origin),
  dest: text(dest),
  stopIds: [],
  dataClass: 'B_STATIC',
});

describe('selectEtaWindowIndices', () => {
  it('高亮站位于长线中部时仅取 ±4 共 9 站', () => {
    expect(selectEtaWindowIndices(50, 20)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24]);
  });

  it('高亮站靠近起点或终点时窗口自动收缩且不越界', () => {
    expect(selectEtaWindowIndices(26, 0)).toEqual([0, 1, 2, 3, 4]);
    expect(selectEtaWindowIndices(26, 24)).toEqual([20, 21, 22, 23, 24, 25]);
  });

  it('无高亮站时取起点起最多 9 站，空站表返回空数组', () => {
    expect(selectEtaWindowIndices(30)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(selectEtaWindowIndices(3)).toEqual([0, 1, 2]);
    expect(selectEtaWindowIndices(0, 0)).toEqual([]);
  });
});

describe('etaCardColumnsClass（展开面板 1/2/3 列等分）', () => {
  it('按实际班次数返回 1 / 2 / 3 列，异常值按 1 列占位', () => {
    expect(etaCardColumnsClass(0)).toBe('grid-cols-1');
    expect(etaCardColumnsClass(1)).toBe('grid-cols-1');
    expect(etaCardColumnsClass(2)).toBe('grid-cols-2');
    expect(etaCardColumnsClass(3)).toBe('grid-cols-3');
    expect(etaCardColumnsClass(4)).toBe('grid-cols-3');
  });
});

describe('isCircularRoute', () => {
  it('识别九巴 31 这类目的地含「循環線」的单向循环线', () => {
    expect(isCircularRoute(makeRoute('荃灣西站', '石籬(循環線)', 'O'), 'zh-HK')).toBe(true);
  });

  it('识别 bound=CIRCULAR 或起讫点相同的循环线，不误判双向线', () => {
    expect(isCircularRoute(makeRoute('A', 'B', 'CIRCULAR'), 'en')).toBe(true);
    expect(isCircularRoute(makeRoute('A', 'A', 'O'), 'zh-CN')).toBe(true);
    expect(isCircularRoute(makeRoute('青衣(長宏邨)', '石籬(大隴街)', 'O'), 'zh-HK')).toBe(false);
  });
});

describe('shouldShowDirectionSwitch（单向/循环线必须隐藏切换条）', () => {
  it('0 或 1 个变体时隐藏切换条', () => {
    expect(shouldShowDirectionSwitch([])).toBe(false);
    expect(shouldShowDirectionSwitch([makeRoute('荃灣西站', '石籬(循環線)', 'O')])).toBe(false);
  });

  it('>= 2 个真实方向/班次变体时才渲染切换条', () => {
    expect(
      shouldShowDirectionSwitch([
        makeRoute('石籬(大隴街)', '青衣(長宏邨)', 'I'),
        makeRoute('青衣(長宏邨)', '石籬(大隴街)', 'O'),
      ]),
    ).toBe(true);
  });
});

describe('collectRouteVariants × 真实静态索引（public/data/routes-kmb.json）', () => {
  const routes = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/data/routes-kmb.json'), 'utf8'),
  ) as NormalizedRoute[];

  it('九巴 31 为单向循环线：仅 1 个变体，方向切换条隐藏', () => {
    const variants = collectRouteVariants(routes, 'KMB', '31');
    expect(variants).toHaveLength(1);
    expect(shouldShowDirectionSwitch(variants)).toBe(false);
    const [only] = variants;
    expect(only).toBeDefined();
    if (only) expect(isCircularRoute(only, 'zh-HK')).toBe(true);
  });

  it('九巴 43A 为双向线：2 个变体，方向切换条显示且按 bound 稳定排序', () => {
    const variants = collectRouteVariants(routes, 'KMB', '43A');
    expect(variants.length).toBeGreaterThanOrEqual(2);
    expect(shouldShowDirectionSwitch(variants)).toBe(true);
    expect(variants.map((route) => route.bound)).toEqual(['I', 'O']);
  });

  it('九巴 30 含多班次变体（serviceType 1/2）：3 个变体全部可见且顺序稳定', () => {
    const variants = collectRouteVariants(routes, 'KMB', '30');
    expect(variants).toHaveLength(3);
    expect(variants.map((route) => `${route.bound}:${route.serviceType}`)).toEqual([
      'I:1',
      'I:2',
      'O:1',
    ]);
  });
});

describe('collectRouteVariants × GMB serviceType 家族隔离（真实 routes-gmb.json）', () => {
  const routes = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/data/routes-gmb.json'), 'utf8'),
  ) as NormalizedRoute[];

  it('GMB 69 跨区同号：打开港島數碼港→鰂魚涌（2000410）不混入九龍 69（2006936 等）', () => {
    const anchorId = 'GMB:2000410:O';
    const variants = collectRouteVariants(routes, 'GMB', '69', anchorId);
    expect(variants.length).toBeGreaterThan(0);
    expect(variants.every((route) => route.serviceType === '2000410')).toBe(true);
    expect(variants.some((route) => route.id === anchorId)).toBe(true);
    expect(variants.some((route) => route.id.includes('2006936'))).toBe(false);
    expect(variants.some((route) => route.id.includes('2007035'))).toBe(false);
    expect(variants.some((route) => route.id.includes('2007169'))).toBe(false);
    // 全量同号（不传 anchor）确实包含多区家族，证明按家族收窄生效
    const unfiltered = collectRouteVariants(routes, 'GMB', '69');
    expect(unfiltered.length).toBeGreaterThan(variants.length);
  });

  it('GMB 传入未知 anchor 返回空数组（不误合并任意路线）', () => {
    expect(collectRouteVariants(routes, 'GMB', '69', 'GMB:NOT_EXIST:O')).toEqual([]);
  });

  it('非 GMB 运营商仍沿用原合并规则（忽略 anchor 参数）', () => {
    const kmbRoutes = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public/data/routes-kmb.json'), 'utf8'),
    ) as NormalizedRoute[];
    expect(collectRouteVariants(kmbRoutes, 'KMB', '30', 'KMB:30:I:1')).toHaveLength(3);
  });
});

describe('limitEtaTrips（展开面板只展示第 1 / 2 / 3 班）', () => {
  const prediction = (seq: number): EtaPrediction => ({
    seq,
    etaTimestamp: null,
    minutesLeft: seq * 5,
    isScheduled: seq > 1,
    dataClass: 'A_REALTIME',
  });
  const result = (count: number): EtaFetchResult => ({
    status: 'ok',
    items: Array.from({ length: count }, (_, index) => prediction(index + 1)),
    fetchedAt: 1_700_000_000_000,
    source: 'data.etabus.gov.hk',
  });

  it('超过 3 班时截断为前 3 班，且状态 / 采集时间 / 来源不变', () => {
    const limited = limitEtaTrips(result(6));
    expect(limited.items.map((item) => item.seq)).toEqual([1, 2, 3]);
    expect(limited.status).toBe('ok');
    expect(limited.fetchedAt).toBe(1_700_000_000_000);
    expect(limited.source).toBe('data.etabus.gov.hk');
  });

  it('不足 3 班时原样返回（不补造班次），空班次同样不变', () => {
    const two = result(2);
    expect(limitEtaTrips(two)).toBe(two);
    const none = result(0);
    expect(limitEtaTrips(none)).toBe(none);
  });
});
