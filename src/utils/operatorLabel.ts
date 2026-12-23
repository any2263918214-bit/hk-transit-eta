import type { OperatorCode, TransportMode } from '../types/transit';

/**
 * 是否显示运营商短标签。
 * 港铁重铁 / 轻铁的制式徽章文字（港鐵 / 輕鐵）已等同运营商名，避免同一行重复两次。
 */
export function showOperatorLabel(operator: OperatorCode, mode: TransportMode): boolean {
  if (operator === 'MTR' && mode === 'mtr') return false;
  if (operator === 'LRT' && mode === 'lrt') return false;
  return true;
}
