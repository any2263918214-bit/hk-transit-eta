import { describe, expect, it } from 'vitest';
import type { EtaFetchResult, EtaPrediction, EtaStatus, NormalizedRoute } from '../types/transit';
import {
  MAX_PROBED_ROUTES_PER_CARD,
  probeRoutesInBatches,
  sortRoutesByLiveEta,
  type RouteEtaState,
} from './etaSort';

const text = (value: string) => ({ zhHant: value, zhHans: value, en: value });

const makeRoute = (routeNumber: string, id = `KMB:${routeNumber}:O:1`): NormalizedRoute => ({
  id,
  operator: 'KMB',
  mode: 'bus',
  routeNumber,
  bound: 'O',
  origin: text('起點'),
  dest: text('終點'),
  stopIds: [],
  dataClass: 'B_STATIC',
});

const prediction = (
  minutesLeft: number | null,
  isScheduled = false,
  seq = 1,
): EtaPrediction => ({
  seq,
  etaTimestamp: null,
  minutesLeft,
  isScheduled,
  dataClass: 'A_REALTIME',
});

const result = (status: EtaStatus, items: EtaPrediction[] = []): EtaFetchResult => ({
  status,
  items,
  fetchedAt: 1_700_000_000_000,
  source: 'test',
});

describe('sortRoutesByLiveEta', () => {
  it('按 Tier 0 > Tier 1 > Tier 2 > Tier 3 排序，且同分钟实时优先于计划', () => {
    const routes = [
      makeRoute('10'),
      makeRoute('3A'),
      makeRoute('3B'),
      makeRoute('3C'),
      makeRoute('6'),
      makeRoute('0'),
      makeRoute('2'),
      makeRoute('4'),
      makeRoute('1'),
      makeRoute('7'),
      makeRoute('8'),
      makeRoute('9'),
      makeRoute('11'),
      makeRoute('12'),
      makeRoute('14'),
      makeRoute('3'),
      makeRoute('13'),
    ];
    const states: Record<string, RouteEtaState> = {
      '0': result('ok', [prediction(0)]),
      '3A': result('ok', [prediction(3, true)]),
      '3B': result('ok', [prediction(3, false)]),
      '3C': result('ok', [prediction(3, false)]),
      '6': result('stale', [prediction(6)]),
      '10': result('ok', [prediction(10)]),
      '2': 'loading',
      // 4 未探测（undefined）
      '1': result('empty'),
      '7': result('error'),
      '8': result('timeout'),
      '9': result('cors_blocked'),
      '11': result('stale'),
      '12': result('ok', [prediction(null)]),
      '14': result('ok'),
      '3': result('ended'),
      '13': result('ended'),
    };

    const sorted = sortRoutesByLiveEta(routes, (route) => states[route.routeNumber]);

    expect(sorted.map((route) => route.routeNumber)).toEqual([
      '0',
      '3B',
      '3C',
      '3A',
      '6',
      '10',
      '2',
      '4',
      '1',
      '7',
      '8',
      '9',
      '11',
      '12',
      '14',
      '3',
      '13',
    ]);
  });

  it('不修改输入数组，返回原路线对象的新数组', () => {
    const first = makeRoute('10');
    const second = makeRoute('2');
    const third = makeRoute('1');
    const routes = [first, second, third];
    const originalOrder = [...routes];
    const states: Record<string, RouteEtaState> = {
      '10': result('ok', [prediction(8)]),
      '2': result('ok', [prediction(1)]),
      '1': result('empty'),
    };

    const sorted = sortRoutesByLiveEta(routes, (route) => states[route.routeNumber]);

    expect(routes).toEqual(originalOrder);
    expect(routes[0]).toBe(first);
    expect(sorted).not.toBe(routes);
    expect(sorted.map((route) => route.routeNumber)).toEqual(['2', '10', '1']);
  });

  it('全为 ended 或全为 loading 时保持自然排序', () => {
    const endedRoutes = [makeRoute('10'), makeRoute('2'), makeRoute('1A')].map((route) => ({
      ...route,
      id: `KMB:${route.routeNumber}:I:1`,
    }));
    const loadingRoutes = [makeRoute('10'), makeRoute('2'), makeRoute('1A')];

    expect(
      sortRoutesByLiveEta(endedRoutes, () => result('ended')).map((route) => route.routeNumber),
    ).toEqual(['1A', '2', '10']);
    expect(sortRoutesByLiveEta(loadingRoutes, () => 'loading').map((route) => route.routeNumber)).toEqual([
      '1A',
      '2',
      '10',
    ]);
  });

  it('路线号相同时以 route.id 作为兜底顺序', () => {
    const routes = [makeRoute('43A', 'KMB:43A:I:1'), makeRoute('43A', 'KMB:43A:O:1')];
    const states: Record<string, RouteEtaState> = {
      'KMB:43A:I:1': result('ok', [prediction(4)]),
      'KMB:43A:O:1': result('ok', [prediction(4)]),
    };

    expect(
      sortRoutesByLiveEta(routes, (route) => states[route.id]).map((route) => route.id),
    ).toEqual(['KMB:43A:I:1', 'KMB:43A:O:1']);
  });
});

