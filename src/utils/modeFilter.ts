import type { TransportMode } from '../types/transit';

/** UI 层制式筛选：'all' 仅用于搜索页，表示不过滤 */
export type UiModeFilter = 'all' | 'bus' | 'mtr' | 'lrt';

/** UI 可选的三段制式（巴士合并了大巴与专线小巴） */
export const UI_MODES = ['bus', 'mtr', 'lrt'] as const;

/** 判断底层制式是否命中 UI 筛选；'bus' 同时匹配 bus 与 minibus(GMB) */
export function matchesModeFilter(mode: TransportMode, filter: UiModeFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'bus':
      return mode === 'bus' || mode === 'minibus';
    case 'mtr':
      return mode === 'mtr';
    case 'lrt':
      return mode === 'lrt';
    default:
      return false;
  }
}

/**
 * 清洗持久化/外部传入的 UI 制式筛选：
 * - 旧版 'minibus' 无感迁移为合并后的 'bus'
 * - 'all' / 'bus' / 'mtr' / 'lrt' 原样返回
 * - 其余非法值回退为搜索页默认 'all'
 */
export function sanitizeModeFilter(raw: unknown): UiModeFilter {
  if (raw === 'minibus') return 'bus';
  if (raw === 'all' || raw === 'bus' || raw === 'mtr' || raw === 'lrt') return raw;
  return 'all';
}