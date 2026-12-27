import { BusIcon, LrtIcon, MtrIcon, type IconProps } from './icons';
import { translate } from '../i18n';
import { UI_MODES, type UiModeFilter } from '../utils/modeFilter';
import type { Locale } from '../types/transit';
import type { ComponentType } from 'react';

const FILTER_LABEL_KEYS = {
  bus: 'mode.bus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
} as const;

const FILTER_ICONS: Record<(typeof UI_MODES)[number], ComponentType<IconProps>> = {
  bus: BusIcon,
  mtr: MtrIcon,
  lrt: LrtIcon,
};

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
      className={`flex flex-wrap items-center gap-2 py-0.5 ${className}`}
    >
      {UI_MODES.map((option) => {
        const active = option === value;
        const Icon = FILTER_ICONS[option];
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? 'all' : option)}
            className={`pressable inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3.5 text-[13px] tracking-[0.005em] ${
              active
                ? 'border-transparent bg-[var(--color-text)] font-bold text-[var(--color-bg)]'
                : 'border-[var(--color-separator)] bg-[var(--color-surface)] font-semibold text-[var(--color-text)]'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="leading-none">{translate(locale, FILTER_LABEL_KEYS[option])}</span>
          </button>
        );
      })}
    </div>
  );
}
