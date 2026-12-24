import { describe, expect, it } from 'vitest';
import type { FavoriteRouteStop, LocalizedText, NormalizedRoute, NormalizedStop, OperatorCode, TransportMode } from '../types/transit';
import type { SearchIndex, SearchIndexRoute, SearchIndexStop } from './loader';
import {
  buildStopRoutesMap,
  compareRouteNumbers,
  createRouteStopFavorite,
  createStopFavorite,
  favoriteToEtaQuery,
  formatDistance,
  haversineMeters,
  rawStopIdFromGlobalId,
  routeStopFavoriteId,
  routeToEtaQuery,
  searchTransitIndex,
  stopFavoriteId,
  stopRefFromFavorite,
} from './query';

function text(zhHant: string, zhHans: string = zhHant, en: string = zhHant): LocalizedText {
  return { zhHant, zhHans, en };
}

const MODE_BY_OPERATOR: Record<OperatorCode, TransportMode> = {
  KMB: 'bus',
  LWB: 'bus',
  CTB: 'bus',
  NLB: 'bus',
  MTR_BUS: 'bus',
  GMB: 'minibus',
  MTR: 'mtr',
  LRT: 'lrt',
};

let stopCounter = 0;

function makeStop(
  operator: OperatorCode,
  rawStopId: string,
  overrides: Partial<NormalizedStop> = {},
): NormalizedStop {
  stopCounter += 1;
  return {
    id: `${operator}:${rawStopId}`,
    operator,
    mode: MODE_BY_OPERATOR[operator],
    rawStopId,
    name: text(`站${stopCounter}`, `站${stopCounter}`, `Stop ${stopCounter}`),
    lat: 22.3,
    lng: 114.1,
    ...overrides,
  };
}

function makeRoute(overrides: Partial<NormalizedRoute> & { id: string; routeNumber: string }): NormalizedRoute {
  return {
    operator: 'KMB',
    mode: 'bus',
    bound: 'O',
    serviceType: '1',
    origin: text('起點', '起点', 'Origin'),
    dest: text('終點', '终点', 'Destination'),
    stopIds: [],
    dataClass: 'B_STATIC',
    ...overrides,
  };
}

function makeIndexRoute(
  overrides: Partial<SearchIndexRoute> & { id: string; routeNumber: string },
): SearchIndexRoute {
  return {
    operator: 'KMB',
    mode: 'bus',
    bound: 'O',
    origin: text('起點', '起点', 'Origin'),
    dest: text('終點', '终点', 'Destination'),
    stopCount: 10,
    ...overrides,
  };
}

function makeSearchIndex(): SearchIndex {
  const routes: SearchIndexRoute[] = [
    makeIndexRoute({
      id: 'KMB:1:O:1',
      routeNumber: '1',
      origin: text('尖沙咀碼頭', '尖沙咀码头', 'Tsim Sha Tsui'),
      dest: text('竹園邨', '竹园邨', 'Chuk Yuen'),
    }),
    makeIndexRoute({ id: 'KMB:10:O:1', routeNumber: '10' }),
    makeIndexRoute({ id: 'KMB:101:O:1', routeNumber: '101' }),
    makeIndexRoute({ id: 'KMB:21:O:1', routeNumber: '21' }),
    makeIndexRoute({
      id: 'MTR:TWL:DOWN:DT',
      routeNumber: 'TWL',
      operator: 'MTR',
      mode: 'mtr',
      bound: 'DOWN',
      serviceType: 'DT',
      origin: text('中環', '中环', 'Central'),
      dest: text('荃灣', '荃湾', 'Tsuen Wan'),
      stopCount: 16,
    }),
  ];
  const stops: SearchIndexStop[] = [
    { id: 'KMB:S1', operator: 'KMB', mode: 'bus', name: text('荃灣站', '荃湾站', 'Tsuen Wan Station') },
    { id: 'MTR:TSW', operator: 'MTR', mode: 'mtr', name: text('荃灣', '荃湾', 'Tsuen Wan') },
    { id: 'KMB:S2', operator: 'KMB', mode: 'bus', name: text('中環街市', '中环街市', 'Central Market') },
  ];
  return { schemaVersion: 1, builtAt: '2026-12-23T00:00:00.000Z', stops, routes };
}

