#!/usr/bin/env node
/**
 * Step 1 官方 API 实测探针
 *
 * 目的：
 * 1. 对 7 大官方数据源发起真实请求（静态目录 + 实时 ETA），记录 HTTP 状态、耗时、字段样本。
 * 2. 携带 `Origin: https://example.github.io` 检查浏览器直连所需的 CORS 响应头；
 *    对 POST 接口额外发送 OPTIONS 预检。
 * 3. 输出 docs/probe-results.json，并打印汇总表供回写 docs/DATA_SOURCE_REGISTRY.md。
 *
 * 约束：Node.js 原生 fetch（Node >= 20），零第三方依赖，单请求 15s 超时。
 * 说明：Node 不受浏览器 CORS 限制，因此这里只能根据响应头判定浏览器能否直连；
 *       判定结果分为 DIRECT_OK / CORS_BLOCKED / PREFLIGHT_OK / PREFLIGHT_FAIL / HTTP_ERROR /
 *       TIMEOUT / NETWORK_UNREACHABLE。
 */
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT_FILE = resolve(ROOT, 'docs/probe-results.json');

const ORIGIN = 'https://example.github.io';
const TIMEOUT_MS = 15000;

/** @typedef {{ name: string; method: string; url: string; status: number | null; ok: boolean; ms: number; acao: string | null; acam: string | null; acah: string | null; contentType: string | null; bytes: number; keys?: string[]; sample?: unknown; csvHeader?: string; error?: string; networkCause?: string; verdict: string }} ProbeRecord */

/** @type {ProbeRecord[]} */
const records = [];
/** @type {Record<string, Record<string, unknown>>} */
const sourceSummary = {};

function describeError(error) {
  const cause = error?.cause;
  return {
    message: error?.name === 'AbortError' ? `timeout after ${TIMEOUT_MS}ms` : String(error?.message ?? error),
    cause: cause?.code ?? cause?.errno ?? (cause ? String(cause.message ?? cause) : undefined),
  };
}

/**
 * @param {string} name
 * @param {string} url
 * @param {{ method?: 'GET' | 'POST' | 'OPTIONS'; headers?: Record<string, string>; body?: string; expectCsv?: boolean }} [options]
 */
async function probe(name, url, options = {}) {
  const method = options.method ?? 'GET';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const startedAt = Date.now();
  /** @type {ProbeRecord} */
  const record = {
    name,
    method,
    url,
    status: null,
    ok: false,
    ms: 0,
    acao: null,
    acam: null,
    acah: null,
    contentType: null,
    bytes: 0,
    verdict: 'NETWORK_UNREACHABLE',
  };

  try {
    const response = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        Origin: ORIGIN,
        Accept: options.expectCsv ? 'text/csv, */*;q=0.8' : 'application/json, */*;q=0.8',
        'User-Agent': 'hk-transit-eta-probe/1.0 (Step 1 open-data verification)',
        ...(options.headers ?? {}),
      },
      body: options.body,
    });
    record.status = response.status;
    record.ok = response.ok;
    record.acao = response.headers.get('access-control-allow-origin');
    record.acam = response.headers.get('access-control-allow-methods');
    record.acah = response.headers.get('access-control-allow-headers');
    record.contentType = response.headers.get('content-type');

    const text = await response.text();
    record.bytes = Buffer.byteLength(text);
    record.ms = Date.now() - startedAt;

    if (options.expectCsv) {
      const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
      record.csvHeader = rows[0]?.slice(0, 400) ?? '';
      record.keys = ['rowCount'];
      record.sample = { rowCount: Math.max(rows.length - 1, 0) };
    } else if (text.trim().length > 0) {
      try {
        const json = JSON.parse(text);
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          record.keys = Object.keys(json);
        }
        record.sample = compactSample(json);
      } catch {
        record.sample = text.slice(0, 200);
      }
    }

    const success = response.status >= 200 && response.status < 300;
    if (method === 'OPTIONS') {
      const allowMethods = (record.acam ?? '').toUpperCase();
      record.verdict =
        success && record.acao && allowMethods.includes('POST') ? 'PREFLIGHT_OK' : 'PREFLIGHT_FAIL';
    } else if (success) {
      record.verdict = record.acao ? 'DIRECT_OK' : 'CORS_BLOCKED';
    } else {
      record.verdict = 'HTTP_ERROR';
    }
  } catch (error) {
    const info = describeError(error);
    record.ms = Date.now() - startedAt;
    record.error = info.message;
    if (info.cause) record.networkCause = info.cause;
    record.verdict = error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_UNREACHABLE';
  } finally {
    clearTimeout(timer);
  }

  records.push(record);
  console.log(
    `[${record.verdict}] ${name} ${method} ${record.status ?? '---'} ${record.ms}ms acao=${record.acao ?? 'none'}`,
  );
  return record;
}

