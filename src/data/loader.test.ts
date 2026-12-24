import { describe, expect, it } from 'vitest';
import type {
  NormalizedRoute,
  NormalizedStop,
  OperatorCode,
  OperatorIndexSummary,
  StaticIndexManifest,
} from '../types/transit';
import type { FetchLike, SearchIndex } from './loader';
import {
  StaticIndexHttpError,
  StaticIndexLoader,
  StaticIndexTimeoutError,
  buildStaticDataUrl,
  isRetryableHttpStatus,
  isRetryableStaticIndexError,
  operatorFileSlug,
} from './loader';

const text = (value: string) => ({ zhHant: value, zhHans: value, en: value });

function manifestFixture(): StaticIndexManifest {
  const operators: Record<OperatorCode, OperatorIndexSummary> = {
    KMB: { routes: 1, stops: 1, status: 'ok' },
    LWB: { routes: 0, stops: 0, status: 'skipped' },
    CTB: { routes: 0, stops: 0, status: 'skipped' },
    NLB: { routes: 0, stops: 0, status: 'skipped' },
    MTR_BUS: { routes: 0, stops: 0, status: 'skipped' },
    GMB: { routes: 0, stops: 0, status: 'skipped' },
    MTR: { routes: 0, stops: 0, status: 'skipped' },
    LRT: { routes: 0, stops: 0, status: 'skipped' },
  };
  return {
    schemaVersion: 1,
    builtAt: '2026-12-23T14:00:00.000Z',
    operators,
    files: [
      { name: 'stops-kmb.json', bytes: 10 },
      { name: 'routes-kmb.json', bytes: 10 },
      { name: 'search-index.json', bytes: 10 },
    ],
  };
}

const kmbStops: NormalizedStop[] = [
  { id: 'KMB:S1', operator: 'KMB', mode: 'bus', rawStopId: 'S1', name: text('測試站'), lat: 22.3, lng: 114.1 },
];
const kmbRoutes: NormalizedRoute[] = [
  {
    id: 'KMB:1:O:1',
    operator: 'KMB',
    mode: 'bus',
    routeNumber: '1',
    bound: 'O',
    serviceType: '1',
    origin: text('起點'),
    dest: text('終點'),
    stopIds: ['KMB:S1'],
    dataClass: 'B_STATIC',
  },
];
const searchIndex: SearchIndex = {
  schemaVersion: 1,
  builtAt: '2026-12-23T14:00:00.000Z',
  stops: [{ id: 'KMB:S1', operator: 'KMB', mode: 'bus', name: text('測試站') }],
  routes: [
    {
      id: 'KMB:1:O:1',
      operator: 'KMB',
      mode: 'bus',
      routeNumber: '1',
      bound: 'O',
      serviceType: '1',
      origin: text('起點'),
      dest: text('終點'),
      stopCount: 1,
    },
  ],
};

