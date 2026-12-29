/**
 * 官方成人全程票价（FULL_FARE）静态数据读取与查询。
 *
 * - 仅在需要时懒加载 `public/data/fares.json`（通过 `import.meta.env.BASE_URL` 兼容子路径与 Capacitor）。
 * - Promise / 结果常驻内存缓存；请求失败、非 2xx、非法 JSON 或结构异常时静默回退为空表，不阻塞 ETA。
 * - 仅接受 KMB / LWB / CTB / NLB / MTR_BUS / GMB；MTR / LRT 即使存在伪造 key 也固定返回 null。
 * - 严禁 truthy 判断票价，官方 FULL_FARE = 0 必须保留并显示为「免费 / 免費 / Free」。
 */
import { translate } from '../i18n';
import type { Locale, NormalizedRoute, OperatorCode } from '../types/transit';
import { buildStaticDataUrl, type FetchLike } from './loader';

export type FaresMap = Readonly<Record<string, number>>;

export interface FareMeta {
  asOf: string;
  source: string;
  currency: string;
  fareType: string;
  schemaVersion: number;
}

export interface FaresPayload {
  meta: FareMeta;
  data: FaresMap;
}

const EMPTY_FARES_MAP: FaresMap = Object.freeze({});
const EMPTY_FARES_META: FareMeta = Object.freeze({
  asOf: '',
  source: '',
  currency: '',
  fareType: '',
  schemaVersion: 0,
});

/** 加载失败或格式异常时的安全空表；绝不包含任何猜造票价。 */
export const EMPTY_FARES: FaresPayload = Object.freeze({
  meta: EMPTY_FARES_META,
  data: EMPTY_FARES_MAP,
});

const ELIGIBLE_FARE_OPERATORS: ReadonlySet<OperatorCode> = new Set<OperatorCode>([
  'KMB',
  'LWB',
  'CTB',
  'NLB',
  'MTR_BUS',
  'GMB',
]);

export interface LoadFaresOptions {
  /** 覆盖基础路径；缺省读取 `import.meta.env.BASE_URL` */
  baseUrl?: string;
  /** 替换 fetch 实现（测试注入） */
  fetchImpl?: FetchLike;
}

function defaultBaseUrl(): string {
  const envBase = import.meta.env.BASE_URL;
  return typeof envBase === 'string' && envBase.length > 0 ? envBase : '/';
}

/** 生成 `public/data/fares.json` 对应的运行时 URL（兼容 GitHub Pages 子路径） */
export function buildFaresUrl(baseUrl: string = defaultBaseUrl()): string {
  return buildStaticDataUrl(baseUrl, 'fares.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidFare(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 严格校验 fares.json 结构；任何异常均返回空表而不是部分可信/猜造数据。 */
export function parseFaresPayload(raw: unknown): FaresPayload {
  if (!isRecord(raw) || !isRecord(raw.meta) || !isRecord(raw.data)) return EMPTY_FARES;
  const rawMeta = raw.meta;
  if (
    typeof rawMeta.asOf !== 'string' ||
    rawMeta.asOf.trim().length === 0 ||
    typeof rawMeta.source !== 'string' ||
    typeof rawMeta.currency !== 'string' ||
    typeof rawMeta.fareType !== 'string' ||
    typeof rawMeta.schemaVersion !== 'number' ||
    !Number.isFinite(rawMeta.schemaVersion)
  ) {
    return EMPTY_FARES;
  }

  const data: Record<string, number> = {};
  for (const [routeId, value] of Object.entries(raw.data)) {
    if (!routeId || routeId === '__proto__' || routeId === 'constructor' || routeId === 'prototype') {
      return EMPTY_FARES;
    }
    if (!isValidFare(value)) return EMPTY_FARES;
    data[routeId] = value;
  }

  return {
    meta: {
      asOf: rawMeta.asOf,
      source: rawMeta.source,
      currency: rawMeta.currency,
      fareType: rawMeta.fareType,
      schemaVersion: rawMeta.schemaVersion,
    },
    data,
  };
}

let faresPromise: Promise<FaresPayload> | null = null;

/**
 * 懒加载票价表并缓存结果（含失败回退的空表）。
 * 返回值永远是 resolved Promise；网络/解析异常不会抛给调用方，也不会影响 ETA 渲染。
 */
export function loadFares(options: LoadFaresOptions = {}): Promise<FaresPayload> {
  if (faresPromise) return faresPromise;
  const url = buildFaresUrl(options.baseUrl ?? defaultBaseUrl());
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  faresPromise = (async (): Promise<FaresPayload> => {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) return EMPTY_FARES;
      const raw: unknown = await response.json();
      return parseFaresPayload(raw);
    } catch {
      return EMPTY_FARES;
    }
  })();
  return faresPromise;
}

/** 清空票价表内存缓存（测试/手动刷新用） */
export function clearFaresCache(): void {
  faresPromise = null;
}

/** 运营商/制式是否属于成人全程票价适用范围（严格排除 MTR 与 LRT）。 */
export function isAdultFullFareEligible(
  route: Pick<NormalizedRoute, 'operator' | 'mode'> | null | undefined,
): boolean {
  if (!route) return false;
  if (route.mode === 'mtr' || route.mode === 'lrt') return false;
  return ELIGIBLE_FARE_OPERATORS.has(route.operator);
}

/**
 * 按当前 NormalizedRoute.id 读取官方成人全程票价。
 * - MTR / LRT：固定返回 null（即使调用方伪造了同名 key）。
 * - 缺失 key、非 number、NaN/Infinity、负数：返回 null。
 * - 0 是合法票价，必须原样返回 0。
 */
export function getRouteAdultFullFare(
  route: Pick<NormalizedRoute, 'id' | 'operator' | 'mode'> | null | undefined,
  faresMap: FaresMap | null | undefined,
): number | null {
  if (!route || !faresMap) return null;
  if (!isAdultFullFareEligible(route)) return null;
  if (!Object.prototype.hasOwnProperty.call(faresMap, route.id)) return null;
  const fare = faresMap[route.id];
  return isValidFare(fare) ? fare : null;
}

/**
 * 成人全程票价金额格式化（三语统一规则）：
 * - 0 → 简「免费」/ 繁「免費」/ EN「Free」
 * - >0 → `$` + 最多 2 位小数并去掉多余尾零；整数不带 `.0`（如 5 → `$5`，12.9 → `$12.9`）
 */
export function formatAdultFullFare(fare: number, locale: Locale): string {
  if (!isValidFare(fare)) return '';
  if (fare === 0) {
    if (locale === 'en') return 'Free';
    if (locale === 'zh-HK') return '免費';
    return '免费';
  }
  const amount = Number.isInteger(fare)
    ? String(fare)
    : fare.toFixed(2).replace(/\.?0+$/, '');
  return `$${amount}`;
}

/** 副标题追加文案：仅在 fare 有效时返回 `· 成人全程 $12.9` 等；空值返回 null。 */
export function formatAdultFullFareSubtitle(
  fare: number | null | undefined,
  locale: Locale,
): string | null {
  if (!isValidFare(fare)) return null;
  const amount = formatAdultFullFare(fare, locale);
  if (!amount) return null;
  return `· ${translate(locale, 'fare.adultFull')} ${amount}`;
}

/** 抽屉底部脚注：使用 meta.asOf 动态渲染。 */
export function formatFareFootnote(asOf: string, locale: Locale): string {
  return translate(locale, 'fare.footnote', { date: asOf });
}