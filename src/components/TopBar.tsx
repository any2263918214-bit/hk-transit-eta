import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { LOCALE_LABEL_KEYS, LOCALES, translate } from '../i18n';
import type { Locale } from '../types/transit';

export interface TopBarProps {
  title: string;
  /** 主标题下方的一行辅助信息（例如收藏数量与更新时间） */
  subtitle?: string;
  locale: Locale;
  onLocaleChange?: (locale: Locale) => void;
  /** 右侧操作区插槽：所有页面统一使用 36px 圆形图标按钮 */
  actions?: ReactNode;
  /** 仅「附近」页开启：紧凑语言胶囊 + 三语菜单 */
  showLanguageSwitcher?: boolean;
}

/**
 * 顶栏局部语义变量：`--color-border` 在本组件内映射到既有分隔线 token，
 * 让右侧圆形按钮与语言胶囊在不同页面复用同一视觉边界，同时不改动全局主题文件。
 */
const TOP_BAR_VARS = { '--color-border': 'var(--color-divider)' } as CSSProperties;

/** 顶栏右侧 36px 圆形图标按钮统一样式（含深浅色自适应与可见焦点环） */
export const topBarIconButtonClass =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm transition-colors hover:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-eta-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)] disabled:cursor-not-allowed disabled:opacity-40';

const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
  'zh-HK': '繁體中文',
  'zh-CN': '简体中文',
  en: 'English',
};

interface LanguageSwitcherProps {
  locale: Locale;
  onLocaleChange?: (locale: Locale) => void;
}

function LanguageSwitcher({ locale, onLocaleChange }: LanguageSwitcherProps) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = LOCALES.indexOf(locale);
    itemRefs.current[selectedIndex >= 0 ? selectedIndex : 0]?.focus();
  }, [open, locale]);

  const closeAndFocusTrigger = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleSelect = (nextLocale: Locale): void => {
    onLocaleChange?.(nextLocale);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const moveFocus = (delta: number): void => {
    const currentIndex = itemRefs.current.findIndex((item) => item === document.activeElement);
    const startIndex = currentIndex >= 0 ? currentIndex : LOCALES.indexOf(locale);
    const nextIndex = (startIndex + delta + LOCALES.length) % LOCALES.length;
    itemRefs.current[nextIndex]?.focus();
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveFocus(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveFocus(-1);
        break;
      case 'Home':
        event.preventDefault();
        itemRefs.current[0]?.focus();
        break;
      case 'End':
        event.preventDefault();
        itemRefs.current[LOCALES.length - 1]?.focus();
        break;
      case 'Escape':
        event.preventDefault();
        closeAndFocusTrigger();
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={translate(locale, 'locale.switchLabel')}
        title={translate(locale, 'locale.switchLabel')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-[var(--color-text)] shadow-sm transition-colors hover:bg-[var(--color-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-eta-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)]"
      >
        <span aria-hidden="true" className="text-[15px] leading-none">
          🌐
        </span>
        <span className="text-[13px] leading-none font-bold">
          {translate(locale, LOCALE_LABEL_KEYS[locale])}
        </span>
        <span aria-hidden="true" className="text-[10px] leading-none text-[var(--color-text-muted)]">
          ▾
        </span>
      </button>

      <div
        id={menuId}
        role="menu"
        aria-label={translate(locale, 'locale.switchLabel')}
        hidden={!open}
        onKeyDown={handleMenuKeyDown}
        className="absolute top-full right-0 z-50 mt-2 w-44 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 shadow-[0_8px_24px_rgba(17,24,39,0.16)]"
      >
        {LOCALES.map((item, index) => {
          const active = item === locale;
          return (
            <button
              key={item}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              lang={item}
              onClick={() => handleSelect(item)}
              className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-eta-primary)] ${
                active
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-teal)]'
                  : 'text-[var(--color-text)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <span className="w-5 text-center" aria-hidden="true">
                  {translate(locale, LOCALE_LABEL_KEYS[item])}
                </span>
                <span>{LOCALE_NATIVE_NAMES[item]}</span>
              </span>
              {active ? (
                <span aria-hidden="true" className="text-[12px]">
                  ✓
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 统一 64px 顶栏：28px 主标题 + 可选副标题 + 右侧操作插槽 + 可选语言胶囊 */
export function TopBar({
  title,
  subtitle,
  locale,
  onLocaleChange,
  actions,
  showLanguageSwitcher = false,
}: TopBarProps) {
  return (
    <header
      style={TOP_BAR_VARS}
      className="sticky top-0 z-30 bg-[var(--color-bg)]/95 backdrop-blur"
    >
      <div className="mx-auto flex min-h-[64px] max-w-lg items-center justify-between gap-3 px-4">
        <div className="min-w-0 flex-1">
          <h1
            className="truncate text-[28px] leading-tight font-extrabold tracking-tight text-[var(--color-text)]"
            aria-live="polite"
          >
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-0.5 truncate text-[12px] leading-snug text-[var(--color-text-muted)]">
              {subtitle}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {showLanguageSwitcher ? (
            <LanguageSwitcher locale={locale} onLocaleChange={onLocaleChange} />
          ) : null}
        </div>
      </div>
    </header>
  );
}
