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
            className={`min-h-11 shrink-0 rounded-full border px-4 text-[13px] font-semibold transition-colors ${
              active
                ? 'border-transparent bg-[var(--color-segment-active)] text-[var(--color-surface)]'
                : 'border-[var(--color-divider)] bg-[var(--color-surface)] text-[var(--color-text)]'
            }`}
          >
            {translate(locale, FILTER_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}