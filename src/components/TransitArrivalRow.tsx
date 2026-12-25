import type { ReactNode } from 'react';
import { translate } from '../i18n';
import type {
  EtaFetchResult,
  Locale,
  LocalizedText,
  OperatorCode,
  TransportMode,
} from '../types/transit';
import { isDelayedRemark, pickLocalized } from '../utils/timeFormat';
import { RouteBadge } from './RouteBadge';

/** 行内 ETA 状态：undefined 与 'loading' 均显示等宽骨架占位 */
export type ArrivalEtaEntry = EtaFetchResult | 'loading';

export interface TransitArrivalRowProps {
  operator: OperatorCode;
  mode: TransportMode;
  routeNumber: string;
  dest: LocalizedText;
  stopName?: LocalizedText;
  /** 用户自定义备注标签（如「上班」），克制小胶囊展示 */
  label?: string;
  /** 实时 ETA 结果；undefined / 'loading' 显示同宽高骨架 */
  entry?: ArrivalEtaEntry;
  locale: Locale;
  onSelect?: () => void;
  /** 行尾操作区（收藏星标 / 更多按钮等） */
  trailing?: ReactNode;
  className?: string;
}

const COUNTDOWN_SHELL =
  'flex h-[48px] w-[60px] shrink-0 flex-col items-center justify-center text-center tabular-nums';

function CountdownCell({ entry, locale }: { entry?: ArrivalEtaEntry; locale: Locale }) {
  if (entry === undefined || entry === 'loading') {
    const pulseClass = entry === 'loading' ? 'animate-pulse' : '';
    return (
      <div className={COUNTDOWN_SHELL} aria-hidden="true">
        <span className={`block h-[22px] w-9 rounded-md bg-[var(--color-fill)] ${pulseClass}`} />
        <span className={`mt-1 block h-[9px] w-6 rounded bg-[var(--color-fill)] ${pulseClass}`} />
      </div>
    );
  }

  const shortLabel =
    'text-[11px] font-medium leading-tight tracking-[0.005em] text-[var(--color-text-muted)]';

  if (entry.status === 'ended') {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={shortLabel}>{translate(locale, 'eta.endedShort')}</span>
      </div>
    );
  }
  if (entry.status === 'empty') {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={shortLabel}>{translate(locale, 'eta.noServiceShort')}</span>
      </div>
    );
  }
  if (entry.status !== 'ok' && entry.status !== 'stale') {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={shortLabel}>{translate(locale, 'eta.errorShort')}</span>
      </div>
    );
  }

  const first = entry.items[0];
  if (!first) {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={shortLabel}>{translate(locale, 'eta.noServiceShort')}</span>
      </div>
    );
  }
  if (first.isDeparted === true) {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={shortLabel}>{translate(locale, 'eta.departedShort')}</span>
      </div>
    );
  }

  const minutes = first.minutesLeft;
  if (minutes === null) {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className="text-countdown-number text-[var(--color-text)]">--</span>
      </div>
    );
  }

  const delayed = isDelayedRemark(first.remark);
  const scheduled = first.isScheduled === true;

  if (minutes <= 0) {
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className="text-[20px] leading-none font-bold text-[var(--color-tint)]">
          {translate(locale, 'eta.arrivingTop')}
        </span>
        <span className="mt-[3px] text-[12px] leading-none font-semibold text-[var(--color-tint-strong)]">
          {translate(locale, 'eta.arrivingBottom')}
        </span>
      </div>
    );
  }

  const subText = delayed
    ? translate(locale, 'eta.delayedShort')
    : scheduled
      ? translate(locale, 'eta.scheduledShort')
      : translate(locale, 'eta.unit');
  const subBase = 'mt-1 text-[11px] leading-none tracking-[0.005em]';
  const subClass = delayed
    ? `${subBase} font-semibold text-[var(--color-warning)]`
    : scheduled
      ? `${subBase} font-semibold text-[var(--color-text-muted)]`
      : `${subBase} font-medium text-[var(--color-text-muted)]`;

  return (
    <div className={COUNTDOWN_SHELL}>
      <span className="text-countdown-number text-[var(--color-text)]">{minutes}</span>
      <span className={subClass}>{subText}</span>
    </div>
  );
}

/**
 * 核心共用到达行（附近卡片 / 收藏卡片 / 抽屉复用）：
 * 左列 8px 圆角扁平路线徽章 | 中列「往 + 路线目的地」与站名/备注 | 右列 23px 等宽倒计时。
 * 普通倒计时使用主文字色，仅「即将 / 到站」使用 tint；所有状态保持同宽槽位避免跳动。
 */
export function TransitArrivalRow({
  operator,
  mode,
  routeNumber,
  dest,
  stopName,
  label,
  entry,
  locale,
  onSelect,
  trailing,
  className = '',
}: TransitArrivalRowProps) {
  const content = (
    <>
      <RouteBadge operator={operator} mode={mode} routeNumber={routeNumber} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[11px] leading-none font-medium tracking-[0.005em] text-[var(--color-text-muted)]">
            {translate(locale, 'eta.towards')}
          </span>
          <span className="text-route-dest min-w-0 flex-1 break-words text-[var(--color-text)]">
            {pickLocalized(dest, locale) || '—'}
          </span>
        </p>
        {label || stopName ? (
          <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12.5px] leading-snug font-medium tracking-[0.005em] text-[var(--color-text-muted)]">
            {label ? (
              <span className="inline-flex max-w-[5.5rem] shrink-0 items-center truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
                {label}
              </span>
            ) : null}
            {stopName ? <span className="truncate">{pickLocalized(stopName, locale)}</span> : null}
          </p>
        ) : null}
      </div>
      <CountdownCell entry={entry} locale={locale} />
    </>
  );

  const rowClass = `flex min-h-[60px] min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left ${
    trailing ? 'pr-1' : ''
  }`;

  return (
    <div className={`flex items-center ${trailing ? 'pr-2' : ''} ${className}`}>
      {onSelect ? (
        <button
          type="button"
          onClick={onSelect}
          className={`${rowClass} transition-opacity duration-150 active:opacity-70`}
        >
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}