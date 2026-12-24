#!/usr/bin/env node
/**
 * 合并并行构建产物（Step 5）。
 *
 * 输入：
 * - MERGE_CORE_DIR（默认 .build-shards/core）：KMB / LWB / NLB / MTR_BUS / MTR / LRT 分片
 * - MERGE_CTB_DIR（默认 .build-shards/ctb）：CTB 分片（Job 失败/缺失时自动跳过）
 * - MERGE_GMB_DIR（默认 .build-shards/gmb）：GMB 分片（Job 失败/缺失时自动跳过）
 * - MERGE_BASE_DIR（默认 public/data）：仓库中上一版可用索引（用于失败兜底与无变更检测）
 *
 * 输出（原子替换 MERGE_BASE_DIR）：
 * - manifest.json、stops-*.json、routes-*.json、search-index.json
 *
 * 规则：
 * - 只有本次成功抓取到有效数据的运营商才使用新分片；失败/缺失且已有旧分片时保留旧分片并标 partial。
 * - 非 ok 新分片若比上一版更少（路线或站点），沿用旧分片兜底，避免数据退化。
 * - 若合并结果与现有 public/data 无实质差异（分片字节与运营商摘要完全一致），不写盘，便于 CI 安静退出。
 * - 写盘前做全量校验（合法 JSON、字节数、紧凑格式、三语字段、坐标范围、ID 唯一、站序引用完整、search-index 结构）。
 * - 任何校验失败以非 0 退出，且绝不触碰原有 public/data。
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSimplified } from './lib/hant-to-hans.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const BASE_DIR = resolve(ROOT, process.env.MERGE_BASE_DIR ?? 'public/data');
const CORE_DIR = resolve(ROOT, process.env.MERGE_CORE_DIR ?? '.build-shards/core');
const CTB_DIR = resolve(ROOT, process.env.MERGE_CTB_DIR ?? '.build-shards/ctb');
const GMB_DIR = resolve(ROOT, process.env.MERGE_GMB_DIR ?? '.build-shards/gmb');

const OPERATOR_CODES = ['KMB', 'LWB', 'CTB', 'NLB', 'MTR_BUS', 'GMB', 'MTR', 'LRT'];
const CORE_OPERATORS = new Set(['KMB', 'LWB', 'NLB', 'MTR_BUS', 'MTR', 'LRT']);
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
const OPERATOR_MODE = {
  KMB: 'bus',
  LWB: 'bus',
  CTB: 'bus',
  NLB: 'bus',
  MTR_BUS: 'bus',
  GMB: 'minibus',
  MTR: 'mtr',
  LRT: 'lrt',
};
const STATUS_VALUES = new Set(['ok', 'partial', 'skipped']);
const MODE_VALUES = new Set(['bus', 'minibus', 'mtr', 'lrt']);
const BOUND_VALUES = new Set(['O', 'I', 'CIRCULAR', 'UP', 'DOWN', 'UNKNOWN']);

function assert(condition, message) {
  if (!condition) throw new Error(`[merge:validate] ${message}`);
}

function joinNote(existing, extra) {
  const a = String(existing ?? '').trim();
  const b = String(extra ?? '').trim();
  if (!b) return a || undefined;
  return a ? `${a}；${b}` : b;
}

function isLocalizedText(value) {
  if (!value || typeof value !== 'object') return false;
  return ['zhHant', 'zhHans', 'en'].every(
    (key) => typeof value[key] === 'string' && value[key].trim().length > 0,
  );
}

function isValidHkCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 22.1 &&
    lat <= 22.6 &&
    lng >= 113.8 &&
    lng <= 114.5
  );
}

function validateManifestShape(manifest, label) {
  assert(manifest && typeof manifest === 'object', `${label} 非对象`);
  assert(manifest.schemaVersion === 1, `${label} schemaVersion 必须为 1`);
  assert(typeof manifest.builtAt === 'string' && !Number.isNaN(Date.parse(manifest.builtAt)), `${label} builtAt 非 ISO`);
  assert(manifest.operators && typeof manifest.operators === 'object', `${label} operators 缺失`);
  assert(Array.isArray(manifest.files), `${label} files 缺失`);
  for (const code of OPERATOR_CODES) {
    const op = manifest.operators[code];
    assert(op && typeof op === 'object', `${label} 缺少运营商 ${code}`);
    assert(STATUS_VALUES.has(op.status), `${label} ${code} status 非法`);
    assert(Number.isInteger(op.routes) && op.routes >= 0, `${label} ${code} routes 非法`);
    assert(Number.isInteger(op.stops) && op.stops >= 0, `${label} ${code} stops 非法`);
    if (op.note !== undefined) assert(typeof op.note === 'string', `${label} ${code} note 非法`);
  }
}

function validateStops(stops, operator, label) {
  assert(Array.isArray(stops) && stops.length > 0, `${label} 至少需要 1 个站点`);
  const ids = new Set();
  for (const stop of stops) {
    assert(stop && typeof stop === 'object', `${label} 站点记录非对象`);
    assert(typeof stop.id === 'string' && stop.id.startsWith(`${operator}:`), `${label} 站点 id 非法: ${stop.id}`);
    assert(!ids.has(stop.id), `${label} 站点 id 重复: ${stop.id}`);
    ids.add(stop.id);
    assert(stop.operator === operator, `${label} 站点 ${stop.id} operator 不一致`);
    assert(stop.mode === OPERATOR_MODE[operator], `${label} 站点 ${stop.id} mode 非法`);
    assert(typeof stop.rawStopId === 'string' && stop.rawStopId.length > 0, `${label} 站点 ${stop.id} rawStopId 非法`);
    assert(isLocalizedText(stop.name), `${label} 站点 ${stop.id} name 非三语`);
    assert(isValidHkCoord(stop.lat, stop.lng), `${label} 站点 ${stop.id} 坐标越界/非有限`);
  }
  return ids;
}

function validateRoutes(routes, operator, stopIds, label) {
  assert(Array.isArray(routes) && routes.length > 0, `${label} 至少需要 1 条路线`);
  const ids = new Set();
  for (const route of routes) {
    assert(route && typeof route === 'object', `${label} 路线记录非对象`);
    assert(typeof route.id === 'string' && route.id.length > 0, `${label} 路线 id 缺失`);
    assert(!ids.has(route.id), `${label} 路线 id 重复: ${route.id}`);
    ids.add(route.id);
    assert(route.operator === operator, `${label} 路线 ${route.id} operator 不一致`);
    assert(route.mode === OPERATOR_MODE[operator], `${label} 路线 ${route.id} mode 非法`);
    assert(typeof route.routeNumber === 'string' && route.routeNumber.trim().length > 0, `${label} 路线 ${route.id} routeNumber 非法`);
    assert(BOUND_VALUES.has(route.bound), `${label} 路线 ${route.id} bound 非法`);
    assert(isLocalizedText(route.origin), `${label} 路线 ${route.id} origin 非三语`);
    assert(isLocalizedText(route.dest), `${label} 路线 ${route.id} dest 非三语`);
    assert(route.dataClass === 'B_STATIC', `${label} 路线 ${route.id} dataClass 非法`);
    assert(Array.isArray(route.stopIds) && route.stopIds.length > 0, `${label} 路线 ${route.id} stopIds 为空`);
    for (const stopId of route.stopIds) {
      assert(stopIds.has(stopId), `${label} 路线 ${route.id} 引用不存在的站点 ${stopId}`);
    }
  }
}

async function readManifestIfExists(dir, label) {
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`[merge] 无法解析 ${label} manifest: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
  validateManifestShape(manifest, label);
  return manifest;
}

async function readShard(dir, operator) {
  const slug = OPERATOR_SLUG[operator];
  const stopsPath = join(dir, `stops-${slug}.json`);
  const routesPath = join(dir, `routes-${slug}.json`);
  if (!existsSync(stopsPath) || !existsSync(routesPath)) return null;
  const stops = JSON.parse(await readFile(stopsPath, 'utf8'));
  const routes = JSON.parse(await readFile(routesPath, 'utf8'));
  return { stops, routes };
}

/**
 * 读取并校验某个来源目录下某运营商的新分片。
 * 来源 manifest 标记 skipped / 无数据时返回 null；声明非 skipped 却缺少文件或计数不符时抛错。
 */
