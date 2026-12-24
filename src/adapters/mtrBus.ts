/**
 * MTR Bus 港铁巴士实时 ETA 适配器。
 * 端点：POST https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule
 * Body：{"language":"zh","routeName":"{routeName}"}
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  createErrorResult,
  failureToEtaResult,
  fetchJsonQueued,
} from './core/http';
import { asArray, asFlag, asNumber, asString, isRecord, makeLocalized, sortPredictions } from './core/parse';
import { parseLrtTimeText } from './core/time';
import type { AdapterFetchOptions } from './core/types';

export const MTR_BUS_ETA_SOURCE = 'rt.data.gov.hk/v1/transport/mtr/bus';
export const MTR_BUS_ETA_URL = 'https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule';

export interface MtrBusEtaParams {
  routeName: string;
  stopId: string;
}

export interface MtrBusParseParams {
  stopId: string;
  routeName?: string;
  nowMs?: number;
}

/**
 * 纯解析：MTR Bus getSchedule 原始 JSON → EtaFetchResult。
 * - 按 busStopId === stopId 过滤 busStop[].bus[]
 * - departureTimeInSecond 为秒数，向下取整为分钟（与官方 departureTimeText 口径一致）
 * - isScheduled: '1' / 1 / true → true
 * - 接口只给倒计时秒数，无绝对时间 → etaTimestamp 恒为 null
 */
export function parseMtrBusEta(raw: unknown, params: MtrBusParseParams): EtaFetchResult {
  const nowMs = params.nowMs ?? Date.now();
  if (!isRecord(raw) || !Array.isArray(raw.busStop)) {
    return createErrorResult('error', MTR_BUS_ETA_SOURCE, 'MTR Bus ETA 响应结构异常', nowMs);
  }

  const stop = asArray(raw.busStop)
    .filter(isRecord)
    .find((item) => asString(item.busStopId) === params.stopId);
  if (!stop) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_BUS_ETA_SOURCE };
  }

  const buses = asArray(stop.bus).filter(isRecord);
  if (buses.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_BUS_ETA_SOURCE };
  }

  const predictions: EtaPrediction[] = [];
  for (const bus of buses) {
    const seconds = asNumber(bus.departureTimeInSecond);
    const text = asString(bus.departureTimeText);
    const minutesLeft =
      seconds !== null ? Math.max(0, Math.floor(seconds / 60)) : parseLrtTimeText(text);
    if (minutesLeft === null) continue;

    const remarkText = asString(bus.busRemark);
    // 官方 busRemark 只有单一文本，无 zhHans 字段：由 makeLocalized 做确定性繁简转换
    const remark = remarkText ? makeLocalized(remarkText, '', remarkText) : undefined;
    predictions.push({
      seq: 0,
      etaTimestamp: null,
      minutesLeft,
      isScheduled: asFlag(bus.isScheduled),
      routeNumber: params.routeName,
      ...(remark ? { remark } : {}),
      dataClass: 'A_REALTIME',
    });
  }

  if (predictions.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_BUS_ETA_SOURCE };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions).map((item, index) => ({ ...item, seq: index + 1 })),
    fetchedAt: nowMs,
    source: MTR_BUS_ETA_SOURCE,
  };
}

export async function fetchMtrBusEta(
  params: MtrBusEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'zh', routeName: params.routeName }),
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const result = await fetchJsonQueued<unknown>(MTR_BUS_ETA_URL, init, DEFAULT_FETCH_TIMEOUT_MS);
  if (!result.ok) return failureToEtaResult(result, MTR_BUS_ETA_SOURCE, options.nowMs);
  return parseMtrBusEta(result.data, {
    stopId: params.stopId,
    routeName: params.routeName,
    nowMs: options.nowMs,
  });
}
