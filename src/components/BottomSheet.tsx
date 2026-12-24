import { useEffect, useId, useRef, type ReactNode } from 'react';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';
import { CloseIcon } from './icons';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  locale: Locale;
  children: ReactNode;
  /** 自定义顶部区域（替代默认标题栏）；回调参数须挂到主标题元素的 id 上，并自行渲染 closeButton */
  header?: (titleId: string, closeButton: ReactNode) => ReactNode;
}

/** 自定义头部共用的圆形关闭按钮：与其他圆形操作钮（收藏/刷新）同尺寸，便于在同一行对齐并留出安全间距 */
const HEADER_CLOSE_BUTTON_CLASS =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[var(--color-surface)] text-[var(--color-text-muted)] transition-colors hover:text-[var(--color-text)] dark:border-white/10';

/**
 * 模块级背景滚动锁引用计数：允许站点详情 -> 路线详情等多层抽屉叠加打开，
 * 仅 0→1 时保存原 overflow，1→0 时恢复，避免提前解锁或永久锁死页面滚动。
 */
let openSheetCount = 0;
let savedBodyOverflow: string | null = null;

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证引用计数
export function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  if (openSheetCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
  }
  openSheetCount += 1;
  document.body.style.overflow = 'hidden';
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证引用计数
export function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined' || openSheetCount === 0) return;
  openSheetCount -= 1;
  if (openSheetCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

/**
 * 当前 Tab 内的底部详情抽屉（站点详情 / 路线站序 / 单站全路线 ETA）。
 * 暖米白抽屉 + 圆角顶部；支持点击遮罩与 ESC 关闭；打开时锁定背景滚动。
 */
export function BottomSheet({ open, onClose, title, locale, children, header }: BottomSheetProps) {
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previouslyFocused = document.activeElement;
    restoreFocusRef.current =
      typeof HTMLElement !== 'undefined' && previouslyFocused instanceof HTMLElement
        ? previouslyFocused
        : null;

    const getFocusable = (): HTMLElement[] => {
      const dialog = dialogRef.current;
      if (!dialog) return [];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
    };

    const focusInitial = (): void => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const preferred = dialog.querySelector<HTMLElement>('[data-sheet-autofocus="true"]');
      const target = preferred ?? getFocusable()[0] ?? dialog;
      target.focus({ preventScroll: true });
    };
    focusInitial();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    acquireBodyScrollLock();
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      releaseBodyScrollLock();
      const previous = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (previous?.isConnected && typeof previous.focus === 'function') {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        tabIndex={-1}
        aria-label={translate(locale, 'common.close')}
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative z-10 flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[var(--color-bg)] shadow-[0_-8px_30px_rgba(17,24,39,0.16)] focus:outline-none"
      >
        {header ? (
          <div className="border-b border-[var(--color-divider)] px-4 pt-2 pb-3">
            <div className="flex h-4 items-center justify-center">
              <span
                aria-hidden="true"
                className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20"
              />
            </div>
            {header(
              titleId,
              <button
                type="button"
                data-sheet-autofocus="true"
                onClick={onClose}
                aria-label={translate(locale, 'common.close')}
                title={translate(locale, 'common.close')}
                className={HEADER_CLOSE_BUTTON_CLASS}
              >
                <CloseIcon className="h-4 w-4" />
              </button>,
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 border-b border-[var(--color-divider)] px-5 py-3">
            <h2 id={titleId} className="min-w-0 truncate text-[17px] font-extrabold text-[var(--color-text)]">
              {title}
            </h2>
            <button
              type="button"
              data-sheet-autofocus="true"
              onClick={onClose}
              aria-label={translate(locale, 'common.close')}
              className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            >
              <CloseIcon className="h-5 w-5" />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}
