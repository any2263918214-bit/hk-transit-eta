import type { FavoriteItem, FavoriteRouteStop, Locale, OperatorCode } from '../types/transit';
import {
  REMINDER_THRESHOLD_MIN,
  buildReminderFields,
  resolveReminderFields,
  type BuildReminderFieldsOptions,
  type ReminderCoreFields,
} from './pushReminders';

/**
 * Capacitor Android 原生闹钟桥接。
 * 不引入 @capacitor/core 运行时依赖：仅通过 window.Capacitor 安全探测与调用
 * TransitAlarmPlugin 暴露的最小接口。
 */

export interface NativeReminderCore {
  operator: OperatorCode;
  routeId: string;
  routeNumber: string;
  destLabel: string;
  stopId: string;
  stopName: string;
  serviceType?: string;
  bound?: string;
}

export interface NativeReminderPayload extends NativeReminderCore {
  thresholdMin?: number;
  includeScheduled?: boolean;
}

export interface NativeReminderStartOptions extends NativeReminderCore {
  thresholdMin: 3;
  includeScheduled: true;
}

/** 下车提醒仅支持巴士 / 小巴运营商 */
export const ALIGHT_REMINDER_OPERATORS = [
  'KMB',
  'LWB',
  'CTB',
  'NLB',
  'MTR_BUS',
  'GMB',
] as const;

export type AlightReminderOperator = (typeof ALIGHT_REMINDER_OPERATORS)[number];

export function isAlightReminderOperator(
  operator: OperatorCode,
): operator is AlightReminderOperator {
  return (ALIGHT_REMINDER_OPERATORS as readonly string[]).includes(operator);
}

export interface NativeAlightStartOptions {
  operator: AlightReminderOperator;
  routeId: string;
  routeNumber: string;
  destLabel: string;
  stopId: string;
  stopName: string;
  targetLat: number;
  targetLng: number;
  prevStopId?: string;
  prevStopName?: string;
  prevLat?: number;
  prevLng?: number;
}

export interface NativeAlightStartResult {
  started: boolean;
  status?: string;
}

export interface NativeAlightCancelResult {
  cancelled: boolean;
}

export interface NativeActiveAlightReminder extends NativeAlightStartOptions {
  status: string;
  startedAtMs?: number;
}

export interface NativeWidgetFavorite extends NativeReminderCore {
  /** 主站收藏的稳定唯一 ID，点击小组件班次行时回传 */
  favoriteId: string;
  /** GMB 路线方向序号（routeSeq 1/2） */
  routeSeq?: string;
  /** GMB 站点序号（stopSeq） */
  stopSeq?: string;
}

export interface NativeWidgetSyncResult {
  synced: boolean;
  count: number;
}

export interface NativeWidgetOpenResult {
  favoriteId: string | null;
}

export interface NativeWidgetOpenNavigation {
  tab: 'favorites';
  activeFavoriteId: string | null;
}

export interface NativeStartReminderResult {
  started: boolean;
  status?: string;
  thresholdMin: number;
}

export interface NativeCancelReminderResult {
  cancelled: boolean;
}

export interface NativeActiveReminder extends NativeReminderCore {
  thresholdMin: number;
  includeScheduled: boolean;
  status: string;
  minutesLeft?: number;
  isScheduled?: boolean;
  message?: string;
}

export interface NativePermissionStatus {
  notifications: boolean;
  fullScreenIntent: boolean;
  batteryOptimizationIgnored: boolean;
  locationFine: boolean;
  locationBackground: boolean;
}

export type NativePermissionTarget =
  | 'notifications'
  | 'fullScreenIntent'
  | 'batteryOptimization'
  | 'locationFine'
  | 'locationBackground';

export interface NativeOpenSettingsResult {
  opened: boolean;
}

export interface NativeTransitAlarmPlugin {
  startReminder(options: NativeReminderStartOptions): Promise<NativeStartReminderResult>;
  cancelReminder(): Promise<NativeCancelReminderResult>;
  getActiveReminder(): Promise<NativeActiveReminder | null>;
  getPermissionStatus(): Promise<NativePermissionStatus>;
  openPermissionSettings(options: { target: NativePermissionTarget }): Promise<NativeOpenSettingsResult>;
}

