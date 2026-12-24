/**
 * 原始 JSON（unknown）安全读取辅助函数。
 * 适配器层禁止 any，所有外部响应先通过这里收窄后再解析。
 */
import type { EtaPrediction, LocalizedText } from '../../types/transit';
import { toSimplified } from '../../utils/hantToHans';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** 兼容官方 JSON 中 `1` / `'1'` / `true` / `'true'` 等布尔标记 */
export function asFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * 构造三语文本：
 * - 官方 sc 完整且不含繁体字 → 直接保留
 * - sc 缺失或仍混入繁体 → 由繁体原文做确定性繁简转换补全
 * - 三个值都为空时返回 undefined
 */
export function makeLocalized(zhHant: unknown, zhHans: unknown, en: unknown): LocalizedText | undefined {
  const tc = asString(zhHant);
  const sc = asString(zhHans);
  const enText = asString(en);
  const base = tc || sc || enText;
  if (!base) return undefined;
  const simplified = sc && toSimplified(sc) === sc ? sc : toSimplified(base);
  return {
    zhHant: tc || base,
    zhHans: simplified,
    en: enText || tc || sc,
  };
}

const SCHEDULED_TEXT =
  /scheduled|原定班次|預定班次|预定班次|未開出|未开出|timetable|時間表|时间表/i;

const ENDED_TEXT =
  /尾班車|尾班车|收車|收车|服務時間已過|服务时间已过|非服務時間|非服务时间|暫停服務|暂停服务|服務已結束|服务已结束|last bus|no service|not in service|service ended|out of service/i;

/** 备注是否表示「仅计划班次 / 非实时车辆」 */
export function mentionsScheduledService(...texts: string[]): boolean {
  return SCHEDULED_TEXT.test(texts.join(' '));
}

/** 备注是否表示「已收车 / 非服务时间 / 暂停服务」 */
export function mentionsEndedService(...texts: string[]): boolean {
  return ENDED_TEXT.test(texts.join(' '));
}

/**
 * 归一化目的地名称用于方向匹配：去空白、去常见标点、转小写。
 * 例：'兆康'、'Tiu Keng Leng'、'中環 (港澳碼頭)' → '兆康' / 'tiukengleng' / '中環港澳碼頭'
 */
export function normalizeDestinationLabel(value: unknown): string {
  return asString(value)
    .toLowerCase()
    .replace(/[\s\-–—_.·,，、/\\()（）[\]]/g, '');
}

/** 按剩余分钟升序排序（null 排最后，其次按 seq）；返回新数组 */
export function sortPredictions(items: EtaPrediction[]): EtaPrediction[] {
  return items.slice().sort((a, b) => {
    const aMinutes = a.minutesLeft ?? Number.POSITIVE_INFINITY;
    const bMinutes = b.minutesLeft ?? Number.POSITIVE_INFINITY;
    if (aMinutes !== bMinutes) return aMinutes - bMinutes;
    return a.seq - b.seq;
  });
}
