import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StopRef } from '../data/query';
import type { EtaFetchResult, LocalizedText, NormalizedRoute } from '../types/transit';
import {
  buildStopTitleMarqueeKeyframes,
  planStopTitleMarquee,
  STOP_TITLE_MARQUEE_SPEED_PX_PER_SECOND,
} from '../utils/stopTitleMarquee';
import { StopDetailRouteRow, StopDetailSheet } from './StopDetailSheet';

const stop: StopRef = {
  id: 'CTB:003277',
  operator: 'CTB',
  mode: 'bus',
  rawStopId: '003277',
  name: {
    zhHant: '楊屋道街市, 楊屋道',
    zhHans: '杨屋道街市, 杨屋道',
    en: 'Yeung Uk Road Market, Yeung Uk Road',
  },
};

const localized = (zhHant: string, en = zhHant): LocalizedText => ({
  zhHant,
  zhHans: zhHant,
  en,
});

const route930: NormalizedRoute = {
  id: 'CTB:930:I',
  operator: 'CTB',
  mode: 'bus',
  routeNumber: '930',
  bound: 'I',
  origin: localized('荃灣西站', 'Tsuen Wan West Station'),
  dest: localized('會展站', 'Exhibition Centre Station'),
  stopIds: ['CTB:003277'],
  dataClass: 'B_STATIC',
};

const etaTenMinutes: EtaFetchResult = {
  status: 'ok',
  fetchedAt: Date.parse('2026-12-28T12:00:00+08:00'),
  source: 'test',
  items: [
    {
      seq: 1,
      etaTimestamp: '2026-12-28T12:10:00+08:00',
      minutesLeft: 10,
      isScheduled: false,
      dataClass: 'A_REALTIME',
      routeNumber: '930',
      direction: '會展站',
    },
  ],
};

describe('StopDetailSheet 顶栏精简与长站名滚动', () => {
  it('顶栏不渲染刷新按钮，仅保留站级收藏与裸线框关闭按钮；制式/运营商并入标题下方', () => {
    const html = renderToStaticMarkup(
      <StopDetailSheet stop={stop} locale="zh-HK" onClose={() => undefined} />,
    );
    expect(html).not.toContain('aria-label="重新整理"');
    expect(html).not.toContain('aria-label="Refresh"');
    expect(html).not.toContain('animate-spin');
    expect(html).toContain('aria-label="收藏站點"');
    expect(html).toContain('aria-label="關閉"');
    expect(html).toContain('data-stop-title-marquee="true"');
    expect(html).toContain('楊屋道街市, 楊屋道');
    expect(html).toContain('城巴');
    expect(html).toContain('min-w-0 flex-1 overflow-hidden');
    expect(html).toContain('flex shrink-0 items-center gap-0.5');

    const closeButton = html.match(/<button[^>]*data-sheet-autofocus="true"[^>]*>/)?.[0] ?? '';
    expect(closeButton).toContain('h-11 w-11');
    expect(closeButton).toContain('bg-transparent');
    expect(closeButton).not.toContain('bg-[var(--color-fill)]');
  });

  it('短站名不启用滚动；超长站名溢出启用 40px/s 纯 CSS 往返滚动且遮罩、完整站名只朗读一次', () => {
    const shortPlan = planStopTitleMarquee({
      scrollWidth: 180,
      clientWidth: 200,
      reducedMotion: false,
    });
    expect(shortPlan.mode).toBe('static');
    expect(shortPlan.distance).toBe(0);
    expect(buildStopTitleMarqueeKeyframes('short', shortPlan)).toBe('');

    const longPlan = planStopTitleMarquee({
      scrollWidth: 320,
      clientWidth: 200,
      reducedMotion: false,
    });
    expect(longPlan.mode).toBe('marquee');
    expect(longPlan.distance).toBe(138);
    expect(longPlan.distance / longPlan.moveSeconds).toBeCloseTo(
      STOP_TITLE_MARQUEE_SPEED_PX_PER_SECOND,
      5,
    );
    expect(longPlan.totalSeconds).toBeCloseTo(1.5 + longPlan.moveSeconds + 1.2 + longPlan.moveSeconds, 5);
    const keyframes = buildStopTitleMarqueeKeyframes('stop-title-test', longPlan);
    expect(keyframes).toContain('@keyframes stop-title-test');
    expect(keyframes).toContain('transform:translateX(-138.00px)');
    expect(keyframes).toContain('transform:translateX(0)');

    const html = renderToStaticMarkup(
      <StopDetailSheet
        stop={{ ...stop, name: localized('西貢公路近香港科技大學北門公共交通交匯處分站', 'Clear Water Bay Road Near HKUST') }}
        locale="zh-HK"
        onClose={() => undefined}
      />,
    );
    // 完整站名只渲染一个文本节点（动画仅 transform，不复制文本）；SSR 未测量时保持静态，溢出后由客户端测量启用
    expect((html.match(/西貢公路近香港科技大學北門公共交通交匯處分站/g) ?? []).length).toBe(1);
    expect(html).toContain('data-marquee-mode="static"');
    expect(html).toContain('class="block truncate"');
  });

  it('prefers-reduced-motion 溢出时降级为静态单行截断，不生成滚动关键帧', () => {
    const reducedPlan = planStopTitleMarquee({
      scrollWidth: 320,
      clientWidth: 200,
      reducedMotion: true,
    });
    expect(reducedPlan.mode).toBe('reduced');
    expect(reducedPlan.overflow).toBe(true);
    expect(reducedPlan.distance).toBe(0);
    expect(buildStopTitleMarqueeKeyframes('reduced', reducedPlan)).toBe('');
  });
});