describe('距离计算与格式化', () => {
  it('haversineMeters 计算真实距离且对称', () => {
    expect(haversineMeters(22.3, 114.1, 22.3, 114.1)).toBe(0);
    const small = haversineMeters(22.3, 114.1, 22.301, 114.1);
    expect(small).toBeGreaterThan(110);
    expect(small).toBeLessThan(113);
    expect(haversineMeters(22.3, 114.1, 22.31, 114.12)).toBeCloseTo(
      haversineMeters(22.31, 114.12, 22.3, 114.1),
      6,
    );
    const tswToAdm = haversineMeters(22.373624573, 114.117828872, 22.278735187, 114.165783082);
    expect(tswToAdm).toBeGreaterThan(11_000);
    expect(tswToAdm).toBeLessThan(12_500);
  });

  it('formatDistance 按米/公里切换并处理非法值', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(180)).toBe('180 m');
    expect(formatDistance(999.4)).toBe('999 m');
    expect(formatDistance(999.6)).toBe('1.0 km');
    expect(formatDistance(1234)).toBe('1.2 km');
    expect(formatDistance(15_678)).toBe('15.7 km');
    expect(formatDistance(Number.NaN)).toBe('--');
    expect(formatDistance(-1)).toBe('--');
  });
});

describe('路线号自然排序与站点反向索引', () => {
  it('compareRouteNumbers 按自然顺序排列', () => {
    const input = ['10A', '2', '1', '10', '1A', 'N216', 'A31', 'A2'];
    expect(input.slice().sort(compareRouteNumbers)).toEqual([
      '1',
      '1A',
      '2',
      '10',
      '10A',
      'A2',
      'A31',
      'N216',
    ]);
  });

  it('buildStopRoutesMap 聚合停靠路线并去重、自然排序', () => {
    const routes = [
      makeRoute({ id: 'KMB:10A:O:1', routeNumber: '10A', stopIds: ['KMB:S1'] }),
      makeRoute({ id: 'KMB:2:O:1', routeNumber: '2', stopIds: ['KMB:S1', 'KMB:S2'] }),
      makeRoute({ id: 'KMB:1:O:1', routeNumber: '1', stopIds: ['KMB:S1', 'KMB:S1'] }),
      makeRoute({ id: 'KMB:10:O:1', routeNumber: '10', stopIds: ['KMB:S1'] }),
      makeRoute({ id: 'KMB:1A:O:1', routeNumber: '1A', stopIds: ['KMB:S1'] }),
    ];
    const map = buildStopRoutesMap(routes);
    const atS1 = map.get('KMB:S1') ?? [];
    expect(atS1.map((route) => route.routeNumber)).toEqual(['1', '1A', '2', '10', '10A']);
    expect((map.get('KMB:S2') ?? []).map((route) => route.routeNumber)).toEqual(['2']);
    expect(map.get('KMB:missing')).toBeUndefined();
  });
});

