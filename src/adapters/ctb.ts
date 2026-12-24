/**
 * CTB 城巴实时 ETA 适配器。
 * 端点：GET https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/{stopId}/{route}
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

export const CTB_ETA_SOURCE = 'rt.data.gov.hk/v2/transport/citybus';
export const CTB_ETA_BASE = 'https://rt.data.gov.hk/v2/transport/citybus/eta/CTB';

export type CtbDirection = 'O' | 'I';

export interface CtbEtaParams {
  stopId: string;
  route: string;
  direction: CtbDirection;
}

/**
 * 纯解析：CTB ETA 原始 JSON → EtaFetchResult。
 * 仅保留 dir 与目标方向一致、且 eta 可解析的班次；备注中的「尾班車 / 暫停服務」等映射为 ended。
 */
export function parseCtbEta(
  raw: unknown,
  direction: CtbDirection,
  nowMs: number = Date.now(),
): EtaFetchResult {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    return createErrorResult('error', CTB_ETA_SOURCE, 'CTB ETA 响应结构异常', nowMs);
  }

  const rows = raw.data
    .filter(isRecord)
    .filter((row) => asString(row.dir) === direction);
  if (rows.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: CTB_ETA_SOURCE };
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
    predictions.push({
      seq: asNumber(row.eta_seq) ?? predictions.length + 1,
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
      source: CTB_ETA_SOURCE,
    };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions),
    fetchedAt: nowMs,
    source: CTB_ETA_SOURCE,
  };
}

export async function fetchCtbEta(
  params: CtbEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url = `${CTB_ETA_BASE}/${encodeURIComponent(params.stopId)}/${encodeURIComponent(params.route)}`;
  const result = await fetchJsonQueued<unknown>(
    url,
    options.signal ? { signal: options.signal } : {},
    DEFAULT_FETCH_TIMEOUT_MS,
  );
  if (!result.ok) return failureToEtaResult(result, CTB_ETA_SOURCE, options.nowMs);
  return parseCtbEta(result.data, params.direction, options.nowMs);
}
