import type { ComponentType, MouseEvent, SVGProps } from 'react';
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
  /** 移动端输入态/软键盘弹出时隐藏悬浮底栏，避免被键盘顶起遮挡搜索结果 */
  hidden?: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * iOS 26 悬浮 Liquid Glass 胶囊 Dock：
 * - 居中悬浮，左右 20px 呼吸边距，底部避开安全区
 * - 选中态由单一内嵌磨砂胶囊 GPU translateX 平滑滑移，不闪烁
 * - 点击当前已激活 Tab 平滑回到顶部；切换 Tab 的滚动记忆由 App 外壳维护
 * - 严格保持 3 Tab 顺序：附近 | 收藏 | 搜索
 */
export function BottomTabBar({ activeTab, locale, hidden = false }: BottomTabBarProps) {
  const activeIndex = Math.max(
    0,
    BOTTOM_TAB_CONFIG.findIndex((item) => item.tab === activeTab),
  );

  const handleTabClick = (event: MouseEvent<HTMLAnchorElement>, tab: AppTab): void => {
    if (tab !== activeTab) return;
    event.preventDefault();
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <nav
      aria-label={translate(locale, 'nav.label')}
      aria-hidden={hidden || undefined}
      className={`pointer-events-none fixed inset-x-0 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 flex justify-center px-5 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${
        hidden ? 'translate-y-3 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <ul
        className={`liquid-glass relative grid h-[62px] w-full max-w-[360px] grid-cols-3 items-stretch rounded-full p-1 ${
          hidden ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
      >
        <span
          aria-hidden="true"
          className="segment-thumb-motion pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-white/85 shadow-[0_1px_4px_rgba(0,0,0,0.08)] dark:bg-white/[0.12]"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {BOTTOM_TAB_CONFIG.map(({ tab, labelKey, Icon }) => {
          const active = tab === activeTab;
          return (
            <li key={tab} className="min-w-0">
              <a
                href={toTabHash(tab)}
                aria-current={active ? 'page' : undefined}
                onClick={(event) => handleTabClick(event, tab)}
                className={`pressable relative z-10 flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[11px] tracking-[0.005em] ${
                  active
                    ? 'font-bold text-[var(--color-text)]'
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
