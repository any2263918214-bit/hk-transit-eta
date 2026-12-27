import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LocalizedText, StaticIndexManifest } from '../types/transit';
import { hasTraditionalChars } from '../utils/hantToHans';
import type { SearchIndex } from './loader';
import { searchTransitIndex } from './query';

/**
 * 静态索引产物契约测试（配合 scripts/build-transit-index.mjs）。
 * 保证 public/data/manifest.json 与 TS 类型契约、文件体积、引用完整性一致。
 */
const DATA_DIR = resolve(process.cwd(), 'public/data');

const OPERATOR_CODES = ['KMB', 'LWB', 'CTB', 'NLB', 'MTR_BUS', 'GMB', 'MTR', 'LRT'] as const;
const ALLOWED_STATUS = new Set(['ok', 'partial', 'skipped']);

describe('public/data 静态索引', () => {
  const manifestPath = resolve(DATA_DIR, 'manifest.json');
  const manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as StaticIndexManifest)
    : null;

  it('manifest 存在且符合 StaticIndexManifest 结构', () => {
    expect(manifest, '缺少 public/data/manifest.json，请先运行索引构建脚本').not.toBeNull();
    const value = manifest as StaticIndexManifest;
    expect(value.schemaVersion).toBe(1);
    expect(Number.isNaN(Date.parse(value.builtAt))).toBe(false);
    expect(Array.isArray(value.files)).toBe(true);
    for (const code of OPERATOR_CODES) {
      const summary = value.operators[code];
      expect(summary, `manifest 缺少 ${code}`).toBeDefined();
      expect(ALLOWED_STATUS.has(summary.status)).toBe(true);
      expect(Number.isInteger(summary.routes)).toBe(true);
      expect(Number.isInteger(summary.stops)).toBe(true);
    }
  });

  it('manifest 列出的文件全部存在、字节数一致且为紧凑 JSON', () => {
    const value = manifest as StaticIndexManifest;
    for (const file of value.files) {
      const filePath = resolve(DATA_DIR, file.name);
      expect(existsSync(filePath), `缺少文件 ${file.name}`).toBe(true);
      const text = readFileSync(filePath, 'utf8');
      expect(Buffer.byteLength(text, 'utf8')).toBe(file.bytes);
      expect(text.includes('\n'), `${file.name} 应为无缩进紧凑 JSON`).toBe(false);
      expect(() => JSON.parse(text)).not.toThrow();
    }
  });

  it('已构建运营商的 manifest 计数与文件一致，且无悬空站点引用', () => {
    const value = manifest as StaticIndexManifest;
    for (const code of OPERATOR_CODES) {
      const summary = value.operators[code];
      if (summary.status === 'skipped') continue;
      const slug = code.toLowerCase().replace('_', '-');
      const stopsFile = value.files.find((f) => f.name === `stops-${slug}.json`);
      const routesFile = value.files.find((f) => f.name === `routes-${slug}.json`);
      expect(stopsFile, `${code} 缺少 stops 文件`).toBeDefined();
      expect(routesFile, `${code} 缺少 routes 文件`).toBeDefined();

      const stops = JSON.parse(readFileSync(resolve(DATA_DIR, stopsFile!.name), 'utf8')) as Array<{ id: string }>;
      const routes = JSON.parse(readFileSync(resolve(DATA_DIR, routesFile!.name), 'utf8')) as Array<{
        id: string;
        stopIds: string[];
      }>;
      expect(stops.length).toBe(summary.stops);
      expect(routes.length).toBe(summary.routes);

      const stopIds = new Set(stops.map((stop) => stop.id));
      for (const route of routes) {
        for (const stopId of route.stopIds) {
          expect(stopIds.has(stopId), `${route.id} 引用不存在的站点 ${stopId}`).toBe(true);
        }
      }
    }
  });

  it('MTR 与 LRT（重铁/轻铁）已生成，不再因坐标缺口 skipped', () => {
    const value = manifest as StaticIndexManifest;
    for (const code of ['MTR', 'LRT'] as const) {
      const summary = value.operators[code];
      expect(summary.status, `${code} 应为 ok/partial`).not.toBe('skipped');
      expect(summary.routes).toBeGreaterThan(0);
      expect(summary.stops).toBeGreaterThan(0);
      const slug = code.toLowerCase();
      expect(value.files.some((f) => f.name === `stops-${slug}.json`)).toBe(true);
      expect(value.files.some((f) => f.name === `routes-${slug}.json`)).toBe(true);
    }
  });

  it('search-index 存在且只包含搜索所需字段', () => {
    const value = manifest as StaticIndexManifest;
    const entry = value.files.find((f) => f.name === 'search-index.json');
    expect(entry).toBeDefined();
    const searchIndex = JSON.parse(readFileSync(resolve(DATA_DIR, 'search-index.json'), 'utf8')) as {
      stops: Array<Record<string, unknown>>;
      routes: Array<Record<string, unknown>>;
    };
    expect(Array.isArray(searchIndex.stops)).toBe(true);
    expect(Array.isArray(searchIndex.routes)).toBe(true);
    expect(searchIndex.stops.length).toBeGreaterThan(0);
    expect(searchIndex.routes.length).toBeGreaterThan(0);
    for (const stop of searchIndex.stops) {
      expect(Object.keys(stop).sort()).toEqual(['id', 'mode', 'name', 'operator']);
    }
    for (const route of searchIndex.routes) {
      expect(Object.keys(route)).not.toContain('stopIds');
    }
  });

  it('8/8 运营商均为 ok（或沿用上一版可用分片的 partial），所有路线/站点 sc 字段已补齐且无繁体残留', () => {
    const value = manifest as StaticIndexManifest;
    interface StopRecord {
      id: string;
      name: LocalizedText;
    }
    interface RouteRecord {
      id: string;
      origin: LocalizedText;
      dest: LocalizedText;
    }
    const assertSimplified = (label: string, text: LocalizedText): void => {
      expect(text.zhHans.trim().length, `${label} zhHans 为空`).toBeGreaterThan(0);
      expect(hasTraditionalChars(text.zhHans), `${label} zhHans 残留繁体: ${text.zhHans}`).toBe(false);
    };

    for (const code of OPERATOR_CODES) {
      const summary = value.operators[code];
      // partial 仅表示上游本次抓取不完整、已自动沿用上一版可用分片；仍必须带说明且通过下方全量数据校验
      const isUsableStatus =
        summary.status === 'ok' ||
        (summary.status === 'partial' && (summary.note ?? '').includes('沿用上一版可用分片'));
      expect(isUsableStatus, `${code} 状态应为 ok 或带沿片说明的 partial`).toBe(true);
      const slug = code.toLowerCase().replace('_', '-');
      const stops = JSON.parse(
        readFileSync(resolve(DATA_DIR, `stops-${slug}.json`), 'utf8'),
      ) as StopRecord[];
      const routes = JSON.parse(
        readFileSync(resolve(DATA_DIR, `routes-${slug}.json`), 'utf8'),
      ) as RouteRecord[];
      expect(stops.length).toBe(summary.stops);
      expect(routes.length).toBe(summary.routes);
      for (const stop of stops) assertSimplified(`${code}/${stop.id}`, stop.name);
      for (const route of routes) {
        assertSimplified(`${code}/${route.id} origin`, route.origin);
        assertSimplified(`${code}/${route.id} dest`, route.dest);
      }
    }

    const searchIndex = JSON.parse(
      readFileSync(resolve(DATA_DIR, 'search-index.json'), 'utf8'),
    ) as SearchIndex;
    for (const stop of searchIndex.stops) assertSimplified(`search/${stop.id}`, stop.name);
    for (const route of searchIndex.routes) {
      assertSimplified(`search/${route.id} origin`, route.origin);
      assertSimplified(`search/${route.id} dest`, route.dest);
    }
  });

  it('MTR / KMB / CTB / GMB 代表性路线与站点在 zh-CN 下输出标准简体，zh-HK 仍保留繁体原文', () => {
    const load = <T,>(name: string): T =>
      JSON.parse(readFileSync(resolve(DATA_DIR, name), 'utf8')) as T;
    interface StopRecord {
      id: string;
      name: LocalizedText;
    }
    interface RouteRecord {
      id: string;
      origin: LocalizedText;
      dest: LocalizedText;
    }

    const mtrStops = load<StopRecord[]>('stops-mtr.json');
    expect(mtrStops.find((stop) => stop.id === 'MTR:CEN')?.name).toEqual({
      zhHant: '中環',
      zhHans: '中环',
      en: 'Central',
    });
    expect(mtrStops.find((stop) => stop.id === 'MTR:TSW')?.name).toEqual({
      zhHant: '荃灣',
      zhHans: '荃湾',
      en: 'Tsuen Wan',
    });
    const mtrRoutes = load<RouteRecord[]>('routes-mtr.json');
    const twl = mtrRoutes.find((route) => route.id === 'MTR:TWL:DOWN:DT');
    expect(twl?.origin.zhHant).toBe('荃灣');
    expect(twl?.origin.zhHans).toBe('荃湾');
    expect(twl?.dest.zhHant).toBe('中環');
    expect(twl?.dest.zhHans).toBe('中环');

    const kmb = load<RouteRecord[]>('routes-kmb.json').find((route) => route.id === 'KMB:1:I:1');
    expect(kmb?.origin.zhHans).toBe('尖沙咀码头');
    expect(kmb?.dest.zhHans).toBe('竹园邨');

    const ctb = load<RouteRecord[]>('routes-ctb.json').find((route) => route.id === 'CTB:1:I');
    expect(ctb?.origin.zhHans).toBe('跑马地 (上)');
    expect(ctb?.dest.zhHans).toBe('中环 (港澳码头)');

    const gmb = load<RouteRecord[]>('routes-gmb.json').find(
      (route) => route.id === 'GMB:2000410:O',
    );
    expect(gmb?.origin.zhHans).toBe('数码港');
    expect(gmb?.dest.zhHans).toBe('鲗鱼涌(船坞里)(循环线)');
  });

  it('搜索「中环」与「中環」命中同一批路线与站点，并包含 MTR TWL 与中环站', () => {
    const searchIndex = JSON.parse(
      readFileSync(resolve(DATA_DIR, 'search-index.json'), 'utf8'),
    ) as SearchIndex;
    const simplified = searchTransitIndex(searchIndex, '中环', 'all', 30);
    const traditional = searchTransitIndex(searchIndex, '中環', 'all', 30);
    expect(simplified.routes.map((route) => route.id)).toEqual(
      traditional.routes.map((route) => route.id),
    );
    expect(simplified.stops.map((stop) => stop.id)).toEqual(
      traditional.stops.map((stop) => stop.id),
    );
    expect(simplified.routes.length + simplified.stops.length).toBeGreaterThan(0);

    const mtrOnly = searchTransitIndex(searchIndex, '中环', 'mtr', 30);
    expect(mtrOnly.routes.some((route) => route.id === 'MTR:TWL:DOWN:DT')).toBe(true);
    expect(mtrOnly.stops.some((stop) => stop.id === 'MTR:CEN')).toBe(true);
  });
});


