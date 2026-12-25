import { translate } from '../i18n';
import type { Locale } from '../types/transit';

/** 全站统一的四种班次倒计时状态 + 加载骨架 */
export type EtaCountdownState =
  | { kind: 'loading'; pulse?: boolean }
  | { kind: 'arriving' }
  | { kind: 'minutes'; minutes: number; scheduled?: boolean }
  | { kind: 'none'; label: string };

export interface EtaCountdownProps {
  state: EtaCountdownState;
  locale: Locale;
  /** end：行尾右对齐；center：路线时间轴三列等分中居中堆叠 */
  align?: 'end' | 'center';
  className?: string;
}

/**
 * 班次倒计时列（固定最小宽度 68px，严禁不同状态跳宽）：
 * - 即将：23px Extrabold 皇家蓝「即将」+ 12px Bold 主色「到站」
 * - 实时分钟：25px Extrabold 皇家蓝 tabular-nums + 12px Bold 主色「分钟」
 * - 预定班次：数字上方 10px Bold 紧凑胶囊，数字与单位同实时
 * - 无班次 / 已收車 / 已離開：13px Medium 静音灰，垂直居中
 */
export function EtaCountdown({
  state,
  locale,
  align = 'end',
  className = '',
}: EtaCountdownProps) {
  const alignClass =
    align === 'center' ? 'items-center text-center' : 'items-end text-right';

  if (state.kind === 'loading') {
    const pulseClass = state.pulse ? 'animate-pulse' : '';
    return (
      <div
        aria-hidden="true"
        className={`flex min-w-[68px] shrink-0 flex-col justify-center ${alignClass} ${className}`}
      >
        <span className={`block h-[22px] w-9 rounded-md bg-[var(--color-fill)] ${pulseClass}`} />
        <span className={`mt-1 block h-[9px] w-6 rounded bg-[var(--color-fill)] ${pulseClass}`} />
      </div>
    );
  }

  if (state.kind === 'none') {
    return (
      <div
        className={`flex min-w-[68px] shrink-0 flex-col justify-center ${alignClass} ${className}`}
      >
        <span className="text-eta-none whitespace-nowrap">{state.label}</span>
      </div>
    );
  }

  if (state.kind === 'arriving') {
    return (
      <div
        className={`flex min-w-[68px] shrink-0 flex-col justify-center tabular-nums ${alignClass} ${className}`}
      >
        <span className="text-eta-arriving whitespace-nowrap">
          {translate(locale, 'eta.arrivingTop')}
        </span>
        <span className="text-eta-sublabel mt-1 whitespace-nowrap">
          {translate(locale, 'eta.arrivingBottom')}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`flex min-w-[68px] shrink-0 flex-col justify-center tabular-nums ${alignClass} ${className}`}
    >
      {state.scheduled ? (
        <span className="eta-scheduled-pill mb-1">{translate(locale, 'eta.scheduledBadge')}</span>
      ) : null}
      <span className="text-countdown-number">{state.minutes}</span>
      <span className="text-eta-sublabel mt-1 whitespace-nowrap">
        {translate(locale, 'eta.unit')}
      </span>
    </div>
  );
}
