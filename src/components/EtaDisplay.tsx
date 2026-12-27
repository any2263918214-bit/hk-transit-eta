import { useState, type ReactNode } from 'react';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import type {
  EtaFetchResult,
  EtaPrediction,
  Locale,
  LocalizedText,
  OperatorCode,
  TransportMode,
} from '../types/transit';
import { formatHkClock, formatHkClockFromMs, isDelayedRemark, pickLocalized } from '../utils/timeFormat';
import { staleNoticeText } from '../utils/etaFallback';
import { RefreshIcon } from './icons';
import { EtaCountdown, type EtaCountdownState } from './EtaCountdown';
import { RouteBadge } from './RouteBadge';

/** 详情头部路线信息：路线号与目的地在整个详情面板中只渲染 1 次 */
export interface EtaDisplayHeader {
  operator: OperatorCode;
  mode: TransportMode;
  routeNumber: string;
  dest: LocalizedText;
  /** 自定义副标题；默认「{運營商} · 實時到站」 */
  subtitle?: string;
}

export interface EtaDisplayProps {
  result: EtaFetchResult;
  locale: Locale;
  /** 传入后在白色卡片上方展示统一详情头部 */
  header?: EtaDisplayHeader;
  /** 显式隐藏头部（调用方已在自身区域展示路线号与目的地） */
  showHeader?: boolean;
  /** 头部圆形刷新按钮及失败态重试回调 */
  onRefresh?: () => void | Promise<void>;
  /** 兼容旧调用点的重试回调 */
  onRetry?: () => void | Promise<void>;
  /** 自动刷新周期（秒）；传入时在脚注展示「每 N 秒自动更新」 */
  pollIntervalSec?: number;
  /** 头部右侧附加操作（如收藏星标），位于紧凑刷新按钮之后 */
  headerAction?: ReactNode;
  className?: string;
}

function CountdownCell({ item, locale }: { item: EtaPrediction; locale: Locale }) {
  const departed = item.isDeparted === true;
  const minutes = item.minutesLeft;
  const arriving = !departed && minutes !== null && minutes <= 0;

  let state: EtaCountdownState;
  if (departed) {
    state = { kind: 'none', label: translate(locale, 'eta.departedShort') };
  } else if (arriving) {
    state = { kind: 'arriving' };
  } else if (minutes === null) {
    state = { kind: 'none', label: '--' };
  } else {
    state = { kind: 'minutes', minutes, scheduled: item.isScheduled === true };
  }

  return <EtaCountdown state={state} locale={locale} />;
}

function EtaRow({
  item,
  index,
  locale,
}: {
  item: EtaPrediction;
  index: number;
  locale: Locale;
}) {
  const delayed = isDelayedRemark(item.remark);
  const remarkText = pickLocalized(item.remark, locale);
  const showRemark = remarkText.length > 0 && !item.isScheduled && !delayed;

  return (
    <li className="flex min-h-[76px] items-center justify-between gap-3.5 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-eta-dest truncate">
          {translate(locale, 'eta.tripOrdinal', { n: index + 1 })}
        </p>
        <div className="text-eta-sub mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="tabular-nums">{formatHkClock(item.etaTimestamp)}</span>
          {delayed ? (
            <span className="rounded-full bg-warning-soft px-1.5 py-0.5 text-[11px] leading-none font-bold text-warning">
              {translate(locale, 'eta.delayed')}
            </span>
          ) : null}
          {item.platform ? <span>{translate(locale, 'eta.platform', { p: item.platform })}</span> : null}
          {showRemark ? (
            <span className="min-w-0 truncate">{remarkText}</span>
          ) : null}
        </div>
      </div>
      <CountdownCell item={item} locale={locale} />
    </li>
  );
}

/**
 * 实时到站详情：统一头部（路线号 + 目的地各 1 次）+ 纯白大圆角班次卡 + 更新脚注。
 * 三班倒计时统一大号皇家蓝右对齐堆叠，兼容 EtaFetchResult 的全部状态。
 */
