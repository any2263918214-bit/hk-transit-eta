#!/usr/bin/env node
/**
 * 全港公共交通静态索引构建管线（Step 1）
 *
 * 输入：7 大官方数据源（仅静态路线 / 站点 / 站序；实时 ETA 不进入索引）
 * 输出：public/data/
 *   - manifest.json                 （StaticIndexManifest）
 *   - stops-{operator}.json         （NormalizedStop[]，紧凑无缩进）
 *   - routes-{operator}.json        （NormalizedRoute[]，紧凑无缩进）
 *   - search-index.json             （轻量搜索汇总：路线 + 站点，不含站序）
 *
 * 工程约束：
 * - 零第三方依赖，Node 20+ 原生 fetch。
 * - 全局并发上限 + 按域名并发上限（避免打爆 rt.data.gov.hk / data.etagmb.gov.hk）。
 * - 指数退避重试（最多 3 次；429 遵守 Retry-After；5xx / 超时 / 网络错误可重试；4xx 不重试）。
 * - 坐标过滤：非有限数字或超出香港范围（lat 22.1~22.6, lng 113.8~114.5）的站点剔除，并统计数量。
 * - 安全覆盖：先写临时目录 → 全量自校验 → 原子替换 public/data；失败保留旧数据并以非 0 退出。
 *
 * 可选环境变量：
 * - BUILD_CONCURRENCY=10            全局并发（默认 10）
 * - TRANSIT_BUILD_CACHE=.cache/...  请求级磁盘缓存目录（仅 GET；便于本地断点续跑，CI 不设置）
 * - TRANSIT_OPERATORS=KMB,LWB,...   仅构建指定运营商（调试用；其余标记 skipped）
 * - TRANSIT_OUT_DIR=...             输出目录覆盖（默认 public/data；调试用）
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasTraditionalChars, toSimplified } from './lib/hant-to-hans.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const PUBLIC_DIR = resolve(ROOT, 'public');
const OUT_DIR = process.env.TRANSIT_OUT_DIR ? resolve(ROOT, process.env.TRANSIT_OUT_DIR) : resolve(PUBLIC_DIR, 'data');
const CACHE_DIR = process.env.TRANSIT_BUILD_CACHE ? resolve(ROOT, process.env.TRANSIT_BUILD_CACHE) : null;
const CONCURRENCY = Math.max(2, Number(process.env.BUILD_CONCURRENCY ?? 10) || 10);
const ONLY_OPERATORS = process.env.TRANSIT_OPERATORS
  ? new Set(process.env.TRANSIT_OPERATORS.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))
  : null;
/** 调试用：仅取每个运营商前 N 条路线（验证适配逻辑，产物会被标记 partial） */
const MAX_ROUTES = Number(process.env.TRANSIT_MAX_ROUTES) > 0 ? Number(process.env.TRANSIT_MAX_ROUTES) : null;

/**
 * 站点静态详情缓存（CTB / GMB / LRT 共用）：
 * - 默认目录 .cache/transit-stops（CI 通过 actions/cache 恢复/保存）
 * - 仅对缺失站点或超过 TTL 的旧站发起真实请求；抓取失败时允许用旧缓存兜底
 * - TRANSIT_STOPS_CACHE_DIR=off 可彻底关闭
 */
const STOPS_CACHE_DIR =
  String(process.env.TRANSIT_STOPS_CACHE_DIR ?? '.cache/transit-stops').toLowerCase() === 'off'
    ? null
    : resolve(ROOT, process.env.TRANSIT_STOPS_CACHE_DIR ?? '.cache/transit-stops');
const STOPS_CACHE_TTL_DAYS = Math.max(1, Number(process.env.TRANSIT_STOPS_CACHE_TTL_DAYS ?? 7) || 7);
const STOPS_CACHE_TTL_MS = STOPS_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;

const OPERATOR_CODES = ['KMB', 'LWB', 'CTB', 'NLB', 'MTR_BUS', 'GMB', 'MTR', 'LRT'];
const OPERATOR_SLUG = {
  KMB: 'kmb',
  LWB: 'lwb',
  CTB: 'ctb',
  NLB: 'nlb',
  MTR_BUS: 'mtr-bus',
  GMB: 'gmb',
  MTR: 'mtr',
  LRT: 'lrt',
};

const HK_BOUNDS = { minLat: 22.1, maxLat: 22.6, minLng: 113.8, maxLng: 114.5 };
const USER_AGENT = 'hk-transit-eta-index-builder/1.0 (+https://github.com/; Step 1 open-data index)';

const KMB_BASE = 'https://data.etabus.gov.hk/v1/transport/kmb';
const CTB_BASE = 'https://rt.data.gov.hk/v2/transport/citybus';
const NLB_BASE = 'https://rt.data.gov.hk/v2/transport/nlb';
const GMB_BASE = 'https://data.etagmb.gov.hk';
const GMB_GEOJSON_URL = 'https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json';

// 港铁重铁 / 轻铁官方静态数据源（Step 1.5 实测）
const MTR_CSV = 'https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv';
const LRT_CSV = 'https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv';
// 地政总署 CSDI 三维室内地图（Index / trainstation 多边形质心，WGS84）
const CSDI_MTR_STATIONS_URL =
  'https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1671437329821_60808/FeatureServer/0/query' +
  "?where=Type%3D%27trainstation%27&outFields=OBJECTID,Venue_ID,Venue_Eng_name,Venue_Chi_name,Type" +
  '&returnGeometry=false&returnCentroid=true&outSR=4326&resultRecordCount=200&f=json';
// 地政总署「地理位置搜寻」API（HK1980 网格坐标）与官方坐标转换 API（HK1980 → WGS84）
const LAND_MAP_SEARCH_URL = 'https://www.map.gov.hk/gs/api/v1.0.0/locationSearch';
const GEODETIC_TRANSFORM_URL = 'https://www.geodetic.gov.hk/transform/v2/';

const HOST_LIMITS = {
  'rt.data.gov.hk': Math.min(CONCURRENCY, 4),
  'data.etagmb.gov.hk': Math.min(CONCURRENCY, 8),
  'www.map.gov.hk': Math.min(CONCURRENCY, 4),
  'www.geodetic.gov.hk': Math.min(CONCURRENCY, 4),
};

/* -------------------------------------------------------------------------- */
/* 基础工具                                                                    */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function sha1(value) {
  return createHash('sha1').update(value).digest('hex');
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 三语文本：
 * - 官方 sc 完整且不含繁体字 → 直接保留（尊重官方简体用词）
 * - 官方缺失 sc 或 sc 仍混入繁体 → 用繁体原文做确定性繁简转换补全
 * - 缺失英文时回退繁体原文，不编造翻译
 */
function localized(zhHant, zhHans, en) {
  const tc = cleanText(zhHant);
  const sc = cleanText(zhHans);
  const enText = cleanText(en);
  const base = tc || sc || enText;
  const hans = sc && !hasTraditionalChars(sc) ? sc : toSimplified(base);
  return {
    zhHant: tc || base,
    zhHans: hans,
    en: enText || tc || sc,
  };
}

function normalizePlaceName(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/[\s\-–—_.·,，、/\\()（）[\]]/g, '');
}

function placeNameVariants(value) {
  return [value?.zhHant, value?.zhHans, value?.en]
    .map(normalizePlaceName)
    .filter((name) => name.length > 0);
}

function placeNameMatches(left, right) {
  if (left.length === 0 || right.length === 0) return false;
  return left.some((a) => right.some((b) => a === b || a.includes(b) || b.includes(a)));
}

function samePlaceName(left, right) {
  return left.some((a) => right.some((b) => a === b));
}

/**
 * GMB 方向元数据校验：
 * - 循环线（bound=CIRCULAR、起讫点相同、目的地含「循環線/circular」、首末站同名）不处理
 * - 仅当非循环线明确出现「origin≈末站 且 dest≈首站，且反向不匹配」时交换全部三语字段
 */
function repairGmbDirectionMetadata(origin, dest, firstStopName, lastStopName) {
  const originNames = placeNameVariants(origin);
  const destNames = placeNameVariants(dest);
  const firstNames = placeNameVariants(firstStopName);
  const lastNames = placeNameVariants(lastStopName);
  if (
    originNames.length === 0 ||
    destNames.length === 0 ||
    firstNames.length === 0 ||
    lastNames.length === 0
  ) {
    return { origin, dest, swapped: false };
  }
  const allNames = [origin, dest].flatMap((value) => [
    cleanText(value?.zhHant),
    cleanText(value?.zhHans),
    cleanText(value?.en),
  ]);
  if (allNames.some((name) => /循環線|循环线|circular/i.test(name))) {
    return { origin, dest, swapped: false };
  }
  if (samePlaceName(originNames, destNames) || samePlaceName(firstNames, lastNames)) {
    return { origin, dest, swapped: false };
  }
  const originAtLast = placeNameMatches(originNames, lastNames);
  const destAtFirst = placeNameMatches(destNames, firstNames);
  const originAtFirst = placeNameMatches(originNames, firstNames);
  const destAtLast = placeNameMatches(destNames, lastNames);
  if (originAtLast && destAtFirst && !originAtFirst && !destAtLast) {
    return { origin: dest, dest: origin, swapped: true };
  }
  return { origin, dest, swapped: false };
}

function sameLocalizedText(left, right) {
  return (
    cleanText(left?.zhHant) === cleanText(right?.zhHant) &&
    cleanText(left?.zhHans) === cleanText(right?.zhHans) &&
    cleanText(left?.en) === cleanText(right?.en)
  );
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidHkCoord(lat, lng) {
  return (
    isFiniteNumber(lat) &&
    isFiniteNumber(lng) &&
    lat >= HK_BOUNDS.minLat &&
    lat <= HK_BOUNDS.maxLat &&
    lng >= HK_BOUNDS.minLng &&
    lng <= HK_BOUNDS.maxLng
  );
}

/** 支持引号、转义引号与 BOM 的极简 CSV 解析器 */
function parseCsv(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

function csvToObjects(text) {
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj = {};
    header.forEach((key, index) => {
      obj[key] = cleanText(cells[index] ?? '');
    });
    return obj;
  });
}

/* -------------------------------------------------------------------------- */
/* 并发与 HTTP 重试层                                                          */
/* -------------------------------------------------------------------------- */

function createSemaphore(max) {
  let active = 0;
  const queue = [];
  return {
    async acquire() {
      if (active < max) {
        active += 1;
        return;
      }
      await new Promise((resolveWait) => queue.push(resolveWait));
    },
    release() {
      const next = queue.shift();
      if (next) {
        next();
      } else {
        active -= 1;
      }
    },
  };
}

