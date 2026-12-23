import { zhHK } from './locales/zh-HK';
import { zhCN } from './locales/zh-CN';
import { en } from './locales/en';
import type { Locale, OperatorCode } from '../types/transit';

/**
 * i18n 字典目录（零依赖，避免引入 i18n 运行时库）。
 * 默认语言为 zh-HK。三语键集合由 TypeScript 与 i18n.test.ts 双重守护。
 */
export type TranslationKey = keyof typeof zhHK;

export const DEFAULT_LOCALE: Locale = 'zh-HK';

export const LOCALES: readonly Locale[] = ['zh-HK', 'zh-CN', 'en'];

export const LOCALE_LABEL_KEYS: Record<Locale, TranslationKey> = {
  'zh-HK': 'locale.zhHK',
  'zh-CN': 'locale.zhCN',
  en: 'locale.en',
};

export const dictionaries: Record<Locale, Record<TranslationKey, string>> = {
  'zh-HK': zhHK,
  'zh-CN': zhCN,
  en,
};

/** 读取文案；params 用于替换 `{name}` 占位符（如 `{n}`、`{time}`） */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  let text = dictionaries[locale][key] ?? zhHK[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}


/** 运营商短标签的字典键（用于站点卡片 / 收藏卡片 / 跳过索引说明） */
export const OPERATOR_LABEL_KEYS: Record<OperatorCode, TranslationKey> = {
  KMB: 'operator.KMB',
  LWB: 'operator.LWB',
  CTB: 'operator.CTB',
  NLB: 'operator.NLB',
  MTR_BUS: 'operator.MTR_BUS',
  GMB: 'operator.GMB',
  MTR: 'operator.MTR',
  LRT: 'operator.LRT',
};