interface NativeAlightPluginMethods {
  startAlightReminder(options: NativeAlightStartOptions): Promise<NativeAlightStartResult>;
  cancelAlightReminder(): Promise<NativeAlightCancelResult>;
  getActiveAlightReminder(): Promise<NativeActiveAlightReminder | null>;
}

type NativeListenerHandle = { remove?: () => Promise<void> | void } | void;

interface NativeWidgetPluginMethods {
  syncWidgetFavorites(options: { favorites: NativeWidgetFavorite[] }): Promise<unknown>;
  consumePendingWidgetOpen?(): Promise<unknown>;
  addListener?(
    eventName: string,
    listener: (payload: unknown) => void,
  ): Promise<NativeListenerHandle> | NativeListenerHandle;
}

type NativeAlightCapablePlugin = NativeTransitAlarmPlugin & NativeAlightPluginMethods;

export type NativeAlarmErrorCode =
  | 'unavailable'
  | 'invalid_route'
  | 'invalid_response'
  | 'request_failed';

export class NativeAlarmError extends Error {
  readonly code: NativeAlarmErrorCode;

  constructor(code: NativeAlarmErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'NativeAlarmError';
    this.code = code;
  }
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
}

declare global {
  interface Window {
    Capacitor?: CapacitorGlobal;
  }
}

export type NativeEnableResult =
  | { status: 'started'; thresholdMin: number }
  | { status: 'permissions_missing'; missing: NativePermissionTarget[] };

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOperatorCode(value: unknown): value is OperatorCode {
  return typeof value === 'string' && (OPERATOR_CODES as readonly string[]).includes(value);
}

function getNativePluginRecord(): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  const capacitor = window.Capacitor;
  if (!capacitor || typeof capacitor.isNativePlatform !== 'function') return null;
  try {
    if (capacitor.isNativePlatform() !== true) return null;
  } catch {
    return null;
  }
  const candidate = capacitor.Plugins?.TransitAlarm;
  return isRecord(candidate) ? candidate : null;
}

function hasPluginMethods(
  candidate: Record<string, unknown>,
  methods: readonly string[],
): boolean {
  return methods.every((method) => typeof candidate[method] === 'function');
}

function getNativePlugin(): NativeTransitAlarmPlugin | null {
  const candidate = getNativePluginRecord();
  if (!candidate) return null;
  const methods: readonly (keyof NativeTransitAlarmPlugin)[] = [
    'startReminder',
    'cancelReminder',
    'getActiveReminder',
    'getPermissionStatus',
    'openPermissionSettings',
  ];
  if (!hasPluginMethods(candidate, methods)) return null;
  return candidate as unknown as NativeTransitAlarmPlugin;
}

function getNativeAlightPlugin(): NativeAlightCapablePlugin | null {
  const candidate = getNativePluginRecord();
  if (!candidate) return null;
  const methods: readonly (keyof NativeAlightCapablePlugin)[] = [
    'startReminder',
    'cancelReminder',
    'getActiveReminder',
    'getPermissionStatus',
    'openPermissionSettings',
    'startAlightReminder',
    'cancelAlightReminder',
    'getActiveAlightReminder',
  ];
  if (!hasPluginMethods(candidate, methods)) return null;
  return candidate as unknown as NativeAlightCapablePlugin;
}

function getNativeWidgetPlugin(): NativeWidgetPluginMethods | null {
  const candidate = getNativePluginRecord();
  if (!candidate || typeof candidate.syncWidgetFavorites !== 'function') return null;
  return candidate as unknown as NativeWidgetPluginMethods;
}

function getNativeWidgetOpenPlugin(): NativeWidgetOpenPluginMethods | null {
  const candidate = getNativePluginRecord();
  if (!candidate || typeof candidate.consumePendingWidgetOpen !== 'function') return null;
  return candidate as unknown as NativeWidgetOpenPluginMethods;
}

interface NativeWidgetOpenPluginMethods {
  consumePendingWidgetOpen(): Promise<unknown>;
}

function requireNativePlugin(): NativeTransitAlarmPlugin {
  const plugin = getNativePlugin();
  if (!plugin) throw new NativeAlarmError('unavailable', 'TransitAlarm plugin unavailable');
  return plugin;
}

