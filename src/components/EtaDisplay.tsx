import { translate } from '../i18n';
import type { EtaFetchResult, EtaPrediction, Locale } from '../types/transit';
import { formatHkClock, isDelayedRemark, pickLocalized } from '../utils/timeFormat';

export interface EtaDisplayProps {
  result: EtaFetchResult;
  locale: Locale;
  /** 失败态的重试回调（可选，由页面提供） */
  onRetry?: () => void;
  className?: string;
}

function EtaRow({ item, locale }: { item: EtaPrediction; locale: Locale }) {
  const departed = item.isDeparted === true;
  const minutes = item.minutesLeft;
  const arriving = !departed && minutes === 0;
  const delayed = isDelayedRemark(item.remark);
  const directionText = item.direction ?? pickLocalized(item.destination, locale);
  const remarkText = pickLocalized(item.remark, locale);
  const showRemark = remarkText.length > 0 && !item.isScheduled && !delayed;

  const minutesText = departed
    ? translate(locale, 'eta.departed')
    : minutes === null
      ? '--'
      : arriving
        ? translate(locale, 'eta.arriving')
        : translate(locale, 'eta.minutes', { n: minutes });

  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {item.routeNumber ? (
            <span className="shrink-0 rounded-[8px] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[13px] font-extrabold tabular-nums text-[var(--color-text)]">
              {item.routeNumber}
            </span>
          ) : null}
          <span className="truncate text-[15px] font-semibold text-[var(--color-text)]">
            {directionText || '—'}
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--color-text-muted)]">
          <span className="tabular-nums">{formatHkClock(item.etaTimestamp)}</span>
          {item.platform ? (
            <span>{translate(locale, 'eta.platform', { p: item.platform })}</span>
          ) : null}
          {item.isScheduled ? (
            <span className="rounded bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-text-muted)]">
              {translate(locale, 'eta.scheduled')}
            </span>
          ) : null}
          {delayed ? (
            <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">
              {translate(locale, 'eta.delayed')}
            </span>
          ) : null}
          {showRemark ? <span className="min-w-0 truncate">{remarkText}</span> : null}
        </div>
      </div>
      <div
        className={`shrink-0 text-right font-extrabold tabular-nums ${
          departed
            ? 'text-sm font-semibold text-[var(--color-text-muted)]'
            : arriving
              ? 'text-[20px] leading-tight text-[var(--color-eta-primary)]'
              : 'text-[24px] leading-none text-[var(--color-eta-primary)]'
        }`}
      >
        {minutesText}
      </div>
    </li>
  );
}

/**
 * 到站信息展示：超大蓝字 tabular-nums 剩余分钟 + HH:MM 绝对时间 + 計劃/延誤 标签；
 * 兼容 EtaFetchResult 的全部状态（ok / empty / ended / stale / error / timeout / cors_blocked）。
 */
export function EtaDisplay({ result, locale, onRetry, className = '' }: EtaDisplayProps) {
  if (result.status === 'ok' || result.status === 'stale') {
    if (result.items.length === 0) {
      return (
        <p role="status" className={`py-4 text-center text-sm text-[var(--color-text-muted)] ${className}`}>
          {translate(locale, 'eta.empty')}
        </p>
      );
    }
    return (
      <div className={className}>
        {result.status === 'stale' ? (
          <p
            role="status"
            className="mb-2 rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning"
          >
            {translate(locale, 'eta.stale')}
          </p>
        ) : null}
        <ul className="divide-y divide-[var(--color-divider)]">
          {result.items.map((item, index) => (
            <EtaRow
              key={`${item.seq}-${item.routeNumber ?? 'route'}-${index}`}
              item={item}
              locale={locale}
            />
          ))}
        </ul>
      </div>
    );
  }

  if (result.status === 'empty') {
    return (
      <p role="status" className={`py-4 text-center text-sm text-[var(--color-text-muted)] ${className}`}>
        {translate(locale, 'eta.empty')}
      </p>
    );
  }

  if (result.status === 'ended') {
    return (
      <p role="status" className={`py-4 text-center text-sm text-[var(--color-text-muted)] ${className}`}>
        {translate(locale, 'eta.ended')}
      </p>
    );
  }

  return (
    <div
      role="alert"
      className={`rounded-2xl border border-[var(--color-divider)] bg-[var(--color-surface-subtle)] p-3.5 ${className}`}
    >
      <p className="text-sm font-semibold text-[var(--color-text)]">
        {translate(locale, 'eta.unavailable')}
      </p>
      {result.errorMessage ? (
        <p className="mt-1 text-xs break-words text-[var(--color-text-muted)]">
          {result.errorMessage}
        </p>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
        >
          {translate(locale, 'common.retry')}
        </button>
      ) : null}
    </div>
  );
}
