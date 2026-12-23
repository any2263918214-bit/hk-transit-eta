import { useEffect, useId, type ReactNode } from 'react';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';
import { CloseIcon } from './icons';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  locale: Locale;
  children: ReactNode;
}

/**
 * 当前 Tab 内的底部详情抽屉（站点详情 / 路线站序 / 单站全路线 ETA）。
 * 暖米白抽屉 + 圆角顶部；支持点击遮罩与 ESC 关闭；打开时锁定背景滚动。
 */
export function BottomSheet({ open, onClose, title, locale, children }: BottomSheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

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
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[var(--color-bg)] shadow-[0_-8px_30px_rgba(17,24,39,0.16)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--color-divider)] px-5 py-3">
          <h2 id={titleId} className="min-w-0 truncate text-[17px] font-extrabold text-[var(--color-text)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={translate(locale, 'common.close')}
            className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          {children}
        </div>
      </div>
    </div>
  );
}
