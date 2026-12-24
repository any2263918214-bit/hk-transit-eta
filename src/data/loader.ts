/**
 * 前端静态索引加载器（Step 3/4 使用，Step 7.5 增加弱网/503 自动重试与运营商级容错）。
 * - 路径兼容 Vite `BASE_URL`（GitHub Pages 子路径 `/repo/` → `/repo/data/...`）
 * - 所有结果做内存缓存（Promise 级去重，避免同一文件并发请求多次；失败后清理缓存允许重试）
 * - 可恢复错误（HTTP 502/503/504/429、网络 TypeError、超时）指数退避重试，最多 3 次；404/400/非法 JSON 快速失败
 * - 按运营商懒加载站点/路线分片；manifest 标 skipped 或缺少文件的运营商安全返回 []
 * - `loadAllAvailableStops` 用 Promise.allSettled 容忍单个运营商分片失败，其余运营商照常可用
 */
import {
  OPERATOR_CODES,
  type LocalizedText,
  type NormalizedRoute,
  type NormalizedStop,
  type OperatorCode,
  type RouteBound,
  type StaticIndexManifest,
  type TransportMode,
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

export interface StaticIndexRetryOptions {
  /** 首次请求失败后的最大重试次数（不含首次），默认 3 */
  maxRetries?: number;
  /** 各次重试的基础退避毫秒数，默认 [300, 800, 1800]；超出长度后沿用最后一个值 */
  backoffMs?: readonly number[];
  /** 叠加在每次退避上的随机抖动上限（0~jitterMs），默认 150 */
  jitterMs?: number;
  /** 单次请求超时毫秒数，默认 10000；<= 0 表示不设超时 */
  timeoutMs?: number;
  /** 替换 sleep 实现（测试注入） */
  sleep?: (ms: number) => Promise<void>;
  /** 替换随机源（测试注入，返回 [0, 1)） */
  random?: () => number;
}

export interface StaticIndexLoaderOptions {
  /** 覆盖基础路径；缺省读取 `import.meta.env.BASE_URL` */
  baseUrl?: string;
  /** 替换 fetch 实现（测试/SSR 注入） */
  fetchImpl?: FetchLike;
  /** 重试/超时策略覆盖（测试注入） */
  retry?: StaticIndexRetryOptions;
}

export const DEFAULT_STATIC_MAX_RETRIES = 3;
export const DEFAULT_STATIC_RETRY_BACKOFF_MS: readonly number[] = [300, 800, 1800];
export const DEFAULT_STATIC_RETRY_JITTER_MS = 150;
export const DEFAULT_STATIC_REQUEST_TIMEOUT_MS = 10_000;

/** 仅这些 HTTP 状态码视为可恢复错误（CDN 抖动 / 限流 / 网关超时） */
const RETRYABLE_HTTP_STATUS: ReadonlySet<number> = new Set([429, 502, 503, 504]);

export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_HTTP_STATUS.has(status);
}

/** 静态 JSON 请求返回非 2xx：message 保持 `Failed to load <url>: HTTP <status>` 兼容既有诊断与测试 */
export class StaticIndexHttpError extends Error {
  readonly url: string;
  readonly status: number;

  constructor(url: string, status: number) {
    super(`Failed to load ${url}: HTTP ${status}`);
    this.name = 'StaticIndexHttpError';
    this.url = url;
    this.status = status;
  }
}

export class StaticIndexTimeoutError extends Error {
  readonly url: string;
  readonly timeoutMs: number;

