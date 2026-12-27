import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FavoriteActionsSheet,
  SwipeableFavoriteRow,
} from '../pages/FavoritesPage';
import { useFavoritesStore } from '../stores/favoritesStore';
import type { EtaFetchResult, FavoriteItem, LocalizedText } from '../types/transit';
import {
  SWIPE_ACTIONS_WIDTH,
  SWIPE_FLICK_VELOCITY,
  SWIPE_LOCK_DISTANCE,
  SWIPE_OPEN_THRESHOLD,
  dampedSwipeOffset,
  reduceSwipeOpen,
  shouldCloseOpenSwipeRow,
  shouldOpenSwipeRow,
} from './swipeFavorites';

const NOW = Date.parse('2026-12-27T10:02:59Z');
const noop = () => undefined;
const text = (value: string): LocalizedText => ({ zhHant: value, zhHans: value, en: value });

const stopFavorite = (id: string): FavoriteItem => ({
  id,
  kind: 'stop',
  createdAt: NOW,
  operator: 'MTR',
  mode: 'mtr',
  stopId: `MTR:${id}`,
  stopName: text(`站 ${id}`),
});

const routeFavorite = (id: string): FavoriteItem => ({
  id,
  kind: 'route_stop',
  createdAt: NOW,
  operator: 'KMB',
  mode: 'bus',
  routeId: 'KMB:31:O:1',
  routeNumber: '31',
  stopId: `KMB:${id}`,
  serviceType: '1',
  bound: 'O',
  dest: { zhHant: '石籬(循環線)', zhHans: '石篱(循环线)', en: 'Shek Lei (Circular)' },
  stopName: { zhHant: '葵涌屏麗徑', zhHans: '葵涌屏丽径', en: 'Kwai Chung Ping Lai Path' },
});

const trips: EtaFetchResult = {
  status: 'ok',
  fetchedAt: NOW,
  source: 'test',
  items: [1, 2, 3].map((seq) => ({
    seq,
    etaTimestamp: new Date(NOW + seq * 300_000).toISOString(),
    minutesLeft: seq * 4,
    isScheduled: seq === 2,
    dataClass: seq === 2 ? 'B_STATIC' : 'A_REALTIME',
    routeNumber: '31',
    direction: '石籬(循環線)',
  })),
};

beforeEach(() => {
  useFavoritesStore.setState({ favorites: [] });
});

