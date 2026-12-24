import { translate } from '../i18n';
import { TRANSPORT_MODES } from '../stores/filterStore';
import type { Locale, TransportMode } from '../types/transit';

const SEGMENT_LABEL_KEYS = {
  bus: 'mode.bus',
  minibus: 'mode.minibus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
} as const;

export interface ModeSegmentedControlProps {
  value: TransportMode;
  onChange: (value: TransportMode) => void;
  locale: Locale;
  className?: string;
}

/**
 * 附近页顶部分段切换器：白色圆角容器内 4 等分
 * 「巴士 | 小巴 | 港鐵 | 輕鐵」，选中项为黑青实心底 + 粗白字。
 */
export function ModeSegmentedControl({
  value,
  onChange,
  locale,
  className = '',
}: ModeSegmentedControlProps) {
  return (
    <div
      role="group"
      aria-label={translate(locale, 'filter.label')}
      className={`grid h-[42px] grid-cols-4 gap-1 rounded-full border border-black/[0.04] bg-[var(--color-surface)] p-1 shadow-[0_1px_2px_rgba(17,24,39,0.04)] ${className}`}
    >
      {TRANSPORT_MODES.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={`h-full rounded-full px-1 text-[14px] transition-colors ${
              active
                ? 'bg-[var(--color-segment-active)] font-bold text-[var(--color-surface)]'
                : 'font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {translate(locale, SEGMENT_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}
