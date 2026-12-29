import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { dictionaries, LOCALE_LABEL_KEYS, translate, LOCALES } from '../i18n';
import type { FaresPayload } from '../data/fares';
import type { NormalizedRoute } from '../types/transit';
import { FavoriteDrawerEtaCard, FavoritesPage, FavoriteRouteStopRow } from '../pages/FavoritesPage';
import { NearbyPage } from '../pages/NearbyPage';
import { SearchPage } from '../pages/SearchPage';
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import { formatHkClock, formatHkClockFromMs, isDelayedRemark, pickLocalized } from '../utils/timeFormat';
import { BottomSheet } from './BottomSheet';
import { BottomTabBar } from './BottomTabBar';
import { EtaCountdown } from './EtaCountdown';
import { EtaDisplay } from './EtaDisplay';
import { ModeBadge } from './ModeBadge';
import { ModeFilterPills } from './ModeFilterPills';
import { ModeSegmentedControl } from './ModeSegmentedControl';
import { RouteBadge } from './RouteBadge';
import { RouteFareFootnote, RouteFareSubtitle, RouteStopSummary, StopEtaCard } from './RouteDetailSheet';
import { etaCardColumnsClass } from '../utils/routeDetail';
import { TransitArrivalRow, type ArrivalEtaEntry } from './TransitArrivalRow';
import { EmptyState, ErrorState, LoadingSkeleton, LocationDeniedView, OfflineBanner, StaleBanner, SuccessState } from './StatusViews';
import { TopBar } from './TopBar';

const NOW = Date.parse('2026-12-23T22:00:00+08:00');

const prediction = (overrides: Partial<EtaPrediction> = {}): EtaPrediction => ({
  seq: 1,
  etaTimestamp: '2026-12-23T22:05:00+08:00',
  minutesLeft: 5,
  isScheduled: false,
  dataClass: 'A_REALTIME',
  routeNumber: '1',
  direction: '尖沙咀碼頭',
  ...overrides,
});

const result = (overrides: Partial<EtaFetchResult> = {}): EtaFetchResult => ({
  status: 'ok',
  items: [prediction()],
  fetchedAt: NOW,
  source: 'test',
  ...overrides,
});

describe('i18n 三语字典完整性', () => {
  it('三种语言键集合 100% 一致且必填文案准确', () => {
    const baseKeys = Object.keys(dictionaries['zh-HK']).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(dictionaries[locale]).sort()).toEqual(baseKeys);
    }
    expect(translate('zh-HK', 'eta.unavailable')).toBe('暫時無法取得實時到站資料');
    expect(translate('zh-CN', 'eta.unavailable')).toBe('暂时无法取得实时到站资料');
    expect(translate('en', 'eta.unavailable')).toBe('Real-time arrival temporarily unavailable');
    expect(translate('zh-HK', 'eta.ended')).toBe('今日服務已結束');
    expect(translate('en', 'eta.minutes', { n: 7 })).toBe('7 min');
    expect(translate('zh-HK', 'eta.platform', { p: '2' })).toBe('月台 2');
  });
});

describe('香港时间格式化（无设备时区偏差）', () => {
  it('formatHkClock 按 UTC+8 输出 HH:MM', () => {
    expect(formatHkClock('2026-12-23T22:05:00+08:00')).toBe('22:05');
    expect(formatHkClock('2026-12-23T16:30:00Z')).toBe('00:30');
    expect(formatHkClock('2026-12-23 07:05:00')).toBe('07:05');
    expect(formatHkClock('2026-12-23T00:00:00+08:00')).toBe('00:00');
  });
  it('空值/非法值返回占位 --:--', () => {
    expect(formatHkClock(null)).toBe('--:--');
    expect(formatHkClock('not-a-time')).toBe('--:--');
    expect(formatHkClockFromMs(null)).toBe('--:--');
    expect(formatHkClockFromMs(NOW)).toBe('22:00');
  });
  it('pickLocalized 与延误备注识别', () => {
    const text = { zhHant: '香港', zhHans: '香港', en: 'Hong Kong' };
    expect(pickLocalized(text, 'zh-HK')).toBe('香港');
    expect(pickLocalized(text, 'en')).toBe('Hong Kong');
    expect(pickLocalized(undefined, 'en')).toBe('');
    const mixed = { zhHant: '中環', zhHans: '中環', en: 'Central' };
    expect(pickLocalized(mixed, 'zh-CN')).toBe('中环');
    expect(pickLocalized(mixed, 'zh-HK')).toBe('中環');
    expect(pickLocalized(mixed, 'en')).toBe('Central');
    expect(pickLocalized({ zhHant: '荃灣', zhHans: '', en: 'Tsuen Wan' }, 'zh-CN')).toBe('荃湾');
    expect(pickLocalized({ zhHant: '中環', zhHans: '中环', en: 'Central' }, 'zh-CN')).toBe('中环');
    expect(isDelayedRemark({ zhHant: '服務延誤', zhHans: '服务延误', en: 'Delay' })).toBe(true);
    expect(isDelayedRemark({ zhHant: '原定班次', zhHans: '原定班次', en: 'Scheduled' })).toBe(false);
  });
});

