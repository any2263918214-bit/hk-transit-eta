import { describe, expect, it } from 'vitest';
import type {
  NormalizedRoute,
  NormalizedStop,
  OperatorCode,
  OperatorIndexSummary,
  StaticIndexManifest,
} from '../types/transit';
import type { FetchLike, SearchIndex } from './loader';
import { StaticIndexLoader, buildStaticDataUrl, operatorFileSlug } from './loader';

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