describe('routes-gmb.json 方向元数据不变量（非循环 I/O 首末站不再互换）', () => {
  interface GmbRoute {
    id: string;
    routeNumber: string;
    bound: string;
    origin: LocalizedText;
    dest: LocalizedText;
    stopIds: string[];
  }
  interface GmbStop {
    id: string;
    name: LocalizedText;
  }
  const routes = JSON.parse(
    readFileSync(resolve(DATA_DIR, 'routes-gmb.json'), 'utf8'),
  ) as GmbRoute[];
  const stops = new Map(
    (JSON.parse(readFileSync(resolve(DATA_DIR, 'stops-gmb.json'), 'utf8')) as GmbStop[]).map(
      (stop) => [stop.id, stop.name],
    ),
  );
  const normalize = (value: string | undefined): string =>
    String(value ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\-–—_.·,，、/\\()（）[\]]/g, '');
  const matchesLocale = (
    value: string | undefined,
    stopName: LocalizedText | undefined,
    locale: keyof LocalizedText,
  ): boolean => {
    const left = normalize(value);
    const right = normalize(stopName?.[locale]);
    if (!left || !right) return false;
    return left === right || left.includes(right) || right.includes(left);
  };
  const matchesAnyLocale = (text: LocalizedText, stopName: LocalizedText): boolean =>
    (['zhHant', 'zhHans', 'en'] as const).some((locale) =>
      matchesLocale(text[locale], stopName, locale),
    );
  const isCircular = (route: GmbRoute): boolean => {
    if (route.bound === 'CIRCULAR') return true;
    const locales: Array<keyof LocalizedText> = ['zhHant', 'zhHans', 'en'];
    if (locales.some((locale) => /循環線|循环线|circular/i.test(route.dest[locale] ?? ''))) {
      return true;
    }
    return locales.some(
      (locale) =>
        (route.origin[locale] ?? '').trim().length > 0 &&
        route.origin[locale].trim() === route.dest[locale].trim(),
    );
  };

  it('全量非循环 I/O 变体无「origin≈末站 且 dest≈首站」未修互换，且英/简体方向不与繁体相反', () => {
    const swapped: string[] = [];
    const localeContradictions: string[] = [];
    let checked = 0;
    for (const route of routes) {
      if (route.bound !== 'I' && route.bound !== 'O') continue;
      if (isCircular(route) || route.stopIds.length < 2) continue;
      const first = stops.get(route.stopIds[0] ?? '');
      const last = stops.get(route.stopIds[route.stopIds.length - 1] ?? '');
      if (!first || !last) continue;
      checked += 1;

      const originAtLast = matchesAnyLocale(route.origin, last);
      const destAtFirst = matchesAnyLocale(route.dest, first);
      const originAtFirst = matchesAnyLocale(route.origin, first);
      const destAtLast = matchesAnyLocale(route.dest, last);
      if (originAtLast && destAtFirst && !originAtFirst && !destAtLast) {
        swapped.push(`${route.id}(${route.routeNumber})`);
      }

      // 以繁体方向为锚：若明确 origin=首站、dest=末站，则其余语言不得反向贴合相反端点
      if (matchesLocale(route.origin.zhHant, first, 'zhHant') && matchesLocale(route.dest.zhHant, last, 'zhHant')) {
        for (const locale of ['zhHans', 'en'] as const) {
          const originOpposite =
            matchesLocale(route.origin[locale], last, locale) &&
            !matchesLocale(route.origin[locale], first, locale);
          const destOpposite =
            matchesLocale(route.dest[locale], first, locale) &&
            !matchesLocale(route.dest[locale], last, locale);
          if (originOpposite || destOpposite) {
            localeContradictions.push(`${route.id}(${route.routeNumber}).${locale}`);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(800);
    expect(swapped).toEqual([]);
    expect(localeContradictions).toEqual([]);
  });

  it('83A（GMB:2008587:I）不再是往 安蔭邨(安捷街)，I/O 互为正反且三语正确', () => {
    const outward = routes.find((route) => route.id === 'GMB:2008587:O');
    const inward = routes.find((route) => route.id === 'GMB:2008587:I');
    expect(outward?.origin.zhHant).toBe('荃灣(川龍街)');
    expect(outward?.dest.zhHant).toBe('安蔭邨(安捷街)');
    expect(inward?.origin).toEqual({
      zhHant: '安蔭邨(安捷街)',
      zhHans: '安荫邨(安捷街)',
      en: 'On Yam Estate (On Chit Street)',
    });
    expect(inward?.dest).toEqual({
      zhHant: '荃灣(川龍街)',
      zhHans: '荃湾(川龙街)',
      en: 'Tsuen Wan (Chuen Lung Street)',
    });
  });
});