function requireNativeAlightPlugin(): NativeAlightCapablePlugin {
  const plugin = getNativeAlightPlugin();
  if (!plugin) throw new NativeAlarmError('unavailable', 'TransitAlarm alight methods unavailable');
  return plugin;
}

export function isNativeTransitAlarmAvailable(): boolean {
  return getNativePlugin() !== null;
}

export function isNativeAlightReminderAvailable(): boolean {
  return getNativeAlightPlugin() !== null;
}

export function isNativeWidgetSyncAvailable(): boolean {
  return getNativeWidgetPlugin() !== null;
}

function resolveWidgetFavorite(
  favorite: FavoriteItem,
): Promise<NativeWidgetFavorite | null> | NativeWidgetFavorite | null {
  if (favorite.kind !== 'route_stop') return null;
  const favoriteId = favorite.id;
  return (async () => {
    const fields = await resolveReminderFields(favorite, 'zh-HK');
    if (!fields) return null;
    const payload = nativePayloadFromFields(fields);
    return {
      favoriteId,
      ...payload,
      ...(fields.operator === 'GMB' && fields.service_type !== null
        ? { routeSeq: fields.service_type }
        : {}),
      ...(fields.operator === 'GMB' ? { stopSeq: fields.stop_id } : {}),
    };
  })();
}

/**
 * 原生桌面小组件收藏同步：Web / 无插件环境静默跳过；
 * 仅推送按当前顺序（置顶优先）截取的前 2 条，字段复用统一提醒映射。
 */
export async function syncNativeWidgetFavorites(
  favorites: readonly FavoriteItem[],
): Promise<NativeWidgetSyncResult> {
  const plugin = getNativeWidgetPlugin();
  if (!plugin) return { synced: false, count: 0 };
  const selected = favorites.slice(0, 2);
  const resolved = await Promise.all(selected.map((favorite) => resolveWidgetFavorite(favorite)));
  const payload = resolved.filter((item): item is NativeWidgetFavorite => item !== null);
  await plugin.syncWidgetFavorites({ favorites: payload });
  return { synced: true, count: payload.length };
}

function normalizeWidgetFavoriteId(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  const favoriteId = raw.favoriteId;
  return typeof favoriteId === 'string' && favoriteId.trim() ? favoriteId.trim() : null;
}

/** 读取并清空原生 MainActivity 记录的小组件点击待消费收藏 ID；Web / 无插件环境返回 null */
export async function consumePendingWidgetOpen(): Promise<NativeWidgetOpenResult> {
  const plugin = getNativeWidgetOpenPlugin();
  if (!plugin) return { favoriteId: null };
  try {
    const raw = await plugin.consumePendingWidgetOpen();
    return { favoriteId: normalizeWidgetFavoriteId(raw) };
  } catch {
    return { favoriteId: null };
  }
}

/**
 * 小组件点击后的纯路由决策：只要有有效 favoriteId，就切换到收藏 Tab；
 * favoriteId 已删除/不存在时仍停留收藏页，但 activeFavoriteId 为 null（静默降级）。
 */
export function resolveWidgetOpenNavigation(
  favoriteId: string | null | undefined,
  favorites: readonly Pick<FavoriteItem, 'id'>[],
): NativeWidgetOpenNavigation | null {
  const normalized = typeof favoriteId === 'string' ? favoriteId.trim() : '';
  if (!normalized) return null;
  return {
    tab: 'favorites',
    activeFavoriteId: favorites.some((favorite) => favorite.id === normalized)
      ? normalized
      : null,
  };
}

/**
 * 监听原生热唤醒事件 widgetOpenFavorite。
 * Web / 插件不支持事件时返回空操作清理函数，绝不抛错。
 */
