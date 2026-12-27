import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EtaFetchResult } from '../../types/transit';
import { clearEtaCache, getOrFetchEta, getOrFetchRawJson } from './cache';
import { fetchJsonWithTimeout } from './http';
import { DomainQueue } from './queue';
import { computeMinutesLeft, parseHkTimestamp, parseLrtTimeText } from './time';

const okResult = (source = 'test'): EtaFetchResult => ({
  status: 'ok',
  items: [],
  fetchedAt: 1_000,
  source,
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearEtaCache();
});

describe('HKT 时区解析（UTC+8）', () => {
  it('解析 NLB 风格的 YYYY-MM-DD HH:mm:ss 为 +08:00 ISO', () => {
    expect(parseHkTimestamp('2026-12-23 22:10:00')).toBe('2026-12-23T22:10:00+08:00');
  });

  it('保留 ISO+08:00（含毫秒）为规范形式', () => {
    expect(parseHkTimestamp('2026-12-23T22:25:00+08:00')).toBe('2026-12-23T22:25:00+08:00');
    expect(parseHkTimestamp('2026-12-23T22:02:00.640+08:00')).toBe('2026-12-23T22:02:00+08:00');
  });

  it('把 UTC（Z）换算为香港时间', () => {
    expect(parseHkTimestamp('2026-12-23T14:25:00Z')).toBe('2026-12-23T22:25:00+08:00');
    expect(parseHkTimestamp('2026-12-23T22:25:00-05:00')).toBe('2026-12-24T11:25:00+08:00');
  });

  it('拒绝非法日期与空值', () => {
    expect(parseHkTimestamp('2026-02-30 10:00:00')).toBeNull();
    expect(parseHkTimestamp('2026-12-23 25:00:00')).toBeNull();
    expect(parseHkTimestamp('')).toBeNull();
    expect(parseHkTimestamp('not-a-date')).toBeNull();
  });
});

describe('computeMinutesLeft', () => {
  const now = Date.parse('2026-12-23T22:20:00+08:00');

  it('按分钟向下取整，不足 1 分钟返回 0', () => {
    expect(computeMinutesLeft('2026-12-23T22:25:00+08:00', now)).toBe(5);
    expect(computeMinutesLeft('2026-12-23T22:20:59+08:00', now)).toBe(0);
  });

  it('已过期或已到站一律返回 0（不返回负数）', () => {
    expect(computeMinutesLeft('2026-12-23T22:10:00+08:00', now)).toBe(0);
    expect(computeMinutesLeft('2026-12-23T22:20:00+08:00', now)).toBe(0);
  });

  it('null 或非法时间返回 null', () => {
    expect(computeMinutesLeft(null, now)).toBeNull();
    expect(computeMinutesLeft('bad', now)).toBeNull();
  });
});

describe('parseLrtTimeText', () => {
  it('中文/英文立即到站与离开文案映射为 0', () => {
    expect(parseLrtTimeText('即將抵達')).toBe(0);
    expect(parseLrtTimeText('Arriving')).toBe(0);
    expect(parseLrtTimeText('正在離開')).toBe(0);
    expect(parseLrtTimeText('Departing')).toBe(0);
  });

  it('解析数字分钟文案', () => {
    expect(parseLrtTimeText('3 分鐘')).toBe(3);
    expect(parseLrtTimeText('3分鐘')).toBe(3);
    expect(parseLrtTimeText('3 min')).toBe(3);
    expect(parseLrtTimeText('12 mins')).toBe(12);
    expect(parseLrtTimeText('0 分鐘')).toBe(0);
  });

  it('无意义或未知文案返回 null', () => {
    expect(parseLrtTimeText('-')).toBeNull();
    expect(parseLrtTimeText('--')).toBeNull();
    expect(parseLrtTimeText('')).toBeNull();
    expect(parseLrtTimeText('暫停服務')).toBeNull();
  });
});