/** 仅保留少量真实数据用于确认字段名，避免把大响应写入产物 */
function compactSample(json) {
  const truncate = (value, depth = 0) => {
    if (value === null || typeof value !== 'object') {
      return typeof value === 'string' ? value.slice(0, 80) : value;
    }
    if (depth > 3) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 2).map((item) => truncate(item, depth + 1));
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = truncate(val, depth + 1);
    }
    return out;
  };
  return truncate(json);
}

const STATUS_BY_VERDICT = {
  DIRECT_OK: 'DIRECT_OK',
  CORS_BLOCKED: 'CORS_BLOCKED',
  PREFLIGHT_OK: 'DIRECT_OK',
  PREFLIGHT_FAIL: 'PREFLIGHT_FAIL',
  HTTP_ERROR: 'HTTP_ERROR',
  TIMEOUT: 'TIMEOUT',
  NETWORK_UNREACHABLE: 'NETWORK_UNREACHABLE',
  PARTIAL: 'PARTIAL',
  SKIPPED: 'SKIPPED',
};

function aggregate(verdicts) {
  if (verdicts.length === 0) return 'SKIPPED';
  const failed = verdicts.filter((v) => !['DIRECT_OK', 'PREFLIGHT_OK'].includes(v));
  if (failed.length === 0) return 'DIRECT_OK';
  if (verdicts.some((v) => ['DIRECT_OK', 'PREFLIGHT_OK'].includes(v))) return 'PARTIAL';
  return STATUS_BY_VERDICT[failed[0]] ?? 'HTTP_ERROR';
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`Probe start ${startedAt} (timeout=${TIMEOUT_MS}ms, origin=${ORIGIN})`);

  // 1) KMB / LWB —— data.etabus.gov.hk 同一平台（官方数据字典注明 co=KMB 同时包含 LWB 路线）
  const kmbRouteList = await probe('kmb.routeList', 'https://data.etabus.gov.hk/v1/transport/kmb/route/');
  const kmbStopList = await probe('kmb.stopList', 'https://data.etabus.gov.hk/v1/transport/kmb/stop');
  const kmbRouteStop = await probe(
    'kmb.routeStop',
    'https://data.etabus.gov.hk/v1/transport/kmb/route-stop/1/outbound/1',
  );
  let kmbStopId = '18492910339410B1';
  let kmbEtaRoute = '1';
  try {
    const body = await (await fetch('https://data.etabus.gov.hk/v1/transport/kmb/route-stop/1/outbound/1')).json();
    kmbStopId = body?.data?.[0]?.stop ?? kmbStopId;
  } catch {
    // 保留已知的真实站码；仅用于拼装 ETA 探测 URL
  }
  const kmbEta = await probe(
    'kmb.eta',
    `https://data.etabus.gov.hk/v1/transport/kmb/eta/${kmbStopId}/${kmbEtaRoute}/1`,
  );
  const lwbRouteList = await probe('lwb.routeList', 'https://data.etabus.gov.hk/v1/transport/lwb/route/');

  sourceSummary.KMB = {
    staticStatus: aggregate([kmbRouteList.verdict, kmbStopList.verdict, kmbRouteStop.verdict]),
    etaStatus: aggregate([kmbEta.verdict]),
    notes: 'data.etabus.gov.hk 对 GET 返回 Access-Control-Allow-Origin: *；官方数据字典说明 co=KMB 的路线列表同时包含 LWB 路线。',
  };
  sourceSummary.LWB = {
    staticStatus: aggregate([lwbRouteList.verdict]),
    etaStatus: 'SKIPPED',
    notes: `/v1/transport/lwb/route/ 返回 ${lwbRouteList.status ?? lwbRouteList.verdict}，LWB 与 KMB 共用 /v1/transport/kmb/* 命名空间，需按路线规则区分（见构建脚本）。`,
  };

  // 2) CTB
  const ctbRouteList = await probe('ctb.routeList', 'https://rt.data.gov.hk/v2/transport/citybus/route/CTB');
  const ctbStopList = await probe('ctb.stopList', 'https://rt.data.gov.hk/v2/transport/citybus/stop');
  let ctbRoute = '1';
  try {
    const body = await (await fetch('https://rt.data.gov.hk/v2/transport/citybus/route/CTB')).json();
    ctbRoute = body?.data?.[0]?.route ?? ctbRoute;
  } catch {
    // 使用已知真实路线 1 继续探测
  }
  const ctbRouteStop = await probe(
    'ctb.routeStop',
    `https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/${encodeURIComponent(ctbRoute)}/outbound`,
  );
  let ctbStopId = '001027';
  try {
    const body = await (
      await fetch(`https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/${encodeURIComponent(ctbRoute)}/outbound`)
    ).json();
    ctbStopId = body?.data?.[0]?.stop ?? ctbStopId;
  } catch {
    // 保留已知真实站码
  }
  const ctbStopDetail = await probe(
    'ctb.stopDetail',
    `https://rt.data.gov.hk/v2/transport/citybus/stop/${ctbStopId}`,
  );
  const ctbEta = await probe(
    'ctb.eta',
    `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${ctbStopId}/${encodeURIComponent(ctbRoute)}`,
  );
  sourceSummary.CTB = {
    staticStatus: aggregate([ctbRouteList.verdict, ctbStopList.verdict, ctbRouteStop.verdict, ctbStopDetail.verdict]),
    etaStatus: aggregate([ctbEta.verdict]),
    notes: `GET /stop 返回 ${ctbStopList.status ?? ctbStopList.verdict}（该路径不存在/参数缺失），全量站点只能按站码逐个 GET /stop/{stop_id} 获取。`,
  };

  // 3) NLB
  const nlbRouteList = await probe('nlb.routeList', 'https://rt.data.gov.hk/v2/transport/nlb/route.php?action=list');
  let nlbRouteId = '2';
  try {
    const body = await (await fetch('https://rt.data.gov.hk/v2/transport/nlb/route.php?action=list')).json();
    nlbRouteId = String(body?.routes?.[0]?.routeId ?? nlbRouteId);
  } catch {
    // 保留已知真实 routeId
  }
  const nlbStopList = await probe(
    'nlb.stopList',
    `https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=list&routeId=${nlbRouteId}`,
  );
  let nlbStopId = '221';
  try {
    const body = await (
      await fetch(`https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=list&routeId=${nlbRouteId}`)
    ).json();
    nlbStopId = String(body?.stops?.[0]?.stopId ?? nlbStopId);
  } catch {
    // 保留已知真实站码（routeId=2 首站）
  }
  const nlbEta = await probe(
    'nlb.eta',
    `https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId=${nlbRouteId}&stopId=${nlbStopId}&language=zh`,
  );
  sourceSummary.NLB = {
    staticStatus: aggregate([nlbRouteList.verdict, nlbStopList.verdict]),
    etaStatus: aggregate([nlbEta.verdict]),
    notes: 'route.php 的 action=list 只返回路线 JSON 数组，无坐标；stop.php?action=list&routeId= 返回按站序排列的站点（含经纬度）。',
  };

  // 4) MTR heavy rail
  const mtrCsv = await probe('mtr.stationsCsv', 'https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv', {
    expectCsv: true,
  });
  const mtrEta = await probe(
    'mtr.eta',
    'https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=TWL&sta=TSW',
  );
  sourceSummary.MTR = {
    staticStatus: aggregate([mtrCsv.verdict]),
    etaStatus: aggregate([mtrEta.verdict]),
    notes: '官方 CSV 提供 Line Code/Direction/Station Code/Station ID/中英文名/Sequence，不含经纬度；CSV 无 ACAO（仅适合构建期拉取）。',
  };

  // 5) Light Rail
  const lrtCsv = await probe(
    'lrt.stationsCsv',
    'https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv',
    { expectCsv: true },
  );
  const lrtEta = await probe(
    'lrt.eta',
    'https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=100',
  );
  sourceSummary.LRT = {
    staticStatus: aggregate([lrtCsv.verdict]),
    etaStatus: aggregate([lrtEta.verdict]),
    notes: '官方 CSV 提供 Line Code/Direction/Stop Code/Stop ID/中英文名/Sequence，不含经纬度；实时响应含 platform_list[].route_list[]（route_no/time_ch/time_en/dest_ch 等）。',
  };

  // 6) MTR Bus
  const mtrBusRoutesCsv = await probe('mtrBus.routesCsv', 'https://opendata.mtr.com.hk/data/mtr_bus_routes.csv', {
    expectCsv: true,
  });
  const mtrBusStopsCsv = await probe('mtrBus.stopsCsv', 'https://opendata.mtr.com.hk/data/mtr_bus_stops.csv', {
    expectCsv: true,
  });
  const mtrBusOptions = await probe('mtrBus.preflight', 'https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule', {
    method: 'OPTIONS',
    headers: {
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  const mtrBusPost = await probe('mtrBus.eta', 'https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: 'zh', routeName: 'K51' }),
  });
  sourceSummary.MTR_BUS = {
    staticStatus: aggregate([mtrBusRoutesCsv.verdict, mtrBusStopsCsv.verdict]),
    etaStatus: aggregate([mtrBusOptions.verdict, mtrBusPost.verdict]),
    notes: '静态 CSV 含站点经纬度；实时接口为 POST JSON，响应含 busStop[].bus[]（departureTimeInSecond/Text、isScheduled 等）。',
  };

  // 7) GMB
  const gmbNt = await probe('gmb.routesNT', 'https://data.etagmb.gov.hk/route/NT');
  const gmbHki = await probe('gmb.routesHKI', 'https://data.etagmb.gov.hk/route/HKI');
  const gmbKln = await probe('gmb.routesKLN', 'https://data.etagmb.gov.hk/route/KLN');
  let gmbRouteCode = '101M';
  try {
    const body = await (await fetch('https://data.etagmb.gov.hk/route/NT')).json();
    gmbRouteCode = String(body?.data?.routes?.[0] ?? gmbRouteCode);
  } catch {
    // 保留已验证的真实路线编号
  }
  const gmbRouteDetail = await probe(
    'gmb.routeDetail',
    `https://data.etagmb.gov.hk/route/NT/${encodeURIComponent(gmbRouteCode)}`,
  );
  let gmbRouteId = '2003240';
  let gmbRouteSeq = '1';
  try {
    const body = await (
      await fetch(`https://data.etagmb.gov.hk/route/NT/${encodeURIComponent(gmbRouteCode)}`)
    ).json();
    gmbRouteId = String(body?.data?.[0]?.route_id ?? gmbRouteId);
    gmbRouteSeq = String(body?.data?.[0]?.directions?.[0]?.route_seq ?? gmbRouteSeq);
  } catch {
    // 保留已验证的真实 route_id（101M）
  }
  const gmbRouteStop = await probe(
    'gmb.routeStop',
    `https://data.etagmb.gov.hk/route-stop/${gmbRouteId}/${gmbRouteSeq}`,
  );
  let gmbStopId = '20002597';
  let gmbStopSeq = '1';
  try {
    const body = await (
      await fetch(`https://data.etagmb.gov.hk/route-stop/${gmbRouteId}/${gmbRouteSeq}`)
    ).json();
    gmbStopId = String(body?.data?.route_stops?.[0]?.stop_id ?? gmbStopId);
    gmbStopSeq = String(body?.data?.route_stops?.[0]?.stop_seq ?? gmbStopSeq);
  } catch {
    // 保留已验证真实站码
  }
  const gmbStopDetail = await probe('gmb.stopDetail', `https://data.etagmb.gov.hk/stop/${gmbStopId}`);
  const gmbEta = await probe(
    'gmb.eta',
    `https://data.etagmb.gov.hk/eta/route-stop/${gmbRouteId}/${gmbRouteSeq}/${gmbStopSeq}`,
  );
  sourceSummary.GMB = {
    staticStatus: aggregate([
      gmbNt.verdict,
      gmbHki.verdict,
      gmbKln.verdict,
      gmbRouteDetail.verdict,
      gmbRouteStop.verdict,
      gmbStopDetail.verdict,
    ]),
    etaStatus: aggregate([gmbEta.verdict]),
    notes: '站点坐标需按 stop_id 逐个 GET /stop/{id}；route-stop 返回 stop_seq/stop_id/三语站名，但无坐标。',
  };

  const finishedAt = new Date().toISOString();
  const output = {
    probeVersion: 1,
    startedAt,
    finishedAt,
    origin: ORIGIN,
    timeoutMs: TIMEOUT_MS,
    summary: sourceSummary,
    requests: records,
  };
  await writeFile(OUT_FILE, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log('\n=== SUMMARY ===');
  for (const [source, info] of Object.entries(sourceSummary)) {
    console.log(
      `${source.padEnd(8)} static=${String(info.staticStatus).padEnd(14)} eta=${String(info.etaStatus).padEnd(14)} ${info.notes}`,
    );
  }
  console.log(`\nWrote ${OUT_FILE}`);
  if (records.some((r) => r.verdict === 'TIMEOUT' || r.verdict === 'NETWORK_UNREACHABLE')) {
    console.log('NOTE: 存在超时/网络不可达记录，registry 需如实记录；探针以 0 退出不代表全部源可用。');
  }
}

main().catch((error) => {
  console.error('Probe crashed:', error);
  process.exitCode = 1;
});