export function EtaDisplay({
  result,
  locale,
  header,
  showHeader,
  onRefresh,
  onRetry,
  pollIntervalSec,
  headerAction,
  className = '',
}: EtaDisplayProps) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh ?? onRetry;
  const withHeader = showHeader ?? Boolean(header);

  const handleRefresh = (): void => {
    if (!refresh || refreshing) return;
    setRefreshing(true);
    const result = refresh();
    if (result && typeof result.then === 'function') {
      void result.finally(() => setRefreshing(false));
    } else {
      window.setTimeout(() => setRefreshing(false), 450);
    }
  };

  const headerNode = withHeader && header ? (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <RouteBadge
          operator={header.operator}
          mode={header.mode}
          routeNumber={header.routeNumber}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[20px] leading-tight font-bold text-[var(--color-text)]">
            {translate(locale, 'eta.towards')} {pickLocalized(header.dest, locale) || '—'}
          </p>
          <p className="mt-0.5 truncate text-[13px] text-[var(--color-text-muted)]">
            {header.subtitle ??
              `${translate(locale, OPERATOR_LABEL_KEYS[header.operator])} · ${translate(locale, 'eta.realtimeTitle')}`}
          </p>
        </div>
      </div>
      {refresh || headerAction ? (
        <div className="flex shrink-0 items-center gap-1">
          {refresh ? (
            <button
              type="button"
              aria-label={translate(locale, 'common.refresh')}
              title={translate(locale, 'common.refresh')}
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={handleRefresh}
              className="tap-44 pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[var(--color-surface)] text-[var(--color-text)] disabled:opacity-50 dark:border-white/10"
            >
              <RefreshIcon className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            </button>
          ) : null}
          {headerAction}
        </div>
      ) : null}
    </div>
  ) : null;

  const hasTrips = (result.status === 'ok' || result.status === 'stale') && result.items.length > 0;

  const cardBody = hasTrips ? (
    <>
      {result.status === 'stale' ? (
        <p
          role="status"
          className="bg-warning-soft px-4 py-2 text-[12px] font-medium text-warning"
        >
          {staleNoticeText(locale, result.fetchedAt)}
        </p>
      ) : null}
      <ul className="divide-y divide-[var(--color-divider)]">
        {result.items.map((item, index) => (
          <EtaRow
            key={`${item.seq}-${index}`}
            item={item}
            index={index}
            locale={locale}
          />
        ))}
      </ul>
    </>
  ) : result.status === 'empty' || result.status === 'ended' ? (
    <p role="status" className="px-5 py-6 text-center text-[13px] text-[var(--color-text-muted)]">
      {translate(locale, result.status === 'empty' ? 'eta.empty' : 'eta.ended')}
    </p>
  ) : (
    <div role="alert" className="p-4">
      <p className="text-[14px] font-semibold text-[var(--color-text)]">
        {translate(locale, 'eta.unavailable')}
      </p>
      {result.errorMessage ? (
        <p className="mt-1 text-[12px] break-words text-[var(--color-text-muted)]">
          {result.errorMessage}
        </p>
      ) : null}
      {refresh ? (
        <button
          type="button"
          onClick={refresh}
          className="pressable mt-3 inline-flex min-h-11 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
        >
          {translate(locale, 'common.retry')}
        </button>
      ) : null}
    </div>
  );

  return (
    <div className={`space-y-2 ${className}`}>
      {headerNode}
      <div className="overflow-hidden rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)] dark:border-white/[0.06]">
        {cardBody}
      </div>
      <p className="text-center text-[11px] text-[var(--color-text-muted)] tabular-nums">
        {translate(locale, pollIntervalSec ? 'eta.footer' : 'eta.footerNoPoll', {
          time: formatHkClockFromMs(result.fetchedAt),
          n: pollIntervalSec ?? 0,
        })}
      </p>
    </div>
  );
}
