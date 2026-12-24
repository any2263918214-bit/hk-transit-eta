import { LOCALE_LABEL_KEYS, LOCALES, translate } from '../i18n';
import type { Locale } from '../types/transit';
import { LocateIcon } from './icons';

export interface TopBarProps {
  title: string;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  /** 仅「附近」页传入：顶栏右侧紧凑重新定位按钮 */
  onRelocate?: () => void;
  /** 定位中：重新定位图标微旋转 */
  locating?: boolean;
}

/** 极简瘦身顶栏：大号分页标题 + 超紧凑语言胶囊（附近页附加重新定位图标） */
export function TopBar({
  title,
  locale,
  onLocaleChange,
  onRelocate,
  locating = false,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[var(--color-bg)]/95 backdrop-blur">
      <div className="mx-auto flex h-[58px] max-w-lg items-center justify-between gap-3 px-4">
        <h1
          className="min-w-0 flex-1 truncate text-[26px] leading-none font-extrabold tracking-tight text-[var(--color-text)]"
          aria-live="polite"
        >
          {title}
        </h1>
        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="group"
            aria-label={translate(locale, 'locale.switchLabel')}
            className="flex h-8 items-center rounded-full border border-[#E5E2DA] bg-transparent p-0.5 dark:border-[var(--color-divider)]"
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
                  className={`h-[26px] rounded-full px-2.5 text-[12px] font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--color-segment-active)] text-[var(--color-surface)]'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {translate(locale, LOCALE_LABEL_KEYS[item])}
                </button>
              );
            })}
          </div>
          {onRelocate ? (
            <button
              type="button"
              aria-label={translate(locale, 'status.locationRetry')}
              title={translate(locale, 'status.locationRetry')}
              onClick={onRelocate}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[var(--color-surface)] text-[var(--color-text)] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <LocateIcon className={`h-4 w-4 ${locating ? 'animate-spin' : ''}`} />
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
