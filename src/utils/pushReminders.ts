import { loadOperatorRoutes } from '../data/loader';
import { favoriteToEtaQuery } from '../data/query';
import type { EtaQuery } from '../adapters/registry';
import type {
  FavoriteRouteStop,
  Locale,
  NormalizedRoute,
  OperatorCode,
} from '../types/transit';
import { pickLocalized } from './timeFormat';

/** MVP 固定提前 3 分钟提醒；后端允许 1–10，便于后续扩展与测试 */
export const REMINDER_THRESHOLD_MIN = 3;
export const REMINDER_DEFAULT_INCLUDE_SCHEDULED = 1;
export const OWNER_TOKEN_STORAGE_KEY = 'hk-transit-eta.reminder-owner-token';

export type PushSupport =
  | 'supported'
  | 'ios_needs_home_screen'
  | 'unsupported'
  | 'permission_denied';

export type ReminderErrorCode =
  | 'api_not_configured'
  | 'ios_needs_home_screen'
  | 'unsupported'
  | 'permission_denied'
  | 'active_limit_reached'
  | 'network'
  | 'not_found'
  | 'server'
  | 'invalid_response'
  | 'subscription_failed'
  | 'invalid_route'
  | 'unknown';

export class PushReminderError extends Error {
  readonly code: ReminderErrorCode;
  readonly status?: number;

  constructor(code: ReminderErrorCode, message?: string, status?: number) {
    super(message ?? code);
    this.name = 'PushReminderError';
    this.code = code;
    this.status = status;
  }
}

export function getReminderErrorCode(error: unknown): ReminderErrorCode {
  if (error instanceof PushReminderError) return error.code;
  return 'unknown';
}

export interface ReminderPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface ReminderCoreFields {
  operator: OperatorCode;
  route_id: string;
  route_number: string;
  dest_label: string;
  stop_id: string;
  stop_name: string;
  service_type: string | null;
  bound: string | null;
  lang: Locale;
}

export interface ReminderCreatePayload extends ReminderCoreFields {
  threshold_min?: number;
  include_scheduled?: 0 | 1;
  push_endpoint: string;
  push_p256dh: string;
  push_auth: string;
}

export interface ReminderCreateRequest extends ReminderCoreFields {
  threshold_min: 3;
  include_scheduled: 0 | 1;
  push_endpoint: string;
  push_p256dh: string;
  push_auth: string;
}

export interface CreatedReminder {
  id: string;
  status: 'active';
  expiresAt: string;
}

export interface PublicReminder {
  id: string;
  operator: OperatorCode;
  routeId: string;
  routeNumber: string;
  destLabel: string;
  stopId: string;
  stopName: string;
  serviceType: string | null;
  bound: string | null;
  thresholdMin: number;
  includeScheduled: boolean;
  lang: Locale;
  status: string;
  createdAt: string;
  expiresAt: string;
  firedAt: string | null;
  lastEtaMin: number | null;
}

export interface CancelledReminder {
  id: string;
  status: 'cancelled';
}

export interface BuildReminderFieldsOptions {
  lang: Locale;
  routes?: readonly NormalizedRoute[];
}

export interface BuildReminderPayloadOptions extends BuildReminderFieldsOptions {
  subscription: ReminderPushSubscription;
  includeScheduled?: 0 | 1;
}

const OPERATOR_CODES: readonly OperatorCode[] = [
  'KMB',
  'LWB',
  'CTB',
  'NLB',
  'MTR_BUS',
  'GMB',
  'MTR',
  'LRT',
];

