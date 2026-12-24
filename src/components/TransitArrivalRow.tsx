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
  'flex h-[46px] w-[56px] shrink-0 flex-col items-center justify-center text-center tabular-nums';

function CountdownCell({ entry, locale }: { entry?: ArrivalEtaEntry; locale: Locale }) {
  if (entry === undefined || entry === 'loading') {
    const pulseClass = entry === 'loading' ? 'animate-pulse' : '';
    return (
      <div className={COUNTDOWN_SHELL} aria-hidden="true">
        <span className={`block h-[22px] w-9 rounded-md bg-[var(--color-surface-subtle)] ${pulseClass}`} />
        <span className={`mt-1 block h-[9px] w-6 rounded bg-[var(--color-surface-subtle)] ${pulseClass}`} />
      </div>
    );
  }

  const shortLabel =
    'text-[11.5px] font-semibold leading-tight text-[var(--color-text-muted)]';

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
        <span className="text-[24px] leading-none font-extrabold text-[var(--color-eta-primary)]">
          --
        </span>
      </div>
    );
  }

  const delayed = isDelayedRemark(first.remark);
  const scheduled = first.isScheduled === true;

  if (minutes <= 0) {
    const topTone = delayed
      ? 'text-[var(--color-warning)]'
      : 'text-[var(--color-eta-primary)]';
    return (
      <div className={COUNTDOWN_SHELL}>
        <span className={`text-[21px] leading-[1.05] font-extrabold ${topTone}`}>
          {translate(locale, 'eta.arrivingTop')}
        </span>
        <span className="mt-[3px] text-[11px] leading-none font-semibold text-[var(--color-text)]">
          {translate(locale, 'eta.arrivingBottom')}
        </span>
      </div>
    );
  }

  const numberClass = scheduled
    ? 'text-[23px] leading-none font-extrabold text-[var(--color-eta-primary)]'
    : 'text-[30px] leading-none font-extrabold text-[var(--color-eta-primary)]';
  const subText = delayed
    ? translate(locale, 'eta.delayedShort')
    : scheduled
      ? translate(locale, 'eta.scheduledShort')
      : translate(locale, 'eta.unit');
  const subClass = delayed
    ? 'mt-1 text-[10.5px] leading-none font-bold text-[var(--color-warning)]'
    : scheduled
      ? 'mt-1 text-[10.5px] leading-none font-semibold text-[var(--color-text-muted)]'
      : 'mt-1 text-[11px] leading-none font-semibold text-[var(--color-text)]';

  return (
    <div className={COUNTDOWN_SHELL}>
      <span className={numberClass}>{minutes}</span>
      <span className={subClass}>{subText}</span>
    </div>
  );
}

/**
 * 核心共用到达行（附近卡片 / 收藏卡片 / 抽屉复用）：
 * 左列路线号胶囊 | 中列「往 + 大号目的地」与站名/备注 | 右列超大蓝色堆叠倒计时。
 * 所有状态均保持 56×46 槽位，避免刷新时文字或被截断元素跳动布局。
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
          <span className="shrink-0 text-[11px] leading-none font-medium text-[var(--color-text-muted)]">
            {translate(locale, 'eta.towards')}
          </span>
          <span className="truncate text-[18px] leading-snug font-bold text-[var(--color-text)]">
            {pickLocalized(dest, locale) || '—'}
          </span>
        </p>
        {label || stopName ? (
          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[13.5px] leading-snug font-medium text-[var(--color-text-muted)]">
            {label ? (
              <span className="inline-flex max-w-[5.5rem] shrink-0 items-center truncate rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10.5px] leading-none font-semibold text-[var(--color-accent-teal)]">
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

  const rowClass = `flex min-h-[58px] min-w-0 flex-1 items-center gap-2.5 py-2 text-left ${
    trailing ? 'pl-4 pr-1' : 'px-4'
  }`;

  return (
    <div className={`flex items-center ${trailing ? 'pr-2' : ''} ${className}`}>
      {onSelect ? (
        <button type="button" onClick={onSelect} className={rowClass}>
          {content}
        </button>
      ) : (
        <div className={rowClass}>{content}</div>
      )}
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}
