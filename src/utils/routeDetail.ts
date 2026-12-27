import type { EtaFetchResult, Locale, NormalizedRoute, OperatorCode } from '../types/transit';
import { pickLocalized } from './timeFormat';

export const DEFAULT_ETA_WINDOW_RADIUS = 4;
export const DEFAULT_ETA_WINDOW_MAX = 9;
/** 展开面板最多展示的班次数（第 1 / 2 / 3 班） */
export const DEFAULT_ACCORDION_TRIP_LIMIT = 3;
/** 首屏窗口拉取后，放行 IntersectionObserver 补齐「已滚到可见区域但不在窗口内」站点的延迟 */
export const INITIAL_OBSERVER_SETTLE_MS = 600;

/**
 * 计算首屏自动拉取 ETA 的站点索引窗口（默认高亮站 ±4，最多 9 个请求）。
 * - 有高亮站：以高亮站为中心向两侧各扩展 radius，并限制总数不超过 max
 * - 无高亮站：从起点开始取前 max 个站
 * - 其余站由 IntersectionObserver 滚动可见或点击展开时按需拉取
 */
export function selectEtaWindowIndices(
  stopCount: number,
  highlightedIndex: number | null = null,
  radius: number = DEFAULT_ETA_WINDOW_RADIUS,
  max: number = DEFAULT_ETA_WINDOW_MAX,
): number[] {
  if (stopCount <= 0 || radius < 0 || max < 1) return [];
  if (highlightedIndex === null) {
    const end = Math.min(stopCount - 1, max - 1);
    return Array.from({ length: end + 1 }, (_, offset) => offset);
  }
  const center = Math.min(Math.max(0, Math.floor(highlightedIndex)), stopCount - 1);
  const start = Math.max(0, center - radius);
  const end = Math.min(stopCount - 1, center + radius, start + max - 1);
  return Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
}

/**
 * 展开面板顶部网格列数：按实际返回班次数 1 / 2 / 3 动态等分（0 班或异常按 1 列占位）。
 */
export function etaCardColumnsClass(tripCount: number): string {
  if (tripCount <= 1) return 'grid-cols-1';
  if (tripCount === 2) return 'grid-cols-2';
  return 'grid-cols-3';
}

/**
 * 收集同一运营商、同一路线号在静态索引中的全部方向/班次变体，按 bound → serviceType → id 稳定排序。
 * - GMB 专线小巴存在跨区同号不同路线（routeId 不同）：传入 anchorRouteId 时仅保留与其同一
 *   serviceType（官方 routeId）家族的变体，杜绝港岛 69 与九龙 69 混入同一方向切换条。
 * - 只返回索引真实存在的条目，不臆造对向方向。
 */
export function collectRouteVariants(
  routes: readonly NormalizedRoute[],
  operator: OperatorCode,
  routeNumber: string,
  anchorRouteId?: string,
): NormalizedRoute[] {
  let candidates = routes.filter(
    (route) => route.operator === operator && route.routeNumber === routeNumber,
  );
  if (operator === 'GMB' && anchorRouteId) {
    const anchor = routes.find(
      (route) => route.id === anchorRouteId && route.operator === 'GMB',
    );
    if (!anchor) return [];
    const family = anchor.serviceType?.trim();
    candidates = family
      ? candidates.filter((route) => route.serviceType?.trim() === family)
      : [anchor];
  }
  return candidates.sort(
    (a, b) =>
      a.bound.localeCompare(b.bound) ||
      (a.serviceType ?? '').localeCompare(b.serviceType ?? '') ||
      a.id.localeCompare(b.id),
  );
}

/**
 * 仅当索引中实际存在 >= 2 个方向/班次变体时才渲染方向切换条；
 * 单向线 / 循环线（如九巴 31，variants.length === 1）必须自动隐藏切换条。
 */
export function shouldShowDirectionSwitch(variants: readonly NormalizedRoute[]): boolean {
  return variants.length >= 2;
}

/**
 * 展开面板只保留最近 N 班（默认 3 班），其余字段（状态、采集时间、来源）原样保留。
 */
export function limitEtaTrips(
  result: EtaFetchResult,
  max: number = DEFAULT_ACCORDION_TRIP_LIMIT,
): EtaFetchResult {
  if (max < 1 || result.items.length <= max) return result;
  return { ...result, items: result.items.slice(0, max) };
}

/** 依据官方起讫点/方向判断循环线，不臆造对向方向 */
export function isCircularRoute(route: NormalizedRoute, locale: Locale): boolean {
  if (route.bound === 'CIRCULAR') return true;
  const origin = pickLocalized(route.origin, locale);
  const dest = pickLocalized(route.dest, locale);
  if (/循環線|循环线|circular/i.test(dest)) return true;
  return origin.length > 0 && origin === dest;
}

