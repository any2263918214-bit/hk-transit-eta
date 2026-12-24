/**
 * 构建期「繁 → 简」确定性字符映射（零第三方依赖）。
 * 映射来源：OpenCC t2s 对全量静态交通数据 + 界面字典 + 常见营运备注字符的逐字转换结果；
 * 香港地名中简繁同形的罕见字（輋 / 鱲）保持原样，避免生成扩展区生僻字。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const { hant, hans } = JSON.parse(
  readFileSync(resolve(__dirname, '../../shared/hant-to-hans.json'), 'utf8'),
);

const CHAR_MAP = new Map();
for (let index = 0; index < hant.length; index += 1) {
  CHAR_MAP.set(hant[index], hans[index]);
}

/** 将字符串中已知繁体字逐字转为标准简体；无命中时原样返回 */
export function toSimplified(text) {
  if (!text) return text;
  let output = '';
  let changed = false;
  for (const char of String(text)) {
    const mapped = CHAR_MAP.get(char);
    if (mapped && mapped !== char) {
      output += mapped;
      changed = true;
    } else {
      output += char;
    }
  }
  return changed ? output : String(text);
}

/** 字符串是否仍含已知繁体字 */
export function hasTraditionalChars(text) {
  if (!text) return false;
  for (const char of String(text)) {
    if (CHAR_MAP.has(char)) return true;
  }
  return false;
}

/**
 * 统一三语文本的简体字段：
 * - 官方 sc 完整且不含繁体字 → 直接保留（尊重官方用词，如「赤鱲角」「励德村」）
 * - sc 缺失或仍混入繁体 → 以繁体原文做确定性繁简转换补全
 */
export function normalizeSimplified(zhHant, zhHans, fallback = '') {
  const tc = String(zhHant ?? '').trim();
  const sc = String(zhHans ?? '').trim();
  if (sc && !hasTraditionalChars(sc)) return sc;
  return toSimplified(tc || sc || String(fallback ?? '').trim());
}