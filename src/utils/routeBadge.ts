import type { OperatorCode, TransportMode } from '../types/transit';

/** 港铁各重铁线路官方品牌色（未收录线路回退 #0052A5；ISL/AEL 微调以达 WCAG AA） */
const MTR_LINE_COLORS: Record<string, string> = {
  TWL: '#E2231A',
  ISL: '#0077BC',
  KTL: '#00AB4E',
  EAL: '#53B7E8',
  TML: '#9A3B26',
  TKL: '#7D499D',
  SIL: '#B5BD00',
  DRL: '#F173AC',
  AEL: '#008288',
  TCL: '#F7943E',
};

export const DEFAULT_MTR_BADGE_COLOR = '#0052A5';

/** 路线号胶囊高对比文字色：按底色相对亮度自动择优，保证 ≥ 4.5:1 */
export const BADGE_TEXT_DARK = '#111827';
export const BADGE_TEXT_LIGHT = '#FFFFFF';

/**
 * CSS 变量底色在 JS 侧的对应色值，仅用于计算文字色。
 * 与 src/index.css 的 --color-badge-* 令牌保持一致；这些底色在浅/深色下
 * 均选择同一种文字色（bus/minibus 用白字，lrt 用深色字）。
 */
const BADGE_VAR_HEX: Record<string, string> = {
  'var(--color-badge-bus)': '#dc2626',
  'var(--color-badge-minibus)': '#15803d',
  'var(--color-badge-lrt)': '#c48a00',
};

/** 港铁线路号 → 官方线色；未知线路返回兜底蓝 */
export function mtrLineColor(lineCode: string): string {
  const key = lineCode.trim().toUpperCase();
  return MTR_LINE_COLORS[key] ?? DEFAULT_MTR_BADGE_COLOR;
}

/**
 * 路线号胶囊底色：
 * - 巴士（KMB/LWB/CTB/NLB/MTR Bus）→ 红
 * - 专线小巴 → 绿
 * - 轻铁 → 琥珀
 * - 港铁 → 按官方线色（兜底 #0052A5）
 */
export function routeBadgeBackground(
  operator: OperatorCode,
  mode: TransportMode,
  routeNumber: string,
): string {
  void operator;
  switch (mode) {
    case 'bus':
      return 'var(--color-badge-bus)';
    case 'minibus':
      return 'var(--color-badge-minibus)';
    case 'lrt':
      return 'var(--color-badge-lrt)';
    case 'mtr':
      return mtrLineColor(routeNumber);
  }
}

function hexToRgb(hex: string): [number, number, number] | null {
  const normalized = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return null;
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function channelToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

/** 相对亮度（WCAG 2.x） */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelToLinear(rgb[0]) + 0.7152 * channelToLinear(rgb[1]) + 0.0722 * channelToLinear(rgb[2]);
}

/** 两色对比度（1–21） */
export function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** 按背景相对亮度选择深色字或白字，取对比度更高者 */
export function pickBadgeTextColor(background: string): string {
  if (!hexToRgb(background)) return BADGE_TEXT_LIGHT;
  return contrastRatio(BADGE_TEXT_DARK, background) >= contrastRatio(BADGE_TEXT_LIGHT, background)
    ? BADGE_TEXT_DARK
    : BADGE_TEXT_LIGHT;
}

/** 某条路线胶囊实际应使用的文字色 */
export function routeBadgeTextColor(
  operator: OperatorCode,
  mode: TransportMode,
  routeNumber: string,
): string {
  const background = routeBadgeBackground(operator, mode, routeNumber);
  return pickBadgeTextColor(BADGE_VAR_HEX[background] ?? background);
}
