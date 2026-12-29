import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlightStatusBar } from './components/AlightReminderControls';
import { BottomTabBar } from './components/BottomTabBar';
import { OfflineBanner } from './components/StatusViews';
import { useGeolocation, type GeolocationState } from './hooks/useGeolocation';
import { useKeyboardOpen } from './hooks/useKeyboardOpen';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { translate } from './i18n';
import { FavoritesPage } from './pages/FavoritesPage';
import { NearbyPage } from './pages/NearbyPage';
import { SearchPage } from './pages/SearchPage';
import { useLocaleStore } from './stores/localeStore';
import { useFavoritesStore } from './stores/favoritesStore';
import { syncNativeWidgetFavorites } from './utils/nativeAlarm';
import { parseTabFromHash, type AppTab } from './utils/hashRoute';
import { tabScrollMemory } from './utils/tabScrollMemory';

/**
 * 应用外壳。
 * 严格锁定 3 个 Tab，底栏顺序：附近 / 收藏 / 搜索；不提供第 4 个入口或侧边抽屉菜单。
 * 各页面自持 TopBar（标题 / 副标题 / 操作区 / 语言切换归属页面），外壳只负责 Tab 路由与底栏。
 */
function renderTab(tab: AppTab, geo: GeolocationState) {
  switch (tab) {
    case 'nearby':
      return <NearbyPage geo={geo} />;
    case 'favorites':
      return <FavoritesPage />;
    case 'search':
      return <SearchPage />;
  }
}

export default function App() {
  const [tab, setTab] = useState<AppTab>(() => parseTabFromHash(window.location.hash));
  const tabRef = useRef(tab);
  const pendingScrollRef = useRef<{ tab: AppTab; y: number } | null>(null);
  const locale = useLocaleStore((state) => state.locale);
  const isOnline = useOnlineStatus();
  const geo = useGeolocation();
  const keyboardOpen = useKeyboardOpen();

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, 'app.title');
  }, [locale]);

  useEffect(() => {
    // 由应用统一恢复各 Tab 滚动位置，避免浏览器原生 hash 滚动恢复与异步内容加载竞争
    if (typeof window === 'undefined' || !('scrollRestoration' in window.history)) return;
    const previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = previousRestoration;
    };
  }, []);

  useEffect(() => {
    const syncWidgetFavorites = (favorites: Parameters<typeof syncNativeWidgetFavorites>[0]) => {
      void syncNativeWidgetFavorites(favorites).catch(() => undefined);
    };
    syncWidgetFavorites(useFavoritesStore.getState().favorites);
    return useFavoritesStore.subscribe((state, previousState) => {
      if (state.favorites !== previousState.favorites) {
        syncWidgetFavorites(state.favorites);
      }
    });
  }, []);

  useEffect(() => {
    const handleHashChange = () => {
      const next = parseTabFromHash(window.location.hash);
      const previous = tabRef.current;
      if (next === previous) return;
      tabScrollMemory.set(previous, window.scrollY);
      pendingScrollRef.current = { tab: next, y: tabScrollMemory.get(next) };
      tabRef.current = next;
      setTab(next);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    if (!pending || pending.tab !== tab) return;
    pendingScrollRef.current = null;
    if (pending.y <= 0) {
      window.scrollTo(0, 0);
      return;
    }
    // 附近页等数据异步加载完成前文档高度不足，逐帧重试直到可滚动到目标位置
    let cancelled = false;
    let frame = 0;
    const startedAt = performance.now();
    const tryRestore = (): void => {
      if (cancelled) return;
      window.scrollTo(0, pending.y);
      const reached = Math.abs(window.scrollY - pending.y) <= 2;
      const timedOut = performance.now() - startedAt > 1000;
      if (!reached && !timedOut) {
        frame = requestAnimationFrame(tryRestore);
      }
    };
    frame = requestAnimationFrame(tryRestore);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [tab]);

  return (
    <div className="flex min-h-dvh w-full flex-col overflow-x-hidden bg-bg text-ink">
      {!isOnline ? <OfflineBanner locale={locale} /> : null}
      <AlightStatusBar locale={locale} />

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col [overflow-anchor:none]">
        {renderTab(tab, geo)}
      </main>

      <BottomTabBar activeTab={tab} locale={locale} hidden={keyboardOpen} />
    </div>
  );
}
