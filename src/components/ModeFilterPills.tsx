import { translate } from '../i18n';
import { UI_MODES, type UiModeFilter } from '../utils/modeFilter';
import type { Locale } from '../types/transit';

const FILTER_LABEL_KEYS = {
  bus: 'mode.bus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
} as const;

export interface ModeFilterPillsProps {
  value: UiModeFilter;
  onChange: (value: UiModeFilter) => void;
  locale: Locale;
  className?: string;
}

/**
 * 搜索页紧凑 3 制式胶囊：巴士 / 港鐵 / 輕鐵。
 * 支持再次点击当前激活项取消筛选（回退 'all' 显示全部）。
 */
export function ModeFilterPills({ value, onChange, locale, className = '' }: ModeFilterPillsProps) {
  return (
    <div
      role="group"
      aria-label={translate(locale, 'filter.label')}
      className={`no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5 ${className}`}
    >
      {UI_MODES.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? 'all' : option)}
            className={`inline-flex min-h-10 shrink-0 items-center justify-center rounded-full px-4 text-[13px] tracking-[0.005em] transition-transform duration-150 active:scale-[0.97] ${
              active
                ? 'bg-[var(--color-text)] font-bold text-[var(--color-bg)]'
                : 'bg-[var(--color-track)] font-semibold text-[var(--color-text-muted)]'
            }`}
          >
            {translate(locale, FILTER_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}