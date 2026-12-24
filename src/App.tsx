import { useEffect, useState } from 'react';
import { BottomTabBar } from './components/BottomTabBar';
import { OfflineBanner } from './components/StatusViews';
import { useGeolocation, type GeolocationState } from './hooks/useGeolocation';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { translate } from './i18n';
import { FavoritesPage } from './pages/FavoritesPage';
import { NearbyPage } from './pages/NearbyPage';
import { SearchPage } from './pages/SearchPage';
import { useLocaleStore } from './stores/localeStore';
import { parseTabFromHash, type AppTab } from './utils/hashRoute';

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
  const locale = useLocaleStore((state) => state.locale);
  const isOnline = useOnlineStatus();
  const geo = useGeolocation();

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, 'app.title');
  }, [locale]);

  useEffect(() => {
    const handleHashChange = () => setTab(parseTabFromHash(window.location.hash));
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  return (
    <div className="min-h-dvh w-full overflow-x-hidden bg-bg text-ink">
      {!isOnline ? <OfflineBanner locale={locale} /> : null}

      <main className="mx-auto w-full max-w-lg pb-[calc(6.25rem+env(safe-area-inset-bottom))]">
        {renderTab(tab, geo)}
      </main>

      <BottomTabBar activeTab={tab} locale={locale} />
    </div>
  );
}
