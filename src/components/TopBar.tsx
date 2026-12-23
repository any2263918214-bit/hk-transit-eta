import { LOCALE_LABEL_KEYS, LOCALES, translate } from '../i18n';
import type { Locale } from '../types/transit';

export interface TopBarProps {
  title: string;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}

/** 简洁单行顶栏：低调品牌标题 + 極簡 繁 / 简 / EN 切换 */
export function TopBar({ title, locale, onLocaleChange }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-divider)] bg-[var(--color-bg)]/92 backdrop-blur">
      <div className="mx-auto flex h-[52px] max-w-lg items-center justify-between gap-3 px-4">
        <span
          className="min-w-0 truncate text-[13px] font-semibold tracking-wide text-[var(--color-text-muted)]"
          aria-live="polite"
        >
          {title}
        </span>
        <div
          role="group"
          aria-label={translate(locale, 'app.title')}
          className="flex shrink-0 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] p-0.5"
        >
          {LOCALES.map((item) => {
            const active = item === locale;
            return (
              <button
                key={item}
                type="button"
                lang={item}
                aria-pressed={active}
                onClick={() => onLocaleChange(item)}
                className={`min-h-11 min-w-11 rounded-full px-2 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--color-segment-active)] font-bold text-[var(--color-surface)]'
                    : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                }`}
              >
                {translate(locale, LOCALE_LABEL_KEYS[item])}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}
