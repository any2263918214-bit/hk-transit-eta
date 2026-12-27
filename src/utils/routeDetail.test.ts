import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NearbyStopCard } from '../components/NearbyStopCard';
import type {
  EtaFetchResult,
  EtaPrediction,
  NormalizedRoute,
  NormalizedStop,
} from '../types/transit';
import {
  buildRouteVariantLabels,
  collectRouteVariants,
  etaCardColumnsClass,
  filterBoardableRoutesAtStop,
  isBoardableRouteAtStop,
  isCircularRoute,
  limitEtaTrips,
  selectEtaWindowIndices,
  shouldShowDirectionSwitch,
} from './routeDetail';
import { buildStopRoutesMap } from '../data/query';
import { pickLocalized } from './timeFormat';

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


describe('isBoardableRouteAtStop / filterBoardableRoutesAtStop（非循环线终点到达兜底）', () => {
  const route = (overrides: Partial<NormalizedRoute>): NormalizedRoute => ({
    ...makeRoute('荃灣(川龍街)', '安蔭邨(安捷街)', 'O'),
    id: 'GMB:TEST:O',
    operator: 'GMB',
    mode: 'minibus',
    stopIds: ['GMB:S1', 'GMB:S2', 'GMB:S3'],
    ...overrides,
  });

  it('非循环线在起点/中途站可上车，在末站终点到达被过滤', () => {
    const nonCircular = route({});
    expect(isBoardableRouteAtStop(nonCircular, 'GMB:S1')).toBe(true);
    expect(isBoardableRouteAtStop(nonCircular, 'GMB:S2')).toBe(true);
    expect(isBoardableRouteAtStop(nonCircular, 'GMB:S3')).toBe(false);
    expect(filterBoardableRoutesAtStop([nonCircular], 'GMB:S3')).toEqual([]);
  });

  it('循环线（bound=CIRCULAR / 目的地含循環線 / 起讫点同名）末站保留；单站路线与未知站处理正确', () => {
    const circularBound = route({ id: 'GMB:C1:O', bound: 'CIRCULAR' });
    const circularDest = route({
      id: 'GMB:C2:O',
      dest: text('安蔭邨(循環線)'),
    });
    const circularSame = route({ id: 'GMB:C3:O', origin: text('荃灣'), dest: text('荃灣') });
    expect(isBoardableRouteAtStop(circularBound, 'GMB:S3')).toBe(true);
    expect(isBoardableRouteAtStop(circularDest, 'GMB:S3')).toBe(true);
    expect(isBoardableRouteAtStop(circularSame, 'GMB:S3')).toBe(true);

    const singleStop = route({ id: 'GMB:SINGLE:O', stopIds: ['GMB:S1'] });
    expect(isBoardableRouteAtStop(singleStop, 'GMB:S1')).toBe(true);
    expect(isBoardableRouteAtStop(nonCircularSafe(), 'GMB:MISSING')).toBe(false);
  });

  function nonCircularSafe() {
    return route({ id: 'GMB:SAFE:O' });
  }
});

describe('buildRouteVariantLabels（方向切换条按钮文案唯一）', () => {
  const variant = (overrides: Partial<NormalizedRoute>): NormalizedRoute => ({
    ...makeRoute('A', '同一目的地', 'O'),
    id: 'KMB:30:O:1',
    ...overrides,
  });

  it('同目的地同 serviceType 但 bound 不同时，追加 O/I 区分', () => {
    const variants = [
      variant({ id: 'KMB:30:O:1', bound: 'O', serviceType: '1', origin: text('甲') }),
      variant({ id: 'KMB:30:I:1', bound: 'I', serviceType: '1', origin: text('乙') }),
    ];
    const labels = buildRouteVariantLabels(variants, 'zh-HK');
    expect(labels.get('KMB:30:O:1')).toBe('同一目的地 · 1 · O');
    expect(labels.get('KMB:30:I:1')).toBe('同一目的地 · 1 · I');
    expect(new Set(labels.values()).size).toBe(2);
  });

  it('同目的地多班次：保留 serviceType 区分；完全同名时 continue 兜底，绝不产生重复按钮', () => {
    const variants = [
      variant({ id: 'KMB:30:O:1', bound: 'O', serviceType: '1', origin: text('甲') }),
      variant({ id: 'KMB:30:I:1', bound: 'I', serviceType: '1', origin: text('乙') }),
      variant({ id: 'KMB:30:I:2', bound: 'I', serviceType: '2', origin: text('丙') }),
    ];
    const labels = buildRouteVariantLabels(variants, 'zh-HK');
    expect(labels.get('KMB:30:O:1')).toBe('同一目的地 · 1 · O');
    expect(labels.get('KMB:30:I:1')).toBe('同一目的地 · 1 · I');
    expect(labels.get('KMB:30:I:2')).toBe('同一目的地 · 2');
    expect(new Set(labels.values()).size).toBe(3);

    const twins = [
      variant({ id: 'GMB:X:O', bound: 'O', serviceType: '9', origin: text('甲') }),
      variant({ id: 'GMB:X:I', bound: 'UNKNOWN', serviceType: '9', origin: text('甲') }),
    ];
    const twinLabels = buildRouteVariantLabels(twins, 'zh-HK');
    expect(new Set(twinLabels.values()).size).toBe(2);
    expect(twinLabels.get('GMB:X:I')).toBe('同一目的地 · 9 · 甲 · GMB:X:I');
  });
});

