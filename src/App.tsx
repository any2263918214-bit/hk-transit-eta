import { useEffect, useState } from 'react';
import { BottomTabBar } from './components/BottomTabBar';
import { OfflineBanner } from './components/StatusViews';
import { TopBar } from './components/TopBar';
import { useGeolocation, type GeolocationState } from './hooks/useGeolocation';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { translate, type TranslationKey } from './i18n';
import { FavoritesPage } from './pages/FavoritesPage';
import { NearbyPage } from './pages/NearbyPage';
import { SearchPage } from './pages/SearchPage';
import { useLocaleStore } from './stores/localeStore';
import { parseTabFromHash, type AppTab } from './utils/hashRoute';

/**
 * 应用外壳。
 * 严格锁定 3 个 Tab，底栏顺序：附近 / 收藏 / 搜索；不提供第 4 个入口或侧边抽屉菜单。
 * 站点详情与路线站序通过各 Tab 内的 BottomSheet 展示。
 */
const TAB_LABEL_KEYS: Record<AppTab, TranslationKey> = {
  nearby: 'nav.nearby',
  favorites: 'nav.favorites',
  search: 'nav.search',
};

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
  const setLocale = useLocaleStore((state) => state.setLocale);
  const isOnline = useOnlineStatus();
  const geo = useGeolocation();
  const locating = geo.status === 'idle' || geo.status === 'locating';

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
      <TopBar
        title={translate(locale, TAB_LABEL_KEYS[tab])}
        locale={locale}
        onLocaleChange={setLocale}
        onRelocate={tab === 'nearby' ? geo.requestLocation : undefined}
        locating={tab === 'nearby' && locating}
      />
      {!isOnline ? <OfflineBanner locale={locale} /> : null}

      <main className="mx-auto w-full max-w-lg px-4 pt-2 pb-[calc(6.25rem+env(safe-area-inset-bottom))]">
        {renderTab(tab, geo)}
      </main>

      <BottomTabBar activeTab={tab} locale={locale} />
    </div>
  );
}
