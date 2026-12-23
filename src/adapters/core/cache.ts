/**
 * 内存级 ETA TTL 缓存 + In-Flight 请求去重。
 * - 默认 TTL 15s；只缓存成功拿到上游语义的结果（ok / empty / ended / stale）
 * - 同一 key 正在请求时复用同一个 Promise，禁止重复发包
 * - 支持 bypassCache 强制跳过缓存（手动刷新），但仍复用进行中的同一请求
 */
import type { EtaFetchResult } from '../../types/transit';

export const DEFAULT_ETA_CACHE_TTL_MS = 15_000;

interface CacheEntry {
  value: EtaFetchResult;
  expiresAt: number;
}

const completed = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<EtaFetchResult>>();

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
