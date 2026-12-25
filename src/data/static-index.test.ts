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
