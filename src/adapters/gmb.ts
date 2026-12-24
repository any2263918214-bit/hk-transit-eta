/**
 * GMB 专线小巴实时 ETA 适配器。
 * 端点：GET https://data.etagmb.gov.hk/eta/route-stop/{routeId}/{routeSeq}/{stopSeq}
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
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
  mentionsEndedService,
  mentionsScheduledService,
  sortPredictions,
} from './core/parse';
import { computeMinutesLeft, parseHkTimestamp } from './core/time';
import type { AdapterFetchOptions } from './core/types';

export const GMB_ETA_SOURCE = 'data.etagmb.gov.hk';
export const GMB_ETA_BASE = 'https://data.etagmb.gov.hk/eta/route-stop';

export interface GmbEtaParams {
  routeId: string;
  routeSeq: string;
  stopSeq: string;
}

/**
 * 纯解析：GMB ETA 原始 JSON → EtaFetchResult。
 * - data.enabled === false → ended（停运 / 未提供服务）
 * - eta 为空或全部时间不可解析 → empty
 * - remarks_* 中的「未開出 / Scheduled」标记 isScheduled；「暫停服務 / 尾班車」等标记 ended
 */
export function parseGmbEta(raw: unknown, nowMs: number = Date.now()): EtaFetchResult {
  if (!isRecord(raw) || !isRecord(raw.data)) {
    return createErrorResult('error', GMB_ETA_SOURCE, 'GMB ETA 响应结构异常', nowMs);
  }
  const data = raw.data;
  if (data.enabled === false) {
    return { status: 'ended', items: [], fetchedAt: nowMs, source: GMB_ETA_SOURCE };
  }
  if (!Array.isArray(data.eta)) {
    return createErrorResult('error', GMB_ETA_SOURCE, 'GMB ETA eta 字段缺失', nowMs);
  }

  const rows = asArray(data.eta).filter(isRecord);
  if (rows.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: GMB_ETA_SOURCE };
  }

  const predictions: EtaPrediction[] = [];
  let endedSignal = false;

  for (const row of rows) {
    const remarkTexts = [asString(row.remarks_tc), asString(row.remarks_sc), asString(row.remarks_en)];
    if (mentionsEndedService(...remarkTexts)) endedSignal = true;

    const etaIso = parseHkTimestamp(asString(row.timestamp));
    const diff = asNumber(row.diff);
    const minutesLeft = (etaIso ? computeMinutesLeft(etaIso, nowMs) : null) ?? diff;
    if (!etaIso && minutesLeft === null) continue;

    const remark = makeLocalized(row.remarks_tc, row.remarks_sc, row.remarks_en);
    predictions.push({
      seq: asNumber(row.eta_seq) ?? predictions.length + 1,
      etaTimestamp: etaIso,
      minutesLeft,
      isScheduled: mentionsScheduledService(...remarkTexts),
      ...(remark ? { remark } : {}),
      dataClass: 'A_REALTIME',
    });
  }

  if (predictions.length === 0) {
    return {
      status: endedSignal ? 'ended' : 'empty',
      items: [],
      fetchedAt: nowMs,
      source: GMB_ETA_SOURCE,
    };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions),
    fetchedAt: nowMs,
    source: GMB_ETA_SOURCE,
  };
}

export async function fetchGmbEta(
  params: GmbEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url =
    `${GMB_ETA_BASE}/${encodeURIComponent(params.routeId)}` +
    `/${encodeURIComponent(params.routeSeq)}/${encodeURIComponent(params.stopSeq)}`;
  const result = await fetchJsonQueued<unknown>(
    url,
    options.signal ? { signal: options.signal } : {},
    DEFAULT_FETCH_TIMEOUT_MS,
  );
  if (!result.ok) return failureToEtaResult(result, GMB_ETA_SOURCE, options.nowMs);
  return parseGmbEta(result.data, options.nowMs);
}
