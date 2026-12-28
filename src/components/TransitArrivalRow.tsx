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
import { EtaCountdown, type EtaCountdownState } from './EtaCountdown';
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

/** 将 ETA 结果映射为统一倒计时状态（站点详情行等自定义布局复用） */
// eslint-disable-next-line react-refresh/only-export-components -- 站点详情自定义路线行复用倒计时状态映射
export function resolveArrivalCountdown(
  entry: ArrivalEtaEntry | undefined,
  locale: Locale,
): { state: EtaCountdownState; delayed: boolean } {
  if (entry === undefined || entry === 'loading') {
    return { state: { kind: 'loading', pulse: entry === 'loading' }, delayed: false };
  }
  if (entry.status === 'ended') {
    return { state: { kind: 'none', label: translate(locale, 'eta.endedShort') }, delayed: false };
  }
  if (entry.status === 'empty') {
    return {
      state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') },
      delayed: false,
    };
  }
  if (entry.status !== 'ok' && entry.status !== 'stale') {
    return {
      state: { kind: 'none', label: translate(locale, 'eta.errorShort') },
      delayed: false,
    };
  }

  const first = entry.items[0];
  if (!first) {
    return {
      state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') },
      delayed: false,
    };
  }
  if (first.isDeparted === true) {
    return {
      state: { kind: 'none', label: translate(locale, 'eta.departedShort') },
      delayed: false,
    };
  }

  const minutes = first.minutesLeft;
  if (minutes === null) {
    return { state: { kind: 'none', label: '--' }, delayed: false };
  }
  if (minutes <= 0) {
    return { state: { kind: 'arriving' }, delayed: false };
  }

  return {
    state: { kind: 'minutes', minutes, scheduled: first.isScheduled === true },
    delayed: isDelayedRemark(first.remark),
  };
}

/**
 * 核心共用到达行（附近卡片 / 收藏卡片 / 站点详情 / 抽屉复用）：
 * 左列 8px 圆角扁平路线徽章 | 中列「往 + 路线目的地」与站名/备注 | 右列统一 68px 倒计时列。
 * 所有状态复用 EtaCountdown：皇家蓝大号数字 + 主色单位，无班次静音灰；预定班次只用 sr-only 提示，不渲染外层胶囊。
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
  const { state, delayed } = resolveArrivalCountdown(entry, locale);

  const content = (
    <>
      <RouteBadge operator={operator} mode={mode} routeNumber={routeNumber} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span className="text-eta-towards shrink-0">{translate(locale, 'eta.towards')}</span>
          <span className="text-route-dest text-eta-dest min-w-0 flex-1 break-words">
            {pickLocalized(dest, locale) || '—'}
          </span>
        </p>
        {label || stopName || delayed ? (
          <p className="text-eta-sub mt-1 flex min-w-0 items-center gap-1.5">
            {label ? (
              <span className="inline-flex max-w-[5.5rem] shrink-0 items-center truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
                {label}
              </span>
            ) : null}
            {stopName ? <span className="truncate">{pickLocalized(stopName, locale)}</span> : null}
            {delayed ? (
              <span className="shrink-0 rounded-full bg-warning-soft px-1.5 py-0.5 text-[11px] leading-none font-bold text-warning">
                {translate(locale, 'eta.delayedShort')}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      <EtaCountdown state={state} locale={locale} />
    </>
  );

  const rowClass = `flex min-h-[76px] w-full min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 text-left ${
    trailing ? 'pr-1' : ''
  }`;

  return (
    <div className={`flex items-center ${trailing ? 'pr-2' : ''} ${className}`}>
      {onSelect ? (
        <button
          type="button"
          onClick={onSelect}
          className={`${rowClass} pressable-row`}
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