const globalSemaphore = createSemaphore(CONCURRENCY);
const hostSemaphores = new Map();
function getHostSemaphore(host) {
  if (!hostSemaphores.has(host)) {
    hostSemaphores.set(host, createSemaphore(HOST_LIMITS[host] ?? CONCURRENCY));
  }
  return hostSemaphores.get(host);
}

async function withLimits(url, fn) {
  let host;
  try {
    host = new URL(url).host;
  } catch {
    host = '';
  }
  const hostSem = getHostSemaphore(host);
  await hostSem.acquire();
  try {
    await globalSemaphore.acquire();
    try {
      return await fn();
    } finally {
      globalSemaphore.release();
    }
  } finally {
    hostSem.release();
  }
}

const httpStats = { requests: 0, cacheHits: 0, retries: 0 };
const backoffMs = (attempt) => Math.min(8000, 600 * 2 ** attempt) + Math.floor(Math.random() * 250);

function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * 带超时 / 并发 / 指数退避的文本获取。
 * @param {string} url
 * @param {{ timeoutMs?: number; maxRetries?: number; cache?: boolean }} [options]
 */
async function fetchText(url, options = {}) {
  const { timeoutMs = 25000, maxRetries = 3, cache = true } = options;
  const cachePath = CACHE_DIR && cache ? join(CACHE_DIR, `${sha1(url)}.cache`) : null;
  if (cachePath) {
    try {
      const cached = await readFile(cachePath, 'utf8');
      httpStats.cacheHits += 1;
      return cached;
    } catch {
      // 无缓存，继续真实请求
    }
  }

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let delayMs = backoffMs(attempt);
    try {
      const result = await withLimits(url, async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          httpStats.requests += 1;
          const response = await fetch(url, {
            method: 'GET',
            signal: controller.signal,
            headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/csv, */*;q=0.8' },
          });
          const text = await response.text();
          return { status: response.status, ok: response.ok, text, retryAfter: response.headers.get('retry-after') };
        } finally {
          clearTimeout(timer);
        }
      });

      if (result.ok) {
        if (cachePath) {
          await mkdir(CACHE_DIR, { recursive: true });
          await writeFile(cachePath, result.text, 'utf8');
        }
        return result.text;
      }

      const error = new Error(
        `HTTP ${result.status} ${url} :: ${cleanText(result.text).slice(0, 160)}`,
      );
      error.status = result.status;
      if (!isRetryableStatus(result.status)) {
        throw error;
      }
      const retryAfterSeconds = Number(result.retryAfter);
      if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
        delayMs = Math.min(retryAfterSeconds * 1000, 15000);
      }
      lastError = error;
    } catch (error) {
      if (error && typeof error.status === 'number' && !isRetryableStatus(error.status)) {
        throw error;
      }
      lastError = error;
    }
    if (attempt < maxRetries) {
      httpStats.retries += 1;
      await sleep(delayMs);
    }
  }
  throw lastError ?? new Error(`fetch failed: ${url}`);
}

async function fetchJson(url, options) {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON from ${url}`);
  }
}

function createReport(operator) {
  return {
    operator,
    status: 'skipped',
    note: '',
    routes: [],
    stops: [],
    failedRoutes: 0,
    failedStops: 0,
    failedRequests: 0,
    filteredCoords: 0,
    stats: {},
  };
}

function finalizeNote(report) {
  const parts = [];
  if (report.failedRoutes > 0) parts.push(`路线失败 ${report.failedRoutes}`);
  if (report.failedStops > 0) parts.push(`站点失败 ${report.failedStops}`);
  if (report.filteredCoords > 0) parts.push(`过滤脏坐标 ${report.filteredCoords}`);
  if (report.stats.routesWithoutStops) parts.push(`无站序路线 ${report.stats.routesWithoutStops}`);
  if (report.note) parts.push(report.note);
  return parts.join('；');
}

function setStatusFromData(report) {
  if (report.routes.length === 0 || report.stops.length === 0) {
    report.status = 'skipped';
    if (!report.note) report.note = '未取得有效路线/站点';
    return;
  }
  report.status = report.failedRoutes > 0 || report.failedStops > 0 ? 'partial' : 'ok';
}

function appendNote(report, text) {
  if (!text) return;
  report.note = report.note ? `${report.note}；${text}` : text;
}

/* -------------------------------------------------------------------------- */
/* 站点静态详情缓存（CTB / GMB / LRT）                                           */
/* -------------------------------------------------------------------------- */

/**
 * 站点级增量缓存，磁盘结构：`.cache/transit-stops/{operator}.json`
 * { schemaVersion, operator, updatedAt, entries: { [rawStopId]: { fetchedAt, ...fields } } }
 */
function createStopsCache(operator) {
  const cache = {
    operator,
    entries: {},
    dirty: false,
    stats: { hit: 0, fetched: 0, staleFallback: 0 },
    path: STOPS_CACHE_DIR ? join(STOPS_CACHE_DIR, `${operator.toLowerCase()}.json`) : null,
    async load() {
      if (!cache.path) return cache;
      try {
        const raw = JSON.parse(await readFile(cache.path, 'utf8'));
        if (raw && typeof raw.entries === 'object' && raw.entries) cache.entries = raw.entries;
      } catch {
        // 无缓存或缓存损坏：当作空缓存重新抓取
      }
      return cache;
    },
    getFresh(rawId) {
      const entry = cache.entries[rawId];
      if (!entry) return null;
      const fetchedAt = Date.parse(entry.fetchedAt);
      if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt > STOPS_CACHE_TTL_MS) return null;
      return entry;
    },
    getAny(rawId) {
      return cache.entries[rawId] ?? null;
    },
    set(rawId, data) {
      cache.entries[rawId] = { fetchedAt: new Date().toISOString(), ...data };
      cache.dirty = true;
    },
    async save() {
      if (!cache.path || !cache.dirty) return;
      await mkdir(dirname(cache.path), { recursive: true });
      const payload = {
        schemaVersion: 1,
        operator,
        updatedAt: new Date().toISOString(),
        entries: cache.entries,
      };
      const tmpPath = `${cache.path}.tmp-${process.pid}`;
      await writeFile(tmpPath, JSON.stringify(payload), 'utf8');
      await rename(tmpPath, cache.path);
      cache.dirty = false;
    },
  };
  return cache;
}

function cacheSummaryNote(cache) {
  const { hit, fetched, staleFallback } = cache.stats;
  if (hit + fetched + staleFallback === 0) return '';
  return `站点缓存：命中 ${hit} / 新抓 ${fetched}${staleFallback > 0 ? ` / 过期兜底 ${staleFallback}` : ''}（TTL ${STOPS_CACHE_TTL_DAYS} 天）`;
}

/* -------------------------------------------------------------------------- */
/* KMB / LWB                                                                   */
/* -------------------------------------------------------------------------- */

const KMB_LWB_EXACT = new Set(['R8', 'R33', 'R42', 'S1', 'S64', 'S64C', 'S64P', 'S64X']);
const AIRPORT_HINT = /機場|東涌|航天城|博覽館|赤鱲角|Airport|AsiaWorld|Tung Chung/i;

/**
 * 官方 KMB 开放数据平台把 KMB 与 LWB 路线混在同一路线列表，且 co 恒为 "KMB"，
 * 没有独立 LWB 字段。归类规则（已用官方路线起讫点逐条核对）：
 * 1. 编号 A* / NA* / E*  → LWB（机场、北大屿山对外路线）
 * 2. R8 / R33 / R42      → LWB（迪士尼乐园路线）
 * 3. S1 / S64 系列        → LWB（机场/东涌穿梭路线）
 * 4. X 字头且起讫点含机场/东涌/航天城/博览馆 → LWB（如 X1/X33/X36/X40/X43/X47）
 *    X42C/X42P（青衣 ↔ 油塘/蓝田）、X6C、X89D 为 KMB；SP* 启德体育园为 KMB。
 */
function isLwbRoute(route) {
  const no = String(route.route ?? '').trim().toUpperCase();
  if (/^(A|NA|E)\d/.test(no)) return true;
  if (KMB_LWB_EXACT.has(no)) return true;
  if (no.startsWith('X')) {
    const text = `${route.orig_tc ?? ''} ${route.dest_tc ?? ''} ${route.orig_en ?? ''} ${route.dest_en ?? ''}`;
    if (AIRPORT_HINT.test(text)) return true;
  }
  return false;
}

async function buildKmbPlatform() {
  const reports = { KMB: createReport('KMB'), LWB: createReport('LWB') };
  const [routeList, stopList] = await Promise.all([
    fetchJson(`${KMB_BASE}/route/`),
    fetchJson(`${KMB_BASE}/stop`),
  ]);
  const rawRoutes = Array.isArray(routeList.data) ? routeList.data : [];
  const rawStops = Array.isArray(stopList.data) ? stopList.data : [];
  console.log(`[KMB/LWB] route variants=${rawRoutes.length}, stops=${rawStops.length}`);

  const stopIndex = new Map();
  for (const stop of rawStops) {
    const rawId = String(stop.stop ?? '').trim();
    if (!rawId) continue;
    const lat = Number(stop.lat);
    const lng = Number(stop.long);
    stopIndex.set(rawId, { raw: stop, lat, lng, valid: isValidHkCoord(lat, lng) });
  }

  const invalidUsed = { KMB: new Set(), LWB: new Set() };
  const routeResults = [];
  let done = 0;

  await Promise.all(
    rawRoutes.map(async (route) => {
      const rawRoute = String(route.route ?? '').trim();
      const boundPath = route.bound === 'O' ? 'outbound' : route.bound === 'I' ? 'inbound' : null;
      const serviceType = String(route.service_type ?? '').trim();
      const operator = isLwbRoute(route) ? 'LWB' : 'KMB';
      const report = reports[operator];
      done += 1;
      if (!rawRoute || !boundPath || !serviceType) {
        report.failedRoutes += 1;
        return;
      }
      const url = `${KMB_BASE}/route-stop/${encodeURIComponent(rawRoute)}/${boundPath}/${encodeURIComponent(serviceType)}`;
      try {
        const body = await fetchJson(url);
        const data = Array.isArray(body.data) ? body.data : [];
        const rawIds = data
          .slice()
          .sort((a, b) => Number(a.seq) - Number(b.seq))
          .map((item) => String(item.stop ?? '').trim())
          .filter(Boolean);
        if (rawIds.length === 0) {
          report.stats.routesWithoutStops = (report.stats.routesWithoutStops ?? 0) + 1;
          return;
        }
        routeResults.push({ operator, route, rawRoute, serviceType, rawIds });
      } catch (error) {
        report.failedRoutes += 1;
        report.failedRequests += 1;
        report.note ||= `route-stop 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
      }
      if (done % 200 === 0) console.log(`[KMB/LWB] route-stop progress ${done}/${rawRoutes.length}`);
    }),
  );

  for (const operator of ['KMB', 'LWB']) {
    const report = reports[operator];
    const stopMembership = new Map();
    const routesOut = [];
    const items = routeResults.filter((item) => item.operator === operator);

    for (const item of items) {
      const { route } = item;
      const bound = route.bound === 'O' ? 'O' : route.bound === 'I' ? 'I' : 'UNKNOWN';
      const stopIds = [];
      for (const rawId of item.rawIds) {
        const entry = stopIndex.get(rawId);
        if (!entry) {
          report.failedStops += 1;
          continue;
        }
        if (!entry.valid) {
          invalidUsed[operator].add(rawId);
          continue;
        }
        if (!stopMembership.has(rawId)) stopMembership.set(rawId, entry.raw);
        stopIds.push(`${operator}:${rawId}`);
      }
      if (stopIds.length === 0) continue;

      routesOut.push({
        id: `${operator}:${item.rawRoute}:${bound}:${item.serviceType}`,
        operator,
        mode: 'bus',
        routeNumber: item.rawRoute,
        bound,
        serviceType: item.serviceType,
        origin: localized(route.orig_tc, route.orig_sc, route.orig_en),
        dest: localized(route.dest_tc, route.dest_sc, route.dest_en),
        stopIds,
        dataClass: 'B_STATIC',
      });
    }

    routesOut.sort((a, b) => a.id.localeCompare(b.id));
    const stopsOut = [...stopMembership.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([rawId, stop]) => ({
        id: `${operator}:${rawId}`,
        operator,
        mode: 'bus',
        rawStopId: rawId,
        name: localized(stop.name_tc, stop.name_sc, stop.name_en),
        lat: Number(stop.lat),
        lng: Number(stop.long),
      }));

    report.routes = routesOut;
    report.stops = stopsOut;
    report.filteredCoords = invalidUsed[operator].size;
    if (operator === 'LWB') {
      report.note =
        'LWB 归类依据：官方平台 co 恒为 KMB，无独立 LWB 字段；按 A/NA/E、R8/R33/R42、S1/S64 系列及机场相关 X 线规则归类，起讫点已核对（X42C/X42P/X6C/X89D/SP* 归 KMB）';
    }
    setStatusFromData(report);
  }

  return Object.values(reports);
}

/* -------------------------------------------------------------------------- */
/* CTB 城巴                                                                    */
/* -------------------------------------------------------------------------- */

async function buildCtb() {
  const report = createReport('CTB');
  const routeList = await fetchJson(`${CTB_BASE}/route/CTB`, { timeoutMs: 40000 });
  const records = Array.isArray(routeList.data) ? routeList.data : [];
  let uniqueRoutes = [...new Set(records.map((r) => String(r.route ?? '').trim()).filter(Boolean))];
  if (MAX_ROUTES) uniqueRoutes = uniqueRoutes.slice(0, MAX_ROUTES);
  console.log(
    `[CTB] route records=${records.length}, unique routes=${uniqueRoutes.length}${MAX_ROUTES ? ` (truncated to ${MAX_ROUTES})` : ''}`,
  );

  const recordByRoute = new Map();
  for (const record of records) {
    const key = String(record.route ?? '').trim();
    if (key && !recordByRoute.has(key)) recordByRoute.set(key, record);
  }

  const routeVariants = [];
  let done = 0;
  await Promise.all(
    uniqueRoutes.map(async (routeNumber) => {
      for (const [direction, label] of [
        ['outbound', 'O'],
        ['inbound', 'I'],
      ]) {
        const url = `${CTB_BASE}/route-stop/CTB/${encodeURIComponent(routeNumber)}/${direction}`;
        try {
          const body = await fetchJson(url, { timeoutMs: 30000 });
          const data = Array.isArray(body.data) ? body.data : [];
          const rawIds = data
            .slice()
            .sort((a, b) => Number(a.seq) - Number(b.seq))
            .map((item) => String(item.stop ?? '').trim())
            .filter(Boolean);
          if (rawIds.length > 0) routeVariants.push({ routeNumber, label, rawIds });
        } catch (error) {
          // 422/404 表示该方向不存在，不计入失败；网络/5xx 记为失败
          if (error?.status !== 404 && error?.status !== 422) {
            report.failedRoutes += 1;
            report.note ||= `route-stop 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
          }
        }
      }
      done += 1;
      if (done % 50 === 0) console.log(`[CTB] route-stop progress ${done}/${uniqueRoutes.length}`);
    }),
  );

  const stopIds = new Set();
  for (const variant of routeVariants) for (const rawId of variant.rawIds) stopIds.add(rawId);
  console.log(`[CTB] route variants=${routeVariants.length}, unique stops to fetch=${stopIds.size}`);

  const cache = await createStopsCache('CTB').load();
  /** @type {Map<string, {name: object; lat: number; lng: number}>} */
  const stopDetails = new Map();
  let stopDone = 0;
  await Promise.all(
    [...stopIds].map(async (rawId) => {
      const cached = cache.getFresh(rawId);
      if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lng) && cached.zhHant) {
        cache.stats.hit += 1;
        stopDetails.set(rawId, {
          name: localized(cached.zhHant, cached.zhHans, cached.en),
          lat: cached.lat,
          lng: cached.lng,
        });
      } else {
        try {
          const body = await fetchJson(`${CTB_BASE}/stop/${encodeURIComponent(rawId)}`, { timeoutMs: 30000 });
          const data = body.data ?? {};
          const lat = Number(data.lat);
          const lng = Number(data.long);
          if (!isValidHkCoord(lat, lng)) {
            report.filteredCoords += 1;
          } else {
            cache.stats.fetched += 1;
            const entry = {
              lat,
              lng,
              zhHant: cleanText(data.name_tc),
              zhHans: cleanText(data.name_sc),
              en: cleanText(data.name_en),
            };
            cache.set(rawId, entry);
            stopDetails.set(rawId, { name: localized(entry.zhHant, entry.zhHans, entry.en), lat, lng });
          }
        } catch (error) {
          const stale = cache.getAny(rawId);
          if (stale && Number.isFinite(stale.lat) && Number.isFinite(stale.lng) && stale.zhHant) {
            cache.stats.staleFallback += 1;
            report.failedStops += 1;
            stopDetails.set(rawId, {
              name: localized(stale.zhHant, stale.zhHans, stale.en),
              lat: stale.lat,
              lng: stale.lng,
            });
          } else {
            report.failedStops += 1;
            report.note ||= `stop 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
          }
        }
      }
      stopDone += 1;
      if (stopDone % 250 === 0) {
        console.log(`[CTB] stop details ${stopDone}/${stopIds.size} (cache hit=${cache.stats.hit})`);
      }
    }),
  );
  await cache.save().catch((error) => console.warn('[CTB] cache save failed:', error?.message ?? error));

  const usedStops = new Map();
  for (const variant of routeVariants) {
    const record = recordByRoute.get(variant.routeNumber);
    if (!record) {
      report.failedRoutes += 1;
      continue;
    }
    const stopIdsOut = [];
    for (const rawId of variant.rawIds) {
      const detail = stopDetails.get(rawId);
      if (!detail) continue;
      if (!usedStops.has(rawId)) usedStops.set(rawId, detail);
      stopIdsOut.push(`CTB:${rawId}`);
    }
    if (stopIdsOut.length === 0) continue;

    let origin;
    let dest;
    if (variant.label === 'O') {
      origin = localized(record.orig_tc, record.orig_sc, record.orig_en);
      dest = localized(record.dest_tc, record.dest_sc, record.dest_en);
    } else {
      origin = localized(record.dest_tc, record.dest_sc, record.dest_en);
      dest = localized(record.orig_tc, record.orig_sc, record.orig_en);
    }
    report.routes.push({
      id: `CTB:${variant.routeNumber}:${variant.label}`,
      operator: 'CTB',
      mode: 'bus',
      routeNumber: variant.routeNumber,
      bound: variant.label,
      origin,
      dest,
      stopIds: stopIdsOut,
      dataClass: 'B_STATIC',
    });
  }

  report.routes.sort((a, b) => a.id.localeCompare(b.id));
  report.stops = [...usedStops.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rawId, stop]) => ({
      id: `CTB:${rawId}`,
      operator: 'CTB',
      mode: 'bus',
      rawStopId: rawId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    }));
  appendNote(report, cacheSummaryNote(cache));
  if (MAX_ROUTES) {
    report.note = `${report.note ? `${report.note}；` : ''}调试截断：仅构建前 ${MAX_ROUTES} 条路线`;
  }
  setStatusFromData(report);
  if (MAX_ROUTES && report.status === 'ok') report.status = 'partial';
  return report;
}

/* -------------------------------------------------------------------------- */
/* NLB 新大屿山巴士                                                            */
/* -------------------------------------------------------------------------- */

async function buildNlb() {
  const report = createReport('NLB');
  const body = await fetchJson(`${NLB_BASE}/route.php?action=list`, { timeoutMs: 40000 });
  const rawRoutes = Array.isArray(body.routes) ? body.routes : [];
  console.log(`[NLB] route variants=${rawRoutes.length}`);

  const stopCatalog = new Map();
  const routeResults = [];
  let done = 0;

  await Promise.all(
    rawRoutes.map(async (route) => {
      const routeId = String(route.routeId ?? '').trim();
      const routeNo = cleanText(route.routeNo);
      if (!routeId || !routeNo) {
        report.failedRoutes += 1;
        return;
      }
      try {
        const stopBody = await fetchJson(`${NLB_BASE}/stop.php?action=list&routeId=${routeId}`, {
          timeoutMs: 30000,
        });
        const stops = Array.isArray(stopBody.stops) ? stopBody.stops : [];
        if (stops.length === 0) {
          report.stats.routesWithoutStops = (report.stats.routesWithoutStops ?? 0) + 1;
          return;
        }
        const rawIds = [];
        for (const stop of stops) {
          const rawId = String(stop.stopId ?? '').trim();
          if (!rawId) continue;
          if (!stopCatalog.has(rawId)) {
            stopCatalog.set(rawId, {
              name: localized(stop.stopName_c, stop.stopName_s, stop.stopName_e),
              lat: Number(stop.latitude),
              lng: Number(stop.longitude),
            });
          }
          rawIds.push(rawId);
        }
        routeResults.push({
          routeId,
          routeNo,
          rawIds,
          names: {
            zhHant: cleanText(route.routeName_c),
            zhHans: cleanText(route.routeName_s),
            en: cleanText(route.routeName_e),
          },
        });
      } catch (error) {
        report.failedRoutes += 1;
        report.note ||= `stop 列表异常示例: ${cleanText(error?.message).slice(0, 120)}`;
      }
      done += 1;
      if (done % 20 === 0) console.log(`[NLB] progress ${done}/${rawRoutes.length}`);
    }),
  );

  const usedStops = new Map();
  for (const item of routeResults) {
    const stopIdsOut = [];
    for (const rawId of item.rawIds) {
      const stop = stopCatalog.get(rawId);
      if (!stop) continue;
      if (!isValidHkCoord(stop.lat, stop.lng)) {
        if (!usedStops.has(rawId)) report.filteredCoords += 1;
        continue;
      }
      if (!usedStops.has(rawId)) usedStops.set(rawId, stop);
      stopIdsOut.push(`NLB:${rawId}`);
    }
    if (stopIdsOut.length === 0) continue;

    // NLB 的 routeId 即方向变体（无方向枚举字段），bound 不臆测，记为 UNKNOWN，用 serviceType 承载 routeId
    const origin = {
      zhHant: item.names.zhHant.split('>')[0]?.trim() || item.names.zhHant,
      zhHans: item.names.zhHans.split('>')[0]?.trim() || item.names.zhHans,
      en: item.names.en.split('>')[0]?.trim() || item.names.en,
    };
    const dest = {
      zhHant: item.names.zhHant.split('>').slice(1).join('>').trim() || item.names.zhHant,
      zhHans: item.names.zhHans.split('>').slice(1).join('>').trim() || item.names.zhHans,
      en: item.names.en.split('>').slice(1).join('>').trim() || item.names.en,
    };
    report.routes.push({
      id: `NLB:${item.routeNo}:UNKNOWN:${item.routeId}`,
      operator: 'NLB',
      mode: 'bus',
      routeNumber: item.routeNo,
      bound: 'UNKNOWN',
      serviceType: item.routeId,
      origin,
      dest,
      stopIds: stopIdsOut,
      dataClass: 'B_STATIC',
    });
  }

  report.routes.sort((a, b) => a.id.localeCompare(b.id));
  report.stops = [...usedStops.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([rawId, stop]) => ({
      id: `NLB:${rawId}`,
      operator: 'NLB',
      mode: 'bus',
      rawStopId: String(rawId),
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    }));
  report.note = 'NLB 无方向枚举字段，routeId 即方向/班次变体，bound 记为 UNKNOWN';
  setStatusFromData(report);
  return report;
}

/* -------------------------------------------------------------------------- */
/* MTR Bus 港铁巴士                                                            */
/* -------------------------------------------------------------------------- */

async function buildMtrBus() {
  const report = createReport('MTR_BUS');
  const [routesText, stopsText] = await Promise.all([
    fetchText('https://opendata.mtr.com.hk/data/mtr_bus_routes.csv', { timeoutMs: 30000 }),
    fetchText('https://opendata.mtr.com.hk/data/mtr_bus_stops.csv', { timeoutMs: 30000 }),
  ]);
  const routesCsv = csvToObjects(routesText);
  const stopsCsv = csvToObjects(stopsText);
  console.log(`[MTR_BUS] route rows=${routesCsv.length}, stop rows=${stopsCsv.length}`);

  const routeMeta = new Map(routesCsv.map((row) => [row.REFERENCE_ID, row]));
  const groups = new Map();
  for (const row of stopsCsv) {
    const ref = row.REFERENCE_ID;
    const direction = row.DIRECTION;
    if (!ref || !direction) continue;
    const key = `${ref}|${direction}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const stopCatalog = new Map();
  for (const rows of groups.values()) {
    for (const row of rows) {
      const rawId = row.STATION_ID;
      if (!rawId || stopCatalog.has(rawId)) continue;
      stopCatalog.set(rawId, {
        name: localized(row.STATION_NAME_CHI, '', row.STATION_NAME_ENG),
        lat: Number(row.STATION_LATITUDE),
        lng: Number(row.STATION_LONGITUDE),
      });
    }
  }

  const usedStops = new Map();
  const invalidIds = new Set();
  for (const [key, rows] of groups.entries()) {
    const [ref, direction] = key.split('|');
    const meta = routeMeta.get(ref);
    if (!meta) {
      report.failedRoutes += 1;
      continue;
    }
    const sorted = rows.slice().sort((a, b) => Number(a.STATION_SEQNO) - Number(b.STATION_SEQNO));
    const stopIdsOut = [];
    for (const row of sorted) {
      const rawId = row.STATION_ID;
      const stop = stopCatalog.get(rawId);
      if (!stop) continue;
      if (!isValidHkCoord(stop.lat, stop.lng)) {
        invalidIds.add(rawId);
        continue;
      }
      if (!usedStops.has(rawId)) usedStops.set(rawId, stop);
      stopIdsOut.push(`MTR_BUS:${rawId}`);
    }
    if (stopIdsOut.length === 0) continue;

    const routeNameChi = meta.ROUTE_NAME_CHI;
    const routeNameEng = meta.ROUTE_NAME_ENG;
    const [origChi, destChi] = routeNameChi.includes('至')
      ? routeNameChi.split('至')
      : [routeNameChi, routeNameChi];
    const [origEng, destEng] = routeNameEng.toLowerCase().includes(' to ')
      ? [routeNameEng.split(/ to /i)[0], routeNameEng.split(/ to /i).slice(1).join(' to ')]
      : [routeNameEng, routeNameEng];

    report.routes.push({
      id: `MTR_BUS:${ref}:${direction}`,
      operator: 'MTR_BUS',
      mode: 'bus',
      routeNumber: meta.ROUTE_ID || ref,
      bound: direction === 'O' ? 'O' : direction === 'I' ? 'I' : 'UNKNOWN',
      serviceType: ref,
      origin: localized(origChi, '', origEng),
      dest: localized(destChi, '', destEng),
      stopIds: stopIdsOut,
      dataClass: 'B_STATIC',
    });
  }

  report.filteredCoords = invalidIds.size;
  report.routes.sort((a, b) => a.id.localeCompare(b.id));
  report.stops = [...usedStops.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rawId, stop]) => ({
      id: `MTR_BUS:${rawId}`,
      operator: 'MTR_BUS',
      mode: 'bus',
      rawStopId: rawId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    }));
  report.note = '官方 CSV 无简体站名与路线简体名，zhHans 由构建期确定性繁简转换补全';
  setStatusFromData(report);
  return report;
}

/* -------------------------------------------------------------------------- */
/* GMB 专线小巴                                                                */
/* -------------------------------------------------------------------------- */

async function buildGmbFromApi() {
  const report = createReport('GMB');
  const regions = ['HKI', 'KLN', 'NT'];

  /** @type {{ region: string; code: string }[]} */
  let routeRefs = [];
  for (const region of regions) {
    const body = await fetchJson(`${GMB_BASE}/route/${region}`, { timeoutMs: 40000 });
    const codes = Array.isArray(body?.data?.routes) ? body.data.routes : [];
    for (const code of codes) routeRefs.push({ region, code: String(code) });
    console.log(`[GMB] ${region} routes=${codes.length}`);
  }
  if (MAX_ROUTES) routeRefs = routeRefs.slice(0, MAX_ROUTES);

  /** @type {{ routeId: string; routeSeq: string; routeCode: string; routeSeqIndex: number; rawStopIds: string[]; names: Map<string, {name: object}> }[]} */
  const variants = [];
  let apiDirectionFixes = 0;
  let done = 0;
  await Promise.all(
    routeRefs.map(async ({ region, code }) => {
      try {
        const detail = await fetchJson(`${GMB_BASE}/route/${region}/${encodeURIComponent(code)}`, {
          timeoutMs: 35000,
        });
        const records = Array.isArray(detail?.data) ? detail.data : [];
        for (const record of records) {
          const routeId = String(record.route_id ?? '').trim();
          if (!routeId) continue;
          const directions = Array.isArray(record.directions) ? record.directions : [];
          for (const direction of directions) {
            const routeSeq = String(direction.route_seq ?? '').trim();
            if (!routeSeq) continue;
            try {
              const rs = await fetchJson(`${GMB_BASE}/route-stop/${routeId}/${routeSeq}`, { timeoutMs: 30000 });
              const rows = Array.isArray(rs?.data?.route_stops) ? rs.data.route_stops : [];
              const sorted = rows.slice().sort((a, b) => Number(a.stop_seq) - Number(b.stop_seq));
              const names = new Map();
              const rawStopIds = [];
              for (const row of sorted) {
                const rawId = String(row.stop_id ?? '').trim();
                if (!rawId) continue;
                names.set(rawId, {
                  zhHant: cleanText(row.name_tc),
                  zhHans: cleanText(row.name_sc),
                  en: cleanText(row.name_en),
                });
                rawStopIds.push(rawId);
              }
              if (rawStopIds.length === 0) continue;
              const origin = localized(direction.orig_tc, direction.orig_sc, direction.orig_en);
              const dest = localized(direction.dest_tc, direction.dest_sc, direction.dest_en);
              const repaired = repairGmbDirectionMetadata(
                origin,
                dest,
                names.get(rawStopIds[0]),
                names.get(rawStopIds[rawStopIds.length - 1]),
              );
              if (repaired.swapped) apiDirectionFixes += 1;
              variants.push({
                routeId,
                routeSeq,
                routeSeqIndex: Number(routeSeq),
                routeCode: String(record.route_code ?? code),
                rawStopIds,
                names,
                origin: repaired.origin,
                dest: repaired.dest,
              });
            } catch (error) {
              report.failedRoutes += 1;
              report.note ||= `route-stop 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
            }
          }
        }
      } catch (error) {
        report.failedRequests += 1;
        report.failedRoutes += 1;
        report.note ||= `route detail 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
      }
      done += 1;
      if (done % 50 === 0) console.log(`[GMB] route details ${done}/${routeRefs.length}`);
    }),
  );

  const allStopIds = new Set();
  for (const variant of variants) for (const rawId of variant.rawStopIds) allStopIds.add(rawId);
  console.log(`[GMB] variants=${variants.length}, unique stops=${allStopIds.size}`);

  const cache = await createStopsCache('GMB').load();
  /** @type {Map<string, {lat:number; lng:number}>} */
  const stopCoords = new Map();
  let stopDone = 0;
  await Promise.all(
    [...allStopIds].map(async (rawId) => {
      const cached = cache.getFresh(rawId);
      if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lng)) {
        cache.stats.hit += 1;
        stopCoords.set(rawId, { lat: cached.lat, lng: cached.lng });
      } else {
        try {
          const body = await fetchJson(`${GMB_BASE}/stop/${encodeURIComponent(rawId)}`, { timeoutMs: 30000 });
          const coords = body?.data?.coordinates?.wgs84;
          const lat = Number(coords?.latitude);
          const lng = Number(coords?.longitude);
          if (!isValidHkCoord(lat, lng)) {
            report.filteredCoords += 1;
          } else {
            cache.stats.fetched += 1;
            cache.set(rawId, { lat, lng });
            stopCoords.set(rawId, { lat, lng });
          }
        } catch (error) {
          const stale = cache.getAny(rawId);
          if (stale && Number.isFinite(stale.lat) && Number.isFinite(stale.lng)) {
            cache.stats.staleFallback += 1;
            report.failedStops += 1;
            stopCoords.set(rawId, { lat: stale.lat, lng: stale.lng });
          } else {
            report.failedStops += 1;
            report.note ||= `stop 异常示例: ${cleanText(error?.message).slice(0, 120)}`;
          }
        }
      }
      stopDone += 1;
      if (stopDone % 500 === 0) {
        console.log(`[GMB] stop details ${stopDone}/${allStopIds.size} (cache hit=${cache.stats.hit})`);
      }
    }),
  );
  await cache.save().catch((error) => console.warn('[GMB] cache save failed:', error?.message ?? error));

  const usedStops = new Map();
  for (const variant of variants) {
    const stopIdsOut = [];
    for (const rawId of variant.rawStopIds) {
      const coords = stopCoords.get(rawId);
      if (!coords) continue;
      if (!usedStops.has(rawId)) {
        const rawName = variant.names.get(rawId);
        const name = {
          zhHant: rawName?.zhHant || '',
          zhHans: rawName?.zhHans || rawName?.zhHant || '',
          en: rawName?.en || rawName?.zhHant || '',
        };
        if (!name.zhHant) continue;
        usedStops.set(rawId, { name, lat: coords.lat, lng: coords.lng });
      }
      stopIdsOut.push(`GMB:${rawId}`);
    }
    if (stopIdsOut.length === 0) continue;
    report.routes.push({
      id: `GMB:${variant.routeId}:${variant.routeSeqIndex === 1 ? 'O' : variant.routeSeqIndex === 2 ? 'I' : 'UNKNOWN'}`,
      operator: 'GMB',
      mode: 'minibus',
      routeNumber: variant.routeCode,
      bound: variant.routeSeqIndex === 1 ? 'O' : variant.routeSeqIndex === 2 ? 'I' : 'UNKNOWN',
      serviceType: String(variant.routeId),
      origin: variant.origin,
      dest: variant.dest,
      stopIds: stopIdsOut,
      dataClass: 'B_STATIC',
    });
  }

  report.routes.sort((a, b) => a.id.localeCompare(b.id));
  report.stops = [...usedStops.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rawId, stop]) => ({
      id: `GMB:${rawId}`,
      operator: 'GMB',
      mode: 'minibus',
      rawStopId: rawId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    }));
  appendNote(report, cacheSummaryNote(cache));
  if (apiDirectionFixes > 0) appendNote(report, `首末站方向校验修正 ${apiDirectionFixes} 条`);
  if (MAX_ROUTES) {
    report.note = `${report.note ? `${report.note}；` : ''}调试截断：仅构建前 ${MAX_ROUTES} 条路线`;
  }
  setStatusFromData(report);
  if (MAX_ROUTES && report.status === 'ok') report.status = 'partial';
  return report;
}

/* -------------------------------------------------------------------------- */
/* MTR 港铁重铁（官方 CSV 站表 + CSDI 三维室内地图车站质心坐标）                 */
/**
 * GMB 官方批量源构建（首选）：
 * 运输署「Routes and fares of public transport (GeoJSON)」— JSON_GMB.json（单文件约 20MB）。
 * 字段实测：routeId、routeSeq、routeNameC/S/E、locStartNameC/S/E、locEndNameC/S/E、
 *          stopSeq、stopId、stopNameC/S/E、geometry Point [lng, lat]（WGS84）。
 * 已实测与 GMB 官方 API 的 route-stop 站序 / stop_id / 站名及 stop 坐标完全一致（如 routeId 2003240 seq 1），
 * 且覆盖 GMB API 路线列表全部 481 个路线号；无需逐站请求 3,000+ 次，彻底避开网关 403。
 */
async function buildGmbFromTdBulk() {
  const report = createReport('GMB');
  const body = await fetchJson(GMB_GEOJSON_URL, { timeoutMs: 120000, maxRetries: 3 });
  const features = Array.isArray(body?.features) ? body.features : [];
  if (features.length === 0) {
    throw new Error('GMB TD GeoJSON 缺少 features');
  }

  const groups = new Map();
  const stopCatalog = new Map();
  for (const feature of features) {
    const props = feature?.properties ?? {};
    const coords = feature?.geometry?.coordinates;
    const routeId = String(props.routeId ?? '').trim();
    const routeSeq = String(props.routeSeq ?? '').trim();
    const routeCode = cleanText(props.routeNameC) || cleanText(props.routeNameE);
    const stopId = String(props.stopId ?? '').trim();
    const stopSeq = Number(props.stopSeq);
    const lng = Array.isArray(coords) ? Number(coords[0]) : Number.NaN;
    const lat = Array.isArray(coords) ? Number(coords[1]) : Number.NaN;

    if (!routeId || !routeSeq || !routeCode || !stopId || !Number.isInteger(stopSeq) || stopSeq < 1) {
      report.failedRequests += 1;
      continue;
    }
    if (!isValidHkCoord(lat, lng)) {
      report.filteredCoords += 1;
      continue;
    }
    if (!stopCatalog.has(stopId)) {
      stopCatalog.set(stopId, {
        name: localized(props.stopNameC, props.stopNameS, props.stopNameE),
        lat,
        lng,
      });
    }
    const key = `${routeId}|${routeSeq}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        routeId,
        routeSeq,
        routeCode,
        origin: localized(props.locStartNameC, props.locStartNameS, props.locStartNameE),
        dest: localized(props.locEndNameC, props.locEndNameS, props.locEndNameE),
        rows: [],
      };
      groups.set(key, group);
    }
    group.rows.push({ stopSeq, stopId });
  }

  let groupList = [...groups.values()].sort(
    (a, b) => a.routeId.localeCompare(b.routeId) || a.routeSeq.localeCompare(b.routeSeq),
  );
  if (MAX_ROUTES) groupList = groupList.slice(0, MAX_ROUTES);

  // 首末站校验：TD GeoJSON 对部分 GMB routeSeq=2（I）把 locStart/locEnd 写反。
  // 仅对非循环线且「origin≈末站 且 dest≈首站」的明确反向记录交换全部三语字段。
  const directionCandidates = [];
  for (const group of groupList) {
    group.rows.sort((a, b) => a.stopSeq - b.stopSeq);
    const firstStop = stopCatalog.get(group.rows[0]?.stopId);
    const lastStop = stopCatalog.get(group.rows[group.rows.length - 1]?.stopId);
    const repaired = repairGmbDirectionMetadata(
      group.origin,
      group.dest,
      firstStop?.name,
      lastStop?.name,
    );
    if (repaired.swapped) {
      group.origin = repaired.origin;
      group.dest = repaired.dest;
      directionCandidates.push({
        group,
        originalOrigin: group.dest,
        originalDest: group.origin,
        firstStopName: firstStop?.name,
        lastStopName: lastStop?.name,
      });
    }
  }

  // 对疑似反向变体调用官方 /route/{routeId} 交叉复核；单条失败不中断整份构建。
  let officialChecked = 0;
  let officialConfirmed = 0;
  let officialDiff = 0;
  let officialFailed = 0;
  let officialFieldRejected = 0;
  if (directionCandidates.length > 0) {
    const routeIds = [...new Set(directionCandidates.map(({ group }) => group.routeId))];
    const officialDirectionsByRoute = new Map();
    await Promise.all(
      routeIds.map(async (routeId) => {
        try {
          const detail = await fetchJson(`${GMB_BASE}/route/${encodeURIComponent(routeId)}`, {
            timeoutMs: 20000,
            maxRetries: 1,
          });
          const records = Array.isArray(detail?.data) ? detail.data : [];
          const record =
            records.find((item) => String(item?.route_id ?? '').trim() === routeId) ?? records[0];
          const directions = Array.isArray(record?.directions) ? record.directions : null;
          if (!directions) throw new Error('directions 缺失');
          officialDirectionsByRoute.set(routeId, directions);
        } catch (error) {
          officialFailed += 1;
          console.warn(
            `[GMB] 官方方向复核失败 routeId=${routeId}: ${cleanText(error?.message ?? error).slice(0, 120)}`,
          );
        }
      }),
    );
    for (const candidate of directionCandidates) {
      const { group } = candidate;
      const directions = officialDirectionsByRoute.get(group.routeId);
      if (!directions) continue;
      const direction = directions.find(
        (item) => String(item?.route_seq ?? '').trim() === group.routeSeq,
      );
      if (!direction) {
        officialDiff += 1;
        console.warn(
          `[GMB] 官方方向复核缺少 routeSeq routeId=${group.routeId} routeSeq=${group.routeSeq}，保留首末站校验结果`,
        );
        continue;
      }
      const officialOrigin = localized(direction.orig_tc, direction.orig_sc, direction.orig_en);
      const officialDest = localized(direction.dest_tc, direction.dest_sc, direction.dest_en);
      officialChecked += 1;
      if (
        sameLocalizedText(officialOrigin, group.origin) &&
        sameLocalizedText(officialDest, group.dest)
      ) {
        officialConfirmed += 1;
        continue;
      }
      officialDiff += 1;
      console.warn(
        `[GMB] 官方与首末站校验不一致 ${group.id ?? `${group.routeId}:${group.routeSeq}`}：` +
          `首末站=${group.origin.zhHant}→${group.dest.zhHant}，官方=${officialOrigin.zhHant}→${officialDest.zhHant}`,
      );
      if (cleanText(officialOrigin.zhHant) && cleanText(officialDest.zhHant)) {
        // 官方 API 个别路线存在单语字段写反（如 52K route_seq=2 的 en）。
        // 逐语言校验：官方字段若命中相反端点则该语言保留首末站校验结果，其余语言仍采用官方值。
        const firstNames = placeNameVariants(candidate.firstStopName);
        const lastNames = placeNameVariants(candidate.lastStopName);
        const mergedOrigin = { ...group.origin };
        const mergedDest = { ...group.dest };
        for (const field of ['zhHant', 'zhHans', 'en']) {
          const origValue = cleanText(officialOrigin?.[field]);
          const destValue = cleanText(officialDest?.[field]);
          if (!origValue || !destValue) continue;
          const origNorm = normalizePlaceName(origValue);
          const destNorm = normalizePlaceName(destValue);
          const matchesAny = (norm, names) =>
            norm.length > 0 && names.some((name) => name === norm || name.includes(norm) || norm.includes(name));
          const origOpposite = matchesAny(origNorm, lastNames);
          const destOpposite = matchesAny(destNorm, firstNames);
          if (origOpposite || destOpposite) {
            officialFieldRejected += 1;
            console.warn(
              `[GMB] 官方 ${field} 字段方向与首末站相反，保留校验结果 ${candidate.group.id ?? candidate.group.routeId}: ` +
                `官方=${origValue}→${destValue}，首末站=${group.origin[field]}→${group.dest[field]}`,
            );
            continue;
          }
          mergedOrigin[field] = officialOrigin[field];
          mergedDest[field] = officialDest[field];
        }
        group.origin = mergedOrigin;
        group.dest = mergedDest;
      }
    }
  }
  let directionFixedCount = 0;
  for (const { group, originalOrigin, originalDest } of directionCandidates) {
    if (
      !sameLocalizedText(group.origin, originalOrigin) ||
      !sameLocalizedText(group.dest, originalDest)
    ) {
      directionFixedCount += 1;
    }
  }
  console.log(
    `[GMB] direction metadata repaired=${directionFixedCount} (candidates=${directionCandidates.length}, ` +
      `official checked=${officialChecked}, confirmed=${officialConfirmed}, diff=${officialDiff}, ` +
      `fieldRejected=${officialFieldRejected}, failed=${officialFailed})`,
  );

  const usedStops = new Map();
  for (const group of groupList) {
    const stopIdsOut = [];
    for (const row of group.rows) {
      const stop = stopCatalog.get(row.stopId);
      if (!stop) continue;
      if (!usedStops.has(row.stopId)) usedStops.set(row.stopId, stop);
      stopIdsOut.push(`GMB:${row.stopId}`);
    }
    if (stopIdsOut.length === 0) continue;
    const seqIndex = Number(group.routeSeq);
    const bound = seqIndex === 1 ? 'O' : seqIndex === 2 ? 'I' : 'UNKNOWN';
    report.routes.push({
      id: `GMB:${group.routeId}:${bound}`,
      operator: 'GMB',
      mode: 'minibus',
      routeNumber: group.routeCode,
      bound,
      serviceType: group.routeId,
      origin: group.origin,
      dest: group.dest,
      stopIds: stopIdsOut,
      dataClass: 'B_STATIC',
    });
  }

  report.routes.sort((a, b) => a.id.localeCompare(b.id));
  report.stops = [...usedStops.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([rawId, stop]) => ({
      id: `GMB:${rawId}`,
      operator: 'GMB',
      mode: 'minibus',
      rawStopId: rawId,
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    }));

  report.note =
    '官方批量源：运输署 Routes and fares GeoJSON JSON_GMB.json（单文件含 routeId/routeSeq/stopSeq/stopId/三语站名/WGS84 坐标，' +
    `features=${features.length}）；与 GMB API 站序/坐标实测一致，无需逐站请求`;
  if (directionCandidates.length > 0) {
    appendNote(
      report,
      `首末站方向校验修正 ${directionFixedCount} 条（官方 route 交叉复核 ${officialChecked} 条，一致 ${officialConfirmed}，差异 ${officialDiff}，官方字段反向保留 ${officialFieldRejected}，失败 ${officialFailed}）`,
    );
  }
  if (MAX_ROUTES) {
    report.note = `${report.note}；调试截断：仅构建前 ${MAX_ROUTES} 条路线`;
  }
  setStatusFromData(report);
  if (MAX_ROUTES && report.status === 'ok') report.status = 'partial';
  return report;
}

async function buildGmb() {
  try {
    return await buildGmbFromTdBulk();
  } catch (error) {
    console.warn(
      `[GMB] 批量源失败，回退 GMB API 逐站抓取: ${cleanText(error?.message ?? error).slice(0, 160)}`,
    );
    return buildGmbFromApi();
  }
}

/* -------------------------------------------------------------------------- */

function normalizeVenueEng(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/\s+station$/, '')
    .replace(/[\s\-–—().,]/g, '')
    .replace(/&/g, 'and')
    .replace(/^mtr/, '');
}

function normalizeVenueChi(value) {
  return cleanText(value)
    .replace(/\s+/g, '')
    .replace(/鐵路站$/, '')
    .replace(/港鐵/g, '')
    .replace(/站$/, '');
}

async function buildMtr() {
  const report = createReport('MTR');
  const [csvText, venuesText] = await Promise.all([
    fetchText(MTR_CSV, { timeoutMs: 30000 }),
    fetchText(CSDI_MTR_STATIONS_URL, { timeoutMs: 30000 }),
  ]);
  const rows = csvToObjects(csvText);
  const stations = new Map();
  for (const row of rows) {
    const code = row['Station Code'];
    if (!code) continue;
    if (!stations.has(code)) {
      stations.set(code, {
        code,
        chi: row['Chinese Name'],
        eng: row['English Name'],
        lines: new Set(),
      });
    }
    const line = row['Line Code'];
    if (line) stations.get(code).lines.add(line);
  }

  /** CSDI 三维室内地图 Index 图层（Type=trainstation）返回的 WGS84 多边形质心 */
  const venues = (JSON.parse(venuesText)?.features ?? [])
    .map((feature) => ({
      eng: feature?.attributes?.Venue_Eng_name,
      chi: feature?.attributes?.Venue_Chi_name,
      lat: Number(feature?.centroid?.y),
      lng: Number(feature?.centroid?.x),
    }))
    .filter((venue) => isValidHkCoord(venue.lat, venue.lng));
  const venueByEng = new Map(venues.map((venue) => [normalizeVenueEng(venue.eng), venue]));
  const venueByChi = new Map(venues.map((venue) => [normalizeVenueChi(venue.chi), venue]));

  const coordByCode = new Map();
  const unmatched = [];
  for (const station of stations.values()) {
    const venue =
      venueByEng.get(normalizeVenueEng(station.eng)) ?? venueByChi.get(normalizeVenueChi(station.chi));
    if (venue) {
      coordByCode.set(station.code, { lat: venue.lat, lng: venue.lng });
    } else {
      unmatched.push(`${station.code} ${station.chi} ${station.eng}`);
    }
  }
  console.log(
    `[MTR] stations=${stations.size}, CSDI venues=${venues.length}, matched=${coordByCode.size}, unmatched=${unmatched.length}`,
  );
  if (unmatched.length > 0) {
    appendNote(report, `未匹配 CSDI 官方坐标的港铁站（未写入索引）: ${unmatched.join(' / ')}`);
  }

  report.stops = [...stations.values()]
    .filter((station) => coordByCode.has(station.code))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((station) => {
      const coord = coordByCode.get(station.code);
      return {
        id: `MTR:${station.code}`,
        operator: 'MTR',
        mode: 'mtr',
        rawStopId: station.code,
        name: localized(station.chi, '', station.eng),
        lat: coord.lat,
        lng: coord.lng,
        stationCode: station.code,
        ...(station.lines.size === 1 ? { lineCode: [...station.lines][0] } : {}),
      };
    });

  const groups = new Map();
  for (const row of rows) {
    const line = row['Line Code'];
    const dir = row['Direction'];
    const code = row['Station Code'];
    if (!line || !dir || !code) continue;
    const key = `${line}\u0000${dir}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ code, seq: Number(row['Sequence']) });
  }

  const routesOut = [];
  for (const [key, list] of groups.entries()) {
    const [line, dir] = key.split('\u0000');
    const ordered = list
      .slice()
      .sort((a, b) => a.seq - b.seq)
      .filter((item) => coordByCode.has(item.code));
    const stopIds = [];
    for (const item of ordered) {
      const stopId = `MTR:${item.code}`;
      if (stopIds[stopIds.length - 1] !== stopId) stopIds.push(stopId);
    }
    if (stopIds.length === 0) continue;
    const first = stations.get(ordered[0].code);
    const last = stations.get(ordered[ordered.length - 1].code);
    const bound = dir.includes('DT') ? 'DOWN' : dir.includes('UT') ? 'UP' : 'UNKNOWN';
    routesOut.push({
      id: `MTR:${line}:${bound}:${dir}`,
      operator: 'MTR',
      mode: 'mtr',
      routeNumber: line,
      bound,
      serviceType: dir,
      origin: localized(first.chi, '', first.eng),
      dest: localized(last.chi, '', last.eng),
      stopIds,
      dataClass: 'B_STATIC',
    });
  }
  report.routes = routesOut.sort((a, b) => a.id.localeCompare(b.id));
  appendNote(
    report,
    '坐标来源：地政总署 CSDI 三维室内地图 Index(trainstation) 多边形质心 WGS84；官方 CSV 无简体字段，zhHans 由构建期确定性繁简转换补全；多线换乘站不写 lineCode（线路见 routes-mtr.json）',
  );
  setStatusFromData(report);
  return report;
}

/* -------------------------------------------------------------------------- */
/* LRT 轻铁（官方 CSV 站表 + 地政总署位置搜寻 API + 官方 Geodetic 坐标转换）       */
/* -------------------------------------------------------------------------- */

function normalizeLrtEn(value) {
  return cleanText(value)
    .toLowerCase()
    .replace(/^lr\s+/, '')
    .replace(/\s+light rail stop$/, '')
    .trim();
}

function normalizeLrtZh(value) {
  return cleanText(value)
    .replace(/\s+/g, '')
    .replace(/^輕鐵-?/, '')
    .replace(/輕鐵站$/, '');
}

/** 通过地政总署「地理位置搜寻」API 找到轻铁站，再用官方 Geodetic Transform API 转 WGS84 */
async function resolveLrtStopCoordinate(stop) {
  let hit = null;
  for (const query of [`${stop.chi}輕鐵站`, stop.chi]) {
    const url = `${LAND_MAP_SEARCH_URL}?q=${encodeURIComponent(query)}`;
    const results = await fetchJson(url, { timeoutMs: 20000 });
    const candidates = (Array.isArray(results) ? results : []).filter((item) => /^LR\s+/i.test(item.nameEN ?? ''));
    hit =
      candidates.find((item) => normalizeLrtEn(item.nameEN) === normalizeLrtEn(stop.eng)) ??
      candidates.find((item) => normalizeLrtZh(item.nameZH) === normalizeLrtZh(stop.chi));
    if (hit) break;
  }
  if (!hit) return null;
  const x = Number(hit.x);
  const y = Number(hit.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const transformed = await fetchJson(
    `${GEODETIC_TRANSFORM_URL}?inSys=hkgrid&outSys=wgsgeog&e=${x}&n=${y}`,
    { timeoutMs: 20000 },
  );
  const lat = Number(transformed?.wgsLat);
  const lng = Number(transformed?.wgsLong);
  if (!isValidHkCoord(lat, lng)) return null;
  return {
    lat,
    lng,
    source: {
      query: hit.nameEN,
      hk80East: x,
      hk80North: y,
    },
  };
}

async function buildLrt() {
  const report = createReport('LRT');
  const csvText = await fetchText(LRT_CSV, { timeoutMs: 30000 });
  const rows = csvToObjects(csvText);
  const stations = new Map();
  for (const row of rows) {
    const stopId = row['Stop ID'];
    if (!stopId) continue;
    if (!stations.has(stopId)) {
      stations.set(stopId, {
        stopId,
        stopCode: row['Stop Code'],
        chi: row['Chinese Name'],
        eng: row['English Name'],
        lines: new Set(),
      });
    }
    const line = row['Line Code'];
    if (line) stations.get(stopId).lines.add(line);
  }
  console.log(`[LRT] CSV rows=${rows.length}, unique stops=${stations.size}`);

  const cache = await createStopsCache('LRT').load();
  /** @type {Map<string, {lat:number; lng:number}>} */
  const coordByStopId = new Map();
  const unmatched = [];
  let done = 0;
  await Promise.all(
    [...stations.values()].map(async (station) => {
      const cached = cache.getFresh(station.stopId);
      if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lng)) {
        cache.stats.hit += 1;
        coordByStopId.set(station.stopId, { lat: cached.lat, lng: cached.lng });
      } else {
        try {
          const coord = await resolveLrtStopCoordinate(station);
          if (coord) {
            cache.stats.fetched += 1;
            cache.set(station.stopId, { lat: coord.lat, lng: coord.lng, source: coord.source });
            coordByStopId.set(station.stopId, { lat: coord.lat, lng: coord.lng });
          } else {
            const stale = cache.getAny(station.stopId);
            if (stale && Number.isFinite(stale.lat) && Number.isFinite(stale.lng)) {
              cache.stats.staleFallback += 1;
              report.failedStops += 1;
              coordByStopId.set(station.stopId, { lat: stale.lat, lng: stale.lng });
            } else {
              report.failedStops += 1;
              unmatched.push(`${station.stopId} ${station.chi} ${station.eng}`);
            }
          }
        } catch (error) {
          const stale = cache.getAny(station.stopId);
          if (stale && Number.isFinite(stale.lat) && Number.isFinite(stale.lng)) {
            cache.stats.staleFallback += 1;
            report.failedStops += 1;
            coordByStopId.set(station.stopId, { lat: stale.lat, lng: stale.lng });
          } else {
            report.failedStops += 1;
            unmatched.push(`${station.stopId} ${station.chi} ${station.eng}`);
            report.note ||= `轻铁坐标解析异常示例: ${cleanText(error?.message).slice(0, 120)}`;
          }
        }
      }
      done += 1;
      if (done % 20 === 0) console.log(`[LRT] coordinates ${done}/${stations.size} (cache hit=${cache.stats.hit})`);
    }),
  );
  await cache.save().catch((error) => console.warn('[LRT] cache save failed:', error?.message ?? error));
  console.log(
    `[LRT] matched=${coordByStopId.size}/${stations.size} (cache hit=${cache.stats.hit}, fetched=${cache.stats.fetched}, stale=${cache.stats.staleFallback})`,
  );
  if (unmatched.length > 0) {
    appendNote(report, `未匹配地政总署官方坐标的轻铁站（未写入索引）: ${unmatched.join(' / ')}`);
  }

  report.stops = [...stations.values()]
    .filter((station) => coordByStopId.has(station.stopId))
    .sort((a, b) => a.stopId.localeCompare(b.stopId))
    .map((station) => {
      const coord = coordByStopId.get(station.stopId);
      return {
        id: `LRT:${station.stopId}`,
        operator: 'LRT',
        mode: 'lrt',
        rawStopId: station.stopId,
        name: localized(station.chi, '', station.eng),
        lat: coord.lat,
        lng: coord.lng,
        ...(station.stopCode ? { stationCode: station.stopCode } : {}),
        ...(station.lines.size === 1 ? { lineCode: [...station.lines][0] } : {}),
      };
    });

  const groups = new Map();
  for (const row of rows) {
    const line = row['Line Code'];
    const dir = row['Direction'];
    const stopId = row['Stop ID'];
    if (!line || !dir || !stopId) continue;
    const key = `${line}\u0000${dir}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ stopId, seq: Number(row['Sequence']) });
  }

  const routesOut = [];
  for (const [key, list] of groups.entries()) {
    const [line, dir] = key.split('\u0000');
    const ordered = list
      .slice()
      .sort((a, b) => a.seq - b.seq)
      .filter((item) => coordByStopId.has(item.stopId));
    const stopIds = [];
    for (const item of ordered) {
      const stopId = `LRT:${item.stopId}`;
      if (stopIds[stopIds.length - 1] !== stopId) stopIds.push(stopId);
    }
    if (stopIds.length === 0) continue;
    const first = stations.get(ordered[0].stopId);
    const last = stations.get(ordered[ordered.length - 1].stopId);
    routesOut.push({
      id: `LRT:${line}:UNKNOWN:${dir}`,
      operator: 'LRT',
      mode: 'lrt',
      routeNumber: line,
      bound: 'UNKNOWN',
      serviceType: dir,
      origin: localized(first.chi, '', first.eng),
      dest: localized(last.chi, '', last.eng),
      stopIds,
      dataClass: 'B_STATIC',
    });
  }
  report.routes = routesOut.sort((a, b) => a.id.localeCompare(b.id));
  appendNote(report, cacheSummaryNote(cache));
  appendNote(
    report,
    '坐标来源：地政总署「地理位置搜寻」API（HK1980 网格）+ 官方 Geodetic Transform API 转 WGS84；官方 CSV 的 Direction 为 1/2 且无上下行语义，bound 记 UNKNOWN、原始方向存 serviceType；官方 CSV 无简体字段，zhHans 由构建期确定性繁简转换补全',
  );
  setStatusFromData(report);
  return report;
}

/* -------------------------------------------------------------------------- */
/* 汇总、输出与自校验                                                          */
/* -------------------------------------------------------------------------- */

function buildSearchIndex(reports, builtAt) {
  const stops = [];
  const routes = [];
  for (const report of reports) {
    if (report.status === 'skipped') continue;
    for (const stop of report.stops) {
      stops.push({ id: stop.id, operator: stop.operator, mode: stop.mode, name: stop.name });
    }
    for (const route of report.routes) {
      routes.push({
        id: route.id,
        operator: route.operator,
        mode: route.mode,
        routeNumber: route.routeNumber,
        bound: route.bound,
        ...(route.serviceType ? { serviceType: route.serviceType } : {}),
        origin: route.origin,
        dest: route.dest,
        stopCount: route.stopIds.length,
      });
    }
  }
  return { schemaVersion: 1, builtAt, stops, routes };
}

async function writeOutputs(reports, builtAt) {
  const stageDir = join(dirname(OUT_DIR), `.data-stage-${process.pid}-${Date.now()}`);
  await mkdir(stageDir, { recursive: true });

  /** @type {{ name: string; bytes: number }[]} */
  const files = [];
  const writeCompact = async (name, data) => {
    const text = JSON.stringify(data);
    await writeFile(join(stageDir, name), text, 'utf8');
    files.push({ name, bytes: Buffer.byteLength(text, 'utf8') });
  };

  for (const report of reports) {
    if (report.status === 'skipped') continue;
    const slug = OPERATOR_SLUG[report.operator];
    if (report.stops.length > 0) await writeCompact(`stops-${slug}.json`, report.stops);
    if (report.routes.length > 0) await writeCompact(`routes-${slug}.json`, report.routes);
  }
  await writeCompact('search-index.json', buildSearchIndex(reports, builtAt));

  const manifest = {
    schemaVersion: 1,
    builtAt,
    operators: Object.fromEntries(
      reports.map((report) => [
        report.operator,
        {
          routes: report.routes.length,
          stops: report.stops.length,
          status: report.status,
          ...(finalizeNote(report) ? { note: finalizeNote(report) } : {}),
        },
      ]),
    ),
    files,
  };
  await writeFile(join(stageDir, 'manifest.json'), JSON.stringify(manifest), 'utf8');

  await validateOutputs(stageDir, manifest);

  // 原子替换：校验通过后才触碰 OUT_DIR
  const backupDir = join(dirname(OUT_DIR), `.data-backup-${process.pid}-${Date.now()}`);
  const hadExisting = existsSync(OUT_DIR);
  if (hadExisting) await rename(OUT_DIR, backupDir);
  try {
    await rename(stageDir, OUT_DIR);
  } catch (error) {
    if (hadExisting && existsSync(backupDir)) {
      await rename(backupDir, OUT_DIR);
    }
    await rm(stageDir, { recursive: true, force: true });
    throw error;
  }
  if (hadExisting) await rm(backupDir, { recursive: true, force: true });

  return manifest;
}

const BOUND_VALUES = new Set(['O', 'I', 'CIRCULAR', 'UP', 'DOWN', 'UNKNOWN']);
const MODE_VALUES = new Set(['bus', 'minibus', 'mtr', 'lrt']);

function assert(condition, message) {
  if (!condition) throw new Error(`[validate] ${message}`);
}

function assertLocalized(value, label) {
  assert(value && typeof value === 'object', `${label} 缺失`);
  for (const key of ['zhHant', 'zhHans', 'en']) {
    assert(typeof value[key] === 'string' && value[key].trim().length > 0, `${label}.${key} 无效`);
  }
}

function assertCoord(lat, lng, label) {
  assert(isValidHkCoord(lat, lng), `${label} 坐标越界/非有限 (${lat}, ${lng})`);
}

async function validateOutputs(dir, manifest) {
  assert(typeof manifest.builtAt === 'string' && !Number.isNaN(Date.parse(manifest.builtAt)), 'builtAt 非 ISO');
  assert(manifest.schemaVersion === 1, 'schemaVersion 必须为 1');
  for (const code of OPERATOR_CODES) {
    const op = manifest.operators[code];
    assert(op, `manifest 缺少运营商 ${code}`);
    assert(['ok', 'partial', 'skipped'].includes(op.status), `${code} status 非法`);
    assert(Number.isInteger(op.routes) && op.routes >= 0, `${code} routes 非法`);
    assert(Number.isInteger(op.stops) && op.stops >= 0, `${code} stops 非法`);
  }

  const actualFiles = (await readdir(dir)).filter((name) => name !== 'manifest.json').sort();
  assert(
    JSON.stringify(actualFiles) === JSON.stringify(manifest.files.map((f) => f.name).sort()),
    'manifest.files 与实际文件不一致',
  );

  const totalRoutes = {};
  const totalStops = {};
  const stopIdSets = new Map();

  for (const file of manifest.files) {
    const text = await readFile(join(dir, file.name), 'utf8');
    assert(Buffer.byteLength(text, 'utf8') === file.bytes, `${file.name} bytes 不一致`);
    assert(!/NaN|Infinity/.test(text), `${file.name} 含 NaN/Infinity`);

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`[validate] ${file.name} 不是合法 JSON`);
    }

    if (file.name === 'search-index.json') {
      assert(Array.isArray(parsed.stops) && Array.isArray(parsed.routes), 'search-index 结构非法');
      const searchRouteIds = new Set();
      for (const route of parsed.routes) {
        assert(typeof route.id === 'string' && route.id.length > 0, 'search route id 非法');
        assert(!searchRouteIds.has(route.id), `search route id 重复 ${route.id}`);
        searchRouteIds.add(route.id);
        assert(OPERATOR_CODES.includes(route.operator), `search route operator 非法 ${route.operator}`);
      }
      const searchStopIds = new Set();
      for (const stop of parsed.stops) {
        assert(typeof stop.id === 'string' && stop.id.length > 0, 'search stop id 非法');
        assert(!searchStopIds.has(stop.id), `search stop id 重复 ${stop.id}`);
        searchStopIds.add(stop.id);
        assertLocalized(stop.name, `search stop ${stop.id}`);
      }
      continue;
    }

    const match = /^(stops|routes)-([a-z-]+)\.json$/.exec(file.name);
    assert(match, `未知文件 ${file.name}`);
    const kind = match[1];
    const slug = match[2];
    const operator = Object.keys(OPERATOR_SLUG).find((code) => OPERATOR_SLUG[code] === slug);
    assert(operator, `${file.name} 对应运营商未知`);
    assert(Array.isArray(parsed), `${file.name} 顶层必须为数组`);
    assert(manifest.operators[operator].status !== 'skipped', `${file.name} 存在但 manifest 标 skipped`);

    if (kind === 'stops') {
      const ids = new Set();
      for (const stop of parsed) {
        assert(stop.operator === operator, `${file.name} 站点 operator 不匹配 ${stop.id}`);
        assert(stop.id === `${operator}:${stop.rawStopId}`, `${file.name} 站点 id 格式非法 ${stop.id}`);
        assert(!ids.has(stop.id), `${file.name} 站点 id 重复 ${stop.id}`);
        ids.add(stop.id);
        assert(MODE_VALUES.has(stop.mode), `${file.name} mode 非法 ${stop.id}`);
        assertLocalized(stop.name, `${file.name} stop ${stop.id}`);
        assertCoord(stop.lat, stop.lng, `${file.name} ${stop.id}`);
      }
      assert(ids.size === manifest.operators[operator].stops, `${file.name} 站点数与 manifest 不一致`);
      stopIdSets.set(operator, ids);
      totalStops[operator] = ids.size;
    } else {
      const ids = new Set();
      for (const route of parsed) {
        assert(route.operator === operator, `${file.name} 路线 operator 不匹配 ${route.id}`);
        assert(typeof route.id === 'string' && route.id.length > 0, `${file.name} 路线 id 缺失`);
        assert(!ids.has(route.id), `${file.name} 路线 id 重复 ${route.id}`);
        ids.add(route.id);
        assert(typeof route.routeNumber === 'string' && route.routeNumber.length > 0, `${route.id} routeNumber`);
        assert(BOUND_VALUES.has(route.bound), `${route.id} bound 非法`);
        assert(MODE_VALUES.has(route.mode), `${route.id} mode 非法`);
        assert(route.dataClass === 'B_STATIC', `${route.id} dataClass 必须为 B_STATIC`);
        assertLocalized(route.origin, `${route.id}.origin`);
        assertLocalized(route.dest, `${route.id}.dest`);
        assert(Array.isArray(route.stopIds) && route.stopIds.length > 0, `${route.id} 无站序`);
        const localStopIds = stopIdSets.get(operator);
        assert(localStopIds, `${route.id} 找不到对应站点文件`);
        for (const stopId of route.stopIds) {
          assert(localStopIds.has(stopId), `${route.id} 引用了不存在的站点 ${stopId}`);
        }
      }
      assert(ids.size === manifest.operators[operator].routes, `${file.name} 路线数与 manifest 不一致`);
      totalRoutes[operator] = ids.size;
    }
  }

  for (const code of OPERATOR_CODES) {
    const op = manifest.operators[code];
    if (op.status === 'skipped') continue;
    assert(op.routes > 0 && op.stops > 0, `${code} 非 skipped 但路线或站点为 0`);
  }
}

/* -------------------------------------------------------------------------- */
/* 失败时沿用上一版可用分片                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 若某运营商本次为 partial / skipped，且新数据比上一版更少（或为空），
 * 则沿用 public/data 中上一版该运营商的分片，并把状态标为 partial、注明原因。
 * 这样单日上游故障不会把已有可用数据覆盖成空。
 */
async function applyPreviousShardFallback(reports) {
  const oldManifestPath = join(OUT_DIR, 'manifest.json');
  if (!existsSync(oldManifestPath)) return;
  let oldManifest;
  try {
    oldManifest = JSON.parse(await readFile(oldManifestPath, 'utf8'));
  } catch {
    return;
  }
  if (!oldManifest || typeof oldManifest.operators !== 'object' || !oldManifest.operators) return;

  for (const report of reports) {
    if (report.status === 'ok') continue;
    const old = oldManifest.operators[report.operator];
    if (!old || old.status === 'skipped' || !(old.routes > 0) || !(old.stops > 0)) continue;
    const degraded =
      report.status === 'skipped' ||
      report.routes.length === 0 ||
      report.stops.length === 0 ||
      report.routes.length < old.routes ||
      report.stops.length < old.stops;
    if (!degraded) continue;

    const slug = OPERATOR_SLUG[report.operator];
    try {
      const oldStops = JSON.parse(await readFile(join(OUT_DIR, `stops-${slug}.json`), 'utf8'));
      const oldRoutes = JSON.parse(await readFile(join(OUT_DIR, `routes-${slug}.json`), 'utf8'));
      if (!Array.isArray(oldStops) || !Array.isArray(oldRoutes) || oldStops.length === 0 || oldRoutes.length === 0) {
        continue;
      }
      const reason =
        report.status === 'skipped'
          ? '本次构建未取得有效数据'
          : `本次仅取得 ${report.routes.length} 路线 / ${report.stops.length} 站点（少于上一版 ${old.routes} / ${old.stops}）`;
      appendNote(report, `${reason}，沿用上一版可用分片（builtAt ${oldManifest.builtAt ?? 'unknown'}）`);
      report.routes = oldRoutes;
      report.stops = oldStops;
      report.status = 'partial';
      console.log(
        `[fallback] ${report.operator}: ${reason} → 沿用上一版分片（${oldRoutes.length} 路线 / ${oldStops.length} 站点）`,
      );
    } catch {
      // 旧分片不可读：保持本次结果
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  const builtAt = new Date().toISOString();
  console.log(
    `Build start ${builtAt} | concurrency=${CONCURRENCY} | cache=${CACHE_DIR ?? 'off'} | stopsCache=${STOPS_CACHE_DIR ?? 'off'} (ttl=${STOPS_CACHE_TTL_DAYS}d) | out=${OUT_DIR}`,
  );

  const selected = (code) => !ONLY_OPERATORS || ONLY_OPERATORS.has(code);
  const skipByFilter = (code) => {
    const report = createReport(code);
    report.note = '本轮构建未执行该运营商（TRANSIT_OPERATORS 过滤）；完整数据由 GitHub Actions 每日构建生成';
    return report;
  };

  /** @type {ReturnType<typeof createReport>[]} */
  const reports = [];

  const runOperator = async (codes, fn) => {
    if (!codes.every(selected)) {
      for (const code of codes) reports.push(selected(code) ? createReport(code) : skipByFilter(code));
      return;
    }
    try {
      const result = await fn();
      if (Array.isArray(result)) reports.push(...result);
      else reports.push(result);
    } catch (error) {
      console.error(`[${codes.join('+')}] failed:`, error?.message ?? error);
      for (const code of codes) {
        const report = createReport(code);
        report.note = `构建失败: ${cleanText(error?.message).slice(0, 160)}`;
        reports.push(report);
      }
    }
  };

  await runOperator(['KMB', 'LWB'], buildKmbPlatform);
  await runOperator(['CTB'], buildCtb);
  await runOperator(['NLB'], buildNlb);
  await runOperator(['MTR_BUS'], buildMtrBus);
  await runOperator(['GMB'], buildGmb);
  await runOperator(['MTR'], buildMtr);
  await runOperator(['LRT'], buildLrt);

  // 单日上游失败/数据退化时，沿用上一版可用分片并标 partial
  await applyPreviousShardFallback(reports);

  // 固定顺序，保证 manifest 可读
  reports.sort((a, b) => OPERATOR_CODES.indexOf(a.operator) - OPERATOR_CODES.indexOf(b.operator));

  console.log('\n=== OPERATOR SUMMARY ===');
  for (const report of reports) {
    console.log(
      `${report.operator.padEnd(8)} status=${report.status.padEnd(7)} routes=${String(report.routes.length).padStart(5)} stops=${String(report.stops.length).padStart(5)} filtered=${report.filteredCoords} | ${finalizeNote(report)}`,
    );
  }

  const okCount = reports.filter((r) => r.status === 'ok' || r.status === 'partial').length;
  if (okCount === 0) {
    throw new Error('没有任何运营商构建成功；保留原有 public/data 并失败退出');
  }

  const manifest = await writeOutputs(reports, builtAt);
  console.log(`\n=== MANIFEST ===\n${JSON.stringify(manifest, null, 2)}`);
  console.log(
    `\nBuild done. http requests=${httpStats.requests}, cacheHits=${httpStats.cacheHits}, retries=${httpStats.retries}`,
  );
}

main().catch((error) => {
  console.error('\nBUILD FAILED:', error?.stack ?? error);
  process.exitCode = 1;
});
