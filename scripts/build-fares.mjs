#!/usr/bin/env node
/**
 * 官方成人全程票价静态产物构建脚本（零依赖，Node 20+ 原生 fetch）。
 *
 * 数据源：
 * - https://static.data.gov.hk/td/routes-fares-xml/ROUTE_BUS.xml
 * - https://static.data.gov.hk/td/routes-fares-xml/ROUTE_GMB.xml
 * - https://static.data.gov.hk/td/routes-fares-xml/DATA_LAST_UPDATED_DATE.csv
 *
 * 输出：
 * - public/data/fares.json（紧凑无缩进）
 *
 * 口径：
 * - 仅 KMB / LWB / CTB / NLB / MTR_BUS / GMB；排除 MTR / LRT。
 * - 仅官方 ROUTE.FULL_FARE（成人全程票价），不使用分段收费、转乘优惠或优惠价。
 * - 匹配不到或同键出现多个不同 FULL_FARE 时分别记为 unmatched / ambiguous，
 *   只把唯一匹配写入 data，绝不猜值、取均值或填假数字。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(ROOT, 'public/data');
const OUTPUT_FILE = resolve(DATA_DIR, 'fares.json');

const USER_AGENT =
  'hk-transit-eta-fare-builder/1.0 (+https://github.com/any2263918214-bit/hk-transit-eta)';
const ROUTE_BUS_XML = 'https://static.data.gov.hk/td/routes-fares-xml/ROUTE_BUS.xml';
const ROUTE_GMB_XML = 'https://static.data.gov.hk/td/routes-fares-xml/ROUTE_GMB.xml';
const UPDATED_DATE_CSV =
  'https://static.data.gov.hk/td/routes-fares-xml/DATA_LAST_UPDATED_DATE.csv';

const OPERATORS = [
  { code: 'KMB', slug: 'kmb' },
  { code: 'LWB', slug: 'lwb' },
  { code: 'CTB', slug: 'ctb' },
  { code: 'NLB', slug: 'nlb' },
  { code: 'MTR_BUS', slug: 'mtr-bus' },
  { code: 'GMB', slug: 'gmb' },
];

/** TD COMPANY_CODE -> 仓库运营商；排除 XB / DB / PI。 */
const TD_COMPANY_MAP = {
  KMB: ['KMB'],
  LWB: ['LWB'],
  CTB: ['CTB'],
  NLB: ['NLB'],
  LRTFeeder: ['MTR_BUS'],
  GMB: ['GMB'],
  'KMB+CTB': ['KMB', 'CTB'],
  'LWB+CTB': ['LWB', 'CTB'],
};

const SOURCE_LABEL =
  'data.gov.hk hk-td-tis_14-routes-fares-xml: ROUTE_BUS.xml + ROUTE_GMB.xml';

function decodeXml(value) {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (match, entity) => {
      const lower = entity.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
      if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
      return match;
    },
  );
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }
  return response.text();
}

function parseXmlRows(xml) {
  const rows = [];
  const rowPattern = /<ROUTE>([\s\S]*?)<\/ROUTE>/g;
  let rowMatch;
  while ((rowMatch = rowPattern.exec(xml)) !== null) {
    const body = rowMatch[1] ?? '';
    const row = {};
    const fieldPattern = /<([A-Z][A-Z0-9_]*)>([\s\S]*?)<\/\1>/g;
    let fieldMatch;
    while ((fieldMatch = fieldPattern.exec(body)) !== null) {
      const key = fieldMatch[1];
      const raw = fieldMatch[2] ?? '';
      if (key) row[key] = decodeXml(raw).trim();
    }
    rows.push(row);
  }
  return rows;
}

function normalizeRouteNumber(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/\s+/g, '');
}