const LANGS: readonly Locale[] = ['zh-HK', 'zh-CN', 'en'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOperatorCode(value: unknown): value is OperatorCode {
  return typeof value === 'string' && (OPERATOR_CODES as readonly string[]).includes(value);
}

function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

/** 去掉末尾斜杠；空值返回空串（调用方据此隐藏提醒入口且不发请求） */
export function normalizeReminderApiBase(raw: string | undefined | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

/** 读取 Vite 注入的 VITE_REMINDER_API_BASE；未配置时为空串 */
export function getReminderApiBase(): string {
  return normalizeReminderApiBase(import.meta.env.VITE_REMINDER_API_BASE);
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL_LOOKUP: Record<string, number> = (() => {
  const table: Record<string, number> = {};
  for (let index = 0; index < BASE64URL_ALPHABET.length; index += 1) {
    const char = BASE64URL_ALPHABET[index];
    if (char) table[char] = index;
  }
  return table;
})();

/** 将 VAPID 公钥 / PushSubscription keys 的 base64url 字符串解码为字节数组 */
export function base64UrlToUint8Array(value: string): Uint8Array {
  const clean = value.trim().replace(/=+$/, '');
  if (!clean || !/^[A-Za-z0-9_-]+$/.test(clean)) {
    throw new Error('Invalid base64url string');
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const digit = BASE64URL_LOOKUP[char];
    if (digit === undefined) throw new Error('Invalid base64url character');
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** 将字节数组编码为无填充 base64url（PushSubscription keys 序列化） */
export function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let output = '';
  let index = 0;
  while (index < bytes.length) {
    const b0 = bytes[index] ?? 0;
    const b1 = bytes[index + 1];
    const b2 = bytes[index + 2];
    const remaining = bytes.length - index;
    output += BASE64URL_ALPHABET[b0 >> 2] ?? '';
    if (remaining === 1) {
      output += BASE64URL_ALPHABET[(b0 & 0x03) << 4] ?? '';
      break;
    }
    const second = b1 ?? 0;
    output += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (second >> 4)] ?? '';
    if (remaining === 2) {
      output += BASE64URL_ALPHABET[(second & 0x0f) << 2] ?? '';
      break;
    }
    const third = b2 ?? 0;
    output += BASE64URL_ALPHABET[((second & 0x0f) << 2) | (third >> 6)] ?? '';
    output += BASE64URL_ALPHABET[third & 0x3f] ?? '';
    index += 3;
  }
  return output;
}

let fallbackOwnerToken: string | null = null;

function generateOwnerToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // 继续尝试安全随机数降级
  }
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // 继续尝试最后兜底
  }
  return `owner-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random()
    .toString(36)
    .slice(2)}`;
}

/** 匿名设备 token：localStorage 持久化；存储不可用时退回内存缓存 */
export function getOrCreateOwnerToken(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(OWNER_TOKEN_STORAGE_KEY)?.trim();
      if (existing && existing.length <= 512) {
        fallbackOwnerToken = existing;
        return existing;
      }
    }
  } catch {
    // 隐私模式 / 权限异常：使用内存缓存
  }
  if (fallbackOwnerToken) return fallbackOwnerToken;
  const token = generateOwnerToken();
  fallbackOwnerToken = token;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(OWNER_TOKEN_STORAGE_KEY, token);
    }
  } catch {
    // 存储失败时保留内存 token
  }
  return token;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

/** iOS 设备判定（含 iPadOS 桌面 UA 的触控 MacIntel 变体） */
export function isIosDevice(nav: Navigator = navigator): boolean {
  const ua = nav.userAgent ?? '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1;
}

/** standalone 主屏幕模式判定（iOS navigator.standalone 或 display-mode） */
export function isStandaloneDisplay(nav: Navigator = navigator, win: Window = window): boolean {
  const standaloneNav = nav as NavigatorWithStandalone;
  if (standaloneNav.standalone === true) return true;
  try {
    if (typeof win.matchMedia === 'function') {
      return win.matchMedia('(display-mode: standalone)').matches;
    }
  } catch {
    // matchMedia 不可用时按非 standalone 处理
  }
  return false;
}

/** 检测浏览器后台推送能力；精确区分 iOS 非主屏幕模式 */
export function detectPushSupport(): PushSupport {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'unsupported';
  if (isIosDevice(navigator) && !isStandaloneDisplay(navigator, window)) {
    return 'ios_needs_home_screen';
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    return 'permission_denied';
  }
  if (
    typeof Notification === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return 'unsupported';
  }
  return 'supported';
}

function arrayBufferToBytes(buffer: ArrayBuffer): Uint8Array {
  return new Uint8Array(buffer);
}

