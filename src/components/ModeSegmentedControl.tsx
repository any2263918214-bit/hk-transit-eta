import { translate } from '../i18n';
import { UI_MODES, type UiModeFilter } from '../utils/modeFilter';
import type { Locale } from '../types/transit';

const SEGMENT_LABEL_KEYS = {
  bus: 'mode.bus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
} as const;

export interface ModeSegmentedControlProps {
  value: UiModeFilter;
  onChange: (value: UiModeFilter) => void;
  locale: Locale;
  className?: string;
}

/**
 * iOS 26 胶囊分段控制：
 * - 圆角轨道 bg-[var(--color-track)]，内部 3 等分「巴士 | 港鐵 | 輕鐵」
 * - 激活滑块 rounded-full，浅色纯白 + 极轻阴影 / 深色 #323236 + 顶部高光
 */
export function ModeSegmentedControl({
  value,
  onChange,
  locale,
  className = '',
}: ModeSegmentedControlProps) {
  const activeIndex = Math.max(0, (UI_MODES as readonly string[]).indexOf(value));
  return (
    <div
      role="group"
      aria-label={translate(locale, 'filter.label')}
      className={`relative grid h-11 grid-cols-3 rounded-full bg-[var(--color-track)] p-1 ${className}`}
    >
      <span
        aria-hidden="true"
        className="segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full transition-transform duration-200 ease-out"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />
      {UI_MODES.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={`relative z-10 h-full rounded-full px-1 text-[14px] transition-transform duration-150 active:scale-[0.97] ${
              active
                ? 'font-bold text-[var(--color-text)]'
                : 'font-semibold text-[var(--color-text-muted)]'
            }`}
          >
            {translate(locale, SEGMENT_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}