const makeRoutes = (count: number): NormalizedRoute[] =>
  Array.from({ length: count }, (_, index) => makeRoute(String(index + 1)));

function runBatchRecorder(
  responses: Record<string, RouteEtaState>,
  calls: string[][],
  afterBatch?: () => void,
) {
  return async (batch: readonly NormalizedRoute[]): Promise<ReadonlyMap<string, RouteEtaState>> => {
    calls.push(batch.map((route) => route.routeNumber));
    const entries = new Map<string, RouteEtaState>();
    for (const route of batch) {
      entries.set(route.id, responses[route.routeNumber] ?? 'loading');
    }
    if (afterBatch) afterBatch();
    return entries;
  };
}

describe('probeRoutesInBatches', () => {
  it('前 3 条都有班次时仅发 3 次请求并立即停止', async () => {
    const calls: string[][] = [];
    const routes = makeRoutes(12);
    const live = result('ok', [prediction(5)]);
    const probe = await probeRoutesInBatches({
      routes,
      runBatch: runBatchRecorder({ '1': live, '2': live, '3': live }, calls),
      isCurrent: () => true,
    });

    expect(calls).toEqual([['1', '2', '3']]);
    expect(probe.stopReason).toBe('enough-live');
    expect(probe.liveCount).toBe(3);
    expect(probe.probedRoutes.map((route) => route.routeNumber)).toEqual(['1', '2', '3']);
  });

  it('前 2 条收车时补探第 2 批，凑够 3 条有班次立即停止', async () => {
    const calls: string[][] = [];
    const routes = makeRoutes(12);
    const live = result('ok', [prediction(4)]);
    const probe = await probeRoutesInBatches({
      routes,
      runBatch: runBatchRecorder(
        {
          '1': result('ended'),
          '2': result('ended'),
          '3': live,
          '4': live,
          '5': live,
          '6': result('ended'),
        },
        calls,
      ),
      isCurrent: () => true,
    });

    expect(calls).toEqual([
      ['1', '2', '3'],
      ['4', '5', '6'],
    ]);
    expect(probe.stopReason).toBe('enough-live');
    expect(probe.liveCount).toBe(3);
    expect(probe.probedRoutes).toHaveLength(6);
  });

  it('大站全部无班次时最多探测 9 条，不触达第 10 条', async () => {
    const calls: string[][] = [];
    const routes = makeRoutes(74);
    const ended = result('ended');
    const responses: Record<string, RouteEtaState> = {};
    for (const route of routes) responses[route.routeNumber] = ended;

    const probe = await probeRoutesInBatches({
      routes,
      runBatch: runBatchRecorder(responses, calls),
      isCurrent: () => true,
    });

    expect(calls).toEqual([
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
    ]);
    expect(calls.flat()).toHaveLength(MAX_PROBED_ROUTES_PER_CARD);
    expect(probe.stopReason).toBe('max-probed');
    expect(probe.liveCount).toBe(0);
    expect(probe.probedRoutes.map((route) => route.routeNumber)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
  });

  it('批次完成后会话失效时立即标为 stale，不再发下一批', async () => {
    const calls: string[][] = [];
    const routes = makeRoutes(12);
    let current = true;
    const probe = await probeRoutesInBatches({
      routes,
      runBatch: runBatchRecorder(
        { '1': result('ended'), '2': result('ended'), '3': result('ended') },
        calls,
        () => {
          current = false;
        },
      ),
      isCurrent: () => current,
    });

    expect(calls).toEqual([['1', '2', '3']]);
    expect(probe.stopReason).toBe('stale');
  });
});
