/**
 * LRT 轻铁 Next Train 适配器。
 * 端点：GET https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id={stationId}
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import { getOrFetchRawJson } from './core/cache';
import {
  LRT_FETCH_TIMEOUT_MS,
  createErrorResult,
  failureToEtaResult,
  fetchJsonQueued,
} from './core/http';
import {
  asArray,
  asNumber,
  asString,
  isRecord,
  makeLocalized,
  normalizeDestinationLabel,
  sortPredictions,
} from './core/parse';
import { parseLrtTimeText } from './core/time';
import type { AdapterFetchOptions } from './core/types';

export const LRT_ETA_SOURCE = 'rt.data.gov.hk/v1/transport/mtr/lrt';
export const LRT_ETA_BASE = 'https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule';

export interface LrtEtaParams {
  stationId: string;
  /** 可选：只保留指定路线号（如 "751"）；不传返回全站各月台列车 */
  routeNo?: string;
  /** 可选：该方向变体期望的终点站（已归一化）；用于剔除同一 routeNo 的反方向月台列车 */
  expectedDest?: string;
}

export interface LrtParseParams {
  routeNo?: string;
  /** 可选：期望终点（已归一化，来自 route.dest）；提供时只保留匹配该终点的班次 */
  expectedDest?: string;
  nowMs?: number;
}

function matchesExpectedDest(
  expected: string,
  destCh: string,
  destEn: string,
): boolean {
  if (!expected) return true;
  for (const raw of [destCh, destEn]) {
    const candidate = normalizeDestinationLabel(raw);
    if (!candidate) continue;
    if (candidate === expected) return true;
    if (expected.length >= 2 && candidate.length >= 2 && (candidate.includes(expected) || expected.includes(candidate))) {
      return true;
    }
  }
  return false;
}

/**
 * 纯解析：轻铁 getSchedule 原始 JSON → EtaFetchResult。
 * - 拍平 platform_list[].route_list[]，按 routeNo 可选过滤
 * - 提供 expectedDest 时只保留目的地匹配的班次（绝不把反方向月台列车混入同方向卡片）
 * - time_ch / time_en 文案解析为剩余分钟；「即將抵達 / Arriving / 正在離開 / Departing」→ 0
 * - arrival_departure === 'D' 且文案无法解析时按 0 分钟处理
 * - 轻铁接口不返回绝对到站时间 → etaTimestamp 恒为 null
 */
export function parseLrtEta(raw: unknown, params: LrtParseParams = {}): EtaFetchResult {
  const nowMs = params.nowMs ?? Date.now();
  if (!isRecord(raw) || !Array.isArray(raw.platform_list)) {
    return createErrorResult('error', LRT_ETA_SOURCE, 'LRT ETA 响应结构异常', nowMs);
  }
  const status = asNumber(raw.status);
  if (status !== null && status !== 1) {
    return createErrorResult('error', LRT_ETA_SOURCE, `LRT 返回 status=${status}`, nowMs);
  }

  const expected = normalizeDestinationLabel(params.expectedDest);
  const predictions: EtaPrediction[] = [];
  for (const platform of asArray(raw.platform_list).filter(isRecord)) {
    const platformNumber = asNumber(platform.platform_id);
    const platformLabel = platformNumber !== null ? String(platformNumber) : asString(platform.platform_id);
    for (const route of asArray(platform.route_list).filter(isRecord)) {
      const routeNo = asString(route.route_no);
      if (params.routeNo && routeNo !== params.routeNo) continue;

      const destCh = asString(route.dest_ch);
      const destEn = asString(route.dest_en);
      if (expected && !matchesExpectedDest(expected, destCh, destEn)) continue;

      const timeCh = asString(route.time_ch);
      const timeEn = asString(route.time_en);
      const arrivalDeparture = asString(route.arrival_departure).toUpperCase();
      let minutesLeft = parseLrtTimeText(timeCh) ?? parseLrtTimeText(timeEn);
      // 官方数据字典：time 为 "-" 表示「即将到站 / 即将离开」；此时按 0 分钟处理，不丢弃该班次
      if (minutesLeft === null && (timeCh === '-' || timeEn === '-')) {
        minutesLeft = 0;
      }
      if (minutesLeft === null && arrivalDeparture === 'D') {
        minutesLeft = 0;
      }
      if (minutesLeft === null) continue;

      // 官方轻铁接口仅返回 dest_ch / dest_en，无简体字段：sc 留空交由 makeLocalized 做确定性繁简转换
      const destination = makeLocalized(destCh, '', destEn);
      const remark = makeLocalized(route.routeRemarkChi2, '', route.routeRemarkEng2);
      predictions.push({
        seq: 0,
        etaTimestamp: null,
        minutesLeft,
        isScheduled: false,
        platform: platformLabel || undefined,
        direction: destCh || destEn || undefined,
        routeNumber: routeNo || undefined,
        ...(destination ? { destination } : {}),
        ...(remark ? { remark } : {}),
        dataClass: 'A_REALTIME',
      });
    }
  }

  if (predictions.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: LRT_ETA_SOURCE };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions).map((item, index) => ({ ...item, seq: index + 1 })),
    fetchedAt: nowMs,
    source: LRT_ETA_SOURCE,
  };
}

export async function fetchLrtEta(
  params: LrtEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url = `${LRT_ETA_BASE}?station_id=${encodeURIComponent(params.stationId)}`;
  const result = await getOrFetchRawJson<unknown>(
    url,
    (sharedSignal) =>
      fetchJsonQueued<unknown>(url, { signal: sharedSignal }, LRT_FETCH_TIMEOUT_MS),
    {
      ...(options.bypassCache ? { bypassCache: true } : {}),
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
  if (!result.ok) return failureToEtaResult(result, LRT_ETA_SOURCE, options.nowMs);
  return parseLrtEta(result.data, {
    ...(params.routeNo ? { routeNo: params.routeNo } : {}),
    ...(params.expectedDest ? { expectedDest: params.expectedDest } : {}),
    nowMs: options.nowMs,
  });
}