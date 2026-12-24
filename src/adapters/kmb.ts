/**
 * KMB / LWB 实时 ETA 适配器（同一官方端点，按运营商区分来源标签即可）。
 * 端点：GET https://data.etabus.gov.hk/v1/transport/kmb/eta/{stopId}/{route}/{serviceType}
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  createErrorResult,
  failureToEtaResult,
  fetchJsonQueued,
} from './core/http';
import {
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

export const KMB_ETA_SOURCE = 'data.etabus.gov.hk';
export const KMB_ETA_BASE = 'https://data.etabus.gov.hk/v1/transport/kmb/eta';

export type KmbDirection = 'O' | 'I';

export interface KmbEtaParams {
  stopId: string;
  route: string;
  serviceType: string;
  direction: KmbDirection;
}

/**
 * 纯解析：KMB/LWB ETA 原始 JSON → EtaFetchResult。
 * - 仅保留 dir 与目标方向一致、且 eta 可解析的班次
 * - 空数组 → empty；所有班次 eta 为空且备注含收车/非服务时间 → ended
 */
export function parseKmbEta(
  raw: unknown,
  direction: KmbDirection,
  nowMs: number = Date.now(),
): EtaFetchResult {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    return createErrorResult('error', KMB_ETA_SOURCE, 'KMB ETA 响应结构异常', nowMs);
  }

  const rows = raw.data
    .filter(isRecord)
    .filter((row) => asString(row.dir) === direction);
  if (rows.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: KMB_ETA_SOURCE };
  }

  const predictions: EtaPrediction[] = [];
  let endedSignal = false;

  for (const row of rows) {
    const remarkTexts = [asString(row.rmk_tc), asString(row.rmk_sc), asString(row.rmk_en)];
    if (mentionsEndedService(...remarkTexts)) endedSignal = true;

    const etaIso = parseHkTimestamp(asString(row.eta));
    if (!etaIso) continue;

    const remark = makeLocalized(row.rmk_tc, row.rmk_sc, row.rmk_en);
    const destination = makeLocalized(row.dest_tc, row.dest_sc, row.dest_en);
    const seq = asNumber(row.eta_seq) ?? predictions.length + 1;
    predictions.push({
      seq,
      etaTimestamp: etaIso,
      minutesLeft: computeMinutesLeft(etaIso, nowMs),
      isScheduled: mentionsScheduledService(...remarkTexts),
      direction: asString(row.dest_tc) || asString(row.dest_en) || undefined,
      routeNumber: asString(row.route) || undefined,
      ...(destination ? { destination } : {}),
      ...(remark ? { remark } : {}),
      dataClass: 'A_REALTIME',
    });
  }

  if (predictions.length === 0) {
    return {
      status: endedSignal ? 'ended' : 'empty',
      items: [],
      fetchedAt: nowMs,
      source: KMB_ETA_SOURCE,
    };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions),
    fetchedAt: nowMs,
    source: KMB_ETA_SOURCE,
  };
}

export async function fetchKmbEta(
  params: KmbEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url = `${KMB_ETA_BASE}/${encodeURIComponent(params.stopId)}/${encodeURIComponent(params.route)}/${encodeURIComponent(params.serviceType)}`;
  const result = await fetchJsonQueued<unknown>(
    url,
    options.signal ? { signal: options.signal } : {},
    DEFAULT_FETCH_TIMEOUT_MS,
  );
  if (!result.ok) return failureToEtaResult(result, KMB_ETA_SOURCE, options.nowMs);
  return parseKmbEta(result.data, params.direction, options.nowMs);
}

