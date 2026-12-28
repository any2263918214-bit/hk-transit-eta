import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSE_DURATION_MS,
  DARK_GLASS_WATER_DROP_PALETTE,
  DARK_WATER_DROP_PALETTE,
  DONE_HOLD_MS,
  LIGHT_GLASS_WATER_DROP_PALETTE,
  LIGHT_WATER_DROP_PALETTE,
  MAX_PULL,
  RELEASE_DURATION_MS,
  REST_PULL,
  SNAP_DURATION_MS,
  SNAP_PULL,
  SNAP_RELEASE_TRIGGER,
  WaterDropIndicator,
  WaterDropPullToRefresh,
  WaterDropRefreshController,
  computeSnapMotion,
  computeStretchGeometry,
  createIdleWaterDropSnapshot,
  dampedPull,
  waterDropStatusText,
  type FrameScheduler,
  type WaterDropControllerOptions,
  type WaterDropSnapshot,
} from './WaterDropPullToRefresh';
import { NearbyPage } from '../pages/NearbyPage';
import { FavoritesPage } from '../pages/FavoritesPage';

class ManualScheduler implements FrameScheduler {
  time = 0;
  private nextId = 1;
  private readonly frames = new Map<number, (time: number) => void>();

  now = (): number => this.time;

  requestFrame = (callback: (time: number) => void): number => {
    const id = this.nextId++;
    this.frames.set(id, callback);
    return id;
  };

  cancelFrame = (handle: number): void => {
    this.frames.delete(handle);
  };

  get pending(): number {
    return this.frames.size;
  }

  step(ms: number): void {
    this.time += ms;
    const callbacks = Array.from(this.frames.values());
    this.frames.clear();
    for (const callback of callbacks) callback(this.time);
  }
}

interface Harness {
  controller: WaterDropRefreshController;
  scheduler: ManualScheduler;
  refreshCount: number;
  hapticCount: number;
  updates: WaterDropSnapshot[];
  resolveRefresh: () => void;
  rejectRefresh: () => void;
}