describe('DomainQueue 按域名并发限流', () => {
  it('同一域名并发不超过上限，且全部任务完成', async () => {
    const queue = new DomainQueue({ 'example.test': 2 }, 2);
    let active = 0;
    let maxActive = 0;
    const tasks = Array.from({ length: 6 }, (_, index) =>
      queue.run('https://example.test/eta', async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolveWait) => setTimeout(resolveWait, 12));
        active -= 1;
        return index;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 1, 2, 3, 4, 5]);
    expect(maxActive).toBe(2);
  });

  it('不同域名使用各自桶，可并行执行', async () => {
    const queue = new DomainQueue({ 'a.test': 1, 'b.test': 1 }, 1);
    let active = 0;
    let maxActive = 0;
    const makeTask = (url: string) =>
      queue.run(url, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolveWait) => setTimeout(resolveWait, 15));
        active -= 1;
      });
    await Promise.all([makeTask('https://a.test/1'), makeTask('https://b.test/2')]);
    expect(maxActive).toBe(2);
  });

  it('任务异常原样抛出，不静默吞错，且不阻塞后续任务', async () => {
    const queue = new DomainQueue({ 'example.test': 1 }, 1);
    const failed = queue.run('https://example.test/throw', async () => {
      throw new Error('boom');
    });
    const next = queue.run('https://example.test/ok', async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});

describe('ETA TTL 缓存与 In-Flight 去重', () => {
  it('TTL 内命中缓存，过期后重新请求', async () => {
    clearEtaCache();
    const result = okResult();
    const fetcher = vi.fn(async () => result);
    const t0 = 1_000_000;

    await expect(getOrFetchEta('key-ttl', fetcher, { nowMs: t0 })).resolves.toBe(result);
    await expect(getOrFetchEta('key-ttl', fetcher, { nowMs: t0 + 14_999 })).resolves.toBe(result);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await getOrFetchEta('key-ttl', fetcher, { nowMs: t0 + 15_000 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('bypassCache 跳过期缓存，但复用在途请求', async () => {
    clearEtaCache();
    const first = okResult('first');
    const second = okResult('second');
    const fetcher = vi
      .fn<() => Promise<EtaFetchResult>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const t0 = 2_000_000;

    await getOrFetchEta('key-bypass', fetcher, { nowMs: t0 });
    await expect(getOrFetchEta('key-bypass', fetcher, { nowMs: t0 + 1 })).resolves.toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await expect(
      getOrFetchEta('key-bypass', fetcher, { nowMs: t0 + 2, bypassCache: true }),
    ).resolves.toBe(second);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('同一 key 在途请求只发一次，复用同一 Promise', async () => {
    clearEtaCache();
    let resolveFetch: (value: EtaFetchResult) => void = () => undefined;
    const result = okResult('shared');
    const fetcher = vi.fn(
      () =>
        new Promise<EtaFetchResult>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const p1 = getOrFetchEta('key-inflight', fetcher, { nowMs: 5_000 });
    const p2 = getOrFetchEta('key-inflight', fetcher, { nowMs: 5_000 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch(result);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(result);
    expect(r2).toBe(result);
  });

  it('错误结果不写入缓存，后续可重新请求', async () => {
    clearEtaCache();
    const failure: EtaFetchResult = {
      status: 'timeout',
      items: [],
      fetchedAt: 1,
      source: 'test',
      errorMessage: 'timeout',
    };
    const fetcher = vi
      .fn<() => Promise<EtaFetchResult>>()
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(okResult());
    const t0 = 9_000;
    expect((await getOrFetchEta('key-error', fetcher, { nowMs: t0 })).status).toBe('timeout');
    expect((await getOrFetchEta('key-error', fetcher, { nowMs: t0 + 1 })).status).toBe('ok');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('共享 in-flight Promise 的调用方级 AbortSignal 隔离', () => {
  it('同 key 两个调用方：abort 其中一个不影响另一个，底层共享请求继续完成', async () => {
    clearEtaCache();
    let sharedSignal: AbortSignal | undefined;
    let resolveFetch: (value: EtaFetchResult) => void = () => undefined;
    const sharedResult = okResult('shared');
    const fetcher = vi.fn((signal: AbortSignal) => {
      sharedSignal = signal;
      return new Promise<EtaFetchResult>((resolve) => {
        resolveFetch = resolve;
      });
    });
    const controllerA = new AbortController();
    const pA = getOrFetchEta('key-signal-isolation', fetcher, {
      nowMs: 1_000,
      signal: controllerA.signal,
    });
    const pB = getOrFetchEta('key-signal-isolation', fetcher, { nowMs: 1_000 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    controllerA.abort();
    await expect(pA).rejects.toMatchObject({ name: 'AbortError' });
    expect(sharedSignal?.aborted).toBe(false);

    resolveFetch(sharedResult);
    await expect(pB).resolves.toBe(sharedResult);
  });

  it('所有等待者都取消后才 abort 底层共享请求', async () => {
    clearEtaCache();
    let sharedSignal: AbortSignal | undefined;
    let resolveFetch: (value: EtaFetchResult) => void = () => undefined;
    const fetcher = vi.fn((signal: AbortSignal) => {
      sharedSignal = signal;
      return new Promise<EtaFetchResult>((resolve) => {
        resolveFetch = resolve;
      });
    });
    const a = new AbortController();
    const b = new AbortController();
    const pA = getOrFetchEta('key-signal-all', fetcher, { nowMs: 1_000, signal: a.signal });
    const pB = getOrFetchEta('key-signal-all', fetcher, { nowMs: 1_000, signal: b.signal });
    expect(fetcher).toHaveBeenCalledTimes(1);

    a.abort();
    await expect(pA).rejects.toMatchObject({ name: 'AbortError' });
    expect(sharedSignal?.aborted).toBe(false);

    b.abort();
    await expect(pB).rejects.toMatchObject({ name: 'AbortError' });
    expect(sharedSignal?.aborted).toBe(true);
    resolveFetch(okResult());
    await Promise.resolve();
  });

  it('signal 已取消时直接拒绝且不发起底层请求', async () => {
    clearEtaCache();
    const fetcher = vi.fn(async () => okResult());
    await expect(
      getOrFetchEta('key-signal-pre-aborted', fetcher, {
        nowMs: 1_000,
        signal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('raw JSON 共享缓存同样隔离调用方 signal', async () => {
    clearEtaCache();
    let sharedSignal: AbortSignal | undefined;
    let resolveFetch: (value: { ok: true; httpStatus: number; data: { value: number } }) => void =
      () => undefined;
    const fetcher = vi.fn((signal: AbortSignal) => {
      sharedSignal = signal;
      return new Promise<{ ok: true; httpStatus: number; data: { value: number } }>((resolve) => {
        resolveFetch = resolve;
      });
    });
    const a = new AbortController();
    const pA = getOrFetchRawJson('https://example.test/shared', fetcher, {
      nowMs: 1_000,
      signal: a.signal,
    });
    const pB = getOrFetchRawJson('https://example.test/shared', fetcher, { nowMs: 1_000 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    a.abort();
    await expect(pA).rejects.toMatchObject({ name: 'AbortError' });
    expect(sharedSignal?.aborted).toBe(false);

    resolveFetch({ ok: true, httpStatus: 200, data: { value: 7 } });
    await expect(pB).resolves.toEqual({ ok: true, httpStatus: 200, data: { value: 7 } });
  });
});

describe('fetchJsonWithTimeout 错误分类', () => {
  it('超时映射为 timeout', async () => {
    vi.stubGlobal(
      'fetch',
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        }),
    );
    const result = await fetchJsonWithTimeout<unknown>('https://example.test/eta', {}, 20);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe('timeout');
  });

  it('HTTP 500 映射为 error 并带状态码', async () => {
    vi.stubGlobal('fetch', async () => new Response('server error', { status: 500 }));
    const result = await fetchJsonWithTimeout<unknown>('https://example.test/eta');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe('error');
      expect(result.httpStatus).toBe(500);
      expect(result.message).toContain('500');
    }
  });

  it('网络 TypeError → error；可判定 CORS 的 TypeError → cors_blocked', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    const network = await fetchJsonWithTimeout<unknown>('https://example.test/eta');
    expect(network.ok).toBe(false);
    if (!network.ok) expect(network.status).toBe('error');

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch: blocked by CORS policy');
    });
    const cors = await fetchJsonWithTimeout<unknown>('https://example.test/eta');
    expect(cors.ok).toBe(false);
    if (!cors.ok) expect(cors.status).toBe('cors_blocked');
  });

  it('非法 JSON 映射为 error 而不是抛出', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>oops</html>', { status: 200 }));
    const result = await fetchJsonWithTimeout<unknown>('https://example.test/eta');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe('error');
  });

  it('成功时返回解析后的 JSON', async () => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ status: 1 }), { status: 200 }),
    );
    const result = await fetchJsonWithTimeout<{ status: number }>('https://example.test/eta');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.status).toBe(1);
  });
});