describe('searchTransitIndex 检索与排序优先级', () => {
  const index = makeSearchIndex();

  it('路线号：精确 > 前缀 > 子串，并按自然序', () => {
    const result = searchTransitIndex(index, '1', 'all', 30);
    expect(result.routes.map((route) => route.routeNumber)).toEqual(['1', '10', '101', '21']);
    expect(result.totalMatches).toBe(4);
  });

  it('站名与起讫点匹配，且大小写/空格归一化', () => {
    const result = searchTransitIndex(index, '  荃灣  ', 'all', 30);
    expect(result.routes.map((route) => route.id)).toEqual(['MTR:TWL:DOWN:DT']);
    expect(result.stops.map((stop) => stop.id)).toEqual(['MTR:TSW', 'KMB:S1']);
    expect(result.totalMatches).toBe(3);

    const english = searchTransitIndex(index, '  CENTRAL ', 'all', 30);
    expect(english.routes.map((route) => route.id)).toEqual(['MTR:TWL:DOWN:DT']);
    expect(english.stops.map((stop) => stop.id)).toEqual(['KMB:S2']);
  });

  it('简体「中环」与繁体「中環」均可命中同一路线与站点', () => {
    const simplified = searchTransitIndex(index, '中环', 'all', 30);
    const traditional = searchTransitIndex(index, '中環', 'all', 30);
    expect(simplified.routes.map((route) => route.id)).toEqual(['MTR:TWL:DOWN:DT']);
    expect(simplified.stops.map((stop) => stop.id)).toEqual(['KMB:S2']);
    expect(traditional.routes.map((route) => route.id)).toEqual(['MTR:TWL:DOWN:DT']);
    expect(traditional.stops.map((stop) => stop.id)).toEqual(['KMB:S2']);
  });

  it('制式筛选与 limit 截断、totalMatches 保留截断前数量', () => {
    const busOnly = searchTransitIndex(index, '荃灣', 'bus', 30);
    expect(busOnly.routes).toEqual([]);
    expect(busOnly.stops.map((stop) => stop.id)).toEqual(['KMB:S1']);

    const mtrOnly = searchTransitIndex(index, '荃灣', 'mtr', 30);
    expect(mtrOnly.routes.map((route) => route.id)).toEqual(['MTR:TWL:DOWN:DT']);
    expect(mtrOnly.stops.map((stop) => stop.id)).toEqual(['MTR:TSW']);

    const truncated = searchTransitIndex(index, '1', 'all', 2);
    expect(truncated.routes.map((route) => route.routeNumber)).toEqual(['1', '10']);
    expect(truncated.totalMatches).toBe(4);
  });

  it('统一 bus 筛选同时返回巴士与专线小巴路线/站点，mtr 不混入小巴', () => {
    const mixedIndex: SearchIndex = {
      schemaVersion: 1,
      builtAt: '2026-12-23T00:00:00.000Z',
      routes: [
        ...index.routes,
        makeIndexRoute({
          id: 'GMB:101M:I:1',
          routeNumber: '101M',
          operator: 'GMB',
          mode: 'minibus',
          bound: 'I',
          origin: text('荃灣', '荃湾', 'Tsuen Wan'),
          dest: text('將軍澳', '将军澳', 'Tseung Kwan O'),
        }),
      ],
      stops: [
        ...index.stops,
        {
          id: 'GMB:S1',
          operator: 'GMB',
          mode: 'minibus',
          name: text('荃灣小巴站', '荃湾小巴站', 'Tsuen Wan Minibus Stop'),
        },
      ],
    };

    const busRoutes = searchTransitIndex(mixedIndex, '1', 'bus', 30);
    expect(busRoutes.routes.map((route) => route.routeNumber)).toEqual([
      '1',
      '10',
      '101',
      '101M',
      '21',
    ]);
    expect(busRoutes.routes.some((route) => route.mode === 'bus')).toBe(true);
    expect(busRoutes.routes.some((route) => route.mode === 'minibus')).toBe(true);

    const busStops = searchTransitIndex(mixedIndex, '荃灣', 'bus', 30);
    expect(busStops.stops.map((stop) => stop.mode).sort()).toEqual(['bus', 'minibus']);
    expect(busStops.routes.map((route) => route.id)).toEqual(['GMB:101M:I:1']);

    const mtrRoutes = searchTransitIndex(mixedIndex, '1', 'mtr', 30);
    expect(mtrRoutes.routes.every((route) => route.mode === 'mtr')).toBe(true);
  });

  it('空查询返回空结果', () => {
    expect(searchTransitIndex(index, '   ', 'all', 30)).toEqual({
      routes: [],
      stops: [],
      totalMatches: 0,
    });
  });
});

