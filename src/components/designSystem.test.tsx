import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchPage } from '../pages/SearchPage';
import type { EtaFetchResult, NormalizedRoute, NormalizedStop } from '../types/transit';
import { contrastRatio } from '../utils/routeBadge';
import { NearbyStopCard } from './NearbyStopCard';

const CSS = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');

describe('iOS 26 设计 Token 与双主题规范', () => {
  it('浅色 / 深色核心 token 与定稿数值逐项一致', () => {
    for (const token of [
      '--color-bg: #f5f5f7',
      '--color-surface: #ffffff',
      '--color-fill: rgba(118, 118, 128, 0.1)',
      '--color-track: #e9e9ec',
      '--color-border: rgba(0, 0, 0, 0.04)',
      '--color-separator: rgba(60, 60, 67, 0.12)',
      '--color-text: #111113',
      '--color-text-muted: #5b6270',
      '--color-tint: #007aff',
      '--color-bg: #000000',
      '--color-surface: #161618',
      '--color-fill: rgba(118, 118, 128, 0.2)',
      '--color-track: #1c1c1f',
      '--color-thumb: #323236',
      '--color-border: rgba(255, 255, 255, 0.1)',
      '--color-separator: rgba(255, 255, 255, 0.07)',
      '--color-text: #ffffff',
      '--color-text-muted: #8e8e93',
      '--color-tint: #0a84ff',
      '--color-eta-blue: #1d63b8',
      '--color-eta-blue: #5ea0f5',
    ]) {
      expect(CSS.toLowerCase()).toContain(token);
    }
    expect(CSS).toContain('0 2px 12px rgba(0, 0, 0, 0.03), 0 0 0 0.5px rgba(0, 0, 0, 0.04)');
    expect(CSS).toContain('0 0 0 0.5px rgba(255, 255, 255, 0.1)');
  });

  it('Liquid Glass 双主题、reduced-transparency 降级与光学排版齐全', () => {
    expect(CSS).toContain('background: rgba(255, 255, 255, 0.72)');
    expect(CSS).toContain('backdrop-filter: saturate(180%) blur(24px)');
    expect(CSS).toContain('background: rgba(28, 28, 32, 0.72)');
    expect(CSS).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(CSS).toContain('backdrop-filter: none');
    expect(CSS).toContain('@media (prefers-reduced-motion: reduce)');
    expect(CSS).toContain("'SF Pro Display'");
    expect(CSS).toContain("'PingFang SC'");
    expect(CSS).toMatch(/\.text-large-title\s*\{[^}]*font-size: 33px/);
    expect(CSS).toMatch(/\.text-large-title\s*\{[^}]*letter-spacing: -0\.025em/);
    expect(CSS).toMatch(/\.text-stop-title\s*\{[^}]*font-size: 19px/);
    expect(CSS).toMatch(/\.text-countdown-number\s*\{[^}]*font-variant-numeric: tabular-nums/);
    expect(CSS).toMatch(/\.text-countdown-number\s*\{[^}]*font-size: 25px/);
    expect(CSS).toMatch(/\.text-eta-dest\s*\{[^}]*font-size: 18px/);
    expect(CSS).toMatch(/\.text-eta-dest\s*\{[^}]*letter-spacing: -0\.015em/);
    expect(CSS).toMatch(/\.text-eta-towards\s*\{[^}]*font-size: 12\.5px/);
    expect(CSS).toMatch(/\.text-eta-sub\s*\{[^}]*font-size: 13px/);
    expect(CSS).toMatch(/\.text-eta-none\s*\{[^}]*font-size: 13px/);
    expect(CSS).not.toContain('eta-scheduled-pill');
    expect(CSS).toContain('inset-divider-route::after');
    expect(CSS).toContain('left: 80px');
    expect(CSS).toContain('height: 0.5px');
  });

  it('正文、副标题与强调文字均满足 WCAG AA ≥ 4.5:1', () => {
    expect(contrastRatio('#111113', '#F5F5F7')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#111113', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#5B6270', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#5B6270', '#F5F5F7')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#FFFFFF', '#161618')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#8E8E93', '#161618')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0062CC', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0062CC', '#E9E9EC')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0A84FF', '#161618')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#0A84FF', '#1C1C1F')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#6C6C70', '#F5F5F7')).toBeGreaterThanOrEqual(4.5);
    // 班次倒计时皇家蓝（浅色 / 深色均 ≥ 4.5:1）
    expect(contrastRatio('#1D63B8', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#1D63B8', '#F5F5F7')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#5EA0F5', '#161618')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#5EA0F5', '#000000')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('NearbyStopCard 纯平 24px 卡片规范', () => {
  const stop: NormalizedStop = {
    id: 'MTR:TWL:CEN',
    operator: 'MTR',
    mode: 'mtr',
    rawStopId: 'CEN',
    name: { zhHant: '中環', zhHans: '中环', en: 'Central' },
    lat: 22.2819,
    lng: 114.158,
    stationCode: 'CEN',
  };
  const route: NormalizedRoute = {
    id: 'MTR:TWL:UP:default',
    operator: 'MTR',
    mode: 'mtr',
    routeNumber: 'TWL',
    bound: 'UP',
    origin: { zhHant: '中環', zhHans: '中环', en: 'Central' },
    dest: { zhHant: '荃灣', zhHans: '荃湾', en: 'Tsuen Wan' },
    stopIds: ['MTR:TWL:CEN'],
    dataClass: 'B_STATIC',
  };
  const eta: EtaFetchResult = {
    status: 'ok',
    items: [
      {
        seq: 1,
        etaTimestamp: '2026-12-25T08:05:00+08:00',
        minutesLeft: 9,
        isScheduled: false,
        dataClass: 'A_REALTIME',
        routeNumber: 'TWL',
        direction: '荃灣',
      },
    ],
    fetchedAt: Date.parse('2026-12-25T08:00:00+08:00'),
    source: 'test',
  };

  it('24px 圆角纯平不透明、无 Liquid Glass；头部去掉红点/绿胶囊/班次数，保留 44px 星标', () => {
    const html = renderToStaticMarkup(
      <NearbyStopCard
        stop={stop}
        distance={16600}
        rank={0}
        locale="zh-HK"
        eta={{ loading: false, failed: false, routeTotal: 3, rows: [{ route, entry: eta }], probedRouteIds: [route.id] }}
        lazyLoad={false}
        onRequestEta={() => undefined}
        onOpenStop={() => undefined}
        onOpenRoute={() => undefined}
        favoriteActive={false}
        onToggleFavorite={() => undefined}
      />,
    );
    expect(html).toContain('card-flat');
    expect(html).toContain('rounded-[24px]');
    expect(html).toContain('bg-[var(--color-surface)]');
    expect(html).toContain('[box-shadow:var(--color-card-shadow)]');
    expect(html).not.toContain('liquid-glass');
    expect(html).toContain('text-stop-title');
    expect(html).toContain('最近 · 16.6 km');
    expect(html).not.toContain('bg-[var(--color-live-dot)]');
    expect(html).not.toContain('bg-[var(--color-accent-teal)]');
    expect(html).not.toContain('條班次');
    expect(html).toContain('aria-label="收藏站點"');
    expect(html).toContain('h-11 w-11');
    expect(html).toContain('inset-divider inset-divider-route');
    expect(html).toContain('h-[30px] w-[56px] min-w-[56px]');
    expect(html).toContain('rounded-[8px]');
    expect(html).toContain('text-route-dest');
    expect(html).toContain('text-countdown-number');
    expect(html).toContain('>9<');
  });

  it('弱网回退 stale 行保留班次并展示过期提示与上次更新时间', () => {
    const html = renderToStaticMarkup(
      <NearbyStopCard
        stop={stop}
        distance={16600}
        rank={0}
        locale="zh-HK"
        eta={{
          loading: false,
          failed: false,
          routeTotal: 3,
          rows: [{ route, entry: { ...eta, status: 'stale' } }],
          probedRouteIds: [route.id],
        }}
        lazyLoad={false}
        onRequestEta={() => undefined}
        onOpenStop={() => undefined}
        onOpenRoute={() => undefined}
        favoriteActive={false}
        onToggleFavorite={() => undefined}
      />,
    );
    expect(html).toContain('資料可能已過時 · 更新於 08:00');
    expect(html).toContain('>9<');
    expect(html).not.toContain('暫無路線');
  });
});

describe('SearchPage 纯白微浮雕搜索框与模式筛选胶囊', () => {
  it('搜索框使用不透明 surface 微浮雕，不启用 Liquid Glass，模式胶囊为可换行 44px 描边胶囊', () => {
    const html = renderToStaticMarkup(<SearchPage />);
    expect(html).toContain('search-field flex h-[46px] w-full items-center gap-2 rounded-full');
    expect(html).toContain('h-full min-w-0 flex-1');
    expect(html).toContain('border-0 bg-transparent');
    expect(html).not.toContain('focus-visible:ring-2');
    expect(html).toContain('min-h-11');
    expect(html).toContain('flex-wrap');
    expect(html).toContain('border-[var(--color-separator)]');
    expect(html).toContain('bg-[var(--color-surface)]');
    expect(html).not.toContain('liquid-glass');
    expect(html).not.toContain('熱門直達');
    expect(html).not.toContain('热门直达');
    expect(html).not.toContain('搜尋路線或站點');
    expect(html).not.toContain('搜索路线或站点');
    expect(html).not.toContain('麥克風');
    expect(html).not.toContain('麦克风');
    expect(CSS).toMatch(/\.search-field\s*\{[^}]*background-color: var\(--color-surface\)/);
    expect(CSS).toMatch(/\.search-field\s*\{[^}]*border: 1px solid var\(--color-separator\)/);
    expect(CSS).toMatch(/\.search-field\s*\{[^}]*box-shadow:/);
    expect(CSS).toMatch(/\.search-field:focus-within\s*\{[^}]*outline-color:\s*var\(--color-tint\)/);
    expect(CSS).toMatch(/\.search-field input,\s*\.search-field button\s*\{[^}]*outline:\s*none/);
    expect(CSS).toMatch(/\.search-field input:focus-visible,\s*\.search-field button:focus-visible\s*\{[^}]*outline:\s*none/);
    expect(CSS).toContain('.search-history-divider::after');
    expect(CSS).toContain('left: 84px');
    expect(CSS).toMatch(/\.search-history-divider:last-child::after\s*\{[^}]*display: none/);
    expect(CSS).not.toContain('view-transition-name');
    expect(CSS).not.toContain('::view-transition');
  });
});