describe('favoritesStore.pinFavorite 与删除撤销闭环', () => {
  it('置顶到首位、跨类型置顶、已在首位/未知 id 幂等', () => {
    const store = useFavoritesStore.getState();
    store.addFavorite(routeFavorite('a'));
    store.addFavorite(stopFavorite('b'));
    store.addFavorite(stopFavorite('c'));
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['a', 'b', 'c']);

    useFavoritesStore.getState().pinFavorite('c');
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['c', 'a', 'b']);

    const snapshot = useFavoritesStore.getState().favorites;
    useFavoritesStore.getState().pinFavorite('c');
    expect(useFavoritesStore.getState().favorites).toBe(snapshot);
    useFavoritesStore.getState().pinFavorite('missing');
    expect(useFavoritesStore.getState().favorites).toBe(snapshot);

    useFavoritesStore.getState().pinFavorite('b');
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('置顶后点击删除再点撤销：按原索引恢复', () => {
    useFavoritesStore.getState().addFavorite(stopFavorite('a'));
    useFavoritesStore.getState().addFavorite(stopFavorite('b'));
    useFavoritesStore.getState().addFavorite(stopFavorite('c'));
    useFavoritesStore.getState().pinFavorite('c');
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['c', 'a', 'b']);

    const removed = useFavoritesStore.getState().favorites[1]!;
    useFavoritesStore.getState().removeFavorite(removed.id);
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['c', 'b']);

    useFavoritesStore.getState().restoreFavorite(removed, 1);
    expect(useFavoritesStore.getState().favorites.map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('左滑手势纯逻辑', () => {
  it('阈值：144 / 56 / 8 / 0.45', () => {
    expect(SWIPE_ACTIONS_WIDTH).toBe(144);
    expect(SWIPE_OPEN_THRESHOLD).toBe(56);
    expect(SWIPE_LOCK_DISTANCE).toBe(8);
    expect(SWIPE_FLICK_VELOCITY).toBe(0.45);
  });

  it('松手吸附：左滑超过 56px 或左滑速度足够快才展开', () => {
    expect(shouldOpenSwipeRow(-SWIPE_OPEN_THRESHOLD - 0.1, 0)).toBe(true);
    expect(shouldOpenSwipeRow(-SWIPE_OPEN_THRESHOLD + 0.1, 0)).toBe(false);
    expect(shouldOpenSwipeRow(-SWIPE_LOCK_DISTANCE + 1, -2)).toBe(false);
    expect(shouldOpenSwipeRow(-SWIPE_LOCK_DISTANCE, -SWIPE_FLICK_VELOCITY)).toBe(true);
    expect(shouldOpenSwipeRow(-SWIPE_LOCK_DISTANCE, -SWIPE_FLICK_VELOCITY + 0.01)).toBe(false);
    expect(shouldOpenSwipeRow(12, 0)).toBe(false);
  });

  it('已展开行回拖：过半或右滑速度足够快时收起', () => {
    expect(shouldCloseOpenSwipeRow(-SWIPE_ACTIONS_WIDTH, 0)).toBe(false);
    expect(shouldCloseOpenSwipeRow(-SWIPE_ACTIONS_WIDTH / 2 - 0.01, 0)).toBe(false);
    expect(shouldCloseOpenSwipeRow(-SWIPE_ACTIONS_WIDTH / 2, 0)).toBe(true);
    expect(shouldCloseOpenSwipeRow(-SWIPE_ACTIONS_WIDTH + 20, SWIPE_FLICK_VELOCITY)).toBe(true);
    expect(shouldCloseOpenSwipeRow(-SWIPE_ACTIONS_WIDTH + 20, SWIPE_FLICK_VELOCITY - 0.01)).toBe(false);
  });

  it('橡皮筋阻尼：1:1 区间保持原值，越界非线性增长', () => {
    expect(dampedSwipeOffset(-100)).toBe(-100);
    expect(dampedSwipeOffset(-SWIPE_ACTIONS_WIDTH)).toBe(-SWIPE_ACTIONS_WIDTH);
    expect(dampedSwipeOffset(0)).toBe(0);
    const right = dampedSwipeOffset(80);
    expect(right).toBeGreaterThan(0);
    expect(right).toBeLessThan(80);
    expect(dampedSwipeOffset(160)).toBeGreaterThan(right);
    const overLeft = dampedSwipeOffset(-(SWIPE_ACTIONS_WIDTH + 80));
    expect(overLeft).toBeLessThan(-SWIPE_ACTIONS_WIDTH);
    expect(overLeft).toBeGreaterThan(-(SWIPE_ACTIONS_WIDTH + 80));
    expect(dampedSwipeOffset(-(SWIPE_ACTIONS_WIDTH + 160))).toBeLessThan(overLeft);
    expect(dampedSwipeOffset(-99999)).toBeGreaterThan(-SWIPE_ACTIONS_WIDTH - 161);
  });

  it('单行互斥：仅允许 1 行展开，切换行替换旧行', () => {
    let openId: string | null = null;
    openId = reduceSwipeOpen(openId, { type: 'open', id: 'a' });
    expect(openId).toBe('a');
    openId = reduceSwipeOpen(openId, { type: 'open', id: 'a' });
    expect(openId).toBe('a');
    openId = reduceSwipeOpen(openId, { type: 'open', id: 'b' });
    expect(openId).toBe('b');
    openId = reduceSwipeOpen(openId, { type: 'close', id: 'a' });
    expect(openId).toBe('b');
    openId = reduceSwipeOpen(openId, { type: 'close', id: 'b' });
    expect(openId).toBeNull();
    openId = reduceSwipeOpen(openId, { type: 'open', id: 'c' });
    expect(reduceSwipeOpen(openId, { type: 'closeAll' })).toBeNull();
  });
});

describe('FavoriteActionsSheet：极简 3 层抽屉', () => {
  const renderSheet = (item: FavoriteItem | null, locale: 'zh-HK' | 'zh-CN' | 'en' = 'zh-HK') =>
    renderToStaticMarkup(
      <FavoriteActionsSheet
        item={item}
        etaResult={item?.kind === 'route_stop' ? trips : null}
        locale={locale}
        refreshing={false}
        refreshed={false}
        onClose={noop}
        onRefresh={noop}
        onOpenTarget={noop}
      />,
    );

  it('路线抽屉只保留统一头部 + 3 列班次卡 + 通栏主按钮，无备注输入与排序/移除三按钮', () => {
    const html = renderSheet(routeFavorite('S1'));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('往 石籬(循環線)');
    expect(html).toContain('葵涌屏麗徑');
    expect(html).toContain('aria-label="重新整理"');
    expect((html.match(/aria-label="關閉"/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(html).toContain('第 1 班 · 實時');
    expect(html).toContain('第 2 班 · 預定');
    expect((html.match(/data-fav-eta-cell="true"/g) ?? []).length).toBe(3);
    expect(html).toContain('查看沿途各站');
    expect(html).toContain('h-12 w-full rounded-full');
    expect(html).not.toContain('favorite-label-input');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('上移');
    expect(html).not.toContain('下移');
    expect(html).not.toContain('移除');
    expect(html).not.toContain('儲存');
    expect(html).not.toContain('備註');
  });

  it('站点收藏不渲染班次卡，主按钮为查看全站实时到站；空 item 不渲染', () => {
    const html = renderSheet(stopFavorite('TSW'));
    expect(html).toContain('站 TSW');
    expect(html).not.toContain('data-fav-eta-cell="true"');
    expect(html).toContain('查看全站實時到站');
    expect(html).not.toContain('favorite-label-input');
    expect(html).not.toContain('上移');
    expect(html).not.toContain('下移');
    expect(html).not.toContain('移除');
    expect(renderSheet(null)).toBe('');
  });
});

describe('SwipeableFavoriteRow：原生 iOS 手感左滑操作', () => {
  const renderRow = ({
    open = false,
    isFirst = false,
    locale = 'zh-HK' as 'zh-HK' | 'zh-CN' | 'en',
  }: { open?: boolean; isFirst?: boolean; locale?: 'zh-HK' | 'zh-CN' | 'en' } = {}) =>
    renderToStaticMarkup(
      <SwipeableFavoriteRow
        id="row-1"
        open={open}
        isFirst={isFirst}
        locale={locale}
        ariaName="31 葵涌屏麗徑"
        onOpen={noop}
        onClose={noop}
        onPin={noop}
        onDelete={noop}
      >
        <button type="button" data-swipe-primary="true">行内容</button>
      </SwipeableFavoriteRow>,
    );

  it('底层操作区 144px：置顶/删除各 72px、全高、触控热区 >=44px，使用 accent/red 白字', () => {
    const html = renderRow({ open: true });
    expect(html).toContain('w-[144px]');
    expect((html.match(/w-\[72px\]/g) ?? []).length).toBe(2);
    expect((html.match(/min-h-11/g) ?? []).length).toBe(2);
    expect((html.match(/h-full/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('bg-[var(--accent-fill)]');
    expect(html).toContain('bg-[var(--red-fill)]');
    expect((html.match(/text-white/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('data-swipe-action="pin"');
    expect(html).toContain('data-swipe-action="delete"');
    expect(html).toContain('aria-label="置頂 31 葵涌屏麗徑"');
    expect(html).toContain('aria-label="刪除 31 葵涌屏麗徑"');
    expect(html).toContain('>置頂<');
    expect(html).toContain('>刪除<');
  });

  it('收起态 aria-hidden/tabIndex=-1；展开态可达；首位置顶禁用并显示已在頂部', () => {
    const closed = renderRow({ open: false });
    expect(closed).toContain('aria-hidden="true"');
    expect((closed.match(/tabindex="-1"/g) ?? []).length).toBeGreaterThanOrEqual(2);

    const open = renderRow({ open: true });
    expect(open).toContain('aria-hidden="false"');
    expect((open.match(/tabindex="0"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(open).not.toContain('disabled=""');
    expect(open).toContain('>置頂<');

    const firstOpen = renderRow({ open: true, isFirst: true });
    expect(firstOpen).toContain('aria-label="31 葵涌屏麗徑 已在頂部"');
    expect(firstOpen).toContain('disabled=""');
    expect(firstOpen).toContain('>已在頂部<');
    expect(firstOpen).toContain('data-swipe-action="delete"');
  });

  it('三语文案与键盘兜底（ArrowLeft / aria-keyshortcuts）', () => {
    const cn = renderRow({ open: true, locale: 'zh-CN' });
    expect(cn).toContain('>置顶<');
    expect(cn).toContain('>删除<');
    expect(cn).toContain('aria-label="置顶 31 葵涌屏麗徑"');

    const en = renderRow({ open: true, locale: 'en' });
    expect(en).toContain('>Pin<');
    expect(en).toContain('>Delete<');
    expect(en).toContain('aria-label="Pin 31 葵涌屏麗徑 to top"');
    expect(en).toContain('aria-label="Delete 31 葵涌屏麗徑"');

    const html = renderRow({ open: false });
    expect(html).toContain('aria-keyshortcuts="ArrowLeft"');
    expect(html).toContain('data-swipe-content="true"');
    expect(html).toContain('swipe-row-foreground');
  });
});
