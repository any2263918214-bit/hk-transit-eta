/**
 * 内存级 ETA TTL 缓存 + In-Flight 请求去重。
 * - 默认 TTL 15s；只缓存成功拿到上游语义的结果（ok / empty / ended / stale）
 * - 同一 key 正在请求时共享同一个底层请求，禁止重复发包
 * - 调用方 signal 彼此隔离：单个调用方 abort 只取消自己的等待，只有所有等待者都取消时才中止底层请求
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

interface InFlightRequest<T> {
  controller: AbortController;
  promise: Promise<T>;
  waiters: number;
  settled: boolean;
}

const completed = new Map<string, CacheEntry>();
const inFlight = new Map<string, InFlightRequest<EtaFetchResult>>();
const rawCompleted = new Map<string, RawJsonCacheEntry>();
const rawInFlight = new Map<string, InFlightRequest<FetchJsonResult<unknown>>>();

function createAbortError(): Error {
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  return error;
}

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
  signal?: AbortSignal;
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
  signal?: AbortSignal;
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

function startSharedRequest<T>(
  map: Map<string, InFlightRequest<T>>,
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  onSuccess?: (result: T) => void,
): InFlightRequest<T> {
  const existing = map.get(key);
  if (existing && !existing.controller.signal.aborted) return existing;
  if (existing) map.delete(key);

  const controller = new AbortController();
  let rawPromise: Promise<T>;
  try {
    rawPromise = fetcher(controller.signal);
  } catch (error) {
    rawPromise = Promise.reject(error);
  }

  const entry = {
    controller,
    waiters: 0,
    settled: false,
    promise: Promise.resolve(undefined as T),
  } as InFlightRequest<T>;

  const promise = rawPromise
    .then((result) => {
      if (!controller.signal.aborted) onSuccess?.(result);
      return result;
    })
    .finally(() => {
      entry.settled = true;
      if (map.get(key) === entry) map.delete(key);
    });
  // 所有调用方取消后底层请求仍可能 reject，先标记已处理避免未捕获拒绝
  void promise.catch(() => undefined);
  entry.promise = promise;
  map.set(key, entry);
  return entry;
}

function awaitSharedRequest<T>(
  entry: InFlightRequest<T>,
  map: Map<string, InFlightRequest<T>>,
  key: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(createAbortError());

  entry.waiters += 1;
  return new Promise<T>((resolve, reject) => {
    let finished = false;

    const releaseWaiter = (cancelled: boolean): void => {
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (cancelled && entry.waiters === 0 && !entry.settled) {
        if (map.get(key) === entry) map.delete(key);
        entry.controller.abort();
      }
    };

    const cleanupSignal = (): void => {
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = (): void => {
      if (finished) return;
      finished = true;
      cleanupSignal();
      releaseWaiter(true);
      reject(createAbortError());
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    entry.promise.then(
      (value) => {
        if (finished) return;
        finished = true;
        cleanupSignal();
        releaseWaiter(false);
        resolve(value);
      },
      (error: unknown) => {
        if (finished) return;
        finished = true;
        cleanupSignal();
        releaseWaiter(false);
        reject(error);
      },
    );
  });
}

/**
 * 原始 JSON 响应按 URL 的短 TTL 内存缓存 + In-Flight 去重。
 * - 只缓存成功响应；错误/取消不缓存
 * - bypassCache 跳过已完成缓存但仍复用在途请求
 * - 调用方 signal 仅取消本次等待；最后一个等待者取消时才 abort 底层共享请求
 * - 供 MTR / LRT 等「同一 URL 被多条业务查询复用」的接口使用
 */
export function getOrFetchRawJson<T>(
  url: string,
  fetcher: (signal: AbortSignal) => Promise<FetchJsonResult<T>>,
  options: RawJsonCacheReadOptions = {},
): Promise<FetchJsonResult<T>> {
  if (options.signal?.aborted) return Promise.reject(createAbortError());
  const now = options.nowMs ?? Date.now();
  if (!options.bypassCache) {
    const cached = getCachedRawJson<T>(url, now);
    if (cached) return Promise.resolve(cached);
  }

  const map = rawInFlight as Map<string, InFlightRequest<FetchJsonResult<T>>>;
  const entry = startSharedRequest<FetchJsonResult<T>>(
    map,
    url,
    fetcher,
    (result) => {
      if (result.ok) {
        rawCompleted.set(url, {
          value: result,
          expiresAt: (options.nowMs ?? Date.now()) + (options.ttlMs ?? DEFAULT_RAW_JSON_CACHE_TTL_MS),
        });
      }
    },
  );
  return awaitSharedRequest(entry, map, url, options.signal);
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
 * 读取缓存或执行 fetcher；同一 key 的并发调用共享同一个进行中的底层请求。
 * 调用方传入 signal 时只影响该调用方自己的等待，不会串扰其他复用同一 key 的调用方。
 */
export function getOrFetchEta(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<EtaFetchResult>,
  options: EtaCacheReadOptions = {},
): Promise<EtaFetchResult> {
  if (options.signal?.aborted) return Promise.reject(createAbortError());
  const now = options.nowMs ?? Date.now();
  if (!options.bypassCache) {
    const cached = getCachedEta(key, now);
    if (cached) return Promise.resolve(cached);
  }

  const entry = startSharedRequest<EtaFetchResult>(inFlight, key, fetcher, (result) => {
    setCachedEta(key, result, options.nowMs ?? Date.now(), options.ttlMs);
  });
  return awaitSharedRequest(entry, inFlight, key, options.signal);
}