import type { ReactNode } from 'react';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';
import { formatHkClockFromMs } from '../utils/timeFormat';

const CARD_SURFACE =
  'rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]';

/* -------------------------------------------------------------------------- */
/* 1. Loading                                                                 */
/* -------------------------------------------------------------------------- */

export interface LoadingSkeletonProps {
  locale: Locale;
  rows?: number;
  className?: string;
}

export function LoadingSkeleton({ locale, rows = 3, className = '' }: LoadingSkeletonProps) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{translate(locale, 'status.loading')}</span>
      <div className="space-y-3">
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`${CARD_SURFACE} p-4`}
          >
            <div className="h-4 w-1/3 animate-pulse rounded bg-[var(--color-surface-subtle)]" />
            <div className="mt-3 h-3 w-2/3 animate-pulse rounded bg-[var(--color-surface-subtle)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Empty                                                                   */
/* -------------------------------------------------------------------------- */

export interface EmptyStateProps {
  locale: Locale;
  title?: string;
  description?: string;
  className?: string;
  /** 可选操作区（如前往附近/搜索的快捷入口） */
  children?: ReactNode;
}

export function EmptyState({
  locale,
  title,
  description,
  className = '',
  children,
}: EmptyStateProps) {
  return (
    <div
      role="status"
      className={`${CARD_SURFACE} px-5 py-10 text-center ${className}`}
    >
      <p className="text-[17px] font-bold text-[var(--color-text)]">
        {title ?? translate(locale, 'status.emptyTitle')}
      </p>
      <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--color-text-muted)]">
        {description ?? translate(locale, 'status.emptyDescription')}
      </p>
      {children ? <div className="mt-5 flex flex-wrap justify-center gap-3">{children}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Error                                                                   */
/* -------------------------------------------------------------------------- */

export interface ErrorStateProps {
  locale: Locale;
  message?: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({ locale, message, onRetry, className = '' }: ErrorStateProps) {
  return (
    <div role="alert" className={`${CARD_SURFACE} p-5 text-center ${className}`}>
      <p className="text-[17px] font-bold text-[var(--color-text)]">
        {translate(locale, 'status.errorTitle')}
      </p>
      <p className="mx-auto mt-1 max-w-xs text-sm break-words text-[var(--color-text-muted)]">
        {message ?? translate(locale, 'status.errorDescription')}
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
        >
          {translate(locale, 'common.retry')}
        </button>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Offline                                                                 */
/* -------------------------------------------------------------------------- */

export interface OfflineBannerProps {
  locale: Locale;
}

/** 全局顶部离线细横幅 */
export function OfflineBanner({ locale }: OfflineBannerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-warning/30 bg-warning-soft px-4 py-2 text-center text-xs font-medium text-warning"
    >
      {translate(locale, 'status.offline')}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Stale                                                                   */
/* -------------------------------------------------------------------------- */

export interface StaleBannerProps {
  locale: Locale;
  fetchedAt: number;
  className?: string;
}

/** 数据陈旧提示 + 最近采集时间（香港时间 HH:MM） */
export function StaleBanner({ locale, fetchedAt, className = '' }: StaleBannerProps) {
  const time = formatHkClockFromMs(Number.isFinite(fetchedAt) ? fetchedAt : null);
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning ${className}`}
    >
      <span className="font-medium">{translate(locale, 'status.stale')}</span>
      <span className="tabular-nums">{translate(locale, 'status.staleUpdated', { time })}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Location denied                                                         */
/* -------------------------------------------------------------------------- */

export interface LocationDeniedViewProps {
  locale: Locale;
  onRetry: () => void;
  className?: string;
}

export function LocationDeniedView({ locale, onRetry, className = '' }: LocationDeniedViewProps) {
  return (
    <div className={`${CARD_SURFACE} px-5 py-6 text-center ${className}`}>
      <p className="text-[17px] font-bold text-[var(--color-text)]">
        {translate(locale, 'status.locationDeniedTitle')}
      </p>
      <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--color-text-muted)]">
        {translate(locale, 'status.locationDeniedBody')}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
      >
        {translate(locale, 'status.locationRetry')}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Success                                                                 */
/* -------------------------------------------------------------------------- */

export interface SuccessStateProps {
  children: ReactNode;
  label?: string;
  className?: string;
}

/** 成功/已更新内容的语义包装（aria-live 便于读屏感知刷新） */
export function SuccessState({ children, label, className = '' }: SuccessStateProps) {
  return (
    <div role="status" aria-live="polite" aria-label={label} className={className}>
      {children}
    </div>
  );
}
