import type { ComponentType, SVGProps } from 'react';
import { translate, type TranslationKey } from '../i18n';
import type { Locale } from '../types/transit';
import { toTabHash, type AppTab } from '../utils/hashRoute';
import { NearbyIcon, SearchIcon, StarIcon } from './icons';

interface TabConfig {
  tab: AppTab;
  labelKey: TranslationKey;
  Icon: ComponentType<SVGProps<SVGSVGElement> & { filled?: boolean }>;
}

/** 底部导航严格锁定 3 项，顺序固定为（左 → 右）：附近 / 收藏 / 搜索 */
const BOTTOM_TAB_CONFIG: readonly TabConfig[] = [
  { tab: 'nearby', labelKey: 'nav.nearby', Icon: NearbyIcon },
  { tab: 'favorites', labelKey: 'nav.favorites', Icon: StarIcon },
  { tab: 'search', labelKey: 'nav.search', Icon: SearchIcon },
];

export interface BottomTabBarProps {
  activeTab: AppTab;
  locale: Locale;
}

export function BottomTabBar({ activeTab, locale }: BottomTabBarProps) {
  return (
    <nav
      aria-label={translate(locale, 'nav.label')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-divider)] bg-[var(--color-surface)]/95 backdrop-blur"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-3 pb-[env(safe-area-inset-bottom)]">
        {BOTTOM_TAB_CONFIG.map(({ tab, labelKey, Icon }) => {
          const active = tab === activeTab;
          return (
            <li key={tab}>
              <a
                href={toTabHash(tab)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-2 text-[11px] transition-colors ${
                  active
                    ? 'font-bold text-[var(--color-text)]'
                    : 'font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                <Icon filled={active} className="h-[22px] w-[22px]" />
                <span>{translate(locale, labelKey)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