describe('StopDetailRouteRow 整行展开与布局', () => {
  const renderRow = (expanded: boolean, onOpenRoute?: (route: NormalizedRoute) => void) =>
    renderToStaticMarkup(
      <ul>
        <StopDetailRouteRow
          route={route930}
          eta={etaTenMinutes}
          locale="zh-HK"
          expanded={expanded}
          favoriteActive={false}
          onToggle={() => undefined}
          onToggleFavorite={() => undefined}
          onOpenRoute={onOpenRoute}
          expandedPanelId="stop-route-panel-CTB-930-I"
          expandedPanel={<p>班次詳情內容</p>}
        />
      </ul>,
    );

  it('整行按钮带 aria-expanded/aria-controls，不再渲染独立折叠箭头与副标题提示', () => {
    const collapsed = renderRow(false);
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).toContain('aria-controls="stop-route-panel-CTB-930-I"');
    expect(collapsed).not.toContain('aria-label="點擊站點查看實時到站"');
    expect(collapsed).not.toContain('aria-label="收起"');
    expect(collapsed).not.toContain('rotate-180');
    expect(collapsed).not.toContain('班次詳情內容');

    const expanded = renderRow(true, () => undefined);
    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain('id="stop-route-panel-CTB-930-I"');
    expect(expanded).toContain('班次詳情內容');
    expect(expanded).toContain('查看沿途各站');
  });

  it('路线徽章配色未变，中间目的地列 flex-1 min-w-0，右侧固定 ETA 与裸线框星标', () => {
    const html = renderRow(false);
    expect(html).toContain('background-color:var(--color-badge-bus)');
    expect(html).toContain('color:#FFFFFF');
    expect(html).toContain('min-w-0 flex-1 items-baseline');
    expect(html).toContain('text-route-dest text-eta-dest line-clamp-2 min-w-0 flex-1 break-words');
    expect(html).toContain('text-eta-towards shrink-0');
    expect(html).toContain('w-[72px]');
    expect(html).toContain('text-countdown-number');
    expect(html).toContain('>10<');
    expect(html).toContain('分鐘');
    expect(html).toContain('aria-label="收藏路線"');
    expect(html).toContain('tap-44');
    expect(html).toContain('bg-transparent');
    expect(html).not.toContain('rounded-full bg-[var(--color-fill)]');
  });
});