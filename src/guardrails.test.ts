import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 防跑偏护栏（硬性约束的自动化守卫）。
 * 任何后续步骤若违反红线，本测试应立即失败。
 */
const ROOT = process.cwd();

interface PackageJsonShape {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

const FORBIDDEN_DEPENDENCIES = [
  'leaflet',
  'react-leaflet',
  'maplibre-gl',
  'mapbox-gl',
  'mapbox',
  '@types/google.maps',
  '@types/leaflet',
  '@googlemaps/js-api-loader',
  'express',
  'next',
  'fastify',
  'koa',
  '@supabase/supabase-js',
  'firebase',
  'firebase-admin',
];

describe('防跑偏护栏', () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as PackageJsonShape;
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };

  it('package.json 不含地图 / 导航 / 后端 / 第三方数据库 SDK', () => {
    for (const name of FORBIDDEN_DEPENDENCIES) {
      expect(allDeps[name], `禁止安装依赖 ${name}`).toBeUndefined();
    }
  });

  it('package.json 不安装未授权的重型 UI / 图表库', () => {
    const forbiddenPrefixes = ['@mui/', '@chakra-ui/', '@mantine/', 'antd', 'echarts', 'recharts', 'chart.js', 'bootstrap'];
    for (const keyword of forbiddenPrefixes) {
      const hit = Object.keys(allDeps).filter((name) => name.startsWith(keyword));
      expect(hit, `禁止安装未授权依赖 ${keyword}`).toEqual([]);
    }
  });

  it('package.json 必需字段与脚本齐全', () => {
    expect(pkg.dependencies?.react).toBeDefined();
    expect(pkg.dependencies?.zustand).toBeDefined();
    expect(allDeps.vite).toBeDefined();
    expect(allDeps.tailwindcss).toBeDefined();
    expect(allDeps.vitest).toBeDefined();
    expect(allDeps.eslint).toBeDefined();
    expect(allDeps.typescript).toBeDefined();

    for (const script of ['dev', 'build', 'preview', 'typecheck', 'test', 'lint']) {
      expect(pkg.scripts?.[script], `缺少 npm script: ${script}`).toBeTruthy();
    }
    expect(pkg.scripts?.typecheck).toBe('tsc --noEmit');
    expect(pkg.scripts?.test).toBe('vitest run');
  });

  it('tsconfig.json 开启严格模式全部必需开关', () => {
    const tsconfig = JSON.parse(readFileSync(resolve(ROOT, 'tsconfig.json'), 'utf8')) as {
      compilerOptions?: Record<string, unknown>;
    };
    const options = tsconfig.compilerOptions;
    expect(options?.strict).toBe(true);
    expect(options?.noUnusedLocals).toBe(true);
    expect(options?.noUnusedParameters).toBe(true);
    expect(options?.noFallthroughCasesInSwitch).toBe(true);
    expect(options?.noUncheckedIndexedAccess).toBe(true);
  });

  it('src/pages 下恰好只有 3 个主页面，禁止第 4 个', () => {
    const pageFiles = readdirSync(resolve(ROOT, 'src/pages'))
      .filter((name) => name.endsWith('Page.tsx'))
      .sort();
    expect(pageFiles).toEqual(['FavoritesPage.tsx', 'NearbyPage.tsx', 'SearchPage.tsx']);
  });

  it('三份护栏文档存在', () => {
    for (const doc of [
      'docs/PROJECT_SCOPE.md',
      'docs/DATA_SOURCE_REGISTRY.md',
      'docs/ARCHITECTURE_DECISIONS.md',
    ]) {
      expect(existsSync(resolve(ROOT, doc)), `缺少文档 ${doc}`).toBe(true);
    }
  });
});