function makeLoader(baseUrl: string) {
  const calls: string[] = [];
  const manifest = manifestFixture();
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === buildStaticDataUrl(baseUrl, 'manifest.json')) {
      return new Response(JSON.stringify(manifest), { status: 200 });
    }
    if (url === buildStaticDataUrl(baseUrl, 'search-index.json')) {
      return new Response(JSON.stringify(searchIndex), { status: 200 });
    }
    if (url === buildStaticDataUrl(baseUrl, 'stops-kmb.json')) {
      return new Response(JSON.stringify(kmbStops), { status: 200 });
    }
    if (url === buildStaticDataUrl(baseUrl, 'routes-kmb.json')) {
      return new Response(JSON.stringify(kmbRoutes), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  return { loader: new StaticIndexLoader({ baseUrl, fetchImpl }), calls };
}

describe('静态索引 URL 拼接（兼容 GitHub Pages 子路径）', () => {
  it('根路径 / 与子路径 /repo/ 均正确拼接 data/', () => {
    expect(buildStaticDataUrl('/', 'manifest.json')).toBe('/data/manifest.json');
    expect(buildStaticDataUrl('/hk-transit-eta/', 'stops-kmb.json')).toBe(
      '/hk-transit-eta/data/stops-kmb.json',
    );
    expect(buildStaticDataUrl('/hk-transit-eta', 'stops-kmb.json')).toBe(
      '/hk-transit-eta/data/stops-kmb.json',
    );
  });

  it('拒绝路径穿越文件名', () => {
    expect(() => buildStaticDataUrl('/repo/', '../secret.json')).toThrow();
    expect(() => buildStaticDataUrl('/repo/', '')).toThrow();
  });

  it('operator 分片 slug 与 public/data 实际文件名一致', () => {
    expect(operatorFileSlug('KMB')).toBe('kmb');
    expect(operatorFileSlug('MTR_BUS')).toBe('mtr-bus');
    expect(operatorFileSlug('MTR')).toBe('mtr');
    expect(operatorFileSlug('LRT')).toBe('lrt');
  });
});

describe('StaticIndexLoader', () => {
  it('loadManifest 使用 baseUrl 并缓存（重复调用只请求一次）', async () => {
    const { loader, calls } = makeLoader('/hk-transit-eta');
    const first = await loader.loadManifest();
    const second = await loader.loadManifest();
    expect(first).toBe(second);
    expect(first.operators.KMB.status).toBe('ok');
    expect(calls).toEqual(['/hk-transit-eta/data/manifest.json']);
  });

  it('loadOperatorStops / loadOperatorRoutes 按需加载并缓存', async () => {
    const { loader, calls } = makeLoader('/repo/');
    const stops = await loader.loadOperatorStops('KMB');
    const stopsAgain = await loader.loadOperatorStops('KMB');
    const routes = await loader.loadOperatorRoutes('KMB');
    const routesAgain = await loader.loadOperatorRoutes('KMB');
    expect(stops).toEqual(kmbStops);
    expect(stopsAgain).toBe(stops);
    expect(routes).toEqual(kmbRoutes);
    expect(routesAgain).toBe(routes);
    expect(calls.filter((url) => url.endsWith('/stops-kmb.json'))).toHaveLength(1);
    expect(calls.filter((url) => url.endsWith('/routes-kmb.json'))).toHaveLength(1);
    expect(calls.filter((url) => url.endsWith('/manifest.json'))).toHaveLength(1);
  });

  it('manifest 标 skipped 或缺少文件的运营商安全返回空数组，不发起分片请求', async () => {
    const { loader, calls } = makeLoader('/repo/');
    await expect(loader.loadOperatorStops('LWB')).resolves.toEqual([]);
    await expect(loader.loadOperatorRoutes('MTR')).resolves.toEqual([]);
    expect(calls).toEqual(['/repo/data/manifest.json']);
  });

  it('loadSearchIndex 读取 search-index.json 并缓存', async () => {
    const { loader, calls } = makeLoader('/repo/');
    const first = await loader.loadSearchIndex();
    const second = await loader.loadSearchIndex();
    expect(first.stops).toHaveLength(1);
    expect(first.routes[0]?.stopCount).toBe(1);
    expect(second).toBe(first);
    expect(calls).toEqual(['/repo/data/search-index.json']);
  });

  it('并发加载共享进行中的 Promise（manifest / 分片各只请求一次）', async () => {
    const { loader, calls } = makeLoader('/repo/');
    const [stops, routes, manifest] = await Promise.all([
      loader.loadOperatorStops('KMB'),
      loader.loadOperatorRoutes('KMB'),
      loader.loadManifest(),
    ]);
    expect(stops).toHaveLength(1);
    expect(routes).toHaveLength(1);
    expect(manifest.schemaVersion).toBe(1);
    expect(calls.filter((url) => url.endsWith('/manifest.json'))).toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it('分片加载失败会抛出错误并清除缓存，允许重试', async () => {
    const manifest = manifestFixture();
    let failOnce = true;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        if (failOnce) {
          failOnce = false;
          return new Response('error', { status: 500 });
        }
        return new Response(JSON.stringify(kmbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl });
    await expect(loader.loadOperatorStops('KMB')).rejects.toThrow('HTTP 500');
    await expect(loader.loadOperatorStops('KMB')).resolves.toEqual(kmbStops);
  });

  it('clear() 清空缓存后可重新加载', async () => {
    const { loader, calls } = makeLoader('/repo/');
    await loader.loadManifest();
    await loader.loadManifest();
    expect(calls).toHaveLength(1);
    loader.clear();
    await loader.loadManifest();
    expect(calls).toHaveLength(2);
  });
});

describe('Step 7.5 静态索引弱网/503 自动重试', () => {
  /** 注入零延迟 sleep 并记录退避序列（random 固定 0 → 无抖动） */
  const fastRetry = (waits: number[] = []) => ({
    sleep: async (ms: number) => {
      waits.push(ms);
    },
    random: () => 0,
  });

  it('可重试错误分类：502/503/504/429 与 TypeError/超时可重试；404/400/非法 JSON 不重试', () => {
    for (const status of [429, 502, 503, 504]) {
      expect(isRetryableHttpStatus(status)).toBe(true);
      expect(isRetryableStaticIndexError(new StaticIndexHttpError('/data/x.json', status))).toBe(true);
    }
    for (const status of [400, 401, 404, 500]) {
      expect(isRetryableHttpStatus(status)).toBe(false);
      expect(isRetryableStaticIndexError(new StaticIndexHttpError('/data/x.json', status))).toBe(false);
    }
    expect(isRetryableStaticIndexError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isRetryableStaticIndexError(new StaticIndexTimeoutError('/data/x.json', 10_000))).toBe(true);
    expect(isRetryableStaticIndexError(new SyntaxError('Unexpected token'))).toBe(false);
  });

  it('503 两次后第 3 次返回 200 → 成功解析且不报错（退避 300 / 800ms）', async () => {
    const manifest = manifestFixture();
    const waits: number[] = [];
    let stopCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        if (stopCalls <= 2) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify(kmbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry(waits) });

    await expect(loader.loadOperatorStops('KMB')).resolves.toEqual(kmbStops);
    expect(stopCalls).toBe(3);
    expect(waits).toEqual([300, 800]);
  });

  it('同样适用于 manifest.json 的 503 重试', async () => {
    const manifest = manifestFixture();
    let manifestCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) {
        manifestCalls += 1;
        if (manifestCalls === 1) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry() });
    const loaded = await loader.loadManifest();
    expect(loaded.schemaVersion).toBe(1);
    expect(manifestCalls).toBe(2);
  });

  it('404 不重试 → 直接快速失败，仅请求 1 次', async () => {
    const manifest = manifestFixture();
    const waits: number[] = [];
    let stopCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        return new Response('gone', { status: 404 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry(waits) });

    await expect(loader.loadOperatorStops('KMB')).rejects.toMatchObject({ status: 404 });
    expect(stopCalls).toBe(1);
    expect(waits).toEqual([]);
  });

  it('非法 JSON（SyntaxError）不重试 → 直接失败，仅请求 1 次', async () => {
    const manifest = manifestFixture();
    let stopCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        return new Response('<html>gateway page</html>', { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry() });

    await expect(loader.loadOperatorStops('KMB')).rejects.toBeInstanceOf(SyntaxError);
    expect(stopCalls).toBe(1);
  });

  it('网络 TypeError 重试后可恢复', async () => {
    const manifest = manifestFixture();
    let stopCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        if (stopCalls === 1) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify(kmbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry() });
    await expect(loader.loadOperatorStops('KMB')).resolves.toEqual(kmbStops);
    expect(stopCalls).toBe(2);
  });

  it('请求超时视为可恢复错误并重试', async () => {
    const manifest = manifestFixture();
    let stopCalls = 0;
    const fetchImpl: FetchLike = (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) {
        return Promise.resolve(new Response(JSON.stringify(manifest), { status: 200 }));
      }
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        if (stopCalls === 1) return new Promise<Response>(() => undefined);
        return Promise.resolve(new Response(JSON.stringify(kmbStops), { status: 200 }));
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };
    const loader = new StaticIndexLoader({
      baseUrl: '/repo/',
      fetchImpl,
      retry: { ...fastRetry(), timeoutMs: 20 },
    });
    await expect(loader.loadOperatorStops('KMB')).resolves.toEqual(kmbStops);
    expect(stopCalls).toBe(2);
  });

  it('全部重试失败（1 次 + 3 次重试，退避 300/800/1800）后清理缓存，下次调用可重新请求并成功', async () => {
    const manifest = manifestFixture();
    const waits: number[] = [];
    let stopCalls = 0;
    let healthy = false;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        if (!healthy) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify(kmbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry(waits) });

    await expect(loader.loadOperatorStops('KMB')).rejects.toThrow('HTTP 503');
    expect(stopCalls).toBe(4);
    expect(waits).toEqual([300, 800, 1800]);

    healthy = true;
    await expect(loader.loadOperatorStops('KMB')).resolves.toEqual(kmbStops);
    expect(stopCalls).toBe(5);
  });

  it('并发请求共享同一次重试链路，不重复发包', async () => {
    const manifest = manifestFixture();
    let stopCalls = 0;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) {
        stopCalls += 1;
        if (stopCalls === 1) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify(kmbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry() });

    const [first, second, third] = await Promise.all([
      loader.loadOperatorStops('KMB'),
      loader.loadOperatorStops('KMB'),
      loader.loadOperatorStops('KMB'),
    ]);
    expect(first).toBe(second);
    expect(second).toBe(third);
    expect(first).toEqual(kmbStops);
    // 首次 503 + 重试 200，3 个并发调用合计只发 2 次包
    expect(stopCalls).toBe(2);
  });

  it('loadAllAvailableStops 用 Promise.allSettled 做运营商级容错：单个分片失败不拖垮其余运营商', async () => {
    const manifest = manifestFixture();
    manifest.operators.CTB = { routes: 1, stops: 1, status: 'ok' };
    manifest.files.push({ name: 'stops-ctb.json', bytes: 10 });
    const ctbStops: NormalizedStop[] = [
      { id: 'CTB:S9', operator: 'CTB', mode: 'bus', rawStopId: 'S9', name: text('城巴站'), lat: 22.3, lng: 114.1 },
    ];
    let ctbCalls = 0;
    let ctbHealthy = false;
    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) return new Response(JSON.stringify(manifest), { status: 200 });
      if (url.endsWith('/stops-kmb.json')) return new Response(JSON.stringify(kmbStops), { status: 200 });
      if (url.endsWith('/stops-ctb.json')) {
        ctbCalls += 1;
        if (!ctbHealthy) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify(ctbStops), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const loader = new StaticIndexLoader({ baseUrl: '/repo/', fetchImpl, retry: fastRetry() });

    const first = await loader.loadAllAvailableStops();
    expect(first.failedOperators).toEqual(['CTB']);
    expect(first.stops).toEqual(kmbStops);
    expect(ctbCalls).toBe(4); // 1 次 + 3 次重试均 503

    // 失败缓存已清理：再次调用（用户点「重试」）会重新请求 CTB 并成功
    ctbHealthy = true;
    const second = await loader.loadAllAvailableStops();
    expect(second.failedOperators).toEqual([]);
    expect(second.stops.map((stop) => stop.id)).toEqual(['KMB:S1', 'CTB:S9']);
    expect(ctbCalls).toBe(5);
  });
});
