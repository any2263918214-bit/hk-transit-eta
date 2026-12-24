/**
 * 按域名（origin host）分桶的轻量并发队列。
 * 防止某个大站展开十几条路线时同时打爆官方 API 触发限流/超时。
 */

export const DEFAULT_DOMAIN_LIMITS: Readonly<Record<string, number>> = {
  'data.etabus.gov.hk': 6,
  'rt.data.gov.hk': 4,
  'data.etagmb.gov.hk': 4,
  'www.map.gov.hk': 4,
  'www.geodetic.gov.hk': 4,
};
export const DEFAULT_HOST_LIMIT = 6;

interface Bucket {
  active: number;
  queue: Array<() => void>;
}

export interface DomainQueueRunOptions {
  /** 可选：出队前已中止则跳过任务，不再发起请求 */
  signal?: AbortSignal;
}

function createAbortError(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError');
}

function hostOf(url: string): string {
  try {
    return new URL(url, 'https://invalid.local').host || 'default';
  } catch {
    return 'default';
  }
}

export class DomainQueue {
  private readonly limits: Record<string, number>;
  private readonly defaultLimit: number;
  private readonly buckets = new Map<string, Bucket>();

  constructor(limits: Record<string, number> = { ...DEFAULT_DOMAIN_LIMITS }, defaultLimit = DEFAULT_HOST_LIMIT) {
    this.limits = { ...limits };
    this.defaultLimit = Math.max(1, defaultLimit);
  }

  getLimit(host: string): number {
    return Math.max(1, this.limits[host] ?? this.defaultLimit);
  }

  private getBucket(host: string): Bucket {
    let bucket = this.buckets.get(host);
    if (!bucket) {
      bucket = { active: 0, queue: [] };
      this.buckets.set(host, bucket);
    }
    return bucket;
  }

  /**
   * 在对应域名的并发额度内执行任务。
   * 任务抛出的异常会原样返回给调用方（不吞错）。
   * 传入 signal 时：排队中或出队前被中止会直接跳过任务并 reject AbortError（不发起请求）。
   */
  run<T>(url: string, task: () => Promise<T>, options: DomainQueueRunOptions = {}): Promise<T> {
    const host = hostOf(url);
    const limit = this.getLimit(host);
    const bucket = this.getBucket(host);
    const signal = options.signal;

    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      let started = false;
      function cleanup(): void {
        signal?.removeEventListener('abort', onAbort);
      }
      function onAbort(): void {
        if (started) return;
        const index = bucket.queue.indexOf(start);
        if (index >= 0) bucket.queue.splice(index, 1);
        cleanup();
        reject(createAbortError());
      }
      function start(): void {
        if (started) return;
        started = true;
        cleanup();
        if (signal?.aborted) {
          reject(createAbortError());
          return;
        }
        bucket.active += 1;
        Promise.resolve()
          .then(task)
          .then(
            (value) => resolve(value),
            (error: unknown) => reject(error),
          )
          .finally(() => {
            bucket.active -= 1;
            const next = bucket.queue.shift();
            if (next) next();
          });
      }

      signal?.addEventListener('abort', onAbort, { once: true });
      if (bucket.active < limit) {
        start();
      } else {
        bucket.queue.push(start);
      }
    });
  }
}

/** 适配器层共享的默认队列实例 */
export const defaultDomainQueue = new DomainQueue();
