/**
 * 实时 ETA 适配器层统一出口。
 * 页面/Store 只应从这里引用；不要直接调用各运营商的原始端点。
 */
export {
  buildEtaCacheKey,
  fetchEta,
  type EtaQuery,
  type FetchEtaOptions,
} from './registry';

export { clearEtaCache, getCachedEta, getOrFetchEta } from './core/cache';
export {
  DEFAULT_FETCH_TIMEOUT_MS,
  LRT_FETCH_TIMEOUT_MS,
  classifyFetchError,
  createErrorResult,
  fetchJsonQueued,
  fetchJsonWithTimeout,
  type FetchJsonFailure,
  type FetchJsonResult,
  type FetchJsonSuccess,
} from './core/http';
export { DomainQueue, defaultDomainQueue, DEFAULT_DOMAIN_LIMITS } from './core/queue';
export { computeMinutesLeft, parseHkTimestamp, parseLrtTimeText } from './core/time';
export type { AdapterFetchOptions } from './core/types';

export { CTB_ETA_SOURCE, fetchCtbEta, parseCtbEta, type CtbEtaParams } from './ctb';
export { GMB_ETA_SOURCE, fetchGmbEta, parseGmbEta, type GmbEtaParams } from './gmb';
export { KMB_ETA_SOURCE, fetchKmbEta, parseKmbEta, type KmbEtaParams, type KmbDirection } from './kmb';
export { LRT_ETA_SOURCE, fetchLrtEta, parseLrtEta, type LrtEtaParams } from './lrt';
export { MTR_ETA_SOURCE, fetchMtrEta, parseMtrEta, type MtrDirection, type MtrEtaParams } from './mtr';
export { MTR_BUS_ETA_SOURCE, fetchMtrBusEta, parseMtrBusEta, type MtrBusEtaParams } from './mtrBus';
export { NLB_ETA_SOURCE, fetchNlbEta, parseNlbEta, type NlbEtaParams } from './nlb';