function serializePushSubscription(subscription: PushSubscription): ReminderPushSubscription {
  const endpoint = typeof subscription.endpoint === 'string' ? subscription.endpoint.trim() : '';
  if (!endpoint) throw new PushReminderError('subscription_failed');

  let p256dh: string | null = null;
  let auth: string | null = null;

  const subscriptionWithKeys = subscription as PushSubscription & {
    getKey?: (name: PushEncryptionKeyName) => ArrayBuffer | null;
  };
  if (typeof subscriptionWithKeys.getKey === 'function') {
    try {
      const p256dhBuffer = subscriptionWithKeys.getKey('p256dh');
      const authBuffer = subscriptionWithKeys.getKey('auth');
      if (p256dhBuffer) p256dh = uint8ArrayToBase64Url(arrayBufferToBytes(p256dhBuffer));
      if (authBuffer) auth = uint8ArrayToBase64Url(arrayBufferToBytes(authBuffer));
    } catch {
      // 回退到 toJSON()
    }
  }

  if (!p256dh || !auth) {
    try {
      const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
      const keys = json && isRecord(json.keys) ? json.keys : null;
      if (keys && typeof keys.p256dh === 'string') p256dh = keys.p256dh.trim();
      if (keys && typeof keys.auth === 'string') auth = keys.auth.trim();
    } catch {
      // 下面统一抛错
    }
  }

  if (!p256dh || !auth) throw new PushReminderError('subscription_failed');
  return { endpoint, p256dh, auth };
}

async function fetchJson(
  apiBase: string,
  path: string,
  init: RequestInit,
): Promise<{ status: number; body: unknown }> {
  const base = normalizeReminderApiBase(apiBase);
  if (!base) throw new PushReminderError('api_not_configured');

  let response: Response;
  try {
    response = await fetch(`${base}${path}`, init);
  } catch {
    throw new PushReminderError('network');
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const errorCode = isRecord(body) && typeof body.error === 'string' ? body.error : '';
    const message = isRecord(body) && typeof body.message === 'string' ? body.message : errorCode;
    if (response.status === 409 && errorCode === 'active_limit_reached') {
      throw new PushReminderError('active_limit_reached', message, 409);
    }
    if (response.status === 404) {
      throw new PushReminderError('not_found', message, 404);
    }
    throw new PushReminderError('server', message || `HTTP ${response.status}`, response.status);
  }
  return { status: response.status, body };
}

function toReminderCoreFields(
  favorite: FavoriteRouteStop,
  query: EtaQuery,
  lang: Locale,
): ReminderCoreFields | null {
  const routeNumber = favorite.routeNumber.trim();
  const stopName = pickLocalized(favorite.stopName, lang).trim();
  if (!routeNumber || !stopName) return null;
  const destLabel = pickLocalized(favorite.dest, lang).trim();
  const base = {
    route_number: routeNumber,
    dest_label: destLabel,
    stop_name: stopName,
    lang,
  } as const;

  switch (query.operator) {
    case 'KMB':
    case 'LWB':
      return {
        ...base,
        operator: query.operator,
        route_id: query.route,
        stop_id: query.stopId,
        service_type: query.serviceType,
        bound: query.direction,
      };
    case 'CTB':
      return {
        ...base,
        operator: 'CTB',
        route_id: query.route,
        stop_id: query.stopId,
        service_type: null,
        bound: query.direction,
      };
    case 'NLB':
      return {
        ...base,
        operator: 'NLB',
        route_id: query.routeId,
        stop_id: query.stopId,
        service_type: null,
        bound: null,
      };
    case 'MTR_BUS':
      return {
        ...base,
        operator: 'MTR_BUS',
        route_id: query.routeName,
        stop_id: query.stopId,
        service_type: null,
        bound: null,
      };
    case 'GMB':
      return {
        ...base,
        operator: 'GMB',
        route_id: query.routeId,
        // 注意：GMB 的 stop_id 是 stopSeq，不是官方 stop id；service_type 是 routeSeq
        stop_id: query.stopSeq,
        service_type: query.routeSeq,
        bound: favorite.bound === 'O' || favorite.bound === 'I' ? favorite.bound : null,
      };
    case 'MTR':
      return {
        ...base,
        operator: 'MTR',
        route_id: query.line,
        stop_id: query.sta,
        service_type:
          query.destCodes && query.destCodes.length > 0 ? query.destCodes.join(',') : null,
        bound: query.direction,
      };
    case 'LRT':
      return {
        ...base,
        operator: 'LRT',
        route_id: query.routeNo ?? routeNumber,
        stop_id: query.stationId,
        service_type: query.expectedDest ?? null,
        bound: null,
      };
    default:
      return null;
  }
}

/**
 * 收藏路线站点 → 提醒核心字段（纯函数，严格对齐主站 favoriteToEtaQuery）。
 * GMB 需要传入所属运营商 routes 才能计算 stopSeq。
 */