describe('EtaDisplay', () => {
  const header = { operator: 'KMB' as const, mode: 'bus' as const, routeNumber: '43A', dest: { zhHant: '石籬(大隴街)', zhHans: '石篱(大陇街)', en: 'Shek Lei' } };
  it('ok 状态：头部去重 + 三班统一大号蓝字 + 时刻与更新脚注，预定班次外层不渲染胶囊', () => {
    const html = renderToStaticMarkup(
      <EtaDisplay
        result={result({ fetchedAt: NOW, items: [prediction(), prediction({ seq: 2, minutesLeft: 20, etaTimestamp: '2026-12-23T22:20:00+08:00', isScheduled: true }), prediction({ seq: 3, minutesLeft: 35, etaTimestamp: '2026-12-23T22:35:00+08:00' })] })}
        locale="zh-HK"
        header={header}
        pollIntervalSec={30}
      />,
    );
    expect(html).toContain('>43A<');
    expect((html.match(/43A/g) ?? []).length).toBe(1);
    expect((html.match(/石籬\(大隴街\)/g) ?? []).length).toBe(1);
    expect(html).toContain('九巴 · 實時到站');
    expect(html).toContain('第 1 班');
    expect(html).toContain('第 2 班');
    expect(html).toContain('第 3 班');
    expect(html).toContain('22:05');
    expect(html).toContain('22:20');
    expect(html).toContain('22:35');
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).toContain('sr-only">預定班次</span>');
    expect(html).toContain('rounded-[24px]');
    expect(html).toContain('text-countdown-number');
    expect((html.match(/text-countdown-number/g) ?? []).length).toBe(3);
    expect(html).toContain('text-eta-dest');
    expect((html.match(/text-eta-dest/g) ?? []).length).toBe(3);
    expect(html).toContain('text-eta-sublabel');
    expect(html).not.toContain('text-[32px]');
    expect(html).not.toContain('text-[28px]');
    expect(html).toContain('最後更新 22:00 · 每 30 秒自動更新');
    expect(html).not.toContain('尖沙咀碼頭');
  });
  it('即将到站 / 已离开 / 延误标签', () => {
    const html = renderToStaticMarkup(
      <EtaDisplay
        result={result({ items: [prediction({ minutesLeft: 0, etaTimestamp: '2026-12-23T22:00:00+08:00' }), prediction({ seq: 2, minutesLeft: 0, isDeparted: true, remark: { zhHant: '服務延誤', zhHans: '服务延误', en: 'Delay' } })] })}
        locale="zh-HK"
      />,
    );
    expect(html).toContain('即將');
    expect(html).toContain('到站');
    expect(html).toContain('已離開');
    expect(html).toContain('延誤');
    expect(html).toContain('text-warning');
  });
  it('empty / ended / timeout 状态包裹在圆角白卡内，错误态带重试', () => {
    const empty = renderToStaticMarkup(<EtaDisplay result={result({ status: 'empty', items: [] })} locale="zh-HK" />);
    expect(empty).toContain('暫無班次');
    expect(empty).toContain('rounded-[24px]');
    const ended = renderToStaticMarkup(<EtaDisplay result={result({ status: 'ended', items: [] })} locale="zh-CN" />);
    expect(ended).toContain('今日服务已结束');
    const timeout = renderToStaticMarkup(<EtaDisplay result={result({ status: 'timeout', items: [], errorMessage: '请求超时' })} locale="zh-HK" onRetry={() => undefined} />);
    expect(timeout).toContain('暫時無法取得實時到站資料');
    expect(timeout).toContain('请求超时');
    expect(timeout).toContain('重試');
    expect(timeout).toContain('role="alert"');
    expect(timeout).toContain('rounded-[24px]');
    expect(timeout).toContain('最後更新 22:00');
  });
  it('stale 状态在保留班次的同时展示过期提示与上次更新时间', () => {
    const html = renderToStaticMarkup(<EtaDisplay result={result({ status: 'stale' })} locale="en" />);
    expect(html).toContain('Data may be stale · Updated 22:00');
    expect(html).toContain('>5<');
    expect(html).toContain('>min<');
    const cn = renderToStaticMarkup(<EtaDisplay result={result({ status: 'stale' })} locale="zh-CN" />);
    expect(cn).toContain('数据可能已过时 · 更新于 22:00');
    expect(cn).not.toContain('暂时无法取得实时到站资料');
  });
});

