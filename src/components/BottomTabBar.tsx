import type { ComponentType, SVGProps } from 'react';
import { translate, type TranslationKey } from '../i18n';
import type { Locale } from '../types/transit';
import { toTabHash, type AppTab } from '../utils/hashRoute';
import { NearbyIcon, SearchIcon, StarIcon } from './icons';

interface TabConfig {
  tab: AppTab;
  labelKey: TranslationKey;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

/** 底部导航严格锁定 3 项：附近 / 搜索 / 收藏 */
const BOTTOM_TAB_CONFIG: readonly TabConfig[] = [
  { tab: 'nearby', labelKey: 'nav.nearby', Icon: NearbyIcon },
  { tab: 'search', labelKey: 'nav.search', Icon: SearchIcon },
  { tab: 'favorites', labelKey: 'nav.favorites', Icon: StarIcon },
];

export interface BottomTabBarProps {
  activeTab: AppTab;
  locale: Locale;
}

export function BottomTabBar({ activeTab, locale }: BottomTabBarProps) {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-3 pb-[env(safe-area-inset-bottom)]">
        {BOTTOM_TAB_CONFIG.map(({ tab, labelKey, Icon }) => {
          const active = tab === activeTab;
          return (
            <li key={tab}>
              <a
                href={toTabHash(tab)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-2 text-[11px] transition-colors ${
                  active ? 'text-accent' : 'text-muted hover:text-ink'
                }`}
              >
                <Icon className="h-6 w-6" />
                <span className={active ? 'font-semibold' : undefined}>
                  {translate(locale, labelKey)}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