export function buildReminderFields(
  favorite: FavoriteRouteStop,
  options: BuildReminderFieldsOptions,
): ReminderCoreFields | null {
  const routes = options.routes ? [...options.routes] : undefined;
  const query = favoriteToEtaQuery(favorite, routes);
  if (!query) return null;
  return toReminderCoreFields(favorite, query, options.lang);
}

/** 收藏路线站点 + 推送订阅 → POST /api/reminders 请求体（固定 threshold_min=3） */
export function buildReminderPayload(
  favorite: FavoriteRouteStop,
  options: BuildReminderPayloadOptions,
): ReminderCreateRequest | null {
  const fields = buildReminderFields(favorite, {
    lang: options.lang,
    routes: options.routes,
  });
  if (!fields) return null;
  return {
    ...fields,
    threshold_min: REMINDER_THRESHOLD_MIN,
    include_scheduled: options.includeScheduled === 0 ? 0 : 1,
    push_endpoint: options.subscription.endpoint,
    push_p256dh: options.subscription.p256dh,
    push_auth: options.subscription.auth,
  };
}

async function loadRoutesIfNeeded(
  favorite: FavoriteRouteStop,
): Promise<readonly NormalizedRoute[] | undefined> {
  if (favorite.operator !== 'GMB' && favorite.operator !== 'MTR') return undefined;
  try {
    return await loadOperatorRoutes(favorite.operator);
  } catch {
    return undefined;
  }
}

/** 供 UI 使用：GMB / MTR 按需加载静态路线后生成提醒核心字段 */
export async function resolveReminderFields(
  favorite: FavoriteRouteStop,
  lang: Locale,
): Promise<ReminderCoreFields | null> {
  const routes = await loadRoutesIfNeeded(favorite);
  return buildReminderFields(favorite, { lang, routes });
}

/** 供 UI 使用：按需加载路线并附带 push subscription 生成完整请求体 */
export async function resolveReminderPayload(
  favorite: FavoriteRouteStop,
  lang: Locale,
  subscription: ReminderPushSubscription,
): Promise<ReminderCreateRequest | null> {
  const fields = await resolveReminderFields(favorite, lang);
  if (!fields) return null;
  return {
    ...fields,
    threshold_min: REMINDER_THRESHOLD_MIN,
    include_scheduled: REMINDER_DEFAULT_INCLUDE_SCHEDULED,
    push_endpoint: subscription.endpoint,
    push_p256dh: subscription.p256dh,
    push_auth: subscription.auth,
  };
}

/** 获取 VAPID 公钥并复用/创建 Web Push 订阅 */
export async function ensurePushSubscription(apiBase: string): Promise<ReminderPushSubscription> {
  const base = normalizeReminderApiBase(apiBase);
  if (!base) throw new PushReminderError('api_not_configured');

  const support = detectPushSupport();
  if (support !== 'supported') throw new PushReminderError(support);

  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'denied') {
      throw new PushReminderError('permission_denied');
    }
    if (Notification.permission !== 'granted') {
      let permission: NotificationPermission;
      try {
        permission = await Notification.requestPermission();
      } catch {
        throw new PushReminderError('permission_denied');
      }
      if (permission !== 'granted') throw new PushReminderError('permission_denied');
    }
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.ready;
  } catch {
    throw new PushReminderError('unsupported');
  }

  const keyResponse = await fetchJson(base, '/api/vapid-public-key', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const publicKey =
    isRecord(keyResponse.body) && typeof keyResponse.body.publicKey === 'string'
      ? keyResponse.body.publicKey.trim()
      : '';
  if (!publicKey) throw new PushReminderError('invalid_response');

  let applicationServerKey: Uint8Array;
  try {
    applicationServerKey = base64UrlToUint8Array(publicKey);
  } catch {
    throw new PushReminderError('invalid_response');
  }

  try {
    const existing = await registration.pushManager.getSubscription();
    if (existing) return serializePushSubscription(existing);
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    });
    return serializePushSubscription(subscription);
  } catch (error) {
    if (error instanceof PushReminderError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new PushReminderError('permission_denied');
    }
    throw new PushReminderError('subscription_failed');
  }
}

