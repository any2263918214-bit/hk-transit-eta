import type { OperatorCode, TransportMode } from '../types/transit';

/** 港铁各重铁线路官方品牌色（未收录线路回退 #0052A5） */
const MTR_LINE_COLORS: Record<string, string> = {
  TWL: '#E2231A',
  ISL: '#007DC5',
  KTL: '#00AB4E',
  EAL: '#53B7E8',
  TML: '#9A3B26',
  TKL: '#7D499D',
  SIL: '#B5BD00',
  DRL: '#F173AC',
  AEL: '#00888E',
  TCL: '#F7943E',
};

export const DEFAULT_MTR_BADGE_COLOR = '#0052A5';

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