describe('83A 真实静态索引回归（GMB:2008587:O / I × 荃灣(川龍街)）', () => {
  const routes = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/data/routes-gmb.json'), 'utf8'),
  ) as NormalizedRoute[];
  const stops = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/data/stops-gmb.json'), 'utf8'),
  ) as NormalizedStop[];

  it('修复后 I 变体 origin=安蔭邨(安捷街)、dest=荃灣(川龍街)，繁/简/英三语一致且与首末站匹配', () => {
    const outward = routes.find((route) => route.id === 'GMB:2008587:O');
    const inward = routes.find((route) => route.id === 'GMB:2008587:I');
    expect(outward).toBeDefined();
    expect(inward).toBeDefined();
    expect(outward?.origin).toEqual({
      zhHant: '荃灣(川龍街)',
      zhHans: '荃湾(川龙街)',
      en: 'Tsuen Wan (Chuen Lung Street)',
    });
    expect(outward?.dest).toEqual({
      zhHant: '安蔭邨(安捷街)',
      zhHans: '安荫邨(安捷街)',
      en: 'On Yam Estate (On Chit Street)',
    });
    expect(inward?.origin).toEqual(outward?.dest);
    expect(inward?.dest).toEqual(outward?.origin);

    const stopName = (id: string) => stops.find((stop) => stop.id === id)?.name;
    expect(inward?.stopIds[0]).toBe('GMB:20016703');
    expect(inward?.stopIds[inward.stopIds.length - 1]).toBe('GMB:20016696');
    expect(inward?.origin).toEqual(stopName('GMB:20016703'));
    expect(inward?.dest).toEqual(stopName('GMB:20016696'));
  });

  it('荃灣(川龍街) 过滤终点到达变体后仅剩 1 行 83A 往 安蔭邨(安捷街)，Nearby 卡片不再出现两行', () => {
    const stopId = 'GMB:20016696';
    const stop = stops.find((item) => item.id === stopId);
    expect(stop).toBeDefined();
    const routesAtStop = buildStopRoutesMap(routes).get(stopId) ?? [];
    const raw83A = routesAtStop.filter((route) => route.routeNumber === '83A');
    expect(raw83A.some((route) => route.id === 'GMB:2008587:I')).toBe(true);

    const boardable = filterBoardableRoutesAtStop(routesAtStop, stopId);
    const boardable83A = boardable.filter((route) => route.routeNumber === '83A');
    expect(boardable83A).toHaveLength(1);
    expect(boardable83A[0]?.id).toBe('GMB:2008587:O');
    expect(pickLocalized(boardable83A[0]?.dest, 'zh-HK')).toBe('安蔭邨(安捷街)');
    expect(boardable.some((route) => route.id === 'GMB:2008587:I')).toBe(false);

    const eta: EtaFetchResult = {
      status: 'ok',
      items: [
        {
          seq: 1,
          etaTimestamp: '2026-12-27T12:10:00+08:00',
          minutesLeft: 5,
          isScheduled: false,
          dataClass: 'A_REALTIME',
          routeNumber: '83A',
          direction: '安蔭邨(安捷街)',
        },
      ],
      fetchedAt: Date.parse('2026-12-27T12:05:00+08:00'),
      source: 'test',
    };
    const html = renderToStaticMarkup(
      createElement(NearbyStopCard, {
        stop: stop as NormalizedStop,
        distance: 120,
        rank: 0,
        locale: 'zh-HK',
        eta: {
          loading: false,
          failed: false,
          routeTotal: boardable.length,
          rows: boardable83A.map((route) => ({ route, entry: eta })),
          probedRouteIds: boardable83A.map((route) => route.id),
        },
        lazyLoad: false,
        onRequestEta: () => undefined,
        onOpenStop: () => undefined,
        onOpenRoute: () => undefined,
        favoriteActive: false,
        onToggleFavorite: () => undefined,
      }),
    );
    expect((html.match(/<li/g) ?? []).length).toBe(1);
    expect(html).toContain('83A');
    expect(html).toContain('>往<');
    expect(html).toContain('安蔭邨(安捷街)');
    expect((html.match(/text-route-dest/g) ?? []).length).toBe(1);
  });
});