export function subscribeNativeWidgetOpen(
  listener: (favoriteId: string) => void,
): () => void {
  const candidate = getNativePluginRecord();
  if (!candidate || typeof candidate.addListener !== 'function') return () => undefined;
  let disposed = false;
  let handle: NativeListenerHandle = undefined;
  try {
    const maybePromise = candidate.addListener(
      'widgetOpenFavorite',
      (payload: unknown) => {
        if (disposed) return;
        const favoriteId = normalizeWidgetFavoriteId(payload);
        if (favoriteId) listener(favoriteId);
      },
    ) as Promise<NativeListenerHandle> | NativeListenerHandle;
    if (maybePromise && typeof (maybePromise as Promise<NativeListenerHandle>).then === 'function') {
      void (maybePromise as Promise<NativeListenerHandle>)
        .then((resolved) => {
          if (disposed) {
            try {
              void resolved?.remove?.();
            } catch {
              // 忽略卸载时的清理异常
            }
          } else {
            handle = resolved;
          }
        })
        .catch(() => undefined);
    } else {
      handle = maybePromise as NativeListenerHandle;
    }
  } catch {
    return () => undefined;
  }
  return () => {
    disposed = true;
    try {
      void handle?.remove?.();
    } catch {
      // 忽略卸载时的清理异常
    }
  };
}

/** 复用 pushReminders 中唯一的运营商字段映射，仅做插件契约的驼峰字段转换 */
export function nativePayloadFromFields(fields: ReminderCoreFields): NativeReminderPayload {
  return {
    operator: fields.operator,
    routeId: fields.route_id,
    routeNumber: fields.route_number,
    destLabel: fields.dest_label,
    stopId: fields.stop_id,
    stopName: fields.stop_name,
    ...(fields.service_type !== null ? { serviceType: fields.service_type } : {}),
    ...(fields.bound !== null ? { bound: fields.bound } : {}),
  };
}

/** 纯函数：收藏 → 原生插件 payload（测试可直接传入 GMB/MTR 的 routes） */
export function buildNativeReminderPayload(
  favorite: FavoriteRouteStop,
  options: BuildReminderFieldsOptions,
): NativeReminderPayload | null {
  const fields = buildReminderFields(favorite, options);
  return fields ? nativePayloadFromFields(fields) : null;
}

/** 供 UI 使用：按需加载 GMB/MTR 静态路线后生成原生 payload */
export async function resolveNativeReminderPayload(
  favorite: FavoriteRouteStop,
  locale: Locale,
): Promise<NativeReminderPayload | null> {
  const fields = await resolveReminderFields(favorite, locale);
  return fields ? nativePayloadFromFields(fields) : null;
}

export async function startNativeReminder(
  payload: NativeReminderPayload,
): Promise<NativeStartReminderResult> {
  const plugin = requireNativePlugin();
  const options: NativeReminderStartOptions = {
    operator: payload.operator,
    routeId: payload.routeId,
    routeNumber: payload.routeNumber,
    destLabel: payload.destLabel,
    stopId: payload.stopId,
    stopName: payload.stopName,
    ...(payload.serviceType ? { serviceType: payload.serviceType } : {}),
    ...(payload.bound ? { bound: payload.bound } : {}),
    thresholdMin: REMINDER_THRESHOLD_MIN,
    includeScheduled: true,
  };
  const result = await plugin.startReminder(options);
  if (!isRecord(result) || result.started !== true) {
    throw new NativeAlarmError('invalid_response', 'startReminder failed');
  }
  return {
    started: true,
    ...(typeof result.status === 'string' ? { status: result.status } : {}),
    thresholdMin:
      typeof result.thresholdMin === 'number' ? result.thresholdMin : REMINDER_THRESHOLD_MIN,
  };
}

export async function cancelNativeReminder(): Promise<NativeCancelReminderResult> {
  const plugin = requireNativePlugin();
  const result = await plugin.cancelReminder();
  if (!isRecord(result) || result.cancelled !== true) {
    throw new NativeAlarmError('invalid_response', 'cancelReminder failed');
  }
  return { cancelled: true };
}