/** 创建提醒：固定 threshold_min=3，include_scheduled 默认 1 */
export async function createReminder(
  apiBase: string,
  payload: ReminderCreatePayload,
): Promise<CreatedReminder> {
  const token = getOrCreateOwnerToken();
  const body = {
    ...payload,
    threshold_min: REMINDER_THRESHOLD_MIN,
    include_scheduled: payload.include_scheduled === 0 ? 0 : REMINDER_DEFAULT_INCLUDE_SCHEDULED,
  };
  const response = await fetchJson(apiBase, '/api/reminders', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Owner-Token': token,
    },
    body: JSON.stringify(body),
  });

  const data = response.body;
  if (
    !isRecord(data) ||
    typeof data.id !== 'string' ||
    !data.id.trim() ||
    data.status !== 'active' ||
    typeof data.expiresAt !== 'string'
  ) {
    throw new PushReminderError('invalid_response');
  }
  return { id: data.id, status: 'active', expiresAt: data.expiresAt };
}

function parsePublicReminder(value: unknown): PublicReminder | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    !isOperatorCode(value.operator) ||
    typeof value.routeId !== 'string' ||
    typeof value.routeNumber !== 'string' ||
    typeof value.destLabel !== 'string' ||
    typeof value.stopId !== 'string' ||
    typeof value.stopName !== 'string'
  ) {
    return null;
  }
  const serviceType =
    typeof value.serviceType === 'string' ? value.serviceType : null;
  const bound = typeof value.bound === 'string' ? value.bound : null;
  const thresholdMin =
    typeof value.thresholdMin === 'number' && Number.isFinite(value.thresholdMin)
      ? value.thresholdMin
      : REMINDER_THRESHOLD_MIN;
  const lang = isLocale(value.lang) ? value.lang : 'zh-CN';
  const includeScheduled = Boolean(value.includeScheduled);
  const status = typeof value.status === 'string' ? value.status : 'active';
  const createdAt = typeof value.createdAt === 'string' ? value.createdAt : '';
  const expiresAt = typeof value.expiresAt === 'string' ? value.expiresAt : '';
  const firedAt = typeof value.firedAt === 'string' ? value.firedAt : null;
  const lastEtaMin =
    typeof value.lastEtaMin === 'number' && Number.isFinite(value.lastEtaMin)
      ? value.lastEtaMin
      : null;
  return {
    id: value.id,
    operator: value.operator,
    routeId: value.routeId,
    routeNumber: value.routeNumber,
    destLabel: value.destLabel,
    stopId: value.stopId,
    stopName: value.stopName,
    serviceType,
    bound,
    thresholdMin,
    includeScheduled,
    lang,
    status,
    createdAt,
    expiresAt,
    firedAt,
    lastEtaMin,
  };
}

/** 查询本设备当前 active 提醒（带 X-Owner-Token） */
export async function listActiveReminders(apiBase: string): Promise<PublicReminder[]> {
  const token = getOrCreateOwnerToken();
  const response = await fetchJson(apiBase, '/api/reminders', {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Owner-Token': token,
    },
  });
  const data = response.body;
  if (!isRecord(data) || !Array.isArray(data.reminders)) {
    throw new PushReminderError('invalid_response');
  }
  return data.reminders
    .map(parsePublicReminder)
    .filter((item): item is PublicReminder => item !== null && item.status === 'active');
}

/** 取消本设备的一条提醒（带 X-Owner-Token） */
export async function cancelReminder(apiBase: string, id: string): Promise<CancelledReminder> {
  const reminderId = id.trim();
  if (!reminderId) throw new PushReminderError('not_found');
  const token = getOrCreateOwnerToken();
  const response = await fetchJson(
    apiBase,
    `/api/reminders/${encodeURIComponent(reminderId)}`,
    {
      method: 'DELETE',
      headers: {
        Accept: 'application/json',
        'X-Owner-Token': token,
      },
    },
  );
  const data = response.body;
  if (!isRecord(data) || data.status !== 'cancelled') {
    throw new PushReminderError('invalid_response');
  }
  return {
    id: typeof data.id === 'string' && data.id ? data.id : reminderId,
    status: 'cancelled',
  };
}

/** active 提醒与当前收藏是否指向同一条路线站点的精确匹配 */
export function reminderMatchesFields(
  reminder: PublicReminder,
  fields: ReminderCoreFields,
): boolean {
  if (reminder.operator !== fields.operator) return false;
  if (reminder.routeId !== fields.route_id) return false;
  if (reminder.stopId !== fields.stop_id) return false;
  if (fields.service_type !== null && reminder.serviceType !== fields.service_type) return false;
  if (fields.bound !== null && reminder.bound !== fields.bound) return false;
  return reminder.routeNumber === fields.route_number;
}