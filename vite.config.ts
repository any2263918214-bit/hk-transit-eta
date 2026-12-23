import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * 规范化 Vite 的 base 路径。
 * - 本地开发默认 '/'
 * - GitHub Pages 项目站点为 '/<repo-name>/'
 * - 用户/组织站点仓库（<user>.github.io）为 '/'
 */
export function resolveBasePath(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) {
    return '/';
  }
  // 允许显式传入完整 URL（例如 CDN 场景），原样保留并补齐结尾斜杠
  if (/^https?:\/\//i.test(value)) {
    return value.endsWith('/') ? value : `${value}/`;
  }
  const withLeading = value.startsWith('/') ? value : `/${value}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * 从环境变量推导部署子路径：
 * 1. 显式 VITE_BASE_PATH 优先（CI 或本地调试可覆盖）
 * 2. 否则依据 GitHub Actions 注入的 GITHUB_REPOSITORY 推导项目站点子路径
 * 3. 否则回退 '/'
 */
export function resolveBaseFromEnv(env: Record<string, string | undefined>): string {
  const explicit = env.VITE_BASE_PATH;
  if (explicit && explicit.trim() !== '') {
    return resolveBasePath(explicit);
  }
  const repo = env.GITHUB_REPOSITORY?.trim();
  if (repo) {
    const repoName = repo.split('/').filter(Boolean).pop();
    if (repoName && !repoName.toLowerCase().endsWith('.github.io')) {
      return resolveBasePath(repoName);
    }
  }
  return '/';
}

export default defineConfig(() => ({
  base: resolveBaseFromEnv(process.env),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    passWithNoTests: false,
  },
}));