function createHarness(
  overrides: Partial<WaterDropControllerOptions> = {},
): Harness {
  const scheduler = new ManualScheduler();
  let resolveFn: () => void = () => undefined;
  let rejectFn: () => void = () => undefined;
  const pending = new Promise<void>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = () => reject(new Error('refresh failed'));
  });
  const harness: Harness = {
    controller: null as unknown as WaterDropRefreshController,
    scheduler,
    refreshCount: 0,
    hapticCount: 0,
    updates: [],
    resolveRefresh: resolveFn,
    rejectRefresh: rejectFn,
  };
  harness.controller = new WaterDropRefreshController({
    onRefresh: () => {
      harness.refreshCount += 1;
      return pending;
    },
    onHaptic: () => {
      harness.hapticCount += 1;
    },
    onUpdate: (next) => {
      harness.updates.push(next);
    },
    scheduler,
    ...overrides,
  });
  return harness;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WaterDropPullToRefresh 物理参数与视觉规范', () => {
  it('物理常量与阻尼公式严格符合约定', () => {
    expect(SNAP_PULL).toBe(88);
    expect(MAX_PULL).toBe(126);
    expect(REST_PULL).toBe(66);
    expect(SNAP_RELEASE_TRIGGER).toBeCloseTo(80.96, 5);
    expect(dampedPull(0)).toBe(0);
    expect(dampedPull(-30)).toBe(0);
    expect(dampedPull(165)).toBeCloseTo(126 * (1 - Math.exp(-1)), 6);
    expect(dampedPull(1000)).toBeLessThanOrEqual(MAX_PULL);
  });

  it('拉丝几何：t=1 时 baseHalf / r / cy / neckHalf 收敛到规范值', () => {
    const atSnap = computeStretchGeometry(SNAP_PULL);
    expect(atSnap.t).toBe(1);
    expect(atSnap.baseHalf).toBeCloseTo(43.68, 5);
    expect(atSnap.r).toBeCloseTo(16.4, 5);
    expect(atSnap.cy).toBeCloseTo(88 - 16.4 - 8, 5);
    expect(atSnap.neckHalf).toBeCloseTo(0.72, 5);

    const early = computeStretchGeometry(10);
    expect(early.t).toBeCloseTo(10 / SNAP_PULL, 6);
    expect(early.neckHalf).toBeCloseTo(early.r * 0.94, 6);
    expect(computeStretchGeometry(999).t).toBe(1);
  });

  it('断开动画：体积守恒晃动公式与卫星/尖尾收拢趋势正确', () => {
    const start = computeSnapMotion(0);
    expect(start.osc).toBeCloseTo(1, 6);
    expect(start.sy).toBeCloseTo(1, 6);
    expect(start.sx).toBeCloseTo(1, 6);
    expect(start.tailPx).toBeCloseTo(22, 5);
    expect(start.satelliteK).toBe(0);

    const mid = computeSnapMotion(0.3);
    expect(mid.sx).toBeCloseTo(1 / mid.sy, 8);
    expect(yShape(0.3)).toBeGreaterThan(-0.18);
    expect(yShape(0.3)).toBeLessThan(0.18);
    expect(mid.tailPx).toBeLessThan(22);
    expect(mid.satelliteK).toBeGreaterThan(0);
    expect(mid.satelliteK).toBeLessThanOrEqual(1);

    const end = computeSnapMotion(1);
    expect(Math.abs(end.osc)).toBeLessThan(0.01);
    expect(end.sy).toBeCloseTo(1, 2);
    expect(end.tailPx).toBeCloseTo(0, 5);
    expect(end.satelliteK).toBeGreaterThan(1);
  });

  it('浅/深色冰川雾蓝调色板严格使用指定色值与阴影，禁止亮蓝', () => {
    expect(LIGHT_WATER_DROP_PALETTE.gradient).toEqual({
      cx: '38%',
      cy: '28%',
      r: '76%',
      stops: [
        ['0%', '#eef5fc'],
        ['34%', '#9cb7d1'],
        ['70%', '#537291'],
        ['100%', '#283d54'],
      ],
    });
    expect(LIGHT_WATER_DROP_PALETTE.shadow).toBe(
      'drop-shadow(0 8px 15px rgba(40,61,84,0.20))',
    );
    expect(LIGHT_WATER_DROP_PALETTE.icon).toBe('#ffffff');
    expect(LIGHT_WATER_DROP_PALETTE.track).toBe('rgba(255,255,255,0.34)');
    expect(LIGHT_WATER_DROP_PALETTE.accent).toBe('#3a5775');

    expect(DARK_WATER_DROP_PALETTE.gradient).toEqual({
      cx: '36%',
      cy: '26%',
      r: '78%',
      stops: [
        ['0%', '#f6f9fd'],
        ['36%', '#b5cce3'],
        ['72%', '#6888a8'],
        ['100%', '#314761'],
      ],
    });
    expect(DARK_WATER_DROP_PALETTE.shadow).toBe(
      'drop-shadow(0 9px 18px rgba(48,76,108,0.42))',
    );
    expect(DARK_WATER_DROP_PALETTE.icon).toBe('#1a2838');
    expect(DARK_WATER_DROP_PALETTE.track).toBe('rgba(26,40,56,0.22)');
    expect(DARK_WATER_DROP_PALETTE.accent).toBe('#9eb8d2');

    for (const palette of [LIGHT_WATER_DROP_PALETTE, DARK_WATER_DROP_PALETTE]) {
      const serialized = JSON.stringify(palette).toLowerCase();
      expect(serialized).not.toContain('#0071ec');
      expect(serialized).not.toContain('#0a84ff');
      expect(serialized).not.toContain('#007aff');
    }
  });

  it('Android 冰透琉璃浅/深色调色板精确匹配透明度、阴影、图标与 accent', () => {
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.gradientId).toBe('glassDropGradient');
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.gradient).toEqual({
      cx: '36%',
      cy: '28%',
      r: '78%',
      stops: [
        ['0%', '#ffffff', 0.98],
        ['44%', '#c9e2ff', 0.72],
        ['78%', '#4e8fe0', 0.76],
        ['100%', '#1e4fa3', 0.88],
      ],
    });
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.shadow).toBe(
      'drop-shadow(0 8px 16px rgba(30,79,163,0.22))',
    );
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.icon).toBe('#ffffff');
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.track).toBe('rgba(255,255,255,0.34)');
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.accent).toBe('#214d8d');
    expect(LIGHT_GLASS_WATER_DROP_PALETTE.edgeStroke).toBe('rgba(255,255,255,0.75)');

    expect(DARK_GLASS_WATER_DROP_PALETTE.gradientId).toBe('glassDropGradient');
    expect(DARK_GLASS_WATER_DROP_PALETTE.gradient).toEqual({
      cx: '36%',
      cy: '26%',
      r: '78%',
      stops: [
        ['0%', '#f0f7ff', 0.95],
        ['42%', '#8ec5ff', 0.74],
        ['80%', '#2f70d6', 0.82],
        ['100%', '#143a7a', 0.92],
      ],
    });
    expect(DARK_GLASS_WATER_DROP_PALETTE.shadow).toBe(
      'drop-shadow(0 8px 18px rgba(47,112,214,0.38))',
    );
    expect(DARK_GLASS_WATER_DROP_PALETTE.icon).toBe('#ffffff');
    expect(DARK_GLASS_WATER_DROP_PALETTE.track).toBe('rgba(255,255,255,0.34)');
    expect(DARK_GLASS_WATER_DROP_PALETTE.accent).toBe('#7daef2');
    expect(DARK_GLASS_WATER_DROP_PALETTE.edgeStroke).toBe('rgba(255,255,255,0.75)');
  });

  it('冰透琉璃 SSR：渐变透明停靠、直接白色折射描边、镜面高光与 accent 正确渲染', () => {
    const lightHtml = renderToStaticMarkup(
      <WaterDropIndicator
        snapshot={{
          ...createIdleWaterDropSnapshot(),
          phase: 'pulling',
          pull: 60,
          progress: 60 / SNAP_PULL,
        }}
        palette={LIGHT_GLASS_WATER_DROP_PALETTE}
      />,
    );
    expect(lightHtml).toContain('id="glassDropGradient"');
    expect(lightHtml).toContain('url(#glassDropGradient)');
    expect(lightHtml).toContain('cx="36%"');
    expect(lightHtml).toContain('cy="28%"');
    expect(lightHtml).toContain('r="78%"');
    expect(lightHtml).toContain('stop-color="#ffffff" stop-opacity="0.98"');
    expect(lightHtml).toContain('stop-color="#c9e2ff" stop-opacity="0.72"');
    expect(lightHtml).toContain('stop-color="#4e8fe0" stop-opacity="0.76"');
    expect(lightHtml).toContain('stop-color="#1e4fa3" stop-opacity="0.88"');
    expect(lightHtml).toContain('drop-shadow(0 8px 16px rgba(30,79,163,0.22))');
    expect(lightHtml).toContain('stroke="rgba(255,255,255,0.75)"');
    expect(lightHtml).toContain('stroke-width="0.65"');
    expect(lightHtml).toContain('#214d8d');
    expect(lightHtml).toContain('data-waterdrop-glint="true"');

    const darkHtml = renderToStaticMarkup(
      <WaterDropIndicator
        snapshot={{
          ...createIdleWaterDropSnapshot(),
          phase: 'pulling',
          pull: 60,
          progress: 60 / SNAP_PULL,
        }}
        palette={DARK_GLASS_WATER_DROP_PALETTE}
      />,
    );
    expect(darkHtml).toContain('cy="26%"');
    expect(darkHtml).toContain('stop-color="#f0f7ff" stop-opacity="0.95"');
    expect(darkHtml).toContain('stop-color="#8ec5ff" stop-opacity="0.74"');
    expect(darkHtml).toContain('stop-color="#2f70d6" stop-opacity="0.82"');
    expect(darkHtml).toContain('stop-color="#143a7a" stop-opacity="0.92"');
    expect(darkHtml).toContain('drop-shadow(0 8px 18px rgba(47,112,214,0.38))');
    expect(darkHtml).toContain('#7daef2');
  });

  it('运行环境自动切换：非原生默认 glacier，Native 默认 glass，显式 variant 优先', () => {
    vi.stubGlobal('window', {});
    const webHtml = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined}>
        <div>列表</div>
      </WaterDropPullToRefresh>,
    );
    expect(webHtml).toContain('data-waterdrop-variant="glacier"');
    expect(webHtml).toContain('id="dropGradient"');
    expect(webHtml).toContain('#eef5fc');
    expect(webHtml).not.toContain('glassDropGradient');

    vi.stubGlobal('window', {
      Capacitor: { isNativePlatform: () => true },
    });
    const nativeHtml = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined}>
        <div>列表</div>
      </WaterDropPullToRefresh>,
    );
    expect(nativeHtml).toContain('data-waterdrop-variant="glass"');
    expect(nativeHtml).toContain('id="glassDropGradient"');
    expect(nativeHtml).toContain('#c9e2ff');
    expect(nativeHtml).not.toContain('id="dropGradient"');

    // Web 环境显式 glass 优先于环境探测
    vi.stubGlobal('window', {});
    const forcedGlass = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined} variant="glass">
        <div>列表</div>
      </WaterDropPullToRefresh>,
    );
    expect(forcedGlass).toContain('data-waterdrop-variant="glass"');
    expect(forcedGlass).toContain('id="glassDropGradient"');

    // Native 环境显式 glacier 优先于环境探测
    vi.stubGlobal('window', {
      Capacitor: { isNativePlatform: () => true },
    });
    const forcedGlacier = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined} variant="glacier">
        <div>列表</div>
      </WaterDropPullToRefresh>,
    );
    expect(forcedGlacier).toContain('data-waterdrop-variant="glacier"');
    expect(forcedGlacier).toContain('id="dropGradient"');
    expect(forcedGlacier).not.toContain('glassDropGradient');
  });

  it('内容容器不写死高度/overflow 裁切，收藏页备份入口与面板已彻底移除且保留下拉刷新', () => {
    const html = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined}>
        <div style={{ height: 1234 }}>动态展开内容</div>
      </WaterDropPullToRefresh>,
    );
    const rootTag = html.match(/<div[^>]*data-waterdrop-root="true"[^>]*>/)?.[0] ?? '';
    const contentTag = html.match(/<div[^>]*data-waterdrop-content="true"[^>]*>/)?.[0] ?? '';
    expect(rootTag).not.toContain('overflow-hidden');
    expect(rootTag).not.toContain('max-h-');
    expect(rootTag).not.toContain('height:');
    expect(contentTag).not.toContain('overflow-hidden');
    expect(contentTag).not.toContain('max-h-');
    expect(contentTag).not.toContain('height:');
    expect(contentTag).not.toContain('transform');
    expect(contentTag).not.toContain('will-change');

    const favoritesSource = readFileSync(
      resolve(process.cwd(), 'src/pages/FavoritesPage.tsx'),
      'utf8',
    );
    const waterDropStart = favoritesSource.indexOf('<WaterDropPullToRefresh');
    const waterDropEnd = favoritesSource.indexOf('</WaterDropPullToRefresh>', waterDropStart);
    expect(waterDropStart).toBeGreaterThan(0);
    expect(waterDropEnd).toBeGreaterThan(waterDropStart);
    expect(favoritesSource).not.toContain('backupOpen');
    expect(favoritesSource).not.toContain('favorites.backup');
    expect(favoritesSource).not.toContain('favorites.export');
    expect(favoritesSource).not.toContain('favorites.import');
    expect(favoritesSource).not.toContain('ArchiveIcon');
    expect(favoritesSource).not.toContain('handleImport');
    // 核心收藏列表、左滑操作、详情抽屉与提醒仍保留
    expect(favoritesSource).toContain('SwipeableFavoriteRow');
    expect(favoritesSource).toContain('FavoriteActionsSheet');
    expect(favoritesSource).toContain('ReminderButton');
  });

  it('少量收藏高度链：App/main 与 Favorites/Nearby 的 WaterDrop 根节点均 flex-1 铺满剩余高度', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const favoritesSource = readFileSync(resolve(process.cwd(), 'src/pages/FavoritesPage.tsx'), 'utf8');
    const nearbySource = readFileSync(resolve(process.cwd(), 'src/pages/NearbyPage.tsx'), 'utf8');
    const searchSource = readFileSync(resolve(process.cwd(), 'src/pages/SearchPage.tsx'), 'utf8');

    expect(appSource).toContain('flex min-h-dvh w-full flex-col');
    expect(appSource).toContain('mx-auto flex w-full max-w-lg flex-1 flex-col');
    expect(appSource).not.toContain('pb-[calc(104px+env(safe-area-inset-bottom))]');

    for (const source of [favoritesSource, nearbySource]) {
      const start = source.indexOf('<WaterDropPullToRefresh');
      const end = source.indexOf('</WaterDropPullToRefresh>', start);
      const block = source.slice(start, end);
      expect(block).toContain('className="flex-1"');
      expect(source).toContain('pb-[calc(104px+env(safe-area-inset-bottom))]');
    }
    expect(searchSource).toContain('pb-[calc(104px+env(safe-area-inset-bottom))]');

    const html = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined} className="flex-1">
        <div>2 条收藏</div>
      </WaterDropPullToRefresh>,
    );
    const rootTag = html.match(/<div[^>]*data-waterdrop-root="true"[^>]*>/)?.[0] ?? '';
    expect(rootTag).toContain('flex-1');
    expect(rootTag).not.toContain('height:');
    expect(rootTag).not.toContain('overflow-hidden');
  });

  it('idle 态内容层清除内联 transform / will-change，不创建 fixed 包含块', () => {
    const html = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined}>
        <div>列表</div>
      </WaterDropPullToRefresh>,
    );
    const contentTag = html.match(/<div[^>]*data-waterdrop-content="true"[^>]*>/)?.[0] ?? '';
    expect(contentTag).not.toContain('style=');
    expect(contentTag).not.toContain('transform');
    expect(contentTag).not.toContain('will-change');
    expect(html).not.toContain('overflow-hidden');
    expect(html).not.toContain('contain:');
  });

  it('收藏页与附近页的抽屉、BottomSheet、toast 都是 WaterDrop 外部 sibling，且 BottomSheet 挂载到 body', () => {
    const favoritesSource = readFileSync(
      resolve(process.cwd(), 'src/pages/FavoritesPage.tsx'),
      'utf8',
    );
    const nearbySource = readFileSync(
      resolve(process.cwd(), 'src/pages/NearbyPage.tsx'),
      'utf8',
    );
    const bottomSheetSource = readFileSync(
      resolve(process.cwd(), 'src/components/BottomSheet.tsx'),
      'utf8',
    );
    const waterDropSource = readFileSync(
      resolve(process.cwd(), 'src/components/WaterDropPullToRefresh.tsx'),
      'utf8',
    );

    const favoritesStart = favoritesSource.indexOf('<WaterDropPullToRefresh');
    const favoritesEnd = favoritesSource.indexOf('</WaterDropPullToRefresh>', favoritesStart);
    expect(favoritesStart).toBeGreaterThan(0);
    expect(favoritesEnd).toBeGreaterThan(favoritesStart);
    const favoritesInner = favoritesSource.slice(favoritesStart, favoritesEnd);
    const favoritesAfter = favoritesSource.slice(favoritesEnd);
    for (const token of ['<StopDetailSheet', '<FavoriteActionsSheet', '<RouteDetailSheet', 'toast-in']) {
      expect(favoritesInner).not.toContain(token);
      expect(favoritesAfter).toContain(token);
    }
    expect(favoritesSource).toContain(
      'activeItem !== null || selectedStop !== null || selectedRoute !== null',
    );
    expect(favoritesSource).toContain('disabled={overlayOpen}');

    const nearbyStart = nearbySource.indexOf('<WaterDropPullToRefresh');
    const nearbyEnd = nearbySource.indexOf('</WaterDropPullToRefresh>', nearbyStart);
    expect(nearbyStart).toBeGreaterThan(0);
    expect(nearbyEnd).toBeGreaterThan(nearbyStart);
    const nearbyInner = nearbySource.slice(nearbyStart, nearbyEnd);
    const nearbyAfter = nearbySource.slice(nearbyEnd);
    for (const token of ['<StopDetailSheet', '<RouteDetailSheet']) {
      expect(nearbyInner).not.toContain(token);
      expect(nearbyAfter).toContain(token);
    }
    expect(nearbySource).toContain(
      'disabled={selectedStop !== null || selectedRoute !== null}',
    );

    expect(bottomSheetSource).toContain("import { createPortal } from 'react-dom'");
    expect(bottomSheetSource).toContain('createPortal(sheet, document.body)');
    expect(waterDropSource).toContain('onPointerCancel={cancelPointer}');
    expect(waterDropSource).toContain('controllerRef.current?.cancelGesture();');
    // 不得在 pointerdown 立即捕获指针，否则桌面端点击收藏行/按钮会被根节点吞掉
    expect(waterDropSource).not.toContain('currentTarget.setPointerCapture');
    expect(waterDropSource).toContain("addEventListener('pointerup', handleWindowPointerUp)");
  });

  it('Nearby / Favorites 已接入下拉刷新，顶栏无手动刷新与备份按钮且保留定位、语言', () => {
    vi.stubGlobal('window', {});
    const geo = {
      status: 'granted' as const,
      coords: { lat: 22.3193, lng: 114.1694, accuracy: 18 },
      errorMessage: null,
      requestLocation: () => undefined,
    };
    const nearby = renderToStaticMarkup(<NearbyPage geo={geo} />);
    const nearbyHeader = nearby.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(nearby).toContain('data-waterdrop-root="true"');
    expect(nearbyHeader).toContain('aria-label="重新定位"');
    expect(nearbyHeader).toContain('aria-label="語言切換"');
    expect(nearby).not.toContain('aria-label="重新整理"');

    const favorites = renderToStaticMarkup(<FavoritesPage />);
    const favoritesHeader = favorites.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(favorites).toContain('data-waterdrop-root="true"');
    expect(favoritesHeader).not.toContain('aria-label="收藏備份"');
    expect(favoritesHeader).not.toContain('<button');
    expect(favoritesHeader).not.toContain('aria-label="全部重新整理"');
    expect(favorites).not.toContain('aria-label="全部重新整理"');
    expect(favorites).not.toContain('收藏備份');
    expect(favorites).not.toContain('匯出備份');
  });

  it('SSR 渲染包含冰川雾蓝 radialGradient、rimHighlight 0.65 描边，idle 内容层无残留位移', () => {
    const wrapperHtml = renderToStaticMarkup(
      <WaterDropPullToRefresh locale="zh-HK" onRefresh={() => undefined}>
        <div data-child="true">列表内容</div>
      </WaterDropPullToRefresh>,
    );
    const html =
      wrapperHtml +
      renderToStaticMarkup(
        <WaterDropIndicator
          snapshot={{
            ...createIdleWaterDropSnapshot(),
            phase: 'pulling',
            pull: 60,
            progress: 60 / SNAP_PULL,
          }}
          palette={LIGHT_WATER_DROP_PALETTE}
        />,
      );
    expect(wrapperHtml).toContain('data-child="true"');
    expect(wrapperHtml).not.toContain('translate3d');
    expect(wrapperHtml).not.toContain('will-change');
    expect(html).toContain('cx="38%"');
    expect(html).toContain('cy="28%"');
    expect(html).toContain('r="76%"');
    expect(html).toContain('#eef5fc');
    expect(html).toContain('#9cb7d1');
    expect(html).toContain('#537291');
    expect(html).toContain('#283d54');
    expect(html).toContain('drop-shadow(0 8px 15px rgba(40,61,84,0.20))');
    expect(html).toContain('url(#rimHighlight)');
    expect(html).toContain('stroke-width="0.65"');
    expect(html).toContain('rgba(255,255,255,0.72)');
    expect(html).toContain('rgba(255,255,255,0.12)');
    expect(html).toContain('rgba(255,255,255,0.28)');
    expect(html).toContain('dropGlint');
  });

  it('深色与 reduced-motion 静态渲染：深色渐变生效，减动效只渲染简洁旋转刷新', () => {
    const darkHtml = renderToStaticMarkup(
      <WaterDropIndicator
        snapshot={{ ...createIdleWaterDropSnapshot(), phase: 'refreshing', pull: REST_PULL }}
        palette={DARK_WATER_DROP_PALETTE}
      />,
    );
    expect(darkHtml).toContain('cx="36%"');
    expect(darkHtml).toContain('cy="26%"');
    expect(darkHtml).toContain('r="78%"');
    expect(darkHtml).toContain('#f6f9fd');
    expect(darkHtml).toContain('rgba(26,40,56,0.22)');
    expect(darkHtml).toContain('#1a2838');

    const reducedHtml = renderToStaticMarkup(
      <WaterDropIndicator
        snapshot={{
          ...createIdleWaterDropSnapshot(true),
          phase: 'refreshing',
          pull: REST_PULL,
        }}
        palette={LIGHT_WATER_DROP_PALETTE}
      />,
    );
    expect(reducedHtml).toContain('data-waterdrop-reduced="true"');
    expect(reducedHtml).toContain('data-waterdrop-icon="spinner"');
    expect(reducedHtml).not.toContain('data-waterdrop-neck');
    expect(reducedHtml).not.toContain('data-waterdrop-glint');
  });

  it('完成态仅展示水珠内对勾，不渲染「已更新 / Updated」可见文字', () => {
    expect(waterDropStatusText('zh-HK', 'refreshing')).toBe('正在同步');
    expect(waterDropStatusText('zh-CN', 'refreshing')).toBe('正在同步');
    expect(waterDropStatusText('en', 'refreshing')).toBe('Syncing');
    expect(waterDropStatusText('zh-HK', 'done')).toBeNull();
    expect(waterDropStatusText('zh-CN', 'done')).toBeNull();
    expect(waterDropStatusText('en', 'done')).toBeNull();
    expect(waterDropStatusText('zh-HK', 'idle')).toBeNull();
    expect(waterDropStatusText('zh-HK', 'pulling')).toBeNull();
    expect(waterDropStatusText('zh-HK', 'snapping')).toBeNull();
    expect(waterDropStatusText('zh-HK', 'closing')).toBeNull();

    const doneHtml = renderToStaticMarkup(
      <WaterDropIndicator
        snapshot={{ ...createIdleWaterDropSnapshot(), phase: 'done', pull: REST_PULL }}
        palette={LIGHT_WATER_DROP_PALETTE}
      />,
    );
    expect(doneHtml).toContain('data-waterdrop-icon="check"');
    expect(doneHtml).not.toContain('已更新');
    expect(doneHtml).not.toContain('Updated');
  });
});

