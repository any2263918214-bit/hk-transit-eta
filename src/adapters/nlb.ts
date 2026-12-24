/**
 * NLB 新大屿山巴士实时 ETA 适配器。
 * 端点：GET https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId={routeId}&stopId={stopId}&language=zh
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  createErrorResult,
  failureToEtaResult,
  fetchJsonQueued,
} from './core/http';
import { asArray, asFlag, asString, isRecord, sortPredictions } from './core/parse';
import { computeMinutesLeft, parseHkTimestamp } from './core/time';
import type { AdapterFetchOptions } from './core/types';

export const NLB_ETA_SOURCE = 'rt.data.gov.hk/v2/transport/nlb';
export const NLB_ETA_BASE = 'https://rt.data.gov.hk/v2/transport/nlb/stop.php';

export interface NlbEtaParams {
  routeId: string;
  stopId: string;
}

/**
 * 纯解析：NLB ETA 原始 JSON → EtaFetchResult。
 * - estimatedArrivalTime 为 `YYYY-MM-DD HH:mm:ss`（按 UTC+8 解析）
 * - `noGPS === '1'`（或数字 1）→ isScheduled: true（仅计划班次，无实时定位）
 * - `departed === '1'`（已发车离站）直接跳过：不再抢占首班，也不顶掉下一班真实来车
 */
export function parseNlbEta(raw: unknown, nowMs: number = Date.now()): EtaFetchResult {
  if (!isRecord(raw) || !Array.isArray(raw.estimatedArrivals)) {
    return createErrorResult('error', NLB_ETA_SOURCE, 'NLB ETA 响应结构异常', nowMs);
  }

  const rows = asArray(raw.estimatedArrivals).filter(isRecord);
  if (rows.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: NLB_ETA_SOURCE };
  }

  const predictions: EtaPrediction[] = [];
  for (const row of rows) {
    // 官方 departed=1 表示已开出离站；旧实现把它按 minutesLeft=0 排在首位，会顶掉下一班真实来车
    if (asFlag(row.departed)) continue;
    const etaIso = parseHkTimestamp(asString(row.estimatedArrivalTime));
    if (!etaIso) continue;
    const variant = asString(row.routeVariantName);
    predictions.push({
      seq: 0,
      etaTimestamp: etaIso,
      minutesLeft: computeMinutesLeft(etaIso, nowMs),
      isScheduled: asFlag(row.noGPS),
      isDeparted: false,
      direction: variant || undefined,
      dataClass: 'A_REALTIME',
    });
  }

  if (predictions.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: NLB_ETA_SOURCE };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions).map((item, index) => ({ ...item, seq: index + 1 })),
    fetchedAt: nowMs,
    source: NLB_ETA_SOURCE,
  };
}

export async function fetchNlbEta(
  params: NlbEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url =
    `${NLB_ETA_BASE}?action=estimatedArrivals` +
    `&routeId=${encodeURIComponent(params.routeId)}` +
    `&stopId=${encodeURIComponent(params.stopId)}&language=zh`;
  const result = await fetchJsonQueued<unknown>(
    url,
    options.signal ? { signal: options.signal } : {},
    DEFAULT_FETCH_TIMEOUT_MS,
  );
  if (!result.ok) return failureToEtaResult(result, NLB_ETA_SOURCE, options.nowMs);
  return parseNlbEta(result.data, options.nowMs);
}
