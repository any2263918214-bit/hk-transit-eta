import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

/**
 * ESLint 配置（flat config）。
 * 硬性护栏：
 * - 禁止 any
 * - 禁止引入地图 / 路线规划 / 后端框架 / 第三方实时 SDK（见 docs/PROJECT_SCOPE.md）
 */
export default tseslint.config(
  {
    ignores: ['dist', 'node_modules', 'coverage', 'public/data'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'leaflet', message: '红线：禁止地图库，见 docs/PROJECT_SCOPE.md' },
            { name: 'maplibre-gl', message: '红线：禁止地图库，见 docs/PROJECT_SCOPE.md' },
            { name: 'mapbox-gl', message: '红线：禁止地图库，见 docs/PROJECT_SCOPE.md' },
            { name: '@types/google.maps', message: '红线：禁止地图/导航 SDK，见 docs/PROJECT_SCOPE.md' },
            { name: 'express', message: '红线：纯静态零后端，见 docs/PROJECT_SCOPE.md' },
            { name: 'next', message: '红线：纯静态零后端，见 docs/PROJECT_SCOPE.md' },
            { name: '@supabase/supabase-js', message: '红线：零后端/零第三方数据库 SDK，见 docs/PROJECT_SCOPE.md' },
            { name: 'firebase', message: '红线：零后端/零第三方数据库 SDK，见 docs/PROJECT_SCOPE.md' },
          ],
          patterns: [
            { group: ['leaflet/*', 'maplibre-gl/*', 'mapbox-gl/*', '@supabase/*', 'firebase/*'], message: '红线：禁止地图库与后端 SDK，见 docs/PROJECT_SCOPE.md' },
          ],
        },
      ],
    },
  },
  {
    files: ['public/sw.js'],
    languageOptions: {
      globals: { ...globals.serviceworker },
    },
  },
  {
    files: ['vite.config.ts', '*.config.js', 'scripts/**/*.{js,mjs}', '**/*.test.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
);
