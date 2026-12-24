import { parseHkTimestamp } from '../adapters/core/time';
import type { Locale, LocalizedText } from '../types/transit';
import { toSimplified } from './hantToHans';

const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 按界面语言取三语文本（简体优先 zhHans，并兜底转换残留繁体；缺失时回退繁体） */
export function pickLocalized(text: LocalizedText | undefined, locale: Locale): string {
  if (!text) return '';
  if (locale === 'zh-CN') return toSimplified(text.zhHans || text.zhHant);
  if (locale === 'en') return text.en || text.zhHant;
  return text.zhHant;
}

/** 把任意合法时间戳（Unix ms 或 ISO）格式化为香港时间 HH:MM，不依赖设备时区 */
export function formatHkClockFromMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--:--';
  const hk = new Date(ms + HKT_OFFSET_MS);
  const hours = String(hk.getUTCHours()).padStart(2, '0');
  const minutes = String(hk.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/** 把 ETA 时间戳格式化为香港时间 HH:MM；空值或非法值返回固定占位 */
export function formatHkClock(iso: string | null): string {
  if (!iso) return '--:--';
  const normalized = parseHkTimestamp(iso);
  if (!normalized) return '--:--';
  const ms = Date.parse(normalized);
  return formatHkClockFromMs(Number.isFinite(ms) ? ms : null);
}

/** 备注是否包含延误/延迟语义（用于展示琥珀色「延誤」标签） */
export function isDelayedRemark(remark: LocalizedText | undefined): boolean {
  if (!remark) return false;
  return /延誤|延误|\bdelay/i.test(`${remark.zhHant} ${remark.zhHans} ${remark.en}`);
}