const CIRCULAR_ROUTE_MARKER = /循環線|循环线|circular/i;

/** 与界面语言无关的循环线判断：任一语言出现环线标记，或三语起讫点同名 */
function isCircularRouteAnyLocale(route: NormalizedRoute): boolean {
  if (route.bound === 'CIRCULAR') return true;
  const origins = [route.origin.zhHant, route.origin.zhHans, route.origin.en];
  const dests = [route.dest.zhHant, route.dest.zhHans, route.dest.en];
  if (dests.some((value) => CIRCULAR_ROUTE_MARKER.test(value ?? ''))) return true;
  return origins.some((origin, index) => {
    const value = origin.trim();
    return value.length > 0 && value === (dests[index] ?? '').trim();
  });
}

/**
 * 非循环线路的末站是终点到达变体，不应作为「附近可上车班次」展示。
 * 单站路线与循环线不受此过滤影响；未知站点返回 false。
 */
export function isBoardableRouteAtStop(route: NormalizedRoute, stopId: string): boolean {
  const stopIndex = route.stopIds.indexOf(stopId);
  if (stopIndex < 0) return false;
  if (route.stopIds.length <= 1 || stopIndex !== route.stopIds.length - 1) return true;
  return isCircularRouteAnyLocale(route);
}

export function filterBoardableRoutesAtStop(
  routes: readonly NormalizedRoute[],
  stopId: string,
): NormalizedRoute[] {
  return routes.filter((route) => isBoardableRouteAtStop(route, stopId));
}

/**
 * 方向切换条标签：
 * - 默认目的地；同目的地多班次时追加 serviceType
 * - 若拼接后仍重复，依次补充 bound（O/I）与 origin，最后用 variant.id 兜底，保证按钮文案唯一
 */
export function buildRouteVariantLabels(
  variants: readonly NormalizedRoute[],
  locale: Locale,
): Map<string, string> {
  const destinations = new Map<string, string>();
  const destCounts = new Map<string, number>();
  for (const variant of variants) {
    const destination = pickLocalized(variant.dest, locale).trim();
    destinations.set(variant.id, destination);
    destCounts.set(destination, (destCounts.get(destination) ?? 0) + 1);
  }

  const labels = new Map<string, string>();
  for (const variant of variants) {
    const destination = destinations.get(variant.id) ?? '';
    const duplicateDest = (destCounts.get(destination) ?? 0) > 1;
    labels.set(
      variant.id,
      duplicateDest && variant.serviceType?.trim()
        ? `${destination} · ${variant.serviceType.trim()}`
        : destination,
    );
  }

  const uniqueLabelsForGroup = (ids: string[], append: (id: string, label: string) => string) => {
    const groups = new Map<string, string[]>();
    for (const id of ids) {
      const label = labels.get(id) ?? '';
      const group = groups.get(label) ?? [];
      group.push(id);
      groups.set(label, group);
    }
    for (const group of groups.values()) {
      if (group.length <= 1) continue;
      for (const id of group) {
        const current = labels.get(id) ?? '';
        const next = append(id, current);
        if (next && next !== current) labels.set(id, next);
      }
    }
  };

  const ids = variants.map((variant) => variant.id);
  const variantById = new Map(variants.map((variant) => [variant.id, variant]));
  // 1) 先补充 bound（仅当组内 bound 确实不同）
  const baseGroups = new Map<string, string[]>();
  for (const variant of variants) {
    const label = labels.get(variant.id) ?? '';
    const group = baseGroups.get(label) ?? [];
    group.push(variant.id);
    baseGroups.set(label, group);
  }
  for (const group of baseGroups.values()) {
    if (group.length <= 1) continue;
    const bounds = new Set<string>();
    for (const id of group) {
      const bound = variantById.get(id)?.bound;
      if (bound && bound !== 'UNKNOWN') bounds.add(bound);
    }
    if (bounds.size <= 1) continue;
    for (const id of group) {
      const bound = variantById.get(id)?.bound;
      if (bound && bound !== 'UNKNOWN') {
        labels.set(id, `${labels.get(id) ?? ''} · ${bound}`);
      }
    }
  }

  // 2) 次要补充 origin，再兜底 variant.id
  uniqueLabelsForGroup(ids, (id, label) => {
    const origin = pickLocalized(variantById.get(id)?.origin, locale).trim();
    return origin ? `${label} · ${origin}` : label;
  });
  uniqueLabelsForGroup(ids, (id, label) => `${label} · ${id}`);

  return labels;
}
