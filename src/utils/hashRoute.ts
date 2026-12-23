/**
 * Hash 路由（ADR-002）。
 * 主页面严格锁定 3 个 Tab，底栏顺序固定为：附近 / 收藏 / 搜索。
 * 不引入 react-router 等路由库。
 * URL 形如 `#/nearby`、`#/favorites`、`#/search`，未知值一律回退到附近页。
 */
export const APP_TABS = ['nearby', 'favorites', 'search'] as const;

export type AppTab = (typeof APP_TABS)[number];

export const DEFAULT_TAB: AppTab = 'nearby';

export function isAppTab(value: string): value is AppTab {
  return (APP_TABS as readonly string[]).includes(value);
}

/** 从 location.hash 解析当前 Tab；非法/空值回退 DEFAULT_TAB */
export function parseTabFromHash(hash: string): AppTab {
  const firstSegment = hash.replace(/^#\/?/, '').split(/[/?]/)[0]?.toLowerCase() ?? '';
  return isAppTab(firstSegment) ? firstSegment : DEFAULT_TAB;
}

export function toTabHash(tab: AppTab): string {
  return `#/${tab}`;
}