describe('TopBar / BottomTabBar', () => {
  it('TopBar 默认不渲染语言切换，统一 64px 高顶栏 + 33px Large Title + 可选副标题', () => {
    const html = renderToStaticMarkup(<TopBar title="收藏" subtitle="2 項 · 更新於 08:30" locale="zh-HK" />);
    expect(html).toContain('topbar-backdrop');
    expect(html).toContain('pt-[env(safe-area-inset-top)]');
    expect(html).toContain('min-h-[64px]');
    expect(html).toContain('items-start');
    expect(html).toContain('px-5 pt-3');
    expect(html).toContain('gap-3');
    expect(html).toContain('px-5');
    expect(html).toContain('text-large-title');
    expect(html).toContain('text-caption-optical');
    expect(html).toContain('收藏');
    expect(html).toContain('2 項 · 更新於 08:30');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain('語言切換');
  });
  it('TopBar 启用 showLanguageSwitcher 时渲染紧凑语言胶囊与繁/简/EN 三语菜单', () => {
    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(<TopBar title="附近" locale={locale} onLocaleChange={() => undefined} showLanguageSwitcher />);
      expect(html).toContain(`aria-label="${translate(locale, 'locale.switchLabel')}"`);
      expect(html).toContain('aria-haspopup="menu"');
      expect(html).toContain('liquid-glass');
      expect(html).toContain('h-10');
      expect(html).toContain('rounded-full');
      expect(html).toContain('🌐');
      expect(html).toContain(translate(locale, LOCALE_LABEL_KEYS[locale]));
      expect(html).toContain('▾');
      expect((html.match(/role="menuitemradio"/g) ?? []).length).toBe(3);
      expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(1);
      expect(html).toContain('lang="zh-HK"');
      expect(html).toContain('lang="zh-CN"');
      expect(html).toContain('lang="en"');
    }
  });
  it('三个页面顶栏：附近启用语言切换，收藏/搜索不渲染语言切换', () => {
    const geo = { status: 'idle' as const, coords: null, errorMessage: null, requestLocation: () => undefined };
    const nearby = renderToStaticMarkup(<NearbyPage geo={geo} />);
    const nearbyHeader = nearby.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(nearbyHeader).toContain('附近');
    expect(nearbyHeader).toContain('aria-label="語言切換"');
    expect((nearbyHeader.match(/role="menuitemradio"/g) ?? []).length).toBe(3);
    expect(nearbyHeader).toContain('aria-label="重新定位"');
    expect(nearbyHeader).toContain('h-10 w-10');
    expect(nearbyHeader).toContain('liquid-glass');
    expect(nearbyHeader).toContain('text-large-title');
    const favorites = renderToStaticMarkup(<FavoritesPage />);
    const favoritesHeader = favorites.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(favoritesHeader).toContain('收藏');
    expect(favoritesHeader).toContain('0 項 · 更新於 --:--');
    expect(favoritesHeader).not.toContain('aria-label="全部重新整理"');
    expect(favoritesHeader).not.toContain('aria-label="收藏備份"');
    expect(favoritesHeader).not.toContain('<button');
    expect(favoritesHeader).not.toContain('liquid-glass');
    expect(favoritesHeader).toContain('text-caption-optical');
    expect(favorites).not.toContain('語言切換');
    const search = renderToStaticMarkup(<SearchPage />);
    const searchHeader = search.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(searchHeader).toContain('搜索');
    expect(searchHeader).toContain('text-large-title');
    expect(searchHeader).not.toContain('liquid-glass');
    expect(searchHeader).not.toContain('語言切換');
    expect(searchHeader).not.toContain('重新定位');
    expect(searchHeader).not.toContain('aria-label="收藏備份"');
  });
  it('附近/收藏/搜索三页顶栏与内容区顶部间距完全一致，标题位置不受副标题影响', () => {
    const geo = { status: 'idle' as const, coords: null, errorMessage: null, requestLocation: () => undefined };
    const pages = [
      renderToStaticMarkup(<NearbyPage geo={geo} />),
      renderToStaticMarkup(<FavoritesPage />),
      renderToStaticMarkup(<SearchPage />),
    ];
    const expectedInnerClass =
      'mx-auto flex min-h-[64px] max-w-lg items-start justify-between gap-3 px-5 pt-3';
    for (const html of pages) {
      const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? '';
      expect(header).toContain('class="topbar-backdrop sticky top-0 z-30 pt-[env(safe-area-inset-top)]"');
      expect(header).not.toContain('mx-auto flex min-h-[64px] max-w-lg items-center');
      expect(header).toContain(`class="${expectedInnerClass}"`);
      expect(html).toContain(
        'class="space-y-3 px-4 pt-2 pb-[calc(104px+env(safe-area-inset-bottom))]"',
      );
    }
  });
  it('附近页有有效缓存坐标时首帧即展示锚点精度且不显示“定位中”占位，手动定位按钮仍可点击', () => {
    const geo = {
      status: 'granted' as const,
      coords: { lat: 22.3, lng: 114.17, accuracy: 12 },
      errorMessage: null,
      refreshing: true,
      requestLocation: () => undefined,
    };
    const html = renderToStaticMarkup(<NearbyPage geo={geo} />);
    expect(html).toContain('±12m');
    expect(html).not.toContain('定位中…');
    const locateButton =
      html.match(/<button[^>]*aria-label="重新定位"[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(locateButton).toContain('aria-busy="true"');
    expect(locateButton).toContain('animate-spin');
    expect(locateButton).not.toMatch(/\sdisabled=""/);
  });
  it('BottomTabBar 严格只有 3 个 Tab，顺序固定为 附近 / 收藏 / 搜索', () => {
    const html = renderToStaticMarkup(<BottomTabBar activeTab="search" locale="zh-HK" />);
    expect((html.match(/<a /g) ?? []).length).toBe(3);
    expect((html.match(/href="#\//g) ?? []).length).toBe(3);
    expect(html).toContain('href="#/nearby"');
    expect(html).toContain('href="#/search"');
    expect(html).toContain('href="#/favorites"');
    expect((html.match(/aria-current="page"/g) ?? []).length).toBe(1);
    expect(html).toContain('附近');
    expect(html).toContain('收藏');
    expect(html).toContain('搜索');
    expect(html).toContain('safe-area-inset-bottom');
    expect(html).toContain('bottom-[max(12px,env(safe-area-inset-bottom))]');
    expect(html).toContain('liquid-glass');
    expect(html).toContain('h-[62px]');
    expect(html).toContain('max-w-[360px]');
    expect(html).toContain('rounded-full');
    expect(html).toContain('bg-white/85');
    const nearbyIdx = html.indexOf('href="#/nearby"');
    const favoritesIdx = html.indexOf('href="#/favorites"');
    const searchIdx = html.indexOf('href="#/search"');
    expect(nearbyIdx).toBeLessThan(favoritesIdx);
    expect(favoritesIdx).toBeLessThan(searchIdx);
  });
});

describe('ModeBadge / ModeFilterPills', () => {
  it('ModeBadge 显示制式名称与低饱和语义色类', () => {
    const html = renderToStaticMarkup(<ModeBadge mode="mtr" locale="zh-HK" />);
    expect(html).toContain('港鐵');
    expect(html).toContain('text-mode-mtr');
    expect(html).toContain('bg-mode-mtr-soft');
  });
  it('ModeFilterPills 渲染巴士/港鐵/輕鐵 3 个可取消筛选胶囊', () => {
    const html = renderToStaticMarkup(<ModeFilterPills value="bus" onChange={() => undefined} locale="zh-HK" />);
    expect((html.match(/<button/g) ?? []).length).toBe(3);
    expect((html.match(/<svg/g) ?? []).length).toBe(3);
    expect((html.match(/aria-hidden="true"/g) ?? []).length).toBe(3);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(2);
    for (const label of ['巴士', '港鐵', '輕鐵']) expect(html).toContain(label);
    expect(html).not.toContain('小巴');
    expect(html).not.toContain('全部');
    expect(html).toContain('min-h-11');
    expect(html).toContain('pressable');
    expect(html).toContain('flex-wrap');
    expect(html).not.toContain('overflow-x-auto');
    expect(html).toContain('gap-1.5');
    expect(html).toContain('border-[var(--color-separator)]');
    expect(html).toContain('bg-[var(--color-surface)]');
    expect(html).toContain('bg-[var(--color-text)]');
    expect(html).toContain('text-[var(--color-bg)]');
  });
  it('ModeSegmentedControl 渲染胶囊轨道、3 等分制式与滑动滑块', () => {
    const html = renderToStaticMarkup(<ModeSegmentedControl value="mtr" onChange={() => undefined} locale="zh-HK" />);
    expect((html.match(/<button/g) ?? []).length).toBe(3);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    for (const label of ['巴士', '港鐵', '輕鐵']) expect(html).toContain(label);
    expect(html).toContain('bg-[var(--color-track)]');
    expect(html).toContain('segment-thumb');
    expect(html).toContain('rounded-full');
    expect(html).toContain('p-1');
    expect(html).toContain('grid-cols-3');
    expect(html).not.toContain('bg-[var(--color-segment-active)]');
    expect(html).toContain('translateX(100%)');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tab"');
    expect((html.match(/aria-selected="true"/g) ?? []).length).toBe(1);
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1);
  });
});

describe('StatusViews 7 种状态', () => {
  it('Loading / Empty / Error / Offline / Stale / LocationDenied / Success 均可渲染', () => {
    const loading = renderToStaticMarkup(<LoadingSkeleton locale="zh-HK" rows={2} />);
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('正在載入');
    const empty = renderToStaticMarkup(<EmptyState locale="zh-HK" />);
    expect(empty).toContain('暫時沒有資料');
    const error = renderToStaticMarkup(<ErrorState locale="zh-HK" message="网络错误" onRetry={() => undefined} />);
    expect(error).toContain('載入失敗');
    expect(error).toContain('网络错误');
    expect(error).toContain('重試');
    const offline = renderToStaticMarkup(<OfflineBanner locale="zh-CN" />);
    expect(offline).toContain('当前离线');
    const stale = renderToStaticMarkup(<StaleBanner locale="zh-HK" fetchedAt={Date.parse('2026-12-23T22:05:00+08:00')} />);
    expect(stale).toContain('資料可能已過時');
    expect(stale).toContain('22:05');
    const denied = renderToStaticMarkup(<LocationDeniedView locale="zh-HK" onRetry={() => undefined} />);
    expect(denied).toContain('無法取得定位');
    expect(denied).toContain('重新定位');
    expect(denied).toContain('min-h-11');
    const success = renderToStaticMarkup(<SuccessState label="已更新"><p>內容</p></SuccessState>);
    expect(success).toContain('role="status"');
    expect(success).toContain('內容');
  });
});

describe('BottomSheet', () => {
  it('关闭时不渲染；打开时渲染对话框与标题', () => {
    const closed = renderToStaticMarkup(<BottomSheet open={false} onClose={() => undefined} title="路線站序" locale="zh-HK"><p>內容</p></BottomSheet>);
    expect(closed).toBe('');
    const open = renderToStaticMarkup(<BottomSheet open onClose={() => undefined} title="路線站序" locale="zh-HK"><p>內容</p></BottomSheet>);
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toContain('路線站序');
    expect(open).toContain('內容');
    expect(open).toContain('aria-label="關閉"');
    expect(open).toContain('data-sheet-drag-region="true"');
    expect(open).toContain('touch-none');
    expect(open).toContain('select-none');
    expect(open).toContain('overscroll-y-contain');
  });
  it('自定义 header 时关闭按钮交由调用方内联渲染，不再绝对定位压在右上角', () => {
    const html = renderToStaticMarkup(
      <BottomSheet open onClose={() => undefined} title="路線站序" locale="zh-HK" header={(titleId, closeButton) => (<div><h2 id={titleId}>往 石籬</h2>{closeButton}</div>)}>
        <p>內容</p>
      </BottomSheet>,
    );
    expect(html).toContain('aria-label="關閉"');
    expect(html).toContain('h-9 w-9');
    expect(html).not.toContain('absolute -top-1 -right-1');
    expect(html).toContain('data-sheet-drag-region="true"');
    expect(html).toContain('touch-none');
  });
});

describe('StopEtaCard（沿途站展开面板：全宽 3 列 ETA 卡 + 底栏收藏）', () => {
  const noop = () => undefined;
  const threeTrips = result({
    fetchedAt: NOW,
    items: [
      prediction(),
      prediction({ seq: 2, minutesLeft: 20, etaTimestamp: '2026-12-23T22:20:00+08:00', isScheduled: true }),
      prediction({ seq: 3, minutesLeft: 35, etaTimestamp: '2026-12-23T22:35:00+08:00' }),
    ],
  });
  it('列数按实际班次动态等分：1 → 1 列、2 → 2 列、3 → 3 列', () => {
    expect(etaCardColumnsClass(0)).toBe('grid-cols-1');
    expect(etaCardColumnsClass(1)).toBe('grid-cols-1');
    expect(etaCardColumnsClass(2)).toBe('grid-cols-2');
    expect(etaCardColumnsClass(3)).toBe('grid-cols-3');
    expect(etaCardColumnsClass(5)).toBe('grid-cols-3');
  });
  it('3 班：grid-cols-3 + 细竖线分隔 + 首班唯一绿点 + 时刻/徽章 + 大号皇家蓝 + 底栏', () => {
    const html = renderToStaticMarkup(<StopEtaCard eta={threeTrips} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(html).toContain('rounded-[20px]');
    expect(html).toContain('grid-cols-3');
    expect(html).toContain('divide-x divide-[var(--color-divider)]');
    expect(html).toContain('22:05');
    expect(html).toContain('22:20');
    expect(html).toContain('22:35');
    expect((html.match(/bg-\[#10B981\]/g) ?? []).length).toBe(1);
    // 三列统一 3 行固定槽位：时刻 · 实时/预定 / 26px 大数字 / 单位
    expect((html.match(/data-eta-time="true"/g) ?? []).length).toBe(3);
    expect(html).not.toContain('data-eta-label-slot');
    expect((html.match(/data-eta-number="true"/g) ?? []).length).toBe(3);
    expect((html.match(/data-eta-unit="true"/g) ?? []).length).toBe(3);
    expect(html).toContain('text-[26px]');
    expect((html.match(/text-\[26px\]/g) ?? []).length).toBe(3);
    expect(html).not.toContain('text-countdown-number');
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).not.toContain('預定班次');
    expect((html.match(/ · 實時/g) ?? []).length).toBe(2);
    expect((html.match(/ · 預定/g) ?? []).length).toBe(1);
    expect((html.match(/分鐘/g) ?? []).length).toBe(3);
    expect(html).toContain('更新 22:00 · 45秒自動更新');
    expect(html).toContain('收藏此站');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('最後更新 22:00');
  });
  it('有精确到站时间戳时显示 HH:mm · 實時，无时间戳（轻铁 LRT）时隐藏 --:-- 占位仅保留绿点与 實時', () => {
    const withClock = renderToStaticMarkup(
      <StopEtaCard eta={result({ items: [prediction()] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />,
    );
    expect(withClock).toContain('22:05 · 實時');
    expect(withClock).toContain('bg-[#10B981]');

    const lrtWithoutClock = renderToStaticMarkup(
      <StopEtaCard
        eta={result({
          items: [prediction({ etaTimestamp: null, minutesLeft: 4, dataClass: 'A_REALTIME' })],
        })}
        locale="zh-HK"
        favoriteActive={false}
        onToggleFavorite={noop}
        onRetry={noop}
      />,
    );
    expect(lrtWithoutClock).toContain('data-eta-time="true"');
    expect(lrtWithoutClock).toContain('bg-[#10B981]');
    expect(lrtWithoutClock).toContain('>實時<');
    expect(lrtWithoutClock).not.toContain('--:--');
    expect(lrtWithoutClock).not.toContain(' · 實時');
  });
  it('2 班 / 1 班 边界：列数随之收缩，空班次不补造', () => {
    const two = renderToStaticMarkup(<StopEtaCard eta={result({ items: [prediction(), prediction({ seq: 2, minutesLeft: 20 })] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(two).toContain('grid-cols-2');
    expect(two).not.toContain('grid-cols-3');
    expect((two.match(/text-\[26px\]/g) ?? []).length).toBe(2);
    const one = renderToStaticMarkup(<StopEtaCard eta={result({ items: [prediction()] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(one).toContain('grid-cols-1');
    expect((one.match(/text-\[26px\]/g) ?? []).length).toBe(1);
  });
  it('已收藏态胶囊显示「已收藏」并保留 aria-pressed / aria-label', () => {
    const html = renderToStaticMarkup(<StopEtaCard eta={threeTrips} locale="zh-HK" favoriteActive onToggleFavorite={noop} onRetry={noop} />);
    expect(html).toContain('已收藏');
    expect(html).not.toContain('>收藏此站<');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="取消收藏路線"');
    expect(html).toContain('bg-[#FEF3C7]');
  });
  it('即将到站 / loading / empty / ended / error 状态均保持卡片外形与底栏', () => {
    const arriving = renderToStaticMarkup(<StopEtaCard eta={result({ items: [prediction({ minutesLeft: 0 })] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(arriving).toContain('即將');
    expect(arriving).toContain('到站');
    expect(arriving).toContain('grid-cols-1');
    expect(arriving).toContain('收藏此站');
    const loading = renderToStaticMarkup(<StopEtaCard eta="loading" locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(loading).toContain('正在載入…');
    expect(loading).toContain('更新 --:-- · 45秒自動更新');
    expect(loading).toContain('收藏此站');
    const empty = renderToStaticMarkup(<StopEtaCard eta={result({ status: 'empty', items: [] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(empty).toContain('暫無班次');
    const ended = renderToStaticMarkup(<StopEtaCard eta={result({ status: 'ended', items: [] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
    expect(ended).toContain('今日服務已結束');
    for (const status of ['error', 'timeout', 'cors_blocked'] as const) {
      const failed = renderToStaticMarkup(<StopEtaCard eta={result({ status, items: [] })} locale="zh-HK" favoriteActive={false} onToggleFavorite={noop} onRetry={noop} />);
      expect(failed).toContain('暫時無法取得實時到站資料');
      expect(failed).toContain('重試');
      expect(failed).toContain('rounded-[20px]');
    }
  });
it('弱网回退 stale：保留 3 列班次并展示过期提示与上次更新时间', () => {
    const html = renderToStaticMarkup(
      <StopEtaCard
        eta={result({ status: 'stale' })}
        locale="zh-HK"
        favoriteActive={false}
        onToggleFavorite={noop}
        onRetry={noop}
      />,
    );
    expect(html).toContain('資料可能已過時 · 更新於 22:00');
    expect(html).toContain('grid-cols-1');
    expect(html).toContain('>5<');
    expect(html).not.toContain('暫時無法取得實時到站資料');
    expect(html).toContain('更新 22:00 · 45秒自動更新');
  });
it('预定班次折叠行：仅蓝字分钟 + sr-only 提示，不渲染彩色胶囊', () => {
    const html = renderToStaticMarkup(<RouteStopSummary eta={result({ items: [prediction({ minutesLeft: 18, isScheduled: true })] })} locale="zh-HK" onRetry={noop} />);
    expect(html).toContain('data-stop-minutes="true"');
    expect(html).toContain('18 分');
    expect(html).toContain('text-[var(--color-eta-blue)]');
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).not.toContain('data-stop-scheduled');
    expect(html).toContain('sr-only">預定班次</span>');
    const live = renderToStaticMarkup(<RouteStopSummary eta={result({ items: [prediction({ minutesLeft: 21 })] })} locale="zh-HK" onRetry={noop} />);
    expect(live).toContain('21 分');
    expect(live).not.toContain('eta-scheduled-pill');
    expect(live).not.toContain('預定班次');
  });
});

describe('FavoriteDrawerEtaCard（收藏操作抽屉 3 列 ETA 卡：纯文字合并状态行）', () => {
  const noop = () => undefined;
  const threeTrips = result({
    fetchedAt: NOW,
    items: [
      prediction(),
      prediction({ seq: 2, minutesLeft: 20, etaTimestamp: '2026-12-23T22:20:00+08:00', isScheduled: true }),
      prediction({ seq: 3, minutesLeft: 35, etaTimestamp: '2026-12-23T22:35:00+08:00' }),
    ],
  });
  it('繁中：第 1 班 · 實時 / 第 2 班 · 預定 合并到顶部 muted 行，3 列 4 行对齐', () => {
    const html = renderToStaticMarkup(<FavoriteDrawerEtaCard result={threeTrips} locale="zh-HK" onRetry={noop} />);
    expect(html).toContain('grid-cols-3');
    expect((html.match(/data-fav-eta-cell="true"/g) ?? []).length).toBe(3);
    expect((html.match(/data-fav-eta-meta="true"/g) ?? []).length).toBe(3);
    expect((html.match(/data-fav-eta-number="true"/g) ?? []).length).toBe(3);
    expect((html.match(/data-fav-eta-unit="true"/g) ?? []).length).toBe(3);
    expect((html.match(/data-fav-eta-time="true"/g) ?? []).length).toBe(3);
    expect(html).toContain('第 1 班 · 實時');
    expect(html).toContain('第 2 班 · 預定');
    expect(html).toContain('第 3 班 · 實時');
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).not.toContain('預定班次');
    expect((html.match(/text-\[26px\]/g) ?? []).length).toBe(3);
    expect((html.match(/分鐘/g) ?? []).length).toBe(3);
    expect(html).toContain('22:05');
    expect(html).toContain('22:20');
    expect(html).toContain('22:35');
  });
  it('简中 / 英文状态文案准确，且不渲染黄底胶囊', () => {
    const cn = renderToStaticMarkup(<FavoriteDrawerEtaCard result={threeTrips} locale="zh-CN" onRetry={noop} />);
    expect(cn).toContain('第 1 班 · 实时');
    expect(cn).toContain('第 2 班 · 预定');
    expect(cn).not.toContain('eta-scheduled-pill');
    expect(cn).not.toContain('预定班次');
    const en = renderToStaticMarkup(<FavoriteDrawerEtaCard result={threeTrips} locale="en" onRetry={noop} />);
    expect(en).toContain('Next 1 · Live');
    expect(en).toContain('Next 2 · Sched');
    expect(en).toContain('Next 3 · Live');
    expect(en).not.toContain('eta-scheduled-pill');
  });
  it('弱网回退 stale：保留倒计时并渲染过期提示而非「暂时无法取得」', () => {
    const html = renderToStaticMarkup(
      <FavoriteDrawerEtaCard result={result({ status: 'stale' })} locale="zh-CN" onRetry={noop} />,
    );
    expect(html).toContain('数据可能已过时 · 更新于 22:00');
    expect(html).toContain('>5<');
    expect(html).toContain('分钟');
    expect(html).not.toContain('暂时无法取得实时到站资料');
  });
});

describe('RouteBadge / TransitArrivalRow', () => {
  it('RouteBadge 按制式显示红/绿/琥珀/港铁官方线色胶囊', () => {
    const bus = renderToStaticMarkup(<RouteBadge operator="KMB" mode="bus" routeNumber="1A" />);
    expect(bus).toContain('1A');
    expect(bus).toContain('var(--color-badge-bus)');
    expect(bus).toContain('h-[30px]');
    expect(bus).toContain('min-w-[56px]');
    expect(bus).toContain('rounded-[8px]');
    const minibus = renderToStaticMarkup(<RouteBadge operator="GMB" mode="minibus" routeNumber="101M" />);
    expect(minibus).toContain('var(--color-badge-minibus)');
    const lrt = renderToStaticMarkup(<RouteBadge operator="LRT" mode="lrt" routeNumber="505" />);
    expect(lrt).toContain('var(--color-badge-lrt)');
    const mtr = renderToStaticMarkup(<RouteBadge operator="MTR" mode="mtr" routeNumber="TWL" />);
    expect(mtr).toContain('#E2231A');
    expect(mtr).toContain('MTR');
    expect(mtr).toContain('TWL');
    const unknownLine = renderToStaticMarkup(<RouteBadge operator="MTR" mode="mtr" routeNumber="ZZZ" />);
    expect(unknownLine).toContain('#0052A5');
  });
  it('TransitArrivalRow 右侧蓝色大号倒计时与目的地/站名/备注标签', () => {
    const dest = { zhHant: '中環', zhHans: '中环', en: 'Central' };
    const stopName = { zhHant: '荃灣站', zhHans: '荃湾站', en: 'Tsuen Wan' };
    const entry: ArrivalEtaEntry = result({ items: [prediction({ minutesLeft: 3 })] });
    const html = renderToStaticMarkup(<TransitArrivalRow operator="MTR" mode="mtr" routeNumber="TWL" dest={dest} stopName={stopName} label="上班" entry={entry} locale="zh-HK" />);
    expect(html).toContain('tabular-nums');
    expect(html).toContain('text-countdown-number');
    expect(html).toContain('text-route-dest');
    expect(html).toContain('min-h-[76px]');
    expect(html).toContain('text-[var(--color-text)]');
    expect(html).toContain('>3<');
    expect(html).toContain('分鐘');
    expect(html).toContain('往');
    expect(html).toContain('中環');
    expect(html).toContain('荃灣站');
    expect(html).toContain('上班');
  });
  it('即將到站 / 加载骨架 / 无班次 / 已收车 / 延时保持同宽槽位', () => {
    const dest = { zhHant: '中環', zhHans: '中环', en: 'Central' };
    const arriving = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={result({ items: [prediction({ minutesLeft: 0 })] })} locale="zh-HK" />);
    expect(arriving).toContain('即將');
    expect(arriving).toContain('到站');
    expect(arriving).toContain('w-[72px]');
    expect(arriving).toContain('items-center justify-center text-center');
    expect(arriving).toContain('text-eta-arriving');
    expect(arriving).toContain('text-eta-sublabel');
    const loading = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={'loading'} locale="zh-HK" />);
    expect(loading).toContain('animate-pulse');
    expect(loading).toContain('w-[72px]');
    expect(loading).toContain('items-center justify-center text-center');
    expect(loading).toContain('bg-[var(--color-fill)]');
    const empty = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={result({ status: 'empty', items: [] })} locale="zh-HK" />);
    expect(empty).toContain('無班次');
    const ended = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={result({ status: 'ended', items: [] })} locale="zh-CN" />);
    expect(ended).toContain('已收车');
    const delayed = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={result({ items: [prediction({ minutesLeft: 6, remark: { zhHant: '服務延誤', zhHans: '服务延误', en: 'Delay' } })] })} locale="zh-HK" />);
    expect(delayed).toContain('延誤');
    expect(delayed).toContain('>6<');
  });
  it('预定班次行：不渲染外层彩色胶囊，仅 sr-only 提示，数字与单位同实时分钟数', () => {
    const dest = { zhHant: '中環', zhHans: '中环', en: 'Central' };
    const html = renderToStaticMarkup(<TransitArrivalRow operator="KMB" mode="bus" routeNumber="1" dest={dest} entry={result({ items: [prediction({ minutesLeft: 12, isScheduled: true })] })} locale="zh-HK" />);
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).toContain('sr-only">預定班次</span>');
    expect(html).toContain('text-countdown-number');
    expect(html).toContain('>12<');
    expect(html).toContain('text-eta-sublabel');
    expect(html).toContain('>分鐘<');
    expect(html).toContain('w-[72px]');
    expect(html).toContain('items-center justify-center text-center');
  });
});

describe('FavoritesPage 收藏路线行：上车站名与往终点站对调', () => {
  const baseFavorite = {
    kind: 'route_stop' as const,
    id: 'route_stop:KMB:31@KMB:S1',
    createdAt: NOW,
    operator: 'KMB' as const,
    mode: 'bus' as const,
    routeId: 'KMB:31',
    routeNumber: '31',
    stopId: 'KMB:S1',
    serviceType: '1',
    bound: 'O' as const,
    dest: { zhHant: '石籬(循環線)', zhHans: '石篱(循环线)', en: 'Shek Lei (Circular)' },
  };
  it('主行显示上车站名，副行显示静音灰的往终点站，备注与倒计时保留', () => {
    const html = renderToStaticMarkup(
      <FavoriteRouteStopRow
        item={{ ...baseFavorite, label: '上班', stopName: { zhHant: '葵涌屏麗徑', zhHans: '葵涌屏丽径', en: 'Kwai Chung Ping Lai Path' } }}
        entry={result({ items: [prediction({ minutesLeft: 5 })] })}
        locale="zh-HK"
        onSelect={() => undefined}
      />,
    );
    const stationIdx = html.indexOf('葵涌屏麗徑');
    const destIdx = html.indexOf('石籬(循環線)');
    expect(stationIdx).toBeGreaterThan(-1);
    expect(destIdx).toBeGreaterThan(stationIdx);
    expect(html.slice(html.lastIndexOf('<p', stationIdx), stationIdx)).toContain('text-route-dest text-eta-dest');
    const subP = html.slice(html.lastIndexOf('<p', destIdx), destIdx);
    expect(subP).toContain('text-eta-sub');
    expect(subP).toContain('往');
    expect(html).toContain('上班');
    expect(html).toContain('w-[72px]');
    expect(html).toContain('items-center justify-center text-center');
    expect(html).toContain('text-countdown-number');
  });
  it('收藏外层列表行预定班次不渲染彩色胶囊，仅保留 sr-only 提示', () => {
    const html = renderToStaticMarkup(
      <FavoriteRouteStopRow
        item={{ ...baseFavorite, stopName: { zhHant: '葵涌屏麗徑', zhHans: '葵涌屏丽径', en: 'Kwai Chung Ping Lai Path' } }}
        entry={result({ items: [prediction({ minutesLeft: 12, isScheduled: true })] })}
        locale="zh-HK"
        onSelect={() => undefined}
      />,
    );
    expect(html).not.toContain('eta-scheduled-pill');
    expect(html).toContain('sr-only">預定班次</span>');
    expect(html).toContain('>12<');
    expect(html).toContain('>分鐘<');
    expect(html).toContain('w-[72px]');
    expect(html).toContain('items-center justify-center text-center');
  });
  it('上车站名为空时不渲染空白主行，仍正常显示往终点站', () => {
    const html = renderToStaticMarkup(
      <FavoriteRouteStopRow
        item={{ ...baseFavorite, stopName: { zhHant: '', zhHans: '', en: '' } }}
        entry={result({ items: [prediction({ minutesLeft: 5 })] })}
        locale="zh-HK"
        onSelect={() => undefined}
      />,
    );
    const destIdx = html.indexOf('石籬(循環線)');
    expect(destIdx).toBeGreaterThan(-1);
    expect(html).not.toContain('text-route-dest text-eta-dest');
    const subP = html.slice(html.lastIndexOf('<p', destIdx), destIdx);
    expect(subP).toContain('text-eta-sub');
    expect(subP).toContain('往');
  });
});

describe('EtaCountdown 全站四态统一规格', () => {
  it('即将 / 实时分钟 / 预定班次 / 无班次共用 72px 居中槽位与统一字号 token（预定班次无视觉胶囊）', () => {
    const arriving = renderToStaticMarkup(<EtaCountdown state={{ kind: 'arriving' }} locale="zh-HK" />);
    expect(arriving).toContain('w-[72px]');
    expect(arriving).toContain('items-center justify-center text-center');
    expect(arriving).toContain('text-eta-arriving');
    expect(arriving).toContain('>即將<');
    expect(arriving).toContain('>到站<');
    expect(arriving).toContain('text-eta-sublabel');
    const live = renderToStaticMarkup(<EtaCountdown state={{ kind: 'minutes', minutes: 5 }} locale="zh-HK" />);
    expect(live).toContain('w-[72px]');
    expect(live).toContain('items-center justify-center text-center');
    expect(live).toContain('text-countdown-number');
    expect(live).toContain('>5<');
    expect(live).toContain('>分鐘<');
    expect(live).not.toContain('eta-scheduled-pill');
    const scheduled = renderToStaticMarkup(<EtaCountdown state={{ kind: 'minutes', minutes: 20, scheduled: true }} locale="zh-CN" />);
    expect(scheduled).not.toContain('eta-scheduled-pill');
    expect(scheduled).toContain('sr-only">预定班次</span>');
    expect(scheduled).toContain('text-countdown-number');
    expect(scheduled).toContain('>20<');
    expect(scheduled).toContain('>分钟<');
    expect(scheduled).not.toContain('mt-1 whitespace-nowrap">预定班次');
    const none = renderToStaticMarkup(<EtaCountdown state={{ kind: 'none', label: '無班次' }} locale="zh-HK" />);
    expect(none).toContain('w-[72px]');
    expect(none).toContain('items-center justify-center text-center');
    expect(none).toContain('text-eta-none');
    expect(none).toContain('>無班次<');
  });
});

describe('RouteDetailSheet 成人全程票价展示（5 种状态）', () => {
  const fareRoute = (overrides: Partial<NormalizedRoute> = {}): NormalizedRoute => ({
    id: 'KMB:101:O:2',
    operator: 'KMB',
    mode: 'bus',
    routeNumber: '101',
    bound: 'O',
    serviceType: '2',
    origin: { zhHant: '觀塘裕民坊', zhHans: '观塘裕民坊', en: 'Kwun Tong Yue Man Square' },
    dest: { zhHant: '中環德輔道中', zhHans: '中环德辅道中', en: 'Central Des Voeux Road' },
    stopIds: [],
    dataClass: 'B_STATIC',
    ...overrides,
  });
  const farePayload = (data: Record<string, number>): FaresPayload => ({
    meta: {
      asOf: '2026-12-21',
      source: 'data.gov.hk hk-td-tis_14-routes-fares-xml: ROUTE_BUS.xml + ROUTE_GMB.xml',
      currency: 'HKD',
      fareType: 'FULL_FARE',
      schemaVersion: 1,
    },
    data,
  });

  it('有票价：副标题追加成人全程票价，底部显示三语动态日期脚注', () => {
    const route = fareRoute();
    const fares = farePayload({ 'KMB:101:O:2': 12.9 });

    const zhHkSubtitle = renderToStaticMarkup(
      <RouteFareSubtitle route={route} locale="zh-HK" fares={fares} />,
    );
    expect(zhHkSubtitle).toContain('data-route-fare-subtitle="true"');
    expect(zhHkSubtitle).toContain('· 成人全程 $12.9');

    const zhCnSubtitle = renderToStaticMarkup(
      <RouteFareSubtitle route={route} locale="zh-CN" fares={fares} />,
    );
    expect(zhCnSubtitle).toContain('· 成人全程 $12.9');
    const enSubtitle = renderToStaticMarkup(
      <RouteFareSubtitle route={route} locale="en" fares={fares} />,
    );
    expect(enSubtitle).toContain('· Adult Full $12.9');

    expect(
      renderToStaticMarkup(<RouteFareFootnote route={route} locale="zh-HK" fares={fares} />),
    ).toContain('成人參考票價 · 資料更新至 2026-12-21');
    expect(
      renderToStaticMarkup(<RouteFareFootnote route={route} locale="zh-CN" fares={fares} />),
    ).toContain('成人参考票价 · 数据更新至 2026-12-21');
    expect(
      renderToStaticMarkup(<RouteFareFootnote route={route} locale="en" fares={fares} />),
    ).toContain('Adult reference fare · Updated 2026-12-21');
  });

  it('0 票价：GMB 官方免费班次显示免费 / 免費 / Free，不被当作缺失隐藏', () => {
    const route = fareRoute({
      id: 'GMB:2006612:O',
      operator: 'GMB',
      mode: 'minibus',
      routeNumber: '15A',
      serviceType: '2006612',
    });
    const fares = farePayload({ 'GMB:2006612:O': 0 });

    expect(
      renderToStaticMarkup(<RouteFareSubtitle route={route} locale="zh-CN" fares={fares} />),
    ).toContain('· 成人全程 免费');
    expect(
      renderToStaticMarkup(<RouteFareSubtitle route={route} locale="zh-HK" fares={fares} />),
    ).toContain('· 成人全程 免費');
    expect(
      renderToStaticMarkup(<RouteFareSubtitle route={route} locale="en" fares={fares} />),
    ).toContain('· Adult Full Free');
    expect(
      renderToStaticMarkup(<RouteFareFootnote route={route} locale="zh-HK" fares={fares} />),
    ).toContain('成人參考票價 · 資料更新至 2026-12-21');
  });

  it('切换方向 O ↔ I：严格按当前 NormalizedRoute.id 读取，不残留上一方向票价', () => {
    const outward = fareRoute({ id: 'KMB:101:O:2', bound: 'O' });
    const inward = fareRoute({ id: 'KMB:101:I:2', bound: 'I' });
    const fares = farePayload({ 'KMB:101:O:2': 12.9, 'KMB:101:I:2': 11.8 });

    const outHtml = renderToStaticMarkup(
      <RouteFareSubtitle route={outward} locale="zh-HK" fares={fares} />,
    );
    expect(outHtml).toContain('$12.9');
    expect(outHtml).not.toContain('$11.8');

    const inHtml = renderToStaticMarkup(
      <RouteFareSubtitle route={inward} locale="zh-HK" fares={fares} />,
    );
    expect(inHtml).toContain('$11.8');
    expect(inHtml).not.toContain('$12.9');

    const missingDirection = renderToStaticMarkup(
      <>
        <RouteFareSubtitle
          route={inward}
          locale="zh-HK"
          fares={farePayload({ 'KMB:101:O:2': 12.9 })}
        />
        <RouteFareFootnote
          route={inward}
          locale="zh-HK"
          fares={farePayload({ 'KMB:101:O:2': 12.9 })}
        />
      </>,
    );
    expect(missingDirection).toBe('');
  });

  it('MTR / LRT：即使伪造 key 也不显示副标题与脚注', () => {
    const forgedFares = farePayload({
      'MTR:TWL:DOWN:DT': 99,
      'LRT:505:UP:1': 88,
    });
    const mtr = fareRoute({
      id: 'MTR:TWL:DOWN:DT',
      operator: 'MTR',
      mode: 'mtr',
      routeNumber: 'TWL',
    });
    const lrt = fareRoute({
      id: 'LRT:505:UP:1',
      operator: 'LRT',
      mode: 'lrt',
      routeNumber: '505',
    });

    for (const route of [mtr, lrt]) {
      const html = renderToStaticMarkup(
        <>
          <RouteFareSubtitle route={route} locale="zh-HK" fares={forgedFares} />
          <RouteFareFootnote route={route} locale="zh-HK" fares={forgedFares} />
        </>,
      );
      expect(html).toBe('');
      expect(html).not.toContain('成人全程');
      expect(html).not.toContain('成人參考票價');
    }
  });

  it('未匹配 / ambiguous 缺失 key：静默隐藏副标题与脚注，不展示任何票价文案', () => {
    const route = fareRoute({ id: 'KMB:MISSING:O:85', routeNumber: 'MISSING' });
    const fares = farePayload({ 'KMB:101:O:2': 12.9 });

    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(
        <>
          <RouteFareSubtitle route={route} locale={locale} fares={fares} />
          <RouteFareFootnote route={route} locale={locale} fares={fares} />
        </>,
      );
      expect(html).toBe('');
    }

    const loading = renderToStaticMarkup(
      <>
        <RouteFareSubtitle route={fareRoute()} locale="zh-HK" fares={null} />
        <RouteFareFootnote route={fareRoute()} locale="zh-HK" fares={null} />
      </>,
    );
    expect(loading).toBe('');
  });
});