function normalizeStopName(value) {
  const withoutBreaks = String(value ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/&lt;br\s*\/?&gt;/gi, ' ');
  return withoutBreaks
    .normalize('NFKC')
    .toLowerCase()
    .replace(
      /[\s\-–—_.·,，、/\\()（）[\]【】<>《》「」『』:：;；!?！？'"“”‘’&+＆・•]/g,
      '',
    );
}

function parseFare(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const fare = Number(value);
  return Number.isFinite(fare) && fare >= 0 ? fare : null;
}

function exactMatch(left, right) {
  for (const a of left) {
    if (!a) continue;
    for (const b of right) {
      if (a === b) return true;
    }
  }
  return false;
}

function containmentMatch(left, right) {
  for (const a of left) {
    if (a.length < 2) continue;
    for (const b of right) {
      if (b.length >= 2 && (a.includes(b) || b.includes(a))) return true;
    }
  }
  return false;
}

function endpointsMatch(route, tdRow, matcher) {
  const origin = [route.origin?.zhHant, route.origin?.zhHans, route.origin?.en].map(normalizeStopName);
  const dest = [route.dest?.zhHant, route.dest?.zhHans, route.dest?.en].map(normalizeStopName);
  const start = tdRow.start;
  const end = tdRow.end;
  return (
    (matcher(origin, start) && matcher(dest, end)) ||
    (matcher(origin, end) && matcher(dest, start))
  );
}

function extractAsOf(csv) {
  const match = String(csv ?? '').match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (!match?.[1]) throw new Error('DATA_LAST_UPDATED_DATE.csv 中未找到 YYYY-MM-DD 日期');
  return match[1];
}

function assert(condition, message) {
  if (!condition) throw new Error(`[build-fares] ${message}`);
}

const [busXml, gmbXml, updatedCsv] = await Promise.all([
  fetchText(ROUTE_BUS_XML),
  fetchText(ROUTE_GMB_XML),
  fetchText(UPDATED_DATE_CSV),
]);

const asOf = extractAsOf(updatedCsv);
const tdRows = [];
for (const raw of [...parseXmlRows(busXml), ...parseXmlRows(gmbXml)]) {
  const companyCode = raw.COMPANY_CODE ?? '';
  const operators = TD_COMPANY_MAP[companyCode];
  if (!operators) continue;
  const fullFare = parseFare(raw.FULL_FARE);
  assert(fullFare !== null, `TD ROUTE_ID ${raw.ROUTE_ID ?? '?'} 的 FULL_FARE 非有效数字: ${raw.FULL_FARE}`);
  const row = {
    operatorCodes: operators,
    routeId: raw.ROUTE_ID ?? '',
    routeNumber: normalizeRouteNumber(raw.ROUTE_NAMEC || raw.ROUTE_NAMES || raw.ROUTE_NAMEE),
    fullFare,
    start: [
      normalizeStopName(raw.LOC_START_NAMEC),
      normalizeStopName(raw.LOC_START_NAMES),
      normalizeStopName(raw.LOC_START_NAMEE),
    ],
    end: [
      normalizeStopName(raw.LOC_END_NAMEC),
      normalizeStopName(raw.LOC_END_NAMES),
      normalizeStopName(raw.LOC_END_NAMEE),
    ],
  };
  for (const operatorCode of operators) tdRows.push({ ...row, operatorCode });
}

const tdIndex = new Map();
for (const row of tdRows) {
  const key = `${row.operatorCode}\u0000${row.routeNumber}`;
  const list = tdIndex.get(key);
  if (list) list.push(row);
  else tdIndex.set(key, [row]);
}

const stats = Object.fromEntries(
  OPERATORS.map(({ code }) => [
    code,
    { total: 0, matched: 0, level1: 0, level2: 0, ambiguous: 0, unmatched: 0 },
  ]),
);
const fareData = {};

for (const { code, slug } of OPERATORS) {
  const rawRoutes = await readFile(join(DATA_DIR, `routes-${slug}.json`), 'utf8');
  const routes = JSON.parse(rawRoutes);
  assert(Array.isArray(routes), `routes-${slug}.json 格式异常`);

  for (const route of routes) {
    assert(route.operator === code, `routes-${slug}.json 含非 ${code} 路线 ${route.id}`);
    const entry = stats[code];
    entry.total += 1;

    const candidates = tdIndex.get(`${code}\u0000${normalizeRouteNumber(route.routeNumber)}`) ?? [];
    if (candidates.length === 0) {
      entry.unmatched += 1;
      continue;
    }

    // Level 1：operator + normalized routeNumber + serviceType == TD ROUTE_ID（仅 GMB 天然适用）。
    const level1Candidates = candidates.filter((candidate) => route.serviceType === candidate.routeId);
    let matchedRows = level1Candidates;
    let usedLevel = 1;

    // Level 2：路线号候选内，起终点三语归一化后做精确或保守包含校验（允许正反方向）。
    if (matchedRows.length === 0) {
      matchedRows = candidates.filter(
        (candidate) =>
          endpointsMatch(route, candidate, exactMatch) ||
          endpointsMatch(route, candidate, containmentMatch),
      );
      usedLevel = 2;
    }

    if (matchedRows.length === 0) {
      entry.unmatched += 1;
      continue;
    }

    const fares = [...new Set(matchedRows.map((candidate) => candidate.fullFare))];
    if (fares.length !== 1) {
      entry.ambiguous += 1;
      continue;
    }

    const fare = fares[0];
    if (typeof fare !== 'number' || !Number.isFinite(fare) || fare < 0) {
      entry.unmatched += 1;
      continue;
    }
    fareData[route.id] = fare;
    entry.matched += 1;
    if (usedLevel === 1) entry.level1 += 1;
    else entry.level2 += 1;
  }
}

const meta = {
  asOf,
  source: SOURCE_LABEL,
  currency: 'HKD',
  fareType: 'FULL_FARE',
  schemaVersion: 1,
};
const payload = { meta, data: fareData };
const serialized = JSON.stringify(payload);

// 产物自校验：排除 MTR/LRT、保留免费 0、数量与匹配统计一致、元数据完整。
assert(meta.asOf === asOf, 'meta.asOf 不一致');
assert(Object.keys(fareData).length > 0, '没有任何唯一匹配票价');
const totalMatched = Object.values(stats).reduce((sum, item) => sum + item.matched, 0);
assert(Object.keys(fareData).length === totalMatched, '写入条数与匹配统计不一致');
for (const [routeId, fare] of Object.entries(fareData)) {
  assert(
    !routeId.startsWith('MTR:') && !routeId.startsWith('LRT:'),
    `产物包含排除运营商路线: ${routeId}`,
  );
  assert(
    typeof fare === 'number' && Number.isFinite(fare) && fare >= 0,
    `非法票价 ${routeId}: ${String(fare)}`,
  );
}
assert(fareData['GMB:2006612:O'] === 0, 'GMB:2006612:O 的官方免费票价 0 未被保留');

await mkdir(DATA_DIR, { recursive: true });
const tmpFile = `${OUTPUT_FILE}.tmp-${process.pid}`;
await writeFile(tmpFile, serialized, 'utf8');
await rename(tmpFile, OUTPUT_FILE);

const bytes = Buffer.byteLength(serialized, 'utf8');
const gzipBytes = gzipSync(Buffer.from(serialized, 'utf8'), { level: 9 }).length;
const sha256 = createHash('sha256').update(serialized).digest('hex');

console.log('官方成人全程票价构建完成');
console.log(`数据源: ${SOURCE_LABEL}`);
console.log(`官方数据截止日: ${asOf}`);
console.log('');
console.log('运营商  仓库路线  唯一匹配  覆盖率    L1     L2    歧义  未匹配');
for (const { code } of OPERATORS) {
  const item = stats[code];
  const coverage = ((item.matched / item.total) * 100).toFixed(2);
  console.log(
    `${code.padEnd(8)}${String(item.total).padStart(8)}${String(item.matched).padStart(10)}${`${coverage}%`.padStart(9)}${String(item.level1).padStart(7)}${String(item.level2).padStart(7)}${String(item.ambiguous).padStart(6)}${String(item.unmatched).padStart(8)}`,
  );
}
const totals = Object.values(stats).reduce(
  (acc, item) => ({
    total: acc.total + item.total,
    matched: acc.matched + item.matched,
    level1: acc.level1 + item.level1,
    level2: acc.level2 + item.level2,
    ambiguous: acc.ambiguous + item.ambiguous,
    unmatched: acc.unmatched + item.unmatched,
  }),
  { total: 0, matched: 0, level1: 0, level2: 0, ambiguous: 0, unmatched: 0 },
);
const totalCoverage = ((totals.matched / totals.total) * 100).toFixed(2);
console.log(
  `${'TOTAL'.padEnd(8)}${String(totals.total).padStart(8)}${String(totals.matched).padStart(10)}${`${totalCoverage}%`.padStart(9)}${String(totals.level1).padStart(7)}${String(totals.level2).padStart(7)}${String(totals.ambiguous).padStart(6)}${String(totals.unmatched).padStart(8)}`,
);
console.log('');
console.log(`输出: ${OUTPUT_FILE}`);
console.log(`条数: ${Object.keys(fareData).length} | 原始: ${bytes} B | gzip: ${gzipBytes} B | sha256: ${sha256}`);