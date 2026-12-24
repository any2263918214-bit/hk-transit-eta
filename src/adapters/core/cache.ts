/**
 * 内存级 ETA TTL 缓存 + In-Flight 请求去重。
 * - 默认 TTL 15s；只缓存成功拿到上游语义的结果（ok / empty / ended / stale）
 * - 同一 key 正在请求时复用同一个 Promise，禁止重复发包
 * - 支持 bypassCache 强制跳过缓存（手动刷新），但仍复用进行中的同一请求
 */
import type { EtaFetchResult } from '../../types/transit';
import type { FetchJsonResult, FetchJsonSuccess } from './http';

export const DEFAULT_ETA_CACHE_TTL_MS = 15_000;
export const DEFAULT_RAW_JSON_CACHE_TTL_MS = 15_000;

interface CacheEntry {
  value: EtaFetchResult;
  expiresAt: number;
}

interface RawJsonCacheEntry {
  value: FetchJsonSuccess<unknown>;
  expiresAt: number;
}

const completed = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<EtaFetchResult>>();
const rawCompleted = new Map<string, RawJsonCacheEntry>();
const rawInFlight = new Map<string, Promise<FetchJsonResult<unknown>>>();

function isCacheable(result: EtaFetchResult): boolean {
  return (
    result.status === 'ok' ||
    result.status === 'empty' ||
    result.status === 'ended' ||
    result.status === 'stale'
  );
}

export interface EtaCacheReadOptions {
  bypassCache?: boolean;
  nowMs?: number;
  ttlMs?: number;
}

export function clearEtaCache(): void {
  completed.clear();
  inFlight.clear();
  rawCompleted.clear();
  rawInFlight.clear();
}

export interface RawJsonCacheReadOptions {
  bypassCache?: boolean;
  nowMs?: number;
  ttlMs?: number;
}

function getCachedRawJson<T>(url: string, nowMs: number): FetchJsonSuccess<T> | null {
  const entry = rawCompleted.get(url);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    rawCompleted.delete(url);
    return null;
  }
  return entry.value as FetchJsonSuccess<T>;
}

/**
 * 原始 JSON 响应按 URL 的短 TTL 内存缓存 + In-Flight 去重。
 * - 只缓存成功响应；错误/取消不缓存
 * - bypassCache 跳过已完成缓存但仍复用在途请求
 * - 供 MTR / LRT 等「同一 URL 被多条业务查询复用」的接口使用
 */
export function getOrFetchRawJson<T>(
  url: string,
  fetcher: () => Promise<FetchJsonResult<T>>,
  options: RawJsonCacheReadOptions = {},
): Promise<FetchJsonResult<T>> {
  const now = options.nowMs ?? Date.now();
  if (!options.bypassCache) {
    const cached = getCachedRawJson<T>(url, now);
    if (cached) return Promise.resolve(cached);
  }

  const pending = rawInFlight.get(url);
  if (pending) return pending as Promise<FetchJsonResult<T>>;

  const promise = fetcher()
    .then((result) => {
      if (result.ok) {
        rawCompleted.set(url, {
          value: result,
          expiresAt: (options.nowMs ?? Date.now()) + (options.ttlMs ?? DEFAULT_RAW_JSON_CACHE_TTL_MS),
        });
      }
      return result;
    })
    .finally(() => {
      if (rawInFlight.get(url) === promise) rawInFlight.delete(url);
    });

  rawInFlight.set(url, promise);
  return promise;
}

export function getCachedEta(key: string, nowMs: number = Date.now()): EtaFetchResult | null {
  const entry = completed.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    completed.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedEta(
  key: string,
  value: EtaFetchResult,
  nowMs: number = Date.now(),
  ttlMs: number = DEFAULT_ETA_CACHE_TTL_MS,
): void {
  if (!isCacheable(value)) return;
  completed.set(key, { value, expiresAt: nowMs + ttlMs });
}

/**
 * 读取缓存或执行 fetcher；同一 key 的并发调用共享同一个进行中的 Promise。
 */
export function getOrFetchEta(
  key: string,
  fetcher: () => Promise<EtaFetchResult>,
  options: EtaCacheReadOptions = {},
): Promise<EtaFetchResult> {
  const now = options.nowMs ?? Date.now();
  if (!options.bypassCache) {
    const cached = getCachedEta(key, now);
    if (cached) return Promise.resolve(cached);
  }

  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = fetcher()
    .then((result) => {
      setCachedEta(key, result, options.nowMs ?? Date.now(), options.ttlMs);
      return result;
    })
    .finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
}
