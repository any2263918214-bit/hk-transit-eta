import { useRef, type KeyboardEvent } from 'react';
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
 * - 单一绝对定位滑块用 translateX 平滑滑移（220ms 自定义 ease-out，可连点反转）
 * - role=tablist + roving tabindex，支持左右方向键 / Home / End
 */
export function ModeSegmentedControl({
  value,
  onChange,
  locale,
  className = '',
}: ModeSegmentedControlProps) {
  const activeIndex = Math.max(0, (UI_MODES as readonly string[]).indexOf(value));
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectAt = (index: number, moveFocus: boolean): void => {
    const nextIndex = (index + UI_MODES.length) % UI_MODES.length;
    const next = UI_MODES[nextIndex];
    if (!next) return;
    onChange(next);
    if (moveFocus) buttonRefs.current[nextIndex]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      selectAt(index + 1, true);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      selectAt(index - 1, true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectAt(0, true);
    } else if (event.key === 'End') {
      event.preventDefault();
      selectAt(UI_MODES.length - 1, true);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={translate(locale, 'filter.label')}
      className={`relative grid h-[52px] grid-cols-3 rounded-full bg-[var(--color-track)] p-1 ${className}`}
    >
      <span
        aria-hidden="true"
        className="segment-thumb segment-thumb-motion pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />
      {UI_MODES.map((option, index) => {
        const active = option === value;
        return (
          <button
            key={option}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-pressed={active}
            tabIndex={active ? 0 : -1}
            onClick={() => selectAt(index, false)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`pressable relative z-10 h-full rounded-full px-1 text-[14px] ${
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
