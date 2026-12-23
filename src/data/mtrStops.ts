/**
 * MTR 站点表（stops-mtr.json）→ 站码本地化查找表的懒加载缓存。
 * 站点表本身由静态索引加载器缓存（Promise 级去重），这里只缓存一次 Map 构建。
 */
import type { MtrStopLookup } from '../utils/mtrDestination';
import { buildMtrStopLookup } from '../utils/mtrDestination';
import { loadOperatorStops } from './loader';

let lookupPromise: Promise<MtrStopLookup> | null = null;

export function loadMtrStopLookup(): Promise<MtrStopLookup> {
  if (!lookupPromise) {
    const request = loadOperatorStops('MTR').then((stops) => buildMtrStopLookup(stops));
    lookupPromise = request.catch((error: unknown) => {
      lookupPromise = null;
      throw error;
    });
  }
  return lookupPromise;
}

export function clearMtrStopLookupCache(): void {
  lookupPromise = null;
}
