import type { Locale, NormalizedRoute } from '../types/transit';
import { pickLocalized } from './timeFormat';

export const DEFAULT_ETA_WINDOW_RADIUS = 4;
export const DEFAULT_ETA_WINDOW_MAX = 9;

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

/** 依据官方起讫点/方向判断循环线，不臆造对向方向 */
export function isCircularRoute(route: NormalizedRoute, locale: Locale): boolean {
  if (route.bound === 'CIRCULAR') return true;
  const origin = pickLocalized(route.origin, locale);
  const dest = pickLocalized(route.dest, locale);
  if (/循環線|循环线|circular/i.test(dest)) return true;
  return origin.length > 0 && origin === dest;
}
