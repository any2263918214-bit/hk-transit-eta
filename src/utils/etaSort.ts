import { compareRouteNumbers } from '../data/query';
import type { EtaFetchResult, NormalizedRoute } from '../types/transit';

/** 车站卡片正面固定展示的路线数 */
export const CARD_DISPLAY_ROUTES = 3;
/** 单次补探批次并发请求的路线数 */
export const PROBE_BATCH_SIZE = 3;
/** 单张卡片自动补探的硬上限（最多 3 批共 9 条） */
export const MAX_PROBED_ROUTES_PER_CARD = 9;

export type RouteEtaState = EtaFetchResult | 'loading' | undefined;
export type RouteEtaStateGetter = (route: NormalizedRoute) => RouteEtaState;

type RouteEtaTier = 0 | 1 | 2 | 3;

interface RouteEtaSortKey {
  tier: RouteEtaTier;
  minutes: number;
  /** 同分钟时实时（0）优先于计划（1） */
  scheduledRank: number;
}

function classifyRouteEta(state: RouteEtaState): RouteEtaSortKey {
  if (state === undefined || state === 'loading') {
    return { tier: 1, minutes: 0, scheduledRank: 0 };
  }
  if (state.status === 'ended') {
    return { tier: 3, minutes: 0, scheduledRank: 0 };
  }
  if (state.status === 'ok' || state.status === 'stale') {
    const first = state.items[0];
    if (
      first !== undefined &&
      first.minutesLeft !== null &&
      Number.isFinite(first.minutesLeft)
    ) {
      return {
        tier: 0,
        minutes: Math.max(0, first.minutesLeft),
        scheduledRank: first.isScheduled ? 1 : 0,
      };
    }
  }
  return { tier: 2, minutes: 0, scheduledRank: 0 };
}

/** 仅当状态属于 Tier 0（有真实可搭班次）时返回 true */
export function isLiveEtaState(state: RouteEtaState): boolean {
  return classifyRouteEta(state).tier === 0;
}

function compareNaturalRoutes(a: NormalizedRoute, b: NormalizedRoute): number {
  return compareRouteNumbers(a.routeNumber, b.routeNumber) || a.id.localeCompare(b.id);
}

interface DecoratedRoute {
  route: NormalizedRoute;
  key: RouteEtaSortKey;
}

function compareDecoratedRoutes(a: DecoratedRoute, b: DecoratedRoute): number {
  if (a.key.tier !== b.key.tier) return a.key.tier - b.key.tier;
  if (a.key.tier === 0) {
    if (a.key.minutes !== b.key.minutes) return a.key.minutes - b.key.minutes;
    if (a.key.scheduledRank !== b.key.scheduledRank) {
      return a.key.scheduledRank - b.key.scheduledRank;
    }
  }
  return compareNaturalRoutes(a.route, b.route);
}

/**
 * 按 4 级优先级排序停靠路线（纯函数，不修改输入数组）：
 * - Tier 0：有真实可搭班次（ok / 有班次的 stale 且首班分钟数有效），按分钟升序、同分钟实时优先、再自然排序
 * - Tier 1：loading / 尚未探测
 * - Tier 2：empty / error / timeout / cors_blocked / 首班分钟数未知
 * - Tier 3：ended
 */
export function sortRoutesByLiveEta(
  routes: readonly NormalizedRoute[],
  getEtaState: RouteEtaStateGetter,
): NormalizedRoute[] {
  return routes
    .map((route) => ({ route, key: classifyRouteEta(getEtaState(route)) }))
    .sort(compareDecoratedRoutes)
    .map((item) => item.route);
}

export type ProbeStopReason = 'enough-live' | 'max-probed' | 'exhausted' | 'stale';

export interface ProbeRoutesOptions {
  /** 按自然顺序排列的该站全部路线 */
  routes: readonly NormalizedRoute[];
  /** 执行单批请求并返回该批 route.id → ETA 状态 */
  runBatch: (batch: readonly NormalizedRoute[]) => Promise<ReadonlyMap<string, RouteEtaState>>;
  /** 当前请求是否仍属于有效会话（切换制式/锚点或卸载后返回 false） */
  isCurrent: () => boolean;
  batchSize?: number;
  maxProbedRoutes?: number;
  requiredLiveRoutes?: number;
}

export interface ProbeRoutesResult {
  stopReason: ProbeStopReason;
  probedRoutes: NormalizedRoute[];
  entries: ReadonlyMap<string, RouteEtaState>;
  liveCount: number;
}

function snapshotProbe(
  stopReason: ProbeStopReason,
  probedRoutes: NormalizedRoute[],
  entries: Map<string, RouteEtaState>,
  liveCount: number,
): ProbeRoutesResult {
  return {
    stopReason,
    probedRoutes: [...probedRoutes],
    entries: new Map(entries),
    liveCount,
  };
}

/**
 * 有硬上限的分批补探：
 * 每批最多 batchSize 条，批次完成后校验 isCurrent 再决定是否继续；
 * 已探测到 requiredLiveRoutes 条有班次路线立即停止，最多探测 maxProbedRoutes 条。
 */
export async function probeRoutesInBatches(options: ProbeRoutesOptions): Promise<ProbeRoutesResult> {
  const batchSize = Math.max(1, options.batchSize ?? PROBE_BATCH_SIZE);
  const maxProbedRoutes = Math.max(1, options.maxProbedRoutes ?? MAX_PROBED_ROUTES_PER_CARD);
  const requiredLiveRoutes = Math.max(1, options.requiredLiveRoutes ?? CARD_DISPLAY_ROUTES);
  const { routes, isCurrent } = options;
  const entries = new Map<string, RouteEtaState>();
  const probedRoutes: NormalizedRoute[] = [];
  let liveCount = 0;

  if (!isCurrent()) {
    return snapshotProbe('stale', probedRoutes, entries, liveCount);
  }

  while (probedRoutes.length < routes.length && probedRoutes.length < maxProbedRoutes) {
    if (!isCurrent()) {
      return snapshotProbe('stale', probedRoutes, entries, liveCount);
    }
    const end = Math.min(probedRoutes.length + batchSize, maxProbedRoutes, routes.length);
    const batch = routes.slice(probedRoutes.length, end);
    const batchEntries = await options.runBatch(batch);
    if (!isCurrent()) {
      return snapshotProbe('stale', probedRoutes, entries, liveCount);
    }
    for (const route of batch) {
      probedRoutes.push(route);
      entries.set(route.id, batchEntries.get(route.id));
    }
    liveCount = probedRoutes.reduce(
      (count, route) => count + (isLiveEtaState(entries.get(route.id)) ? 1 : 0),
      0,
    );
    if (liveCount >= requiredLiveRoutes) {
      return snapshotProbe('enough-live', probedRoutes, entries, liveCount);
    }
  }

  if (probedRoutes.length >= maxProbedRoutes && probedRoutes.length < routes.length) {
    return snapshotProbe('max-probed', probedRoutes, entries, liveCount);
  }
  return snapshotProbe('exhausted', probedRoutes, entries, liveCount);
}
