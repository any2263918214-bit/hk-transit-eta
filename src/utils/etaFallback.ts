import { translate } from '../i18n';
import type { EtaFetchResult, EtaStatus, Locale } from '../types/transit';
import { formatHkClockFromMs } from './timeFormat';

export type EtaEntryState = EtaFetchResult | 'loading' | undefined;

const FAILURE_STATUSES: ReadonlySet<EtaStatus> = new Set(['error', 'timeout', 'cors_blocked']);

/** 判断一次刷新结果是否属于网络/服务端失败态 */
export function isEtaFailureStatus(status: EtaStatus): boolean {
  return FAILURE_STATUSES.has(status);
}

/** 是否存在可展示的上次成功班次（ok/stale 且至少一条 prediction） */
export function hasLastGoodEta(entry: EtaEntryState): entry is EtaFetchResult {
  return (
    entry !== undefined &&
    entry !== 'loading' &&
    (entry.status === 'ok' || entry.status === 'stale') &&
    entry.items.length > 0
  );
}

/**
 * 弱网刷新回退：
 * - next 为 error/timeout/cors_blocked 且 prev 有可展示的上次成功班次 → 保留 prev 的 items/fetchedAt，
 *   仅把 status 标为 stale，供现有 stale 提示展示旧数据与旧更新时间；
 * - next 为 ok/empty/ended（服务器明确响应）或从未成功获取过 → 直接采用 next；
 * - next 恢复 ok 时直接采用 next，立即清除 stale。
 */
export function mergeEtaResultWithFallback(
  prev: EtaEntryState,
  next: EtaFetchResult,
): EtaFetchResult {
  if (isEtaFailureStatus(next.status) && hasLastGoodEta(prev)) {
    return {
      ...prev,
      status: 'stale',
      ...(next.errorMessage !== undefined ? { errorMessage: next.errorMessage } : {}),
    };
  }
  return next;
}

/** 统一 stale 提示文案：「数据可能已过时 · 更新 HH:MM」 */
export function staleNoticeText(locale: Locale, fetchedAt: number): string {
  return `${translate(locale, 'eta.stale')} · ${translate(locale, 'eta.updatedAt', {
    time: formatHkClockFromMs(fetchedAt),
  })}`;
}

/**
 * 按路线粒度管理刷新序号：
 * - 任意全局刷新（refreshAll）或单条刷新（refreshOne）开始时为对应路线取新 token；
 * - 只有该路线最新 token 的回包才允许写入，旧回包直接丢弃且不得改动 loading 状态；
 * - 不同路线互不干扰，避免全局 token 让单条刷新卡死或互相覆盖。
 */
export class RouteRefreshSequencer {
  private readonly seq = new Map<string, number>();

  begin(routeId: string): number {
    const next = (this.seq.get(routeId) ?? 0) + 1;
    this.seq.set(routeId, next);
    return next;
  }

  isCurrent(routeId: string, token: number): boolean {
    return this.seq.get(routeId) === token;
  }

  reset(): void {
    this.seq.clear();
  }
}