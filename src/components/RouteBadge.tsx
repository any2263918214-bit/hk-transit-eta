import { memo } from 'react';
import type { OperatorCode, TransportMode } from '../types/transit';
import { routeBadgeBackground, routeBadgeTextColor } from '../utils/routeBadge';

export interface RouteBadgeProps {
  operator: OperatorCode;
  mode: TransportMode;
  routeNumber: string;
  className?: string;
}

/**
 * 高辨识度路线号徽章：
 * - 利落 8px 圆角扁平矩形：h-[30px] / 固定 56px / 高对比粗体 tabular-nums
 * - 巴士红、小巴绿、轻铁琥珀、港铁官方线色
 * - 港铁以双行紧凑显示 `MTR` + 线路号（如 TWL / EAL）
 */
function RouteBadgeComponent({ operator, mode, routeNumber, className = '' }: RouteBadgeProps) {
  const background = routeBadgeBackground(operator, mode, routeNumber);
  const textColor = routeBadgeTextColor(operator, mode, routeNumber);
  const text = routeNumber.trim() || '—';

  if (mode === 'mtr') {
    return (
      <span
        className={`inline-flex h-[30px] w-[56px] min-w-[56px] shrink-0 flex-col items-center justify-center rounded-[8px] px-2 leading-none ${className}`}
        style={{ backgroundColor: background, color: textColor }}
      >
        <span className="text-[7.5px] leading-none font-extrabold tracking-[0.08em]">MTR</span>
        <span className="mt-[2px] text-[11px] leading-none font-extrabold tracking-tight tabular-nums">
          {text}
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex h-[30px] w-[56px] min-w-[56px] shrink-0 items-center justify-center rounded-[8px] px-2 text-[15px] leading-none font-extrabold tracking-tight whitespace-nowrap tabular-nums ${className}`}
      style={{ backgroundColor: background, color: textColor }}
    >
      {text}
    </span>
  );
}

/** 路线号徽章在列表重渲染中保持稳定 */
export const RouteBadge = memo(RouteBadgeComponent);
