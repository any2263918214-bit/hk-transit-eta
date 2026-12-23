/**
 * 香港时间（UTC+8）解析与 ETA 分钟数计算。
 * 所有解析均基于显式时区/日历运算，不依赖用户设备本地时区。
 */

/** 香港固定时区偏移（分钟）：UTC+8，无夏令时 */
export const HK_UTC_OFFSET_MINUTES = 480;

const NAIVE_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?$/;
const ZONED_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,3}))?(Z|[+-]\d{2}:?\d{2})$/;

const pad2 = (value: number): string => String(value).padStart(2, '0');

function isValidDateTimeParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean {
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day &&
    probe.getUTCHours() === hour &&
    probe.getUTCMinutes() === minute &&
    probe.getUTCSeconds() === second
  );
}

function toHkIsoString(epochMs: number): string {
  const hk = new Date(epochMs + HK_UTC_OFFSET_MINUTES * 60_000);
  const year = hk.getUTCFullYear();
  const month = pad2(hk.getUTCMonth() + 1);
  const day = pad2(hk.getUTCDate());
  const hour = pad2(hk.getUTCHours());
  const minute = pad2(hk.getUTCMinutes());
  const second = pad2(hk.getUTCSeconds());
  return `${year}-${month}-${day}T${hour}:${minute}:${second}+08:00`;
}

/**
 * 将官方 ETA 时间字符串统一为带 `+08:00` 的 ISO 8601 字符串。
 *
 * 支持：
 * - `YYYY-MM-DDTHH:mm:ss+08:00`（KMB / CTB / GMB）
 * - `YYYY-MM-DD HH:mm:ss`（NLB / MTR）——按香港时间（UTC+8）解释，不受设备时区影响
 * - 其它合法 ISO 8601 偏移或 `Z`（会换算为香港时间）
 *
 * 无法解析或日期非法（如 2 月 30 日）时返回 null。
 */
export function parseHkTimestamp(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;

  const zoned = ZONED_TIMESTAMP_RE.exec(value);
  if (zoned) {
    const [, y, mo, d, h, mi, s = '0', , tz] = zoned;
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);
    const second = Number(s);
    if (!isValidDateTimeParts(year, month, day, hour, minute, second)) return null;

    let offsetMinutes = 0;
    const tzText = tz ?? '';
    if (!tzText) return null;
    if (tzText !== 'Z') {
      const sign = tzText.startsWith('-') ? -1 : 1;
      const offsetHours = Number(tzText.slice(1, 3));
      const offsetMins = Number(tzText.slice(4, 6));
      if (offsetHours > 14 || offsetMins > 59) return null;
      offsetMinutes = sign * (offsetHours * 60 + offsetMins);
    }
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
    return toHkIsoString(utcMs);
  }

  const naive = NAIVE_TIMESTAMP_RE.exec(value);
  if (!naive) return null;
  const [, y, mo, d, h, mi, s = '0'] = naive;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  if (!isValidDateTimeParts(year, month, day, hour, minute, second)) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:${pad2(second)}+08:00`;
}

/**
 * 计算距到站的剩余分钟数。
 *
 * 规则：
 * - null / 无法解析 → null
 * - 不足 1 分钟、已到站或已过期 → 0（不返回负数）
 * - 其余向下取整（与运营商「24 分鐘」等展示口径一致）
 */
export function computeMinutesLeft(etaIso: string | null, nowMs: number = Date.now()): number | null {
  if (!etaIso) return null;
  const etaMs = Date.parse(etaIso);
  if (!Number.isFinite(etaMs) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, Math.floor((etaMs - nowMs) / 60_000));
}

const LRT_ZERO_TEXT = /^(即將抵達|即将抵达|arriving|正在離開|正在离开|departing)$/i;
const LRT_MINUTES_TEXT = /^(?:約|约|about\s+)?(\d+)\s*(?:分鐘|分钟|分|mins?|minutes?)$/i;

/**
 * 解析轻铁 `time_ch` / `time_en` 文案为剩余分钟数。
 *
 * - 「即將抵達 / Arriving」「正在離開 / Departing」→ 0
 * - 「3 分鐘」「3 min」「3 mins」→ 3
 * - 「-」、空串或其它无法识别文案 → null
 */
export function parseLrtTimeText(text: string): number | null {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (!value || value === '-' || value === '--') return null;
  if (LRT_ZERO_TEXT.test(value)) return 0;
  const match = LRT_MINUTES_TEXT.exec(value);
  if (!match) return null;
  const minutes = Number(match[1]);
  return Number.isFinite(minutes) ? minutes : null;
}