export async function getNativeActiveReminder(): Promise<NativeActiveReminder | null> {
  const plugin = requireNativePlugin();
  const raw = await plugin.getActiveReminder();
  if (!isRecord(raw)) return null;
  if (
    !isOperatorCode(raw.operator) ||
    typeof raw.routeId !== 'string' ||
    typeof raw.stopId !== 'string' ||
    typeof raw.stopName !== 'string'
  ) {
    return null;
  }
  const routeNumber =
    typeof raw.routeNumber === 'string' && raw.routeNumber ? raw.routeNumber : raw.routeId;
  const serviceType =
    typeof raw.serviceType === 'string' && raw.serviceType ? raw.serviceType : undefined;
  const bound = typeof raw.bound === 'string' && raw.bound ? raw.bound : undefined;
  return {
    operator: raw.operator,
    routeId: raw.routeId,
    routeNumber,
    destLabel: typeof raw.destLabel === 'string' ? raw.destLabel : '',
    stopId: raw.stopId,
    stopName: raw.stopName,
    ...(serviceType ? { serviceType } : {}),
    ...(bound ? { bound } : {}),
    thresholdMin:
      typeof raw.thresholdMin === 'number' && Number.isFinite(raw.thresholdMin)
        ? raw.thresholdMin
        : REMINDER_THRESHOLD_MIN,
    includeScheduled:
      typeof raw.includeScheduled === 'boolean' ? raw.includeScheduled : true,
    status: typeof raw.status === 'string' ? raw.status : 'monitoring',
    ...(typeof raw.minutesLeft === 'number' && Number.isFinite(raw.minutesLeft)
      ? { minutesLeft: raw.minutesLeft }
      : {}),
    ...(typeof raw.isScheduled === 'boolean' ? { isScheduled: raw.isScheduled } : {}),
    ...(typeof raw.message === 'string' ? { message: raw.message } : {}),
  };
}

export async function startNativeAlightReminder(
  options: NativeAlightStartOptions,
): Promise<NativeAlightStartResult> {
  const plugin = requireNativeAlightPlugin();
  const result = await plugin.startAlightReminder(options);
  if (!isRecord(result) || result.started !== true) {
    throw new NativeAlarmError('invalid_response', 'startAlightReminder failed');
  }
  return {
    started: true,
    ...(typeof result.status === 'string' ? { status: result.status } : {}),
  };
}

export async function cancelNativeAlightReminder(): Promise<NativeAlightCancelResult> {
  const plugin = requireNativeAlightPlugin();
  const result = await plugin.cancelAlightReminder();
  if (!isRecord(result) || result.cancelled !== true) {
    throw new NativeAlarmError('invalid_response', 'cancelAlightReminder failed');
  }
  return { cancelled: true };
}

export async function getNativeActiveAlightReminder(): Promise<NativeActiveAlightReminder | null> {
  const plugin = requireNativeAlightPlugin();
  const raw = await plugin.getActiveAlightReminder();
  if (!isRecord(raw)) return null;
  if (
    !isOperatorCode(raw.operator) ||
    !isAlightReminderOperator(raw.operator) ||
    typeof raw.routeId !== 'string' ||
    typeof raw.stopId !== 'string' ||
    typeof raw.stopName !== 'string'
  ) {
    return null;
  }
  const targetLat = raw.targetLat;
  const targetLng = raw.targetLng;
  if (
    typeof targetLat !== 'number' ||
    !Number.isFinite(targetLat) ||
    typeof targetLng !== 'number' ||
    !Number.isFinite(targetLng)
  ) {
    return null;
  }
  const routeNumber =
    typeof raw.routeNumber === 'string' && raw.routeNumber ? raw.routeNumber : raw.routeId;
  const prevLat = raw.prevLat;
  const prevLng = raw.prevLng;
  let prevFields: Pick<
    NativeActiveAlightReminder,
    'prevLat' | 'prevLng' | 'prevStopId' | 'prevStopName'
  > | null = null;
  if (
    typeof prevLat === 'number' &&
    Number.isFinite(prevLat) &&
    typeof prevLng === 'number' &&
    Number.isFinite(prevLng)
  ) {
    prevFields = {
      prevLat,
      prevLng,
      ...(typeof raw.prevStopId === 'string' && raw.prevStopId
        ? { prevStopId: raw.prevStopId }
        : {}),
      ...(typeof raw.prevStopName === 'string' && raw.prevStopName
        ? { prevStopName: raw.prevStopName }
        : {}),
    };
  }
  return {
    operator: raw.operator,
    routeId: raw.routeId,
    routeNumber,
    destLabel: typeof raw.destLabel === 'string' ? raw.destLabel : '',
    stopId: raw.stopId,
    stopName: raw.stopName,
    targetLat,
    targetLng,
    ...(prevFields ?? {}),
    status: typeof raw.status === 'string' ? raw.status : 'monitoring',
    ...(typeof raw.startedAtMs === 'number' && Number.isFinite(raw.startedAtMs)
      ? { startedAtMs: raw.startedAtMs }
      : {}),
  };
}

