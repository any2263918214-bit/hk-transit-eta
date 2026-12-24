/**
 * 原生 fetch 封装：超时、错误分类与结构化结果。
 * 生产环境不打印 console.log；所有异常都收敛为 FetchJsonFailure。
 */
import type { EtaFetchResult } from '../../types/transit';
import { defaultDomainQueue } from './queue';

export type FetchFailureStatus = 'timeout' | 'error' | 'cors_blocked';

export interface FetchJsonSuccess<T> {
  ok: true;
  httpStatus: number;
  data: T;
}

export interface FetchJsonFailure {
  ok: false;
  status: FetchFailureStatus;
  message: string;
  httpStatus?: number;
}

export type FetchJsonResult<T> = FetchJsonSuccess<T> | FetchJsonFailure;

export const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
export const LRT_FETCH_TIMEOUT_MS = 15_000;

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return String((error as { name: unknown }).name);
  }
  return '';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 把 fetch 抛出的异常映射为明确的失败状态：
 * - AbortError / TimeoutError（由本模块超时触发）→ timeout
 * - TypeError 且可判定为 CORS（消息含 cors / cross-origin / access-control）→ cors_blocked
 * - 其余 TypeError / 未知异常 → error
 */
export function classifyFetchError(error: unknown, timedOut = false): FetchJsonFailure {
  if (timedOut) {
    return { ok: false, status: 'timeout', message: '请求超时' };
  }
  const name = errorName(error);
  if (name === 'AbortError' || name === 'TimeoutError') {
    return { ok: false, status: 'timeout', message: '请求超时或已取消' };
  }
  const message = errorMessage(error);
  if (error instanceof TypeError) {
    if (/cors|cross-origin|access[- ]control/i.test(message)) {
      return { ok: false, status: 'cors_blocked', message: `跨域请求被拦截: ${message}` };
    }
    return { ok: false, status: 'error', message: `网络请求失败: ${message}` };
  }
  return { ok: false, status: 'error', message: `请求异常: ${message}` };
}

/**
 * 带超时的 JSON 请求。不抛异常，返回结构化结果。
 * @param url 请求地址
 * @param init fetch 选项（可携带外部 signal）
 * @param timeoutMs 超时毫秒，默认 10s；轻铁可传 15s
 */
export async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<FetchJsonResult<T>> {
  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;

  const externalSignal = init.signal;
  const onExternalAbort = (): void => {
    externallyAborted = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      externallyAborted = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      return {
        ok: false,
        status: 'error',
        message: `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`,
        httpStatus: response.status,
      };
    }
    const text = await response.text();
    try {
      return { ok: true, httpStatus: response.status, data: JSON.parse(text) as T };
    } catch {
      return { ok: false, status: 'error', message: '响应不是合法 JSON' };
    }
  } catch (error) {
    if (externallyAborted && !timedOut) {
      return { ok: false, status: 'error', message: '请求已取消' };
    }
    return classifyFetchError(error, timedOut);
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

/** 经域名并发队列的 JSON 请求（适配器统一使用） */
export function fetchJsonQueued<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<FetchJsonResult<T>> {
  const signal = init.signal ?? undefined;
  return defaultDomainQueue
    .run(url, () => fetchJsonWithTimeout<T>(url, init, timeoutMs), signal ? { signal } : {})
    .catch((error: unknown): FetchJsonFailure => {
      if (errorName(error) === 'AbortError') {
        return { ok: false, status: 'error', message: '请求已取消' };
      }
      return {
        ok: false,
        status: 'error',
        message: error instanceof Error && error.message ? error.message : '请求异常',
      };
    });
}

/** 构造失败态的 EtaFetchResult */
export function createErrorResult(
  status: FetchFailureStatus,
  source: string,
  message: string,
  nowMs: number = Date.now(),
): EtaFetchResult {
  return {
    status,
    items: [],
    fetchedAt: nowMs,
    source,
    errorMessage: message,
  };
}

export function failureToEtaResult(
  failure: FetchJsonFailure,
  source: string,
  nowMs: number = Date.now(),
): EtaFetchResult {
  return createErrorResult(failure.status, source, failure.message, nowMs);
}
