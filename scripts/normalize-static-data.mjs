#!/usr/bin/env node
/**
 * 一次性静态数据简体规范化修复脚本（可重复执行，幂等）。
 * - 对 public/data 下所有 routes-*.json / stops-*.json 的 zhHans 做归一化：
 *   官方 sc 干净则保留；缺失或仍含繁体则用 zhHant 做确定性繁简转换
 * - 按 manifest.files 顺序重建 search-index.json（保持原有顺序与字段结构）
 * - 同步更新 manifest.json 的 builtAt / 文件字节数 / 说明，并校验 8/8 运营商计数不变
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasTraditionalChars, normalizeSimplified } from './lib/hant-to-hans.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(ROOT, 'public/data');

const OPERATOR_CODES = ['KMB', 'LWB', 'CTB', 'NLB', 'MTR_BUS', 'GMB', 'MTR', 'LRT'];
const SLUG_TO_OPERATOR = {
  kmb: 'KMB',
  lwb: 'LWB',
  ctb: 'CTB',
  nlb: 'NLB',
  'mtr-bus': 'MTR_BUS',
  gmb: 'GMB',
  mtr: 'MTR',
  lrt: 'LRT',
};

function assert(condition, message) {
  if (!condition) throw new Error(`[normalize:validate] ${message}`);
}

function normalizeLocalizedText(value, counter) {
  if (!value || typeof value !== 'object') return value;
  const tc = typeof value.zhHant === 'string' ? value.zhHant : '';
  const sc = typeof value.zhHans === 'string' ? value.zhHans : '';
  const en = typeof value.en === 'string' ? value.en : '';
  const next = normalizeSimplified(tc, sc, en);
  assert(next.trim().length > 0, '简体字段为空');
  assert(!hasTraditionalChars(next), `简体字段仍含繁体: ${next}`);
  if (next !== sc) counter.fixed += 1;
  return next === sc ? value : { ...value, zhHans: next };
}

const beforeManifest = JSON.parse(await readFile(join(DATA_DIR, 'manifest.json'), 'utf8'));
const beforeCounts = Object.fromEntries(
  OPERATOR_CODES.map((code) => [
    code,
    {
      status: beforeManifest.operators[code].status,
      routes: beforeManifest.operators[code].routes,
      stops: beforeManifest.operators[code].stops,
    },
  ]),
);

const counter = { fixed: 0 };
const normalizedFiles = new Map();
const perFileStats = [];

for (const file of beforeManifest.files) {
  const name = file.name;
  const raw = await readFile(join(DATA_DIR, name), 'utf8');
  const parsed = JSON.parse(raw);

  if (name.startsWith('stops-')) {
    const slug = name.slice('stops-'.length, -'.json'.length);
    assert(SLUG_TO_OPERATOR[slug], `未知站点文件 ${name}`);
    const startFixed = counter.fixed;
    const next = parsed.map((stop) => ({
      ...stop,
      name: normalizeLocalizedText(stop.name, counter),
    }));
    normalizedFiles.set(name, next);
    perFileStats.push({ name, records: next.length, fixed: counter.fixed - startFixed });
  } else if (name.startsWith('routes-')) {
    const slug = name.slice('routes-'.length, -'.json'.length);
    assert(SLUG_TO_OPERATOR[slug], `未知路线文件 ${name}`);
    const startFixed = counter.fixed;
    const next = parsed.map((route) => ({
      ...route,
      origin: normalizeLocalizedText(route.origin, counter),
      dest: normalizeLocalizedText(route.dest, counter),
    }));
    normalizedFiles.set(name, next);
    perFileStats.push({ name, records: next.length, fixed: counter.fixed - startFixed });
  }
}

const stops = [];
const routes = [];
for (const file of beforeManifest.files) {
  const name = file.name;
  if (name.startsWith('stops-')) {
    for (const stop of normalizedFiles.get(name)) {
      stops.push({ id: stop.id, operator: stop.operator, mode: stop.mode, name: stop.name });
    }
  } else if (name.startsWith('routes-')) {
    for (const route of normalizedFiles.get(name)) {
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
}

const builtAt = new Date().toISOString();
normalizedFiles.set('search-index.json', { schemaVersion: 1, builtAt, stops, routes });

const nextManifest = {
  schemaVersion: 1,
  builtAt,
  operators: Object.fromEntries(
    OPERATOR_CODES.map((code) => {
      const previous = beforeManifest.operators[code];
      const note =
        typeof previous.note === 'string'
          ? previous.note.replaceAll('zhHans 回退 zhHant', 'zhHans 由构建期确定性繁简转换补全')
          : undefined;
      return [
        code,
        {
          routes: previous.routes,
          stops: previous.stops,
          status: previous.status,
          ...(note ? { note } : {}),
        },
      ];
    }),
  ),
  files: beforeManifest.files.map((file) => ({
    name: file.name,
    bytes: Buffer.byteLength(JSON.stringify(normalizedFiles.get(file.name)), 'utf8'),
  })),
};

for (const code of OPERATOR_CODES) {
  const before = beforeCounts[code];
  const after = nextManifest.operators[code];
  assert(before.status === after.status, `${code} status 变化`);
  assert(before.routes === after.routes, `${code} 路线数变化`);
  assert(before.stops === after.stops, `${code} 站点数变化`);
  assert(after.status === 'ok', `${code} status 非 ok`);
}
assert(stops.length === Object.values(beforeCounts).reduce((sum, item) => sum + item.stops, 0), '站点总数变化');
assert(routes.length === Object.values(beforeCounts).reduce((sum, item) => sum + item.routes, 0), '路线总数变化');

const stageDir = join(dirname(DATA_DIR), `.data-normalize-stage-${process.pid}-${Date.now()}`);
await mkdir(stageDir, { recursive: true });
for (const [name, data] of normalizedFiles) {
  await writeFile(join(stageDir, name), JSON.stringify(data), 'utf8');
}
await writeFile(join(stageDir, 'manifest.json'), JSON.stringify(nextManifest), 'utf8');

const backupDir = join(dirname(DATA_DIR), `.data-normalize-backup-${process.pid}-${Date.now()}`);
const hadExisting = existsSync(DATA_DIR);
if (hadExisting) await rename(DATA_DIR, backupDir);
try {
  await rename(stageDir, DATA_DIR);
} catch (error) {
  if (hadExisting && existsSync(backupDir)) await rename(backupDir, DATA_DIR);
  await rm(stageDir, { recursive: true, force: true });
  throw error;
}
if (hadExisting) await rm(backupDir, { recursive: true, force: true });

console.log(`[normalize] fixed zhHans fields: ${counter.fixed}`);
for (const stat of perFileStats) {
  if (stat.fixed > 0) console.log(`  ${stat.name}: records=${stat.records} fixed=${stat.fixed}`);
}
console.log(`[normalize] stops=${stops.length} routes=${routes.length} operators=8/8 ok`);
console.log(`[normalize] written public/data (builtAt=${builtAt})`);