/**
 * 统一实时 ETA 调度入口。
 * - EtaQuery 联合类型严格区分各运营商必填参数（无 any）
 * - fetchEta 统一走 TTL 缓存 + In-Flight 去重，可 bypassCache（手动刷新）
 */
import type { EtaFetchResult } from '../types/transit';
import { getOrFetchEta } from './core/cache';
import { createErrorResult } from './core/http';
import type { AdapterFetchOptions } from './core/types';
import type { CtbDirection, CtbEtaParams } from './ctb';
import { fetchCtbEta } from './ctb';
import { fetchGmbEta, type GmbEtaParams } from './gmb';
import type { KmbDirection, KmbEtaParams } from './kmb';
import { fetchKmbEta } from './kmb';
import { fetchLrtEta, type LrtEtaParams } from './lrt';
import { fetchMtrEta, type MtrDirection, type MtrEtaParams } from './mtr';
import { fetchMtrBusEta, type MtrBusEtaParams } from './mtrBus';
import { fetchNlbEta, type NlbEtaParams } from './nlb';

export type EtaQuery =
  | {
      operator: 'KMB' | 'LWB';
      stopId: string;
      route: string;
      serviceType: string;
      direction: KmbDirection;
    }
  | { operator: 'CTB'; stopId: string; route: string; direction: CtbDirection }
  | { operator: 'NLB'; routeId: string; stopId: string }
  | { operator: 'MTR'; line: string; sta: string; direction: MtrDirection; destCodes?: string[] }
  | { operator: 'LRT'; stationId: string; routeNo?: string; expectedDest?: string }
  | { operator: 'MTR_BUS'; routeName: string; stopId: string }
  | { operator: 'GMB'; routeId: string; routeSeq: string; stopSeq: string };

export interface FetchEtaOptions {
  /** true 时跳过已完成缓存（仍复用进行中的同一请求） */
  bypassCache?: boolean;
  /** 注入当前时间（毫秒），用于单测；缺省 Date.now() */
  nowMs?: number;
  /** 可选：取消排队与在途请求 */
  signal?: AbortSignal;
}

function assertUnreachable(value: never): never {
  throw new Error(`Unsupported ETA query: ${JSON.stringify(value)}`);
}

/** 生成稳定的缓存键（同一运营商 + 同一查询参数 → 同一 key） */
export function buildEtaCacheKey(query: EtaQuery): string {
  switch (query.operator) {
    case 'KMB':
    case 'LWB':
      return `${query.operator}|${query.stopId}|${query.route}|${query.serviceType}|${query.direction}`;
    case 'CTB':
      return `CTB|${query.stopId}|${query.route}|${query.direction}`;
    case 'NLB':
      return `NLB|${query.routeId}|${query.stopId}`;
    case 'MTR':
      return `MTR|${query.line}|${query.sta}|${query.direction}|${query.destCodes && query.destCodes.length > 0 ? query.destCodes.join(',') : '*'}`;
    case 'LRT':
      return `LRT|${query.stationId}|${query.routeNo ?? '*'}|${query.expectedDest ?? '*'}`;
    case 'MTR_BUS':
      return `MTR_BUS|${query.routeName}|${query.stopId}`;
    case 'GMB':
      return `GMB|${query.routeId}|${query.routeSeq}|${query.stopSeq}`;
    default:
      return assertUnreachable(query);
  }
}

function toKmbParams(query: Extract<EtaQuery, { operator: 'KMB' | 'LWB' }>): KmbEtaParams {
  return {
    stopId: query.stopId,
    route: query.route,
    serviceType: query.serviceType,
    direction: query.direction,
  };
}

async function executeEtaQuery(query: EtaQuery, options: AdapterFetchOptions = {}): Promise<EtaFetchResult> {
  switch (query.operator) {
    case 'KMB':
    case 'LWB':
      return fetchKmbEta(toKmbParams(query), options);
    case 'CTB': {
      const params: CtbEtaParams = {
        stopId: query.stopId,
        route: query.route,
        direction: query.direction,
      };
      return fetchCtbEta(params, options);
    }
    case 'NLB': {
      const params: NlbEtaParams = { routeId: query.routeId, stopId: query.stopId };
      return fetchNlbEta(params, options);
    }
    case 'MTR': {
      const params: MtrEtaParams = {
        line: query.line,
        sta: query.sta,
        direction: query.direction,
        ...(query.destCodes && query.destCodes.length > 0 ? { destCodes: query.destCodes } : {}),
      };
      return fetchMtrEta(params, options);
    }
    case 'LRT': {
      const params: LrtEtaParams = {
        stationId: query.stationId,
        ...(query.routeNo ? { routeNo: query.routeNo } : {}),
        ...(query.expectedDest ? { expectedDest: query.expectedDest } : {}),
      };
      return fetchLrtEta(params, options);
    }
    case 'MTR_BUS': {
      const params: MtrBusEtaParams = { routeName: query.routeName, stopId: query.stopId };
      return fetchMtrBusEta(params, options);
    }
    case 'GMB': {
      const params: GmbEtaParams = {
        routeId: query.routeId,
        routeSeq: query.routeSeq,
        stopSeq: query.stopSeq,
      };
      return fetchGmbEta(params, options);
    }
    default:
      return assertUnreachable(query);
  }
}

/**
 * 拉取统一格式的实时 ETA。
 * 永远 resolve 为 EtaFetchResult（错误映射为 status），不向调用方抛异常。
 */
export function fetchEta(query: EtaQuery, options: FetchEtaOptions = {}): Promise<EtaFetchResult> {
  try {
    const key = buildEtaCacheKey(query);
    const adapterOptions: AdapterFetchOptions = {
      ...(options.bypassCache !== undefined ? { bypassCache: options.bypassCache } : {}),
      ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
    };
    return getOrFetchEta(
      key,
      (sharedSignal) => executeEtaQuery(query, { ...adapterOptions, signal: sharedSignal }),
      {
        ...(options.bypassCache !== undefined ? { bypassCache: options.bypassCache } : {}),
        ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
      },
    ).catch((error: unknown) => {
      const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
      return createErrorResult('error', 'client', message, options.nowMs ?? Date.now());
    });
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : 'ETA 查询构造异常';
    return Promise.resolve(
      createErrorResult('error', 'client', message, options.nowMs ?? Date.now()),
    );
  }
}
