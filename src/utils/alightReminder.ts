import type { Locale, NormalizedRoute, NormalizedStop, OperatorCode } from '../types/transit';
import {
  isAlightReminderOperator,
  isNativeAlightReminderAvailable,
  type NativeActiveAlightReminder,
  type NativeAlightStartOptions,
} from './nativeAlarm';
import { pickLocalized } from './timeFormat';

/** 有效 WGS84 坐标：有限值、合法经纬度范围，且不是 (0, 0) 缺失占位 */
export function hasValidStopCoordinates(
  stop: Pick<NormalizedStop, 'lat' | 'lng'> | null | undefined,
): stop is Pick<NormalizedStop, 'lat' | 'lng'> {
  if (!stop) return false;
  const { lat, lng } = stop;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return !(lat === 0 && lng === 0);
}

/** 仅在 Native + 巴士/小巴 + 有效坐标时提供下车提醒入口 */
export function shouldOfferAlightReminder(
  operator: OperatorCode,
  coordinatesValid: boolean,
  nativeAvailable: boolean = isNativeAlightReminderAvailable(),
): boolean {
  return nativeAvailable && coordinatesValid && isAlightReminderOperator(operator);
}

/**
 * 构建原生下车提醒 payload：当前站为目标站，自动带入 index - 1 的坐标作为提前 1 站触发点。
 * 首站或当前站坐标无效时返回 null。
 */
export function buildNativeAlightStartOptions(
  route: NormalizedRoute,
  stop: NormalizedStop,
  prevStop: NormalizedStop | undefined,
  locale: Locale,
): NativeAlightStartOptions | null {
  if (!isAlightReminderOperator(route.operator)) return null;
  if (!hasValidStopCoordinates(stop)) return null;
  const stopName = pickLocalized(stop.name, locale) || stop.id;
  const destLabel = pickLocalized(route.dest, locale);
  const base: NativeAlightStartOptions = {
    operator: route.operator,
    routeId: route.id,
    routeNumber: route.routeNumber,
    destLabel,
    stopId: stop.id,
    stopName,
    targetLat: stop.lat,
    targetLng: stop.lng,
  };
  if (!prevStop) return base;
  // 沿途站存在前一站但缺少有效坐标时，不能静默退回目标站动态半径：
  // 那会变成到站才提醒，失去「提前 1 站」语义，应由 UI 禁用并提示。
  if (!hasValidStopCoordinates(prevStop)) return null;
  return {
    ...base,
    prevStopId: prevStop.id,
    prevStopName: pickLocalized(prevStop.name, locale) || prevStop.id,
    prevLat: prevStop.lat,
    prevLng: prevStop.lng,
  };
}

/**
 * 路线详情内的「已开启下车提醒」本地提示是否仍对应当前全局生效提醒。
 * 全局状态条取消或提醒已触发结束后，active 变为 null，本地提示必须随之清除。
 */
export function isAlightEnabledNoticeStillActive(
  notice: { stopId: string; noticeKey: string | null } | null,
  active: Pick<NativeActiveAlightReminder, 'routeId' | 'stopId'> | null,
  activeRouteId: string | null | undefined,
): boolean {
  if (!notice || notice.noticeKey !== 'alight.enabledNotice') return true;
  return (
    active !== null &&
    Boolean(activeRouteId) &&
    active.routeId === activeRouteId &&
    active.stopId === notice.stopId
  );
}