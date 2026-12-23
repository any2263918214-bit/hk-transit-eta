import { translate, type TranslationKey } from '../i18n';
import type { Locale, TransportMode } from '../types/transit';

const MODE_LABEL_KEYS: Record<TransportMode, TranslationKey> = {
  bus: 'mode.bus',
  minibus: 'mode.minibus',
  mtr: 'mode.mtr',
  lrt: 'mode.lrt',
};

const MODE_BADGE_CLASS: Record<TransportMode, string> = {
  bus: 'border-mode-bus/30 bg-mode-bus-soft text-mode-bus',
  minibus: 'border-mode-minibus/30 bg-mode-minibus-soft text-mode-minibus',
  mtr: 'border-mode-mtr/30 bg-mode-mtr-soft text-mode-mtr',
  lrt: 'border-mode-lrt/30 bg-mode-lrt-soft text-mode-lrt',
};

export interface ModeBadgeProps {
  mode: TransportMode;
  locale: Locale;
  className?: string;
}

/** 紧凑交通制式小徽章（低饱和语义色，仅作辅助识别） */
export function ModeBadge({ mode, locale, className = '' }: ModeBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none ${MODE_BADGE_CLASS[mode]} ${className}`}
    >
      {translate(locale, MODE_LABEL_KEYS[mode])}
    </span>
  );
}