async function loadFreshShard(operator, dir, manifest) {
  const summary = manifest?.operators?.[operator];
  if (!summary || summary.status === 'skipped' || summary.routes <= 0 || summary.stops <= 0) return null;
  const shard = await readShard(dir, operator);
  assert(shard, `${operator} 在 ${dir} 缺少分片文件`);
  assert(Array.isArray(shard.stops) && shard.stops.length === summary.stops, `${operator} 站点数与来源 manifest 不一致`);
  assert(Array.isArray(shard.routes) && shard.routes.length === summary.routes, `${operator} 路线数与来源 manifest 不一致`);
  const stopIds = validateStops(shard.stops, operator, `${dir}/stops`);
  validateRoutes(shard.routes, operator, stopIds, `${dir}/routes`);
  return {
    stops: shard.stops,
    routes: shard.routes,
    status: summary.status,
    note: summary.note,
  };
}

/** 读取仓库上一版可用分片（损坏时返回 null，不中断合并） */
async function loadPreviousShard(operator) {
  if (!baseManifest) return null;
  const summary = baseManifest.operators[operator];
  if (!summary || summary.status === 'skipped' || summary.routes <= 0 || summary.stops <= 0) return null;
  try {
    const shard = await readShard(BASE_DIR, operator);
    if (!shard) return null;
    if (!Array.isArray(shard.stops) || shard.stops.length !== summary.stops) return null;
    if (!Array.isArray(shard.routes) || shard.routes.length !== summary.routes) return null;
    const stopIds = validateStops(shard.stops, operator, `base/stops-${OPERATOR_SLUG[operator]}`);
    validateRoutes(shard.routes, operator, stopIds, `base/routes-${OPERATOR_SLUG[operator]}`);
    return {
      stops: shard.stops,
      routes: shard.routes,
      status: summary.status,
      note: summary.note,
    };
  } catch (error) {
    console.warn(`[merge] WARN 上一版 ${operator} 分片不可用: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

function buildSearchIndex(merged, builtAt) {
  const stops = [];
  const routes = [];
  for (const code of OPERATOR_CODES) {
    const entry = merged[code];
    if (!entry || entry.status === 'skipped') continue;
    for (const stop of entry.stops) {
      stops.push({ id: stop.id, operator: stop.operator, mode: stop.mode, name: stop.name });
    }
    for (const route of entry.routes) {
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

function buildManifest(merged, files, builtAt) {
  const operators = {};
  for (const code of OPERATOR_CODES) {
    const entry = merged[code];
    operators[code] = {
      routes: entry.routes.length,
      stops: entry.stops.length,
      status: entry.status,
      ...(entry.note ? { note: entry.note } : {}),
    };
  }
  return { schemaVersion: 1, builtAt, operators, files };
}

function compareOperatorSummary(a, b) {
  if (!a || !b) return false;
  return a.routes === b.routes && a.stops === b.stops && a.status === b.status && (a.note ?? '') === (b.note ?? '');
}

async function isNoOp(manifest, outputFiles) {
  if (!baseManifest) return false;
  for (const code of OPERATOR_CODES) {
    if (!compareOperatorSummary(baseManifest.operators[code], manifest.operators[code])) return false;
  }
  const oldNames = baseManifest.files.map((file) => file.name).sort();
  const newNames = manifest.files.map((file) => file.name).sort();
  if (JSON.stringify(oldNames) !== JSON.stringify(newNames)) return false;

  // 基础目录现有文件需自洽（存在且字节数与旧 manifest 一致），否则重写修复
  for (const file of baseManifest.files) {
    const filePath = join(BASE_DIR, file.name);
    if (!existsSync(filePath)) return false;
    const text = await readFile(filePath, 'utf8');
    if (Buffer.byteLength(text, 'utf8') !== file.bytes) return false;
  }
  // 分片内容必须逐字节一致（search-index 的 builtAt 不构成实质变更）
  for (const [name, text] of outputFiles) {
    if (name === 'search-index.json') continue;
    const filePath = join(BASE_DIR, name);
    if (!existsSync(filePath)) return false;
    if ((await readFile(filePath, 'utf8')) !== text) return false;
  }
  return true;
}

async function validateMergedDir(dir, manifest) {
  validateManifestShape(manifest, 'merged manifest');
  const actualFiles = (await readdir(dir)).filter((name) => name !== 'manifest.json').sort();
  assert(
    JSON.stringify(actualFiles) === JSON.stringify(manifest.files.map((file) => file.name).sort()),
    'manifest.files 与目录实际文件不一致',
  );

  const parsedFiles = new Map();
  for (const file of manifest.files) {
    const filePath = join(dir, file.name);
    assert(existsSync(filePath), `缺少文件 ${file.name}`);
    const text = await readFile(filePath, 'utf8');
    assert(!text.includes('\n'), `${file.name} 应为无缩进紧凑 JSON`);
    assert(Buffer.byteLength(text, 'utf8') === file.bytes, `${file.name} 字节数与 manifest 不一致`);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`[merge:validate] ${file.name} 非合法 JSON: ${error instanceof Error ? error.message : error}`, { cause: error });
    }
    parsedFiles.set(file.name, parsed);
  }

  let totalStops = 0;
  let totalRoutes = 0;
  for (const code of OPERATOR_CODES) {
    const summary = manifest.operators[code];
    if (summary.status === 'skipped') {
      assert(summary.routes === 0 && summary.stops === 0, `${code} skipped 但计数非 0`);
      continue;
    }
    assert(summary.routes > 0 && summary.stops > 0, `${code} 非 skipped 但路线或站点为 0`);
    const slug = OPERATOR_SLUG[code];
    const stops = parsedFiles.get(`stops-${slug}.json`);
    const routes = parsedFiles.get(`routes-${slug}.json`);
    assert(Array.isArray(stops) && Array.isArray(routes), `${code} 分片文件缺失`);
    assert(stops.length === summary.stops, `${code} 站点数与 manifest 不一致`);
    assert(routes.length === summary.routes, `${code} 路线数与 manifest 不一致`);
    const stopIds = validateStops(stops, code, `merged/stops-${slug}`);
    validateRoutes(routes, code, stopIds, `merged/routes-${slug}`);
    totalStops += stops.length;
    totalRoutes += routes.length;
  }

  const searchIndex = parsedFiles.get('search-index.json');
  assert(searchIndex && typeof searchIndex === 'object', 'search-index.json 缺失');
  assert(searchIndex.schemaVersion === 1, 'search-index schemaVersion 必须为 1');
  assert(typeof searchIndex.builtAt === 'string' && !Number.isNaN(Date.parse(searchIndex.builtAt)), 'search-index builtAt 非 ISO');
  assert(Array.isArray(searchIndex.stops) && searchIndex.stops.length === totalStops, `search-index 站点数不一致 (${searchIndex.stops?.length} != ${totalStops})`);
  assert(Array.isArray(searchIndex.routes) && searchIndex.routes.length === totalRoutes, `search-index 路线数不一致 (${searchIndex.routes?.length} != ${totalRoutes})`);
  for (const stop of searchIndex.stops) {
    assert(
      JSON.stringify(Object.keys(stop).sort()) === JSON.stringify(['id', 'mode', 'name', 'operator']),
      'search-index stop 字段非法',
    );
    assert(typeof stop.id === 'string' && MODE_VALUES.has(stop.mode) && isLocalizedText(stop.name), 'search-index stop 内容非法');
  }
  for (const route of searchIndex.routes) {
    assert(!('stopIds' in route), 'search-index route 不应包含 stopIds');
    assert(
      typeof route.id === 'string' &&
        typeof route.routeNumber === 'string' &&
        BOUND_VALUES.has(route.bound) &&
        isLocalizedText(route.origin) &&
        isLocalizedText(route.dest) &&
        Number.isInteger(route.stopCount) &&
        route.stopCount > 0,
      'search-index route 内容非法',
    );
  }
}

function logSummary(manifest) {
  console.log('\n=== MERGED MANIFEST ===');
  for (const code of OPERATOR_CODES) {
    const op = manifest.operators[code];
    console.log(
      `${code.padEnd(8)} status=${op.status.padEnd(7)} routes=${String(op.routes).padStart(5)} stops=${String(op.stops).padStart(5)}`,
    );
  }
  console.log(`builtAt=${manifest.builtAt} files=${manifest.files.length}`);
}

const coreManifest = await readManifestIfExists(CORE_DIR, 'core');
if (!coreManifest) {
  throw new Error(`[merge] 缺少核心构建产物 manifest: ${join(CORE_DIR, 'manifest.json')}`);
}
const baseManifest = await readManifestIfExists(BASE_DIR, 'base');
const ctbManifest = await readManifestIfExists(CTB_DIR, 'ctb');
const gmbManifest = await readManifestIfExists(GMB_DIR, 'gmb');

console.log(
  `[merge] core=ok ctb=${ctbManifest ? 'ok' : 'missing'} gmb=${gmbManifest ? 'ok' : 'missing'} base=${baseManifest ? baseManifest.builtAt : 'none'}`,
);

const sourceByOperator = new Map();
for (const code of CORE_OPERATORS) sourceByOperator.set(code, { dir: CORE_DIR, manifest: coreManifest });
if (ctbManifest) sourceByOperator.set('CTB', { dir: CTB_DIR, manifest: ctbManifest });
if (gmbManifest) sourceByOperator.set('GMB', { dir: GMB_DIR, manifest: gmbManifest });

const baseBuiltAt = baseManifest?.builtAt ?? 'unknown';
const merged = {};

for (const code of OPERATOR_CODES) {
  const source = sourceByOperator.get(code);
  const fresh = source ? await loadFreshShard(code, source.dir, source.manifest) : null;
  const previous = await loadPreviousShard(code);
  const previousSummary = baseManifest?.operators?.[code];

  if (fresh && previous && fresh.status !== 'ok') {
    const degraded =
      fresh.routes.length < previous.routes.length || fresh.stops.length < previous.stops.length;
    if (degraded) {
      const reason = `本次仅取得 ${fresh.routes.length} 路线 / ${fresh.stops.length} 站点（少于上一版 ${previous.routes.length} / ${previous.stops.length}）`;
      merged[code] = {
        stops: previous.stops,
        routes: previous.routes,
        status: 'partial',
        note: joinNote(previous.note, `${reason}，沿用上一版可用分片（builtAt ${baseBuiltAt}）`),
      };
      console.log(`[merge] ${code}: 新数据退化 → 沿用上一版 (${previous.routes.length}/${previous.stops.length})`);
      continue;
    }
  }

  if (fresh) {
    merged[code] = {
      stops: fresh.stops,
      routes: fresh.routes,
      status: fresh.status,
      note: fresh.note,
    };
    console.log(`[merge] ${code}: 采用本次构建 (${fresh.routes.length} 路线 / ${fresh.stops.length} 站点, ${fresh.status})`);
    continue;
  }

  if (previous) {
    merged[code] = {
      stops: previous.stops,
      routes: previous.routes,
      status: 'partial',
      note: joinNote(previous.note, `本次未取得有效数据，沿用上一版可用分片（builtAt ${baseBuiltAt}）`),
    };
    console.log(`[merge] ${code}: 本次无新数据 → 沿用上一版 (${previous.routes.length}/${previous.stops.length})`);
    continue;
  }

  if (previousSummary && previousSummary.status === 'skipped') {
    // 保持既有 skipped 摘要（含 note），避免无意义的 manifest 抖动
    merged[code] = {
      stops: [],
      routes: [],
      status: 'skipped',
      note: previousSummary.note,
    };
  } else {
    merged[code] = {
      stops: [],
      routes: [],
      status: 'skipped',
      note: '本次未取得有效数据，等待下一次每日构建补齐',
    };
  }
  console.log(`[merge] ${code}: 无可用数据 → skipped`);
}

/** 兜底归一化旧分片中的简体字段，保证失败回退沿用上一版分片时也不会残留繁体 */
function normalizeLocalizedText(value) {
  if (!value || typeof value !== 'object') return value;
  const tc = typeof value.zhHant === 'string' ? value.zhHant : '';
  const sc = typeof value.zhHans === 'string' ? value.zhHans : '';
  const en = typeof value.en === 'string' ? value.en : '';
  const zhHans = normalizeSimplified(tc, sc, en);
  return zhHans === sc ? value : { ...value, zhHans };
}

for (const code of OPERATOR_CODES) {
  const entry = merged[code];
  if (!entry) continue;
  entry.stops = entry.stops.map((stop) => ({
    ...stop,
    name: normalizeLocalizedText(stop.name),
  }));
  entry.routes = entry.routes.map((route) => ({
    ...route,
    origin: normalizeLocalizedText(route.origin),
    dest: normalizeLocalizedText(route.dest),
  }));
}

const builtAt = new Date().toISOString();
const outputFiles = new Map();
const manifestFiles = [];
const addFile = (name, data) => {
  const text = JSON.stringify(data);
  outputFiles.set(name, text);
  manifestFiles.push({ name, bytes: Buffer.byteLength(text, 'utf8') });
};

for (const code of OPERATOR_CODES) {
  const entry = merged[code];
  if (entry.status === 'skipped') continue;
  const slug = OPERATOR_SLUG[code];
  assert(entry.stops.length > 0 && entry.routes.length > 0, `${code} 非 skipped 但数据为空`);
  addFile(`stops-${slug}.json`, entry.stops);
  addFile(`routes-${slug}.json`, entry.routes);
}
addFile('search-index.json', buildSearchIndex(merged, builtAt));
const manifest = buildManifest(merged, manifestFiles, builtAt);

// 保持 manifest.operators 键顺序稳定（按 OPERATOR_CODES）
assert(
  JSON.stringify(Object.keys(manifest.operators)) === JSON.stringify(OPERATOR_CODES),
  'manifest.operators 顺序异常',
);

if (await isNoOp(manifest, outputFiles)) {
  console.log('\n[merge] 无实质数据变更，保留现有 public/data（不产生提交）。');
  logSummary(baseManifest);
  process.exit(0);
}

// 写入暂存目录 → 校验 → 原子替换
const parentDir = dirname(BASE_DIR);
const stageDir = join(parentDir, `.data-merge-stage-${process.pid}-${Date.now()}`);
await mkdir(stageDir, { recursive: true });
try {
  for (const [name, text] of outputFiles) {
    await writeFile(join(stageDir, name), text, 'utf8');
  }
  await writeFile(join(stageDir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
  await validateMergedDir(stageDir, manifest);

  const backupDir = join(parentDir, `.data-merge-backup-${process.pid}-${Date.now()}`);
  const hadExisting = existsSync(BASE_DIR);
  if (hadExisting) await rename(BASE_DIR, backupDir);
  try {
    await rename(stageDir, BASE_DIR);
  } catch (error) {
    if (hadExisting && existsSync(backupDir)) await rename(backupDir, BASE_DIR);
    throw error;
  }
  if (hadExisting) await rm(backupDir, { recursive: true, force: true });
} catch (error) {
  await rm(stageDir, { recursive: true, force: true });
  throw error;
}

console.log('\n[merge] 已原子替换 public/data');
logSummary(manifest);
