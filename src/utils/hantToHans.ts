/**
 * 前端轻量「繁 → 简」字符映射（零第三方依赖，约 3.5 KB 静态 JSON）。
 * 仅用于官方缺省简体或旧缓存数据兜底；静态索引已在构建期生成 zhHans。
 */
import mapping from '../../shared/hant-to-hans.json';

const HANT = mapping.hant;
const HANS = mapping.hans;
const CHAR_MAP = new Map<string, string>();
for (let index = 0; index < HANT.length; index += 1) {
  CHAR_MAP.set(HANT.charAt(index), HANS.charAt(index));
}

/** 将字符串中已知繁体字逐字转为标准简体；无命中时原样返回 */
export function toSimplified(text: string): string {
  if (!text) return text;
  let output = '';
  let changed = false;
  for (const char of text) {
    const mapped = CHAR_MAP.get(char);
    if (mapped && mapped !== char) {
      output += mapped;
      changed = true;
    } else {
      output += char;
    }
  }
  return changed ? output : text;
}

/** 字符串是否仍含已知繁体字 */
export function hasTraditionalChars(text: string): boolean {
  if (!text) return false;
  for (const char of text) {
    if (CHAR_MAP.has(char)) return true;
  }
  return false;
}