describe('routeToEtaQuery 安全构造', () => {
  const kmbStop1 = makeStop('KMB', 'S1');
  const kmbStop2 = makeStop('KMB', 'S2');
  const kmbRoute = makeRoute({
    id: 'KMB:1:O:1',
    routeNumber: '1',
    bound: 'O',
    serviceType: '1',
    stopIds: [kmbStop1.id, kmbStop2.id],
  });

  it('KMB / LWB：完整参数正确映射，缺失或非法方向返回 null', () => {
    expect(routeToEtaQuery(kmbRoute, kmbStop1)).toEqual({
      operator: 'KMB',
      stopId: 'S1',
      route: '1',
      serviceType: '1',
      direction: 'O',
    });
    const lwbStop = makeStop('LWB', 'S1');
    expect(
      routeToEtaQuery(
        makeRoute({
          ...kmbRoute,
          id: 'LWB:1:I:1',
          operator: 'LWB',
          bound: 'I',
          stopIds: [lwbStop.id],
        }),
        lwbStop,
      ),
    ).toEqual({
      operator: 'LWB',
      stopId: 'S1',
      route: '1',
      serviceType: '1',
      direction: 'I',
    });
    expect(routeToEtaQuery({ ...kmbRoute, serviceType: undefined }, kmbStop1)).toBeNull();
    expect(routeToEtaQuery({ ...kmbRoute, bound: 'CIRCULAR' }, kmbStop1)).toBeNull();
    expect(routeToEtaQuery(kmbRoute, makeStop('KMB', 'S9'))).toBeNull();
    expect(routeToEtaQuery(kmbRoute, makeStop('CTB', 'S1'))).toBeNull();
  });

  it('CTB / NLB 参数映射与方向校验', () => {
    const ctbStop = makeStop('CTB', '001027');
    const ctbRoute = makeRoute({
      id: 'CTB:1:I',
      operator: 'CTB',
      routeNumber: '1',
      bound: 'I',
      serviceType: undefined,
      stopIds: [ctbStop.id],
    });
    expect(routeToEtaQuery(ctbRoute, ctbStop)).toEqual({
      operator: 'CTB',
      stopId: '001027',
      route: '1',
      direction: 'I',
    });
    expect(routeToEtaQuery({ ...ctbRoute, bound: 'UNKNOWN' }, ctbStop)).toBeNull();

    const nlbStop = makeStop('NLB', '221');
    const nlbRoute = makeRoute({
      id: 'NLB:1:UNKNOWN:2',
      operator: 'NLB',
      routeNumber: '1',
      bound: 'UNKNOWN',
      serviceType: '2',
      stopIds: [nlbStop.id],
    });
    expect(routeToEtaQuery(nlbRoute, nlbStop)).toEqual({
      operator: 'NLB',
      routeId: '2',
      stopId: '221',
    });
    expect(routeToEtaQuery({ ...nlbRoute, serviceType: undefined }, nlbStop)).toBeNull();
  });

  it('MTR / LRT / MTR_BUS 参数映射', () => {
    const mtrStop = makeStop('MTR', 'TSW', { stationCode: 'TSW' });
    const mtrRoute = makeRoute({
      id: 'MTR:TWL:DOWN:DT',
      operator: 'MTR',
      mode: 'mtr',
      routeNumber: 'TWL',
      bound: 'DOWN',
      serviceType: 'DT',
      stopIds: [mtrStop.id],
    });
    expect(routeToEtaQuery(mtrRoute, mtrStop)).toEqual({
      operator: 'MTR',
      line: 'TWL',
      sta: 'TSW',
      direction: 'DOWN',
    });
    const admStop = makeStop('MTR', 'ADM');
    expect(routeToEtaQuery({ ...mtrRoute, stopIds: [admStop.id] }, admStop)).toEqual({
      operator: 'MTR',
      line: 'TWL',
      sta: 'ADM',
      direction: 'DOWN',
    });
    expect(routeToEtaQuery({ ...mtrRoute, bound: 'UNKNOWN' }, mtrStop)).toBeNull();

    const lrtStop = makeStop('LRT', '920');
    const lrtRoute = makeRoute({
      id: 'LRT:505:UNKNOWN:1',
      operator: 'LRT',
      mode: 'lrt',
      routeNumber: '505',
      bound: 'UNKNOWN',
      serviceType: '1',
      stopIds: [lrtStop.id],
    });
    expect(routeToEtaQuery(lrtRoute, lrtStop)).toEqual({
      operator: 'LRT',
      stationId: '920',
      routeNo: '505',
      expectedDest: '終點',
    });

    const busStop = makeStop('MTR_BUS', '506-D010');
    const busRoute = makeRoute({
      id: 'MTR_BUS:506:I',
      operator: 'MTR_BUS',
      routeNumber: '506',
      bound: 'I',
      serviceType: '506',
      stopIds: [busStop.id],
    });
    expect(routeToEtaQuery(busRoute, busStop)).toEqual({
      operator: 'MTR_BUS',
      routeName: '506',
      stopId: '506-D010',
    });
  });

  it('GMB 依据站序推导 routeSeq / stopSeq，未知方向返回 null', () => {
    const stops = ['A', 'B', 'C'].map((raw) => makeStop('GMB', raw));
    const route = makeRoute({
      id: 'GMB:2003240:O',
      operator: 'GMB',
      mode: 'minibus',
      routeNumber: '101M',
      bound: 'O',
      serviceType: '2003240',
      stopIds: stops.map((stop) => stop.id),
    });
    const secondStop = stops[1];
    expect(secondStop).toBeDefined();
    if (!secondStop) return;
    expect(routeToEtaQuery(route, secondStop)).toEqual({
      operator: 'GMB',
      routeId: '2003240',
      routeSeq: '1',
      stopSeq: '2',
    });
    expect(routeToEtaQuery({ ...route, bound: 'UNKNOWN' }, secondStop)).toBeNull();
    expect(routeToEtaQuery({ ...route, serviceType: undefined }, secondStop)).toBeNull();
  });
});