export async function getNativePermissionStatus(): Promise<NativePermissionStatus> {
  const plugin = requireNativePlugin();
  const raw = await plugin.getPermissionStatus();
  if (!isRecord(raw)) {
    throw new NativeAlarmError('invalid_response', 'getPermissionStatus failed');
  }
  return {
    notifications: raw.notifications === true,
    fullScreenIntent: raw.fullScreenIntent === true,
    batteryOptimizationIgnored: raw.batteryOptimizationIgnored === true,
    locationFine: raw.locationFine === true,
    locationBackground: raw.locationBackground === true,
  };
}

export function getMissingNativePermissions(
  status: NativePermissionStatus,
): NativePermissionTarget[] {
  const missing: NativePermissionTarget[] = [];
  if (!status.notifications) missing.push('notifications');
  if (!status.fullScreenIntent) missing.push('fullScreenIntent');
  if (!status.batteryOptimizationIgnored) missing.push('batteryOptimization');
  return missing;
}

/** 下车提醒额外需要精准定位与后台定位权限，其余与上车闹钟提醒一致 */
export function getMissingNativeAlightPermissions(
  status: NativePermissionStatus,
): NativePermissionTarget[] {
  const missing: NativePermissionTarget[] = [];
  if (!status.notifications) missing.push('notifications');
  if (!status.fullScreenIntent) missing.push('fullScreenIntent');
  if (!status.locationFine) missing.push('locationFine');
  if (!status.locationBackground) missing.push('locationBackground');
  if (!status.batteryOptimizationIgnored) missing.push('batteryOptimization');
  return missing;
}

export async function openNativePermissionSettings(
  target: NativePermissionTarget,
): Promise<NativeOpenSettingsResult> {
  const plugin = requireNativePlugin();
  const raw = await plugin.openPermissionSettings({ target });
  return { opened: isRecord(raw) && raw.opened === true };
}

export function nativeReminderMatchesPayload(
  active: NativeActiveReminder | null,
  payload: NativeReminderPayload | null,
): boolean {
  if (!active || !payload) return false;
  const optionalEqual = (left: string | undefined, right: string | undefined): boolean =>
    (left?.trim() ?? '') === (right?.trim() ?? '');
  return (
    active.operator === payload.operator &&
    active.routeId === payload.routeId &&
    active.routeNumber === payload.routeNumber &&
    active.stopId === payload.stopId &&
    optionalEqual(active.serviceType, payload.serviceType) &&
    optionalEqual(active.bound, payload.bound)
  );
}

export async function resolveNativeActiveState(
  favorite: FavoriteRouteStop,
  locale: Locale,
): Promise<boolean> {
  const [active, payload] = await Promise.all([
    getNativeActiveReminder(),
    resolveNativeReminderPayload(favorite, locale),
  ]);
  return nativeReminderMatchesPayload(active, payload);
}

/**
 * 原生开启流程：先检查三项系统权限，缺失时返回缺失项供 UI 引导；
 * 权限齐全后复用统一字段映射启动原生监控。
 */
export async function enableNativeReminder(
  favorite: FavoriteRouteStop,
  locale: Locale,
): Promise<NativeEnableResult> {
  const status = await getNativePermissionStatus();
  const missing = getMissingNativePermissions(status);
  if (missing.length > 0) return { status: 'permissions_missing', missing };
  const payload = await resolveNativeReminderPayload(favorite, locale);
  if (!payload) throw new NativeAlarmError('invalid_route', 'Invalid favorite route');
  const started = await startNativeReminder(payload);
  return { status: 'started', thresholdMin: started.thresholdMin };
}

export type NativeAlightEnableResult =
  | { status: 'started'; monitorStatus: string }
  | { status: 'permissions_missing'; missing: NativePermissionTarget[] };

/** 下车提醒开启流程：权限齐全后启动原生定位前台服务 */
export async function enableNativeAlightReminder(
  options: NativeAlightStartOptions,
): Promise<NativeAlightEnableResult> {
  const status = await getNativePermissionStatus();
  const missing = getMissingNativeAlightPermissions(status);
  if (missing.length > 0) return { status: 'permissions_missing', missing };
  const started = await startNativeAlightReminder(options);
  return { status: 'started', monitorStatus: started.status ?? 'monitoring' };
}