function yShape(k: number): number {
  return 0.17 * Math.exp(-5.4 * k) * Math.sin(15.5 * k);
}

describe('WaterDropPullToRefresh 手势与刷新生命周期', () => {
  it('未到阈值松手：280ms 弹性回缩且绝不触发 onRefresh', () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    expect(controller.beginGesture({ scrollTop: 0, x: 100, y: 100 })).toBe(true);
    expect(controller.moveGesture(100, 160, 0)).toBe(true);
    expect(controller.getSnapshot().phase).toBe('pulling');
    expect(controller.getSnapshot().pull).toBeCloseTo(dampedPull(60), 6);
    expect(harness.refreshCount).toBe(0);

    controller.endGesture();
    expect(controller.getSnapshot().phase).toBe('releasing');
    scheduler.step(140);
    expect(controller.getSnapshot().phase).toBe('releasing');
    expect(controller.getSnapshot().progress).toBeCloseTo(0.5, 6);
    scheduler.step(140);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);
    expect(scheduler.pending).toBe(0);
    expect(harness.refreshCount).toBe(0);
    expect(harness.hapticCount).toBe(0);
  });

  it('下拉达到 SNAP_PULL 立即实时断开触发 onRefresh（无需等待松手）并轻触觉反馈', () => {
    const harness = createHarness();
    const { controller } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    const claimed = controller.moveGesture(100, 340, 0);
    expect(claimed).toBe(true);
    expect(harness.refreshCount).toBe(1);
    expect(harness.hapticCount).toBe(1);
    expect(controller.getSnapshot().phase).toBe('snapping');
    expect(controller.getSnapshot().pull).toBeGreaterThanOrEqual(SNAP_PULL);

    // 断开已发生后再松手不会重复触发
    controller.endGesture();
    expect(harness.refreshCount).toBe(1);
    expect(harness.hapticCount).toBe(1);
  });

  it('松手时达到 SNAP_PULL * 0.92 也触发断开刷新', () => {
    const harness = createHarness();
    const { controller } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    // dy=174 → pull ≈ 82.1，落在 [80.96, 88)
    controller.moveGesture(100, 274, 0);
    expect(controller.getSnapshot().pull).toBeGreaterThanOrEqual(SNAP_RELEASE_TRIGGER);
    expect(controller.getSnapshot().pull).toBeLessThan(SNAP_PULL);
    expect(harness.refreshCount).toBe(0);
    controller.endGesture();
    expect(harness.refreshCount).toBe(1);
    expect(controller.getSnapshot().phase).toBe('snapping');
  });

  it('刷新 Promise 完成后对勾停留 550ms、缩隐 340ms 并复位 pull=0', async () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    controller.moveGesture(100, 340, 0);
    expect(controller.getSnapshot().phase).toBe('snapping');

    // 520ms 断开动画结束，Promise 尚未 resolve → refreshing 旋转态
    scheduler.step(SNAP_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('refreshing');
    expect(controller.getSnapshot().pull).toBe(REST_PULL);
    const spinBefore = controller.getSnapshot().spin;
    scheduler.step(16);
    expect(controller.getSnapshot().spin).toBeGreaterThan(spinBefore);
    expect(scheduler.pending).toBe(1);

    harness.resolveRefresh();
    await flushMicrotasks();
    expect(controller.getSnapshot().phase).toBe('done');
    expect(controller.getSnapshot().pull).toBe(REST_PULL);

    scheduler.step(DONE_HOLD_MS);
    expect(controller.getSnapshot().phase).toBe('closing');

    scheduler.step(CLOSE_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);
    expect(controller.getSnapshot().progress).toBe(0);
    expect(scheduler.pending).toBe(0);
    expect(harness.refreshCount).toBe(1);
  });

  it('刷新 Promise 在断开动画期间提前完成：等 520ms 动画结束后再进入 done', async () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    controller.moveGesture(100, 340, 0);
    harness.resolveRefresh();
    await flushMicrotasks();
    expect(controller.getSnapshot().phase).toBe('snapping');
    scheduler.step(SNAP_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('done');
  });

  it('横向滑动、非顶部滚动、向上拖拽与 disabled 状态均不接管、不触发刷新', () => {
    const harness = createHarness();
    const { controller } = harness;

    // 横向滑动（收藏左滑）→ 锁定忽略
    expect(controller.beginGesture({ scrollTop: 0, x: 100, y: 100 })).toBe(true);
    expect(controller.moveGesture(160, 120, 0)).toBe(false);
    expect(controller.moveGesture(200, 400, 0)).toBe(false);
    expect(controller.getSnapshot().phase).toBe('idle');
    controller.endGesture();
    expect(harness.refreshCount).toBe(0);

    // 非顶部滚动 → 直接不开始
    expect(controller.beginGesture({ scrollTop: 24, x: 100, y: 100 })).toBe(false);
    expect(controller.moveGesture(100, 340, 24)).toBe(false);
    expect(controller.getSnapshot().phase).toBe('idle');

    // 向上拖拽（dy < 0）→ 不接管
    expect(controller.beginGesture({ scrollTop: 0, x: 100, y: 200 })).toBe(true);
    expect(controller.moveGesture(100, 140, 0)).toBe(false);
    expect(controller.getSnapshot().phase).toBe('idle');
    controller.endGesture();

    // 抽屉打开 disabled → 不开始
    expect(
      controller.beginGesture({ scrollTop: 0, x: 100, y: 100, disabled: true }),
    ).toBe(false);
    expect(controller.moveGesture(100, 400, 0)).toBe(false);
    expect(harness.refreshCount).toBe(0);
  });

  it('空白处起手下拉：位移超过方向锁后进入 snapping 并触发 onRefresh，完成后无残留 transform', async () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    expect(controller.beginGesture({ scrollTop: 0, x: 160, y: 520 })).toBe(true);
    // dy=130 时阻尼位移约 68.7px，只进入 pulling 拉丝；继续到 dy=200 才达到 SNAP_PULL=88
    expect(controller.moveGesture(160, 650, 0)).toBe(true);
    expect(controller.getSnapshot().phase).toBe('pulling');
    expect(harness.refreshCount).toBe(0);
    expect(controller.moveGesture(160, 720, 0)).toBe(true);
    expect(controller.getSnapshot().phase).toBe('snapping');
    expect(harness.refreshCount).toBe(1);
    expect(controller.getSnapshot().pull).toBeGreaterThan(0);

    scheduler.step(SNAP_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('refreshing');
    harness.resolveRefresh();
    await flushMicrotasks();
    expect(controller.getSnapshot().phase).toBe('done');
    scheduler.step(DONE_HOLD_MS);
    expect(controller.getSnapshot().phase).toBe('closing');
    scheduler.step(CLOSE_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);
  });

  it('手势取消（pointercancel / disabled）：回弹复位且绝不触发刷新', () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    expect(controller.moveGesture(100, 260, 0)).toBe(true);
    expect(controller.getSnapshot().phase).toBe('pulling');
    expect(harness.refreshCount).toBe(0);
    controller.cancelGesture();
    expect(controller.getSnapshot().phase).toBe('releasing');
    scheduler.step(RELEASE_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);
    expect(harness.refreshCount).toBe(0);
    expect(harness.hapticCount).toBe(0);
  });

  it('reduced-motion：跳过 520ms 断开/晃动阶段，直接进入简洁旋转刷新并可正常复位', async () => {
    const harness = createHarness({ reducedMotion: true });
    const { controller, scheduler } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    controller.moveGesture(100, 340, 0);
    expect(harness.refreshCount).toBe(1);
    expect(controller.getSnapshot().phase).toBe('refreshing');
    expect(controller.getSnapshot().reducedMotion).toBe(true);
    expect(controller.getSnapshot().pull).toBe(REST_PULL);
    scheduler.step(16);
    expect(controller.getSnapshot().spin).toBeGreaterThan(0);

    harness.resolveRefresh();
    await flushMicrotasks();
    expect(controller.getSnapshot().phase).toBe('done');
    scheduler.step(DONE_HOLD_MS);
    expect(controller.getSnapshot().phase).toBe('closing');
    scheduler.step(CLOSE_DURATION_MS);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);
  });

  it('dispose 取消 rAF、作废在途 Promise 回调并复位状态，无残留位移', async () => {
    const harness = createHarness();
    const { controller, scheduler } = harness;
    controller.beginGesture({ scrollTop: 0, x: 100, y: 100 });
    controller.moveGesture(100, 340, 0);
    expect(scheduler.pending).toBe(1);
    controller.dispose();
    expect(scheduler.pending).toBe(0);
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().pull).toBe(0);

    harness.resolveRefresh();
    await flushMicrotasks();
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(harness.updates.some((s) => s.phase === 'done')).toBe(false);
  });
});