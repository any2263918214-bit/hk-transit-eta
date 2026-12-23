import { translate, type TranslationKey } from '../i18n';
import type { Locale } from '../types/transit';
import type { ModeFilter } from '../stores/filterStore';

const FILTER_OPTIONS: readonly ModeFilter[] = ['all', 'bus', 'minibus', 'mtr', 'lrt'];

const FILTER_LABEL_KEYS: Record<ModeFilter, TranslationKey> = {
  all: 'mode.all',
  bus: 'mode.bus',
  minibus: 'mode.minibus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
};

export interface ModeFilterPillsProps {
  value: ModeFilter;
  onChange: (value: ModeFilter) => void;
  locale: Locale;
  className?: string;
}

/** 横向可滚动制式筛选胶囊：全部 / 巴士 / 小巴 / 港铁 / 轻铁 */
export function ModeFilterPills({ value, onChange, locale, className = '' }: ModeFilterPillsProps) {
  return (
    <div
      role="group"
      aria-label={translate(locale, 'filter.label')}
      className={`no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 ${className}`}
    >
      {FILTER_OPTIONS.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors ${
              active
                ? 'border-ink bg-ink text-surface'
                : 'border-line bg-surface text-ink hover:border-muted'
            }`}
          >
            {translate(locale, FILTER_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}

