import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StaticIndexManifest } from '../types/transit';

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
});
