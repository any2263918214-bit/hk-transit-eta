import type { Locale, NormalizedRoute, NormalizedStop, OperatorCode } from '../types/transit';
import {
  isAlightReminderOperator,
  isNativeAlightReminderAvailable,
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
  if (!prevStop || !hasValidStopCoordinates(prevStop)) return base;
  return {
    ...base,
    prevStopId: prevStop.id,
    prevStopName: pickLocalized(prevStop.name, locale) || prevStop.id,
    prevLat: prevStop.lat,
    prevLng: prevStop.lng,
  };
}