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
   */
  run<T>(url: string, task: () => Promise<T>): Promise<T> {
    const host = hostOf(url);
    const limit = this.getLimit(host);
    const bucket = this.getBucket(host);

    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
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
      };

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
