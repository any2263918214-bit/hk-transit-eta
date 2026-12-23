/**
 * 港铁 Next Train API 的 `dest` / `direction` 字段返回英文站码（如 CEN、TSW）。
 * 本模块用已加载的静态站表 `stops-mtr.json` 将站码映射为当前语言的站名；
 * 查不到时保留原始站码兜底（绝不猜测站名）。
 */
import type {
  EtaFetchResult,
  EtaPrediction,
  Locale,
  NormalizedStop,
  OperatorCode,
} from '../types/transit';
import { pickLocalized } from './timeFormat';

export type MtrStopLookup = ReadonlyMap<string, NormalizedStop>;

/** 建立 大写站码/rawStopId → MTR 站点 的查找表（忽略非 MTR 站点） */
export function buildMtrStopLookup(stops: NormalizedStop[]): Map<string, NormalizedStop> {
  const lookup = new Map<string, NormalizedStop>();
  for (const stop of stops) {
    if (stop.operator !== 'MTR') continue;
    const raw = stop.rawStopId.trim().toUpperCase();
    if (raw) lookup.set(raw, stop);
    const code = stop.stationCode?.trim().toUpperCase();
    if (code) lookup.set(code, stop);
  }
  return lookup;
}

function localizePrediction(
  item: EtaPrediction,
  lookup: MtrStopLookup,
  locale: Locale,
): EtaPrediction {
  const code = (item.direction ?? item.destination?.zhHant ?? '').trim();
  if (!code) return item;
  const match = lookup.get(code.toUpperCase());
  if (!match) return item;
  const localized = pickLocalized(match.name, locale);
  if (!localized || localized === item.direction) return item;
  return { ...item, direction: localized };
}

/**
 * 仅对 MTR 结果做站码本地化；其他运营商或未加载站点表时原样返回（保持对象引用）。
 */
export function localizeMtrEtaResult(
  result: EtaFetchResult,
  operator: OperatorCode,
  lookup: MtrStopLookup | null | undefined,
  locale: Locale,
): EtaFetchResult {
  if (operator !== 'MTR' || !lookup) return result;
  let changed = false;
  const items = result.items.map((item) => {
    const next = localizePrediction(item, lookup, locale);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? { ...result, items } : result;
}
