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

/**
 * iOS 26 悬浮 Liquid Glass 胶囊 Dock：
 * - 居中悬浮，左右 20px 呼吸边距，底部避开安全区
 * - 选中项包裹轻盈内嵌磨砂胶囊，图标为实心高对比
 * - 严格保持 3 Tab 顺序：附近 | 收藏 | 搜索
 */
export function BottomTabBar({ activeTab, locale }: BottomTabBarProps) {
  return (
    <nav
      aria-label={translate(locale, 'nav.label')}
      className="pointer-events-none fixed inset-x-0 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 flex justify-center px-5"
    >
      <ul className="liquid-glass pointer-events-auto grid h-[62px] w-full max-w-[360px] grid-cols-3 items-stretch rounded-full p-1">
        {BOTTOM_TAB_CONFIG.map(({ tab, labelKey, Icon }) => {
          const active = tab === activeTab;
          return (
            <li key={tab} className="min-w-0">
              <a
                href={toTabHash(tab)}
                aria-current={active ? 'page' : undefined}
                className={`flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[11px] tracking-[0.005em] transition-transform duration-150 active:scale-[0.96] ${
                  active
                    ? 'bg-white/85 font-bold text-[var(--color-text)] shadow-[0_1px_4px_rgba(0,0,0,0.08)] dark:bg-white/[0.12]'
                    : 'font-medium text-[var(--color-tab-inactive)]'
                }`}
              >
                <Icon filled={active} className="h-[21px] w-[21px]" />
                <span className="leading-none">{translate(locale, labelKey)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}