  constructor(url: string, timeoutMs: number) {
    super(`Failed to load ${url}: timeout after ${timeoutMs}ms`);
    this.name = 'StaticIndexTimeoutError';
    this.url = url;
    this.timeoutMs = timeoutMs;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * 是否值得重试：
 * - HTTP 502/503/504/429 → 重试
 * - 超时 / AbortError / TypeError（fetch 网络层失败）→ 重试
 * - 其他 HTTP 状态（400/404/500 等）与非法 JSON（SyntaxError）→ 快速失败，不重试
 */
export function isRetryableStaticIndexError(error: unknown): boolean {
  if (error instanceof StaticIndexHttpError) return isRetryableHttpStatus(error.status);
  if (error instanceof StaticIndexTimeoutError) return true;
  if (error instanceof SyntaxError) return false;
  if (error instanceof TypeError) return true;
  return isAbortError(error);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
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
  private readonly maxRetries: number;
  private readonly backoffMs: readonly number[];
  private readonly jitterMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private manifestPromise: Promise<StaticIndexManifest> | null = null;
  private searchIndexPromise: Promise<SearchIndex> | null = null;
  private readonly stopsCache = new Map<OperatorCode, Promise<NormalizedStop[]>>();
  private readonly routesCache = new Map<OperatorCode, Promise<NormalizedRoute[]>>();

  constructor(options: StaticIndexLoaderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? defaultBaseUrl());
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    const retry = options.retry ?? {};
    const maxRetries = retry.maxRetries ?? DEFAULT_STATIC_MAX_RETRIES;
    this.maxRetries = Number.isFinite(maxRetries) ? Math.max(0, Math.floor(maxRetries)) : DEFAULT_STATIC_MAX_RETRIES;
    const backoff = retry.backoffMs ?? DEFAULT_STATIC_RETRY_BACKOFF_MS;
    this.backoffMs = backoff.length > 0 ? backoff : DEFAULT_STATIC_RETRY_BACKOFF_MS;
    const jitterMs = retry.jitterMs ?? DEFAULT_STATIC_RETRY_JITTER_MS;
    this.jitterMs = Number.isFinite(jitterMs) ? Math.max(0, Math.round(jitterMs)) : DEFAULT_STATIC_RETRY_JITTER_MS;
    const timeoutMs = retry.timeoutMs ?? DEFAULT_STATIC_REQUEST_TIMEOUT_MS;
    this.timeoutMs = Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_STATIC_REQUEST_TIMEOUT_MS;
    this.sleep = retry.sleep ?? defaultSleep;
    this.random = retry.random ?? (() => Math.random());
  }

  /** 第 retryIndex 次重试（从 0 开始）前的等待毫秒数：基础退避 + 0~jitterMs 抖动 */
  private retryDelay(retryIndex: number): number {
    const base = this.backoffMs[Math.min(retryIndex, this.backoffMs.length - 1)] ?? 0;
    const jitter =
      this.jitterMs > 0
        ? Math.min(this.jitterMs, Math.max(0, Math.floor(this.random() * (this.jitterMs + 1))))
        : 0;
    return base + jitter;
  }

  /** 单次请求（含超时控制）：非 2xx 抛 StaticIndexHttpError，超时抛 StaticIndexTimeoutError，非法 JSON 抛 SyntaxError */
  private async fetchJsonOnce<T>(url: string): Promise<T> {
    const hasTimeout = this.timeoutMs > 0;
    const controller =
      hasTimeout && typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectOnTimeout: ((reason: unknown) => void) | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      rejectOnTimeout = reject;
    });

    if (hasTimeout) {
      timer = setTimeout(() => {
        controller?.abort();
        rejectOnTimeout?.(new StaticIndexTimeoutError(url, this.timeoutMs));
      }, this.timeoutMs);
    }

    try {
      let response: Response;
      try {
        response = await Promise.race([
          this.fetchImpl(url, controller ? { signal: controller.signal } : undefined),
          timeoutPromise,
        ]);
      } catch (error) {
        if (error instanceof StaticIndexTimeoutError) throw error;
        if (isAbortError(error)) throw new StaticIndexTimeoutError(url, this.timeoutMs);
        throw error;
      }
      if (!response.ok) {
        throw new StaticIndexHttpError(url, response.status);
      }
      try {
        return (await Promise.race([
          response.json() as Promise<T>,
          timeoutPromise,
        ])) as T;
      } catch (error) {
        // 超时 → 可重试；响应体不是合法 JSON（SyntaxError）→ 快速失败不重试
        if (error instanceof StaticIndexTimeoutError) throw error;
        if (isAbortError(error)) throw new StaticIndexTimeoutError(url, this.timeoutMs);
        throw error;
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async fetchJson<T>(fileName: string): Promise<T> {
    const url = buildStaticDataUrl(this.baseUrl, fileName);
    for (let retryIndex = 0; ; retryIndex += 1) {
      try {
        return await this.fetchJsonOnce<T>(url);
      } catch (error) {
        if (retryIndex >= this.maxRetries || !isRetryableStaticIndexError(error)) throw error;
        await this.sleep(this.retryDelay(retryIndex));
      }
    }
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

  /**
   * 并发加载 manifest 中所有可用运营商的站表，使用 Promise.allSettled 做运营商级容错：
   * 单个运营商重试耗尽后仍失败只记入 failedOperators，其余运营商站点照常返回，绝不整页失败。
   */
  async loadAllAvailableStops(): Promise<AllAvailableStopsResult> {
    const manifest = await this.loadManifest();
    const available = OPERATOR_CODES.filter((code) => {
      const summary = manifest.operators[code];
      return Boolean(summary && summary.status !== 'skipped' && summary.stops > 0);
    });
    const settled = await Promise.allSettled(available.map((code) => this.loadOperatorStops(code)));
    const stops: NormalizedStop[] = [];
    const failedOperators: OperatorCode[] = [];
    for (let index = 0; index < available.length; index += 1) {
      const code = available[index];
      const outcome = settled[index];
      if (!code || !outcome) continue;
      if (outcome.status === 'fulfilled') stops.push(...outcome.value);
      else failedOperators.push(code);
    }
    return { stops, failedOperators };
  }
}

export interface AllAvailableStopsResult {
  /** 成功加载的运营商站表合并结果（顺序与 manifest 可用运营商顺序一致） */
  stops: NormalizedStop[];
  /** 重试耗尽后仍失败的运营商（已清理失败缓存，再次调用会重新请求） */
  failedOperators: OperatorCode[];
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

/** 使用默认加载器并发加载所有可用运营商站表（单个失败不影响其余运营商） */
export function loadAllAvailableStops(): Promise<AllAvailableStopsResult> {
  return defaultLoader.loadAllAvailableStops();
}

/** 清空默认加载器的内存缓存（测试/手动刷新用） */
export function clearStaticIndexCache(): void {
  defaultLoader.clear();
}
