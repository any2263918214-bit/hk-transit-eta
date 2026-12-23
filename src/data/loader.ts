/**
 * 前端静态索引加载器（Step 3/4 使用）。
 * - 路径兼容 Vite `BASE_URL`（GitHub Pages 子路径 `/repo/` → `/repo/data/...`）
 * - 所有结果做内存缓存（Promise 级去重，避免同一文件并发请求多次）
 * - 按运营商懒加载站点/路线分片；manifest 标 skipped 或缺少文件的运营商安全返回 []
 */
import type {
  LocalizedText,
  NormalizedRoute,
  NormalizedStop,
  OperatorCode,
  RouteBound,
  StaticIndexManifest,
  TransportMode,
} from '../types/transit';

export interface SearchIndexStop {
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  name: LocalizedText;
}

export interface SearchIndexRoute {
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  routeNumber: string;
  bound: RouteBound;
  serviceType?: string;
  origin: LocalizedText;
  dest: LocalizedText;
  stopCount: number;
}

export interface SearchIndex {
  schemaVersion: number;
  builtAt: string;
  stops: SearchIndexStop[];
  routes: SearchIndexRoute[];
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface StaticIndexLoaderOptions {
  /** 覆盖基础路径；缺省读取 `import.meta.env.BASE_URL` */
  baseUrl?: string;
  /** 替换 fetch 实现（测试/SSR 注入） */
  fetchImpl?: FetchLike;
}

const OPERATOR_SLUG: Record<OperatorCode, string> = {
  KMB: 'kmb',
  LWB: 'lwb',
  CTB: 'ctb',
  NLB: 'nlb',
  MTR_BUS: 'mtr-bus',
  GMB: 'gmb',
  MTR: 'mtr',
  LRT: 'lrt',
};

function normalizeBaseUrl(baseUrl: string): string {
  if (!baseUrl) return '/';
  if (baseUrl.endsWith('/')) return baseUrl;
  // 完整 URL 或绝对路径补结尾斜杠；'./' 这类相对路径同样处理
  return `${baseUrl}/`;
}

function defaultBaseUrl(): string {
  const envBase = import.meta.env.BASE_URL;
  return typeof envBase === 'string' && envBase.length > 0 ? envBase : '/';
}

/** 生成 `public/data/<fileName>` 对应的运行时 URL（兼容子路径部署） */
export function buildStaticDataUrl(baseUrl: string, fileName: string): string {
  const cleanName = fileName.replace(/^\/+/, '');
  if (!cleanName || cleanName.includes('..')) {
    throw new Error(`Invalid static data file name: ${fileName}`);
  }
  return `${normalizeBaseUrl(baseUrl)}data/${cleanName}`;
}

export function operatorFileSlug(operator: OperatorCode): string {
  return OPERATOR_SLUG[operator];
}

export class StaticIndexLoader {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private manifestPromise: Promise<StaticIndexManifest> | null = null;
  private searchIndexPromise: Promise<SearchIndex> | null = null;
  private readonly stopsCache = new Map<OperatorCode, Promise<NormalizedStop[]>>();
  private readonly routesCache = new Map<OperatorCode, Promise<NormalizedRoute[]>>();

  constructor(options: StaticIndexLoaderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? defaultBaseUrl());
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async fetchJson<T>(fileName: string): Promise<T> {
    const url = buildStaticDataUrl(this.baseUrl, fileName);
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Failed to load ${url}: HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  }

  clear(): void {
    this.manifestPromise = null;
    this.searchIndexPromise = null;
    this.stopsCache.clear();
    this.routesCache.clear();
  }

  loadManifest(): Promise<StaticIndexManifest> {
    if (!this.manifestPromise) {
      const request = this.fetchJson<StaticIndexManifest>('manifest.json').then((manifest) => {
        if (!manifest || typeof manifest !== 'object' || !manifest.operators || !Array.isArray(manifest.files)) {
          throw new Error('Invalid manifest.json structure');
        }
        return manifest;
      });
      this.manifestPromise = request.catch((error: unknown) => {
        this.manifestPromise = null;
        throw error;
      });
    }
    return this.manifestPromise;
  }

  loadSearchIndex(): Promise<SearchIndex> {
    if (!this.searchIndexPromise) {
      const request = this.fetchJson<SearchIndex>('search-index.json');
      this.searchIndexPromise = request.catch((error: unknown) => {
        this.searchIndexPromise = null;
        throw error;
      });
    }
    return this.searchIndexPromise;
  }

  private async resolveOperatorFile(
    operator: OperatorCode,
    kind: 'stops' | 'routes',
  ): Promise<string | null> {
    const manifest = await this.loadManifest();
    const summary = manifest.operators[operator];
    if (!summary || summary.status === 'skipped') return null;
    const expected = `${kind}-${OPERATOR_SLUG[operator]}.json`;
    const listed = manifest.files.find((file) => file.name === expected);
    return listed ? listed.name : null;
  }

  loadOperatorStops(operator: OperatorCode): Promise<NormalizedStop[]> {
    const cached = this.stopsCache.get(operator);
    if (cached) return cached;

    const request = (async (): Promise<NormalizedStop[]> => {
      const fileName = await this.resolveOperatorFile(operator, 'stops');
      if (!fileName) return [];
      const data = await this.fetchJson<NormalizedStop[]>(fileName);
      return Array.isArray(data) ? data : [];
    })();
    const tracked = request.catch((error: unknown) => {
      this.stopsCache.delete(operator);
      throw error;
    });
    this.stopsCache.set(operator, tracked);
    return tracked;
  }

  loadOperatorRoutes(operator: OperatorCode): Promise<NormalizedRoute[]> {
    const cached = this.routesCache.get(operator);
    if (cached) return cached;

    const request = (async (): Promise<NormalizedRoute[]> => {
      const fileName = await this.resolveOperatorFile(operator, 'routes');
      if (!fileName) return [];
      const data = await this.fetchJson<NormalizedRoute[]>(fileName);
      return Array.isArray(data) ? data : [];
    })();
    const tracked = request.catch((error: unknown) => {
      this.routesCache.delete(operator);
      throw error;
    });
    this.routesCache.set(operator, tracked);
    return tracked;
  }
}

const defaultLoader = new StaticIndexLoader();

export function loadManifest(): Promise<StaticIndexManifest> {
  return defaultLoader.loadManifest();
}

export function loadSearchIndex(): Promise<SearchIndex> {
  return defaultLoader.loadSearchIndex();
}

export function loadOperatorStops(operator: OperatorCode): Promise<NormalizedStop[]> {
  return defaultLoader.loadOperatorStops(operator);
}

export function loadOperatorRoutes(operator: OperatorCode): Promise<NormalizedRoute[]> {
  return defaultLoader.loadOperatorRoutes(operator);
}

/** 清空默认加载器的内存缓存（测试/手动刷新用） */
export function clearStaticIndexCache(): void {
  defaultLoader.clear();
}
