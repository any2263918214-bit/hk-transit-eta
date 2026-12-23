/**
 * 停靠路线反向索引的懒加载缓存：
 * 同一运营商只构建一次 `Map<stopId, NormalizedRoute[]>`，供站点详情抽屉与收藏页复用。
 */
import type { NormalizedRoute, OperatorCode } from '../types/transit';
import { loadOperatorRoutes } from './loader';
import { buildStopRoutesMap } from './query';

const stopRoutesCache = new Map<OperatorCode, Promise<Map<string, NormalizedRoute[]>>>();

export function loadStopRoutesMap(operator: OperatorCode): Promise<Map<string, NormalizedRoute[]>> {
  const cached = stopRoutesCache.get(operator);
  if (cached) return cached;
  const request = loadOperatorRoutes(operator).then((routes) => buildStopRoutesMap(routes));
  const tracked = request.catch((error: unknown) => {
    stopRoutesCache.delete(operator);
    throw error;
  });
  stopRoutesCache.set(operator, tracked);
  return tracked;
}

export async function getRoutesForStop(
  operator: OperatorCode,
  stopId: string,
): Promise<NormalizedRoute[]> {
  const map = await loadStopRoutesMap(operator);
  return map.get(stopId) ?? [];
}

export function clearStopRoutesCache(): void {
  stopRoutesCache.clear();
}
