/**
 * MTR 港铁重铁 Next Train 适配器。
 * 端点：GET https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line={line}&sta={sta}
 */
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import { getOrFetchRawJson } from './core/cache';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  createErrorResult,
  failureToEtaResult,
  fetchJsonQueued,
} from './core/http';
import { asArray, asNumber, asString, isRecord, makeLocalized, sortPredictions } from './core/parse';
import { computeMinutesLeft, parseHkTimestamp } from './core/time';
import type { AdapterFetchOptions } from './core/types';

export const MTR_ETA_SOURCE = 'rt.data.gov.hk/v1/transport/mtr';
export const MTR_ETA_BASE = 'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php';

export type MtrDirection = 'UP' | 'DOWN';

export interface MtrEtaParams {
  line: string;
  sta: string;
  direction: MtrDirection;
  /** 可选：支线变体允许的终点站码（大写，如 ['LHP'] / ['TIK','NOP']）；不传或为空表示不过滤 */
  destCodes?: string[];
}

export interface MtrParseParams extends MtrEtaParams {
  nowMs?: number;
}

/**
 * 纯解析：MTR getSchedule 原始 JSON → EtaFetchResult。
 * - 读取 data["{line}-{sta}"].UP / .DOWN，按 seq 升序
 * - status === 0 或非 1 → error，并保留官方 message
 * - isdelay === 'Y' → 将官方 message 作为 remark 挂到每条预测（保留延误提示，不丢弃）
 * - source === 'L' 视为计划班次（isScheduled: true）；'-' 视为实时
 * - valid === 'N' 的无效班次跳过
 */
export function parseMtrEta(raw: unknown, params: MtrParseParams): EtaFetchResult {
  const nowMs = params.nowMs ?? Date.now();
  if (!isRecord(raw)) {
    return createErrorResult('error', MTR_ETA_SOURCE, 'MTR ETA 响应结构异常', nowMs);
  }
  const status = asNumber(raw.status);
  const message = asString(raw.message);
  if (status !== 1) {
    return createErrorResult('error', MTR_ETA_SOURCE, message || `MTR 返回 status=${status ?? 'unknown'}`, nowMs);
  }
  const data = raw.data;
  if (!isRecord(data)) {
    return createErrorResult('error', MTR_ETA_SOURCE, 'MTR ETA data 字段缺失', nowMs);
  }

  const key = `${params.line}-${params.sta}`;
  const stationData = data[key];
  if (!isRecord(stationData)) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_ETA_SOURCE };
  }

  const rows = asArray(stationData[params.direction]).filter(isRecord);
  if (rows.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_ETA_SOURCE };
  }

  const isDelayed = asString(raw.isdelay).toUpperCase() === 'Y';
  // 官方仅返回单一 message 文本（无独立 sc 字段），简体由 makeLocalized 转换补全
  const delayRemark = isDelayed && message ? makeLocalized(message, '', message) : undefined;

  const allowedDestCodes = new Set(
    (params.destCodes ?? []).map((code) => code.trim().toUpperCase()).filter((code) => code.length > 0),
  );
  const predictions: EtaPrediction[] = [];
  for (const row of rows) {
    if (asString(row.valid).toUpperCase() === 'N') continue;
    if (allowedDestCodes.size > 0 && !allowedDestCodes.has(asString(row.dest).toUpperCase())) continue;
    const etaIso = parseHkTimestamp(asString(row.time));
    const ttnt = asNumber(row.ttnt);
    const minutesLeft = etaIso ? computeMinutesLeft(etaIso, nowMs) : ttnt;
    if (!etaIso && minutesLeft === null) continue;
    const source = asString(row.source);
    predictions.push({
      seq: asNumber(row.seq) ?? predictions.length + 1,
      etaTimestamp: etaIso,
      minutesLeft,
      isScheduled: source === 'L',
      platform: asString(row.plat) || undefined,
      direction: asString(row.dest) || undefined,
      ...(delayRemark ? { remark: delayRemark } : {}),
      dataClass: 'A_REALTIME',
    });
  }

  if (predictions.length === 0) {
    return { status: 'empty', items: [], fetchedAt: nowMs, source: MTR_ETA_SOURCE };
  }

  return {
    status: 'ok',
    items: sortPredictions(predictions),
    fetchedAt: nowMs,
    source: MTR_ETA_SOURCE,
  };
}

export async function fetchMtrEta(
  params: MtrEtaParams,
  options: AdapterFetchOptions = {},
): Promise<EtaFetchResult> {
  const url =
    `${MTR_ETA_BASE}?line=${encodeURIComponent(params.line)}&sta=${encodeURIComponent(params.sta)}`;
  const result = await getOrFetchRawJson<unknown>(
    url,
    (sharedSignal) =>
      fetchJsonQueued<unknown>(url, { signal: sharedSignal }, DEFAULT_FETCH_TIMEOUT_MS),
    {
      ...(options.bypassCache ? { bypassCache: true } : {}),
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
  if (!result.ok) return failureToEtaResult(result, MTR_ETA_SOURCE, options.nowMs);
  return parseMtrEta(result.data, { ...params, nowMs: options.nowMs });
}