describe('收藏项构造与收藏 → EtaQuery', () => {
  it('收藏 ID 稳定且字段来自真实静态数据', () => {
    const stop = makeStop('KMB', 'S1', { name: text('荃灣站', '荃湾站', 'Tsuen Wan Station') });
    const route = makeRoute({
      id: 'KMB:1:O:1',
      routeNumber: '1',
      serviceType: '1',
      dest: text('竹園邨', '竹园邨', 'Chuk Yuen'),
      stopIds: [stop.id],
    });
    expect(stopFavoriteId(stop.id)).toBe('stop:KMB:S1');
    expect(routeStopFavoriteId(route.id, stop.id)).toBe('route_stop:KMB:1:O:1@KMB:S1');

    const stopFavorite = createStopFavorite(stop, 1000);
    expect(stopFavorite).toMatchObject({
      id: 'stop:KMB:S1',
      kind: 'stop',
      createdAt: 1000,
      operator: 'KMB',
      mode: 'bus',
      stopId: 'KMB:S1',
    });
    expect(stopFavorite.stopName).toEqual(stop.name);

    const routeFavorite = createRouteStopFavorite(route, stop, 2000);
    expect(routeFavorite).toMatchObject({
      id: 'route_stop:KMB:1:O:1@KMB:S1',
      kind: 'route_stop',
      createdAt: 2000,
      routeId: 'KMB:1:O:1',
      routeNumber: '1',
      serviceType: '1',
      bound: 'O',
      operator: 'KMB',
      mode: 'bus',
      stopId: 'KMB:S1',
    });
    expect(routeFavorite.dest).toEqual(route.dest);
    expect(routeFavorite.stopName).toEqual(stop.name);

    const ref = stopRefFromFavorite(routeFavorite);
    expect(ref.rawStopId).toBe('S1');
    expect(rawStopIdFromGlobalId('MTR:TSW', 'MTR')).toBe('TSW');
    expect(rawStopIdFromGlobalId('TSW', 'MTR')).toBe('TSW');
  });

  it('MTR 支线变体按同向兄弟路线推导 destCodes（TKL 寶琳/康城隔离用例）', () => {
    const tko = makeStop('MTR', 'TKO', { stationCode: 'TKO' });
    const lhp = makeStop('MTR', 'LHP', { stationCode: 'LHP' });
    const poa = makeStop('MTR', 'POA', { stationCode: 'POA' });
    const tik = makeStop('MTR', 'TIK', { stationCode: 'TIK' });
    const nop = makeStop('MTR', 'NOP', { stationCode: 'NOP' });
    const base = { operator: 'MTR' as const, mode: 'mtr' as const, routeNumber: 'TKL' };
    const dt = makeRoute({
      ...base,
      id: 'MTR:TKL:DOWN:DT',
      bound: 'DOWN',
      serviceType: 'DT',
      origin: text('寶琳'),
      dest: text('北角'),
      stopIds: [poa.id, tko.id, tik.id, nop.id],
    });
    const tksDown = makeRoute({
      ...base,
      id: 'MTR:TKL:DOWN:TKS-DT',
      bound: 'DOWN',
      serviceType: 'TKS-DT',
      origin: text('康城'),
      dest: text('調景嶺'),
      stopIds: [lhp.id, tko.id, tik.id],
    });
    const ut = makeRoute({
      ...base,
      id: 'MTR:TKL:UP:UT',
      bound: 'UP',
      serviceType: 'UT',
      origin: text('北角'),
      dest: text('寶琳'),
      stopIds: [nop.id, tik.id, tko.id, poa.id],
    });
    const tksUp = makeRoute({
      ...base,
      id: 'MTR:TKL:UP:TKS-UT',
      bound: 'UP',
      serviceType: 'TKS-UT',
      origin: text('調景嶺'),
      dest: text('康城'),
      stopIds: [tik.id, tko.id, lhp.id],
    });
    const all = [dt, tksDown, ut, tksUp];
    expect(routeToEtaQuery(dt, tko, all)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'DOWN',
      destCodes: ['NOP'],
    });
    expect(routeToEtaQuery(tksDown, tko, all)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'DOWN',
      destCodes: ['TIK', 'NOP'],
    });
    expect(routeToEtaQuery(ut, tko, all)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'UP',
      destCodes: ['POA'],
    });
    expect(routeToEtaQuery(tksUp, tko, all)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'UP',
      destCodes: ['LHP'],
    });
    // 无路线列表上下文时不过滤（保持兼容）
    expect(routeToEtaQuery(ut, tko)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'UP',
    });

    const fav: FavoriteRouteStop = {
      id: 'route_stop:MTR:TKL:UP:TKS-UT@MTR:TKO',
      kind: 'route_stop',
      createdAt: 1,
      operator: 'MTR',
      mode: 'mtr',
      routeId: 'MTR:TKL:UP:TKS-UT',
      routeNumber: 'TKL',
      stopId: 'MTR:TKO',
      serviceType: 'TKS-UT',
      bound: 'UP',
      dest: text('康城'),
      stopName: text('將軍澳'),
    };
    expect(favoriteToEtaQuery(fav, all)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'UP',
      destCodes: ['LHP'],
    });
    expect(favoriteToEtaQuery(fav)).toEqual({
      operator: 'MTR',
      line: 'TKL',
      sta: 'TKO',
      direction: 'UP',
    });
  });

  it('favoriteToEtaQuery 为常见运营商还原查询，GMB 需路线站序', () => {
    const base: FavoriteRouteStop = {
      id: 'route_stop:KMB:1:O:1@KMB:S1',
      kind: 'route_stop',
      createdAt: 1,
      operator: 'KMB',
      mode: 'bus',
      routeId: 'KMB:1:O:1',
      routeNumber: '1',
      stopId: 'KMB:S1',
      serviceType: '1',
      bound: 'O',
      dest: text('竹園邨'),
      stopName: text('荃灣站'),
    };
    expect(favoriteToEtaQuery(base)).toEqual({
      operator: 'KMB',
      stopId: 'S1',
      route: '1',
      serviceType: '1',
      direction: 'O',
    });
    expect(favoriteToEtaQuery({ ...base, serviceType: undefined })).toBeNull();

    const mtrFavorite: FavoriteRouteStop = {
      ...base,
      id: 'route_stop:MTR:TWL:DOWN:DT@MTR:TSW',
      operator: 'MTR',
      mode: 'mtr',
      routeId: 'MTR:TWL:DOWN:DT',
      routeNumber: 'TWL',
      stopId: 'MTR:TSW',
      serviceType: 'DT',
      bound: 'DOWN',
      stopName: text('荃灣'),
    };
    expect(favoriteToEtaQuery(mtrFavorite)).toEqual({
      operator: 'MTR',
      line: 'TWL',
      sta: 'TSW',
      direction: 'DOWN',
    });

    const gmbFavorite: FavoriteRouteStop = {
      ...base,
      id: 'route_stop:GMB:2003240:O@GMB:B',
      operator: 'GMB',
      mode: 'minibus',
      routeId: 'GMB:2003240:O',
      routeNumber: '101M',
      stopId: 'GMB:B',
      serviceType: '2003240',
      bound: 'O',
    };
    expect(favoriteToEtaQuery(gmbFavorite)).toBeNull();
    const gmbRoutes = [
      makeRoute({
        id: 'GMB:2003240:O',
        operator: 'GMB',
        mode: 'minibus',
        routeNumber: '101M',
        serviceType: '2003240',
        stopIds: ['GMB:A', 'GMB:B', 'GMB:C'],
      }),
    ];
    expect(favoriteToEtaQuery(gmbFavorite, gmbRoutes)).toEqual({
      operator: 'GMB',
      routeId: '2003240',
      routeSeq: '1',
      stopSeq: '2',
    });
  });
});
