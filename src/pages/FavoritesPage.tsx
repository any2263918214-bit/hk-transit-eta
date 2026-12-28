import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta, type EtaQuery } from '../adapters/registry';
import { BottomSheet } from '../components/BottomSheet';
import { EtaCountdown, type EtaCountdownState } from '../components/EtaCountdown';
import { ArchiveIcon, ChevronRightIcon, MoreIcon, RefreshIcon } from '../components/icons';
import { ModeBadge } from '../components/ModeBadge';
import { ReminderButton } from '../components/ReminderButton';
import { RouteBadge } from '../components/RouteBadge';
import { RouteDetailSheet, type RouteDetailTarget } from '../components/RouteDetailSheet';
import { StopDetailSheet } from '../components/StopDetailSheet';
import { TopBar, topBarIconButtonClass } from '../components/TopBar';
import { WaterDropPullToRefresh } from '../components/WaterDropPullToRefresh';
import { EmptyState } from '../components/StatusViews';
import type { ArrivalEtaEntry } from '../components/TransitArrivalRow';
import { loadOperatorRoutes } from '../data/loader';
import { loadMtrStopLookup } from '../data/mtrStops';
import { favoriteToEtaQuery, stopRefFromFavorite, type StopRef } from '../data/query';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate, type TranslationKey } from '../i18n';
import { MAX_FAVORITES_IMPORT_BYTES, useFavoritesStore } from '../stores/favoritesStore';
import { useLocaleStore } from '../stores/localeStore';
import type { EtaFetchResult, FavoriteItem, FavoriteRouteStop, FavoriteStop, Locale } from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import {
  hasLastGoodEta,
  mergeEtaResultWithFallback,
  RouteRefreshSequencer,
  staleNoticeText,
} from '../utils/etaFallback';
import { showOperatorLabel } from '../utils/operatorLabel';
import { getReminderApiBase } from '../utils/pushReminders';
import { formatHkClock, formatHkClockFromMs, isDelayedRemark, pickLocalized } from '../utils/timeFormat';
import {
  SWIPE_ACTIONS_WIDTH,
  SWIPE_LOCK_DISTANCE,
  dampedSwipeOffset,
  reduceSwipeOpen,
  shouldCloseOpenSwipeRow,
  shouldOpenSwipeRow,
} from '../utils/swipeFavorites';
import { favoriteSwipeCopy } from '../utils/favoritesI18n';

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function PinGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12 19V5" />
      <path d="M6 11l6-6 6 6" />
    </svg>
  );
}

function TrashGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M4 7h16" />
      <path d="M9 7V4h6v3" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

type EtaEntry = ArrivalEtaEntry;

interface BackupMessage {
  tone: 'ok' | 'error';
  text: string;
}

type FavoriteToast =
  | { kind: 'pinned' }
  | { kind: 'removed'; item: FavoriteItem; index: number };

function isFailure(result: { status: string }): boolean {
  return result.status === 'error' || result.status === 'timeout' || result.status === 'cors_blocked';
}

interface SwipeGestureState {
  pointerId: number;
  startX: number;
  startY: number;
  startOffset: number;
  lastX: number;
  lastT: number;
  velocityX: number;
  axis: 'none' | 'horizontal' | 'vertical';
}

export interface SwipeableFavoriteRowProps {
  id: string;
  open: boolean;
  isFirst: boolean;
  locale: Locale;
  ariaName: string;
  className?: string;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onPin: () => void;
  onDelete: () => void;
  children: ReactNode;
}

/**
 * 原生 iOS 手感收藏行：
 * - Pointer Events 方向锁定，竖向滚动完全透传；仅横向左滑 1:1 跟手
 * - 右侧底层 144px（置顶 72px + 删除 72px），松手超过阈值吸附展开
 * - 点击已展开行内容区先收起，不误触打开详情
 */
export function SwipeableFavoriteRow({
  id,
  open,
  isFirst,
  locale,
  ariaName,
  className = '',
  onOpen,
  onClose,
  onPin,
  onDelete,
  children,
}: SwipeableFavoriteRowProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const pinButtonRef = useRef<HTMLButtonElement>(null);
  const gestureRef = useRef<SwipeGestureState | null>(null);
  const currentOffsetRef = useRef(open ? -SWIPE_ACTIONS_WIDTH : 0);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || gestureRef.current?.axis === 'horizontal') return;
    el.classList.remove('is-dragging');
    const target = open ? -SWIPE_ACTIONS_WIDTH : 0;
    el.style.transform = `translate3d(${target}px, 0, 0)`;
    currentOffsetRef.current = target;
  }, [open]);

  useEffect(
    () => () => {
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
    },
    [],
  );

  const focusPrimary = (): void => {
    contentRef.current?.querySelector<HTMLElement>('[data-swipe-primary="true"]')?.focus();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const startOffset = open ? -SWIPE_ACTIONS_WIDTH : 0;
    currentOffsetRef.current = startOffset;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset,
      lastX: event.clientX,
      lastT: event.timeStamp || performance.now(),
      velocityX: 0,
      axis: 'none',
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (gesture.axis === 'none') {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX < SWIPE_LOCK_DISTANCE && absY < SWIPE_LOCK_DISTANCE) return;
      if (absY >= absX) {
        gesture.axis = 'vertical';
        return;
      }
      gesture.axis = 'horizontal';
      contentRef.current?.classList.add('is-dragging');
      try {
        contentRef.current?.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture 在部分合成事件环境下不可用，忽略即可 */
      }
    }
    if (gesture.axis !== 'horizontal') return;
    if (event.cancelable) event.preventDefault();
    const offset = dampedSwipeOffset(gesture.startOffset + dx);
    currentOffsetRef.current = offset;
    if (contentRef.current) {
      contentRef.current.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
    const now = event.timeStamp || performance.now();
    const dt = now - gesture.lastT;
    if (dt > 0) {
      gesture.velocityX = (event.clientX - gesture.lastX) / dt;
      gesture.lastX = event.clientX;
      gesture.lastT = now;
    }
  };

  const finishGesture = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.axis !== 'horizontal') {
      // 竖向滚动锁定后即使用鼠标/合成事件补发 click，也不得误开收藏操作抽屉
      if (gesture.axis === 'vertical') {
        suppressClickRef.current = true;
        if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = window.setTimeout(() => {
          suppressTimerRef.current = null;
          suppressClickRef.current = false;
        }, 80);
      }
      return;
    }

    suppressClickRef.current = true;
    if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = window.setTimeout(() => {
      suppressTimerRef.current = null;
      suppressClickRef.current = false;
    }, 80);
    try {
      contentRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      /* noop */
    }

    const content = contentRef.current;
    content?.classList.remove('is-dragging');
    const offset = currentOffsetRef.current;
    const velocityX = cancelled ? 0 : gesture.velocityX;
    const targetOpen =
      gesture.startOffset < 0
        ? !shouldCloseOpenSwipeRow(offset, velocityX)
        : shouldOpenSwipeRow(offset, velocityX);
    const targetOffset = targetOpen ? -SWIPE_ACTIONS_WIDTH : 0;
    currentOffsetRef.current = targetOffset;
    if (content) {
      content.style.transform = `translate3d(${targetOffset}px, 0, 0)`;
    }
    if (targetOpen) onOpen(id);
    else onClose(id);
  };

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (open) {
      event.preventDefault();
      event.stopPropagation();
      onClose(id);
    }
  };

  const handleKeyDownCapture = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      onClose(id);
      requestAnimationFrame(focusPrimary);
      return;
    }
    if (event.key === 'ArrowLeft' && !open) {
      if (contentRef.current?.contains(event.target as Node)) {
        event.preventDefault();
        onOpen(id);
        requestAnimationFrame(() => pinButtonRef.current?.focus());
      }
      return;
    }
    if (event.key === 'ArrowRight' && open) {
      event.preventDefault();
      onClose(id);
      requestAnimationFrame(focusPrimary);
    }
  };

  const swipeCopy = favoriteSwipeCopy(locale);
  const pinAria = (isFirst ? swipeCopy.alreadyPinnedAria : swipeCopy.pinAria).replaceAll('{name}', ariaName);
  const deleteAria = swipeCopy.deleteAria.replaceAll('{name}', ariaName);

  return (
    <li
      data-swipe-row={id}
      className={`relative overflow-hidden ${className}`}
      onKeyDownCapture={handleKeyDownCapture}
    >
      <div
        aria-hidden={!open}
        className="absolute inset-y-0 right-0 z-0 flex w-[144px]"
      >
        <button
          ref={pinButtonRef}
          type="button"
          data-swipe-action="pin"
          aria-label={pinAria}
          title={pinAria}
          disabled={isFirst}
          tabIndex={open ? 0 : -1}
          onClick={onPin}
          className="swipe-action flex h-full min-h-11 w-[72px] shrink-0 flex-col items-center justify-center gap-1 bg-[var(--accent-fill)] text-white disabled:cursor-not-allowed disabled:opacity-45"
        >
          <PinGlyph className="h-[18px] w-[18px] shrink-0" />
          <span className="text-[11px] leading-none font-semibold whitespace-nowrap">
            {isFirst ? swipeCopy.alreadyPinned : swipeCopy.pin}
          </span>
        </button>
        <button
          type="button"
          data-swipe-action="delete"
          aria-label={deleteAria}
          title={deleteAria}
          tabIndex={open ? 0 : -1}
          onClick={onDelete}
          className="swipe-action flex h-full min-h-11 w-[72px] shrink-0 flex-col items-center justify-center gap-1 bg-[var(--red-fill)] text-white"
        >
          <TrashGlyph className="h-[18px] w-[18px] shrink-0" />
          <span className="text-[11px] leading-none font-semibold whitespace-nowrap">
            {swipeCopy.delete}
          </span>
        </button>
      </div>
      <div
        ref={contentRef}
        data-swipe-content="true"
        aria-keyshortcuts="ArrowLeft"
        className="swipe-row-foreground relative z-10 bg-[var(--color-surface)]"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishGesture(event, false)}
        onPointerCancel={(event) => finishGesture(event, true)}
        onClickCapture={handleClickCapture}
      >
        {children}
      </div>
    </li>
  );
}

function resolveFavoriteRowCountdown(entry: EtaEntry | undefined, locale: Locale): { state: EtaCountdownState; delayed: boolean } {
  if (entry === undefined || entry === 'loading') {
    return { state: { kind: 'loading', pulse: entry === 'loading' }, delayed: false };
  }
  if (entry.status === 'ended') {
    return { state: { kind: 'none', label: translate(locale, 'eta.endedShort') }, delayed: false };
  }
  if (entry.status === 'empty') {
    return { state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') }, delayed: false };
  }
  if (entry.status !== 'ok' && entry.status !== 'stale') {
    return { state: { kind: 'none', label: translate(locale, 'eta.errorShort') }, delayed: false };
  }
  const first = entry.items[0];
  if (!first) {
    return { state: { kind: 'none', label: translate(locale, 'eta.noServiceShort') }, delayed: false };
  }
  if (first.isDeparted === true) {
    return { state: { kind: 'none', label: translate(locale, 'eta.departedShort') }, delayed: false };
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

/** 收藏列表路线行：上车站名作为主标题，静音灰的「往 终点站」作为副行，其余结构与共用班次行保持一致 */
export function FavoriteRouteStopRow({
  item,
  entry,
  locale,
  onSelect,
}: {
  item: FavoriteRouteStop;
  entry: EtaEntry | undefined;
  locale: Locale;
  onSelect: () => void;
}) {
  const { state, delayed } = resolveFavoriteRowCountdown(entry, locale);
  const stopName = pickLocalized(item.stopName, locale).trim();
  const dest = pickLocalized(item.dest, locale).trim() || '—';

  return (
    <button
      type="button"
      data-swipe-primary="true"
      onClick={onSelect}
      className="pressable-row flex min-h-[76px] w-full min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 text-left"
    >
      <RouteBadge operator={item.operator} mode={item.mode} routeNumber={item.routeNumber} />
      <div className="min-w-0 flex-1">
        {stopName ? (
          <p className="text-route-dest text-eta-dest min-w-0 break-words">{stopName}</p>
        ) : null}
        <p
          className={`text-eta-sub flex min-w-0 items-center gap-1.5 ${
            stopName ? 'mt-1' : ''
          }`}
        >
          {item.label ? (
            <span className="inline-flex max-w-[5.5rem] shrink-0 items-center truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
              {item.label}
            </span>
          ) : null}
          <span className="min-w-0 truncate">
            {translate(locale, 'eta.towards')} {dest}
          </span>
          {delayed ? (
            <span className="shrink-0 rounded-full bg-warning-soft px-1.5 py-0.5 text-[11px] leading-none font-bold text-warning">
              {translate(locale, 'eta.delayedShort')}
            </span>
          ) : null}
        </p>
      </div>
      <EtaCountdown state={state} locale={locale} />
    </button>
  );
}

const DRAWER_CARD_CLASS =
  'overflow-hidden rounded-[20px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]';

export function FavoriteDrawerEtaCard({
  result,
  locale,
  onRetry,
}: {
  result: EtaFetchResult | null;
  locale: Locale;
  onRetry: () => void;
}) {
  if (result === null) {
    return (
      <section aria-busy="true" aria-label={translate(locale, 'status.loading')} className={DRAWER_CARD_CLASS}>
        <div className="grid grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={`flex flex-col items-center justify-start px-1 py-3 ${
                index > 0 ? 'border-l-[0.5px] border-[var(--color-separator)]' : ''
              }`}
            >
              <span className="h-3 w-14 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-2 h-[26px] w-10 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-1.5 h-2.5 w-6 animate-pulse rounded bg-[var(--color-fill)]" />
              <span className="mt-2.5 h-3 w-9 animate-pulse rounded bg-[var(--color-fill)]" />
            </div>
          ))}
        </div>
        <p className="border-t border-[var(--color-separator)] px-3 py-2 text-center text-[11.5px] leading-none font-medium text-[var(--color-text-muted)]">
          {translate(locale, 'status.loading')}
        </p>
      </section>
    );
  }
  const hasTrips = (result.status === 'ok' || result.status === 'stale') && result.items.length > 0;
  const footer = (
    <p className="border-t border-[var(--color-separator)] px-3 py-2 text-center text-[11.5px] leading-none font-medium text-[var(--color-text-muted)] tabular-nums">
      {translate(locale, 'eta.footer', { time: formatHkClockFromMs(result.fetchedAt), n: 30 })}
    </p>
  );
  if (hasTrips) {
    return (
      <section className={DRAWER_CARD_CLASS}>
        <div className="grid grid-cols-3">
          {result.items.slice(0, 3).map((item, index) => {
            const departed = item.isDeparted === true;
            const minutes = item.minutesLeft;
            const arriving = !departed && minutes !== null && minutes <= 0;
            const stateLabel = departed
              ? translate(locale, 'eta.departedShort')
              : arriving
                ? translate(locale, 'eta.arrivingTop')
                : minutes === null
                  ? translate(locale, 'eta.noServiceShort')
                  : String(minutes);
            return (
              <div
                key={`${item.seq}-${index}`}
                data-fav-eta-cell="true"
                className={`flex min-w-0 flex-col items-center justify-start px-1 py-3 text-center ${
                  index > 0 ? 'border-l-[0.5px] border-[var(--color-separator)]' : ''
                }`}
              >
                <div
                  data-fav-eta-meta="true"
                  className="flex h-4 w-full items-center justify-center text-[11px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)]"
                >
                  {translate(locale, item.isScheduled ? 'eta.tripScheduled' : 'eta.tripLive', {
                    n: index + 1,
                  })}
                </div>
                <div
                  data-fav-eta-number="true"
                  className="mt-1 flex h-[30px] w-full items-center justify-center"
                >
                  {departed || (minutes === null && !arriving) ? (
                    <span className="text-[13px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)]">
                      {stateLabel}
                    </span>
                  ) : (
                    <span
                      className={`${
                        arriving
                          ? 'text-[23px]'
                          : 'text-[26px]'
                      } leading-none font-extrabold tabular-nums text-[var(--color-eta-blue)]`}
                    >
                      {stateLabel}
                    </span>
                  )}
                </div>
                <div
                  data-fav-eta-unit="true"
                  className="flex h-4 w-full items-center justify-center"
                >
                  {departed || (minutes === null && !arriving) ? null : (
                    <span className="text-[12px] leading-none font-bold whitespace-nowrap text-[var(--color-text)]">
                      {translate(locale, arriving ? 'eta.arrivingBottom' : 'eta.unit')}
                    </span>
                  )}
                </div>
                <div
                  data-fav-eta-time="true"
                  className="mt-1 flex h-4 w-full items-center justify-center text-[12px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)] tabular-nums"
                >
                  {formatHkClock(item.etaTimestamp)}
                </div>
              </div>
            );
          })}
        </div>
        {result.status === 'stale' ? (
          <p role="status" className="border-t border-[var(--color-separator)] bg-warning-soft px-3 py-1.5 text-center text-[11px] leading-none font-medium text-warning tabular-nums">
            {staleNoticeText(locale, result.fetchedAt)}
          </p>
        ) : null}
        {footer}
      </section>
    );
  }
  const isEnded = result.status === 'ended';
  const isEmpty = result.status === 'empty';
  const failureMessage = isEnded
    ? translate(locale, 'eta.ended')
    : isEmpty
      ? translate(locale, 'eta.empty')
      : translate(locale, 'eta.unavailable');
  return (
    <section className={DRAWER_CARD_CLASS}>
      <div
        role={isEnded || isEmpty ? 'status' : 'alert'}
        className="flex min-h-[92px] flex-col items-center justify-center gap-2 px-4 py-4 text-center"
      >
        <p className="text-[13px] font-medium text-[var(--color-text-muted)]">{failureMessage}</p>
        {!isEnded && !isEmpty ? (
          <button
            type="button"
            onClick={onRetry}
            className="pressable inline-flex h-11 items-center rounded-full bg-[var(--color-fill)] px-3.5 text-[12px] font-semibold text-[var(--color-text)]"
          >
            {translate(locale, 'common.retry')}
          </button>
        ) : null}
      </div>
      {footer}
    </section>
  );
}

function favoriteAriaName(item: FavoriteItem, locale: Locale): string {
  if (item.kind === 'route_stop') {
    const stopName = pickLocalized(item.stopName, locale).trim();
    const dest = pickLocalized(item.dest, locale).trim();
    return [item.routeNumber, stopName || dest].filter(Boolean).join(' ');
  }
  return pickLocalized(item.stopName, locale).trim() || translate(locale, 'nav.favorites');
}

export interface FavoriteActionsSheetProps {
  item: FavoriteItem | null;
  etaResult: EtaFetchResult | null;
  locale: Locale;
  refreshing: boolean;
  refreshed: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenTarget: (item: FavoriteItem) => void;
}

/** 收藏操作抽屉：极简 3 层（统一头部 / 3 列班次卡 / 通栏主按钮），不再承载备注与排序删除 UI */
export function FavoriteActionsSheet({
  item,
  etaResult,
  locale,
  refreshing,
  refreshed,
  onClose,
  onRefresh,
  onOpenTarget,
}: FavoriteActionsSheetProps) {
  const routeFavorite = item && item.kind === 'route_stop' ? item : null;
  const reminderApiBase = getReminderApiBase();
  return (
    <BottomSheet
      open={item !== null}
      onClose={onClose}
      title={translate(locale, 'favorites.manageTitle')}
      locale={locale}
      header={
        item
          ? (titleId, closeButton) => (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {item.kind === 'route_stop' ? (
                    <RouteBadge
                      operator={item.operator}
                      mode={item.mode}
                      routeNumber={item.routeNumber}
                    />
                  ) : (
                    <ModeBadge mode={item.mode} locale={locale} />
                  )}
                  <div className="min-w-0 flex-1">
                    <h2
                      id={titleId}
                      className="min-w-0 truncate text-[17px] leading-tight font-bold tracking-[-0.015em] text-[var(--color-text)]"
                    >
                      {item.kind === 'route_stop'
                        ? `${translate(locale, 'eta.towards')} ${pickLocalized(item.dest, locale)}`
                        : pickLocalized(item.stopName, locale)}
                    </h2>
                    <p className="mt-0.5 truncate text-[12.5px] leading-tight font-medium text-[var(--color-text-muted)]">
                      {item.kind === 'route_stop'
                        ? pickLocalized(item.stopName, locale)
                        : `${showOperatorLabel(item.operator, item.mode) ? `${translate(locale, OPERATOR_LABEL_KEYS[item.operator])} · ` : ''}${translate(locale, 'favorites.stopEta')}`}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {routeFavorite ? (
                    <button
                      type="button"
                      aria-label={translate(locale, 'common.refresh')}
                      title={translate(locale, 'common.refresh')}
                      aria-busy={refreshing}
                      disabled={refreshing}
                      onClick={onRefresh}
                      className="tap-44 pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-fill)] text-[var(--color-text)] disabled:opacity-50"
                    >
                      {refreshed ? (
                        <span aria-hidden="true" className="text-[13px] font-bold text-[var(--color-accent-teal)]">
                          ✓
                        </span>
                      ) : (
                        <RefreshIcon
                          className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
                        />
                      )}
                    </button>
                  ) : null}
                  {closeButton}
                </div>
              </div>
            )
          : undefined
      }
    >
      {item ? (
        <div className="space-y-3">
          {item.kind === 'route_stop' ? (
            <FavoriteDrawerEtaCard result={etaResult} locale={locale} onRetry={onRefresh} />
          ) : null}
          {item.kind === 'route_stop' ? (
            <ReminderButton favorite={item} apiBase={reminderApiBase} locale={locale} />
          ) : null}
          <button
            type="button"
            onClick={() => onOpenTarget(item)}
            className="pressable h-12 w-full rounded-full bg-[var(--color-text)] text-[15px] font-semibold text-[var(--color-surface)]"
          >
            {translate(locale, item.kind === 'stop' ? 'favorites.openStopEta' : 'route.viewStops')} ›
          </button>
        </div>
      ) : null}
    </BottomSheet>
  );
}

export function FavoritesPage() {
  const locale = useLocaleStore((state) => state.locale);
  const favorites = useFavoritesStore((state) => state.favorites);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);
  const restoreFavorite = useFavoritesStore((state) => state.restoreFavorite);
  const pinFavorite = useFavoritesStore((state) => state.pinFavorite);
  const exportJson = useFavoritesStore((state) => state.exportJson);
  const importJson = useFavoritesStore((state) => state.importJson);
  const [etaMap, setEtaMap] = useState<Record<string, EtaEntry>>({});
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RouteDetailTarget | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [backupMessage, setBackupMessage] = useState<BackupMessage | null>(null);
  const [copied, setCopied] = useState(false);
  const [drawerRefreshing, setDrawerRefreshing] = useState(false);
  const [drawerRefreshed, setDrawerRefreshed] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [toast, setToast] = useState<FavoriteToast | null>(null);
  const aliveRef = useRef(true);
  /** 按路线粒度维护刷新 token：refreshAll/refreshOne 互不打断，旧回包不会覆盖新回包 */
  const seqRef = useRef(new RouteRefreshSequencer());
  const copyTimerRef = useRef<number | null>(null);
  const drawerRefreshedTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const sequencer = seqRef.current;
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      sequencer.reset();
      for (const timerRef of [copyTimerRef, drawerRefreshedTimerRef, toastTimerRef]) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }
    };
  }, []);

  const routeStops = useMemo(
    () => favorites.filter((item): item is FavoriteRouteStop => item.kind === 'route_stop'),
    [favorites],
  );
  const routeStopsRef = useRef(routeStops);
  useEffect(() => {
    routeStopsRef.current = routeStops;
  }, [routeStops]);

  const routeStopIdsKey = useMemo(
    () => routeStops.map((item) => item.id).sort().join('|'),
    [routeStops],
  );

  useEffect(() => {
    const ids = new Set(routeStops.map((item) => item.id));
    setEtaMap((previous) => {
      let changed = false;
      const next: Record<string, EtaEntry> = {};
      for (const [id, entry] of Object.entries(previous)) {
        if (ids.has(id)) next[id] = entry;
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [routeStops]);

  const stopFavorites = useMemo(
    () => favorites.filter((item): item is FavoriteStop => item.kind === 'stop'),
    [favorites],
  );
  const activeItem = useMemo(
    () => (activeId ? favorites.find((item) => item.id === activeId) ?? null : null),
    [favorites, activeId],
  );
  const activeRouteFavorite = activeItem && activeItem.kind === 'route_stop' ? activeItem : null;
  const hasMtrFavorite = useMemo(
    () => favorites.some((item) => item.operator === 'MTR'),
    [favorites],
  );

  useEffect(() => {
    let cancelled = false;
    if (hasMtrFavorite) {
      loadMtrStopLookup()
        .then((lookup) => {
          if (!cancelled) setMtrLookup(lookup);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [hasMtrFavorite]);

  const buildQuery = useCallback(async (favorite: FavoriteRouteStop): Promise<EtaQuery | null> => {
    if (favorite.operator !== 'GMB' && favorite.operator !== 'MTR') {
      return favoriteToEtaQuery(favorite);
    }
    try {
      const routes = await loadOperatorRoutes(favorite.operator);
      return favoriteToEtaQuery(favorite, routes);
    } catch {
      return null;
    }
  }, []);

  const refreshAll = useCallback(
    async (bypassCache: boolean): Promise<void> => {
      const items = routeStopsRef.current;
      if (items.length === 0) return;
      const tokens = new Map<string, number>();
      for (const item of items) {
        tokens.set(item.id, seqRef.current.begin(item.id));
      }
      setEtaMap((previous) => {
        const next = { ...previous };
        for (const item of items) {
          if (next[item.id] === undefined || next[item.id] === 'loading') {
            next[item.id] = 'loading';
          }
        }
        return next;
      });
      let newest = 0;
      await Promise.all(
        items.map(async (favorite) => {
          const token = tokens.get(favorite.id);
          if (token === undefined) return;
          const isCurrent = (): boolean =>
            aliveRef.current && seqRef.current.isCurrent(favorite.id, token);
          try {
            const query = await buildQuery(favorite);
            const result = query
              ? await fetchEta(query, { bypassCache })
              : createErrorResult('error', 'client', '', Date.now());
            if (!isCurrent()) return;
            if (!isFailure(result)) newest = Math.max(newest, result.fetchedAt);
            setEtaMap((previous) => ({
              ...previous,
              [favorite.id]: mergeEtaResultWithFallback(previous[favorite.id], result),
            }));
          } catch (error) {
            if (!isCurrent()) return;
            const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
            setEtaMap((previous) => ({
              ...previous,
              [favorite.id]: mergeEtaResultWithFallback(
                previous[favorite.id],
                createErrorResult('error', 'client', message, Date.now()),
              ),
            }));
          }
        }),
      );
      if (!aliveRef.current) return;
      if (newest > 0) {
        setLastUpdated((previous) => (previous === null ? newest : Math.max(previous, newest)));
      }
    },
    [buildQuery],
  );

  const refreshOne = useCallback(
    async (favorite: FavoriteRouteStop): Promise<boolean> => {
      const token = seqRef.current.begin(favorite.id);
      const isCurrent = (): boolean =>
        aliveRef.current && seqRef.current.isCurrent(favorite.id, token);
      setEtaMap((previous) =>
        hasLastGoodEta(previous[favorite.id])
          ? previous
          : { ...previous, [favorite.id]: 'loading' },
      );
      let succeeded = false;
      try {
        const query = await buildQuery(favorite);
        const result = query
          ? await fetchEta(query, { bypassCache: true })
          : createErrorResult('error', 'client', '', Date.now());
        if (!isCurrent()) return false;
        setEtaMap((previous) => ({
          ...previous,
          [favorite.id]: mergeEtaResultWithFallback(previous[favorite.id], result),
        }));
        if (!isFailure(result)) {
          succeeded = true;
          setLastUpdated((previous) =>
            previous === null ? result.fetchedAt : Math.max(previous, result.fetchedAt),
          );
        }
      } catch (error) {
        if (!isCurrent()) return false;
        const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        setEtaMap((previous) => ({
          ...previous,
          [favorite.id]: mergeEtaResultWithFallback(
            previous[favorite.id],
            createErrorResult('error', 'client', message, Date.now()),
          ),
        }));
      } finally {
        if (isCurrent()) {
          setEtaMap((previous) =>
            previous[favorite.id] === 'loading'
              ? { ...previous, [favorite.id]: createErrorResult('error', 'client', 'ETA 请求已中断', Date.now()) }
              : previous,
          );
        }
      }
      return succeeded;
    },
    [buildQuery],
  );

  useEffect(() => {
    if (routeStopIdsKey === '') {
      void refreshAll(false);
      return;
    }
    void refreshAll(false);
  }, [routeStopIdsKey, refreshAll]);

  usePolling(() => refreshAll(true), { intervalMs: 30_000, enabled: routeStops.length > 0 });

  const openActions = (item: FavoriteItem): void => {
    setActiveId(item.id);
    setDrawerRefreshed(false);
    setOpenSwipeId(null);
  };

  const handleOpenDrawerTarget = (item: FavoriteItem): void => {
    if (item.kind === 'stop') {
      setSelectedStop(stopRefFromFavorite(item));
    } else {
      setSelectedRoute({
        id: item.routeId,
        operator: item.operator,
        routeNumber: item.routeNumber,
        highlightedStopId: item.stopId,
      });
    }
    setActiveId(null);
  };

  const showToast = useCallback((next: FavoriteToast, durationMs: number): void => {
    setToast(next);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, durationMs);
  }, []);

  const handleDrawerRefresh = async (): Promise<void> => {
    if (!activeRouteFavorite || drawerRefreshing) return;
    setDrawerRefreshing(true);
    setDrawerRefreshed(false);
    try {
      const ok = await refreshOne(activeRouteFavorite);
      if (ok) {
        setDrawerRefreshed(true);
        if (drawerRefreshedTimerRef.current !== null) {
          window.clearTimeout(drawerRefreshedTimerRef.current);
        }
        drawerRefreshedTimerRef.current = window.setTimeout(() => {
          drawerRefreshedTimerRef.current = null;
          setDrawerRefreshed(false);
        }, 1200);
      }
    } finally {
      setDrawerRefreshing(false);
    }
  };

  const refreshAllPromiseRef = useRef<Promise<void> | null>(null);
  const handleRefreshAll = (): Promise<void> => {
    if (refreshAllPromiseRef.current) return refreshAllPromiseRef.current;
    setRefreshingAll(true);
    const task = refreshAll(true).finally(() => {
      refreshAllPromiseRef.current = null;
      setRefreshingAll(false);
    });
    refreshAllPromiseRef.current = task;
    return task;
  };

  const handlePin = useCallback(
    (item: FavoriteItem): void => {
      const index = favorites.findIndex((entry) => entry.id === item.id);
      if (index <= 0) return;
      pinFavorite(item.id);
      setOpenSwipeId(null);
      showToast({ kind: 'pinned' }, 1400);
    },
    [favorites, pinFavorite, showToast],
  );

  const handleRemoveWithUndo = useCallback(
    (item: FavoriteItem): void => {
      const index = favorites.findIndex((entry) => entry.id === item.id);
      if (index < 0) return;
      removeFavorite(item.id);
      setActiveId(null);
      setOpenSwipeId(null);
      showToast({ kind: 'removed', item, index }, 4000);
    },
    [favorites, removeFavorite, showToast],
  );

  const handleUndoRemove = (): void => {
    if (toast?.kind !== 'removed') return;
    restoreFavorite(toast.item, toast.index);
    setToast(null);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  };

  const openSwipe = useCallback((id: string): void => {
    setOpenSwipeId((current) => reduceSwipeOpen(current, { type: 'open', id }));
  }, []);

  const closeSwipe = useCallback((id: string): void => {
    setOpenSwipeId((current) => reduceSwipeOpen(current, { type: 'close', id }));
  }, []);

  // 点击空白处自动收起当前展开行（点击行内按钮/操作区不触发）
  useEffect(() => {
    if (!openSwipeId) return;
    const handlePointerDown = (event: PointerEvent): void => {
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-swipe-row]')).find(
        (element) => element.dataset.swipeRow === openSwipeId,
      );
      if (row && event.target instanceof Node && row.contains(event.target)) return;
      setOpenSwipeId(null);
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [openSwipeId]);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(exportJson());
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.copyError') });
    }
  };
  const handleDownload = (): void => {
    const blob = new Blob([exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'hk-transit-favorites.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };
  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FAVORITES_IMPORT_BYTES) {
      setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importTooLarge') });
      event.target.value = '';
      return;
    }
    file
      .text()
      .then((text) => {
        setImportText(text);
        setBackupMessage(null);
      })
      .catch(() => setBackupMessage({ tone: 'error', text: translate(locale, 'favorites.importError') }));
    event.target.value = '';
  };
  const handleImport = (): void => {
    const result = importJson(importText);
    if (result.ok) {
      setBackupMessage({ tone: 'ok', text: translate(locale, 'favorites.importSuccess', { n: result.imported }) });
      setImportText('');
    } else {
      let errorKey: TranslationKey = 'favorites.importError';
      if (result.error === 'TOO_LARGE') errorKey = 'favorites.importTooLarge';
      else if (result.error === 'TOO_MANY_ITEMS') errorKey = 'favorites.importTooMany';
      setBackupMessage({ tone: 'error', text: translate(locale, errorKey) });
    }
  };

  const exportText = backupOpen ? exportJson() : '';
  const subtitle = `${translate(locale, 'favorites.count', { n: favorites.length })} · ${translate(locale, 'favorites.lastUpdated', { time: formatHkClockFromMs(lastUpdated) })}`;
  const activeEtaRaw = activeRouteFavorite ? etaMap[activeRouteFavorite.id] : undefined;
  const activeEtaResult =
    activeRouteFavorite && activeEtaRaw && activeEtaRaw !== 'loading'
      ? localizeMtrEtaResult(activeEtaRaw, activeRouteFavorite.operator, mtrLookup, locale)
      : null;

  return (
    <>
      <TopBar
        title={translate(locale, 'nav.favorites')}
        subtitle={subtitle}
        locale={locale}
        actions={
          <>
            <button
              type="button"
              aria-label={translate(locale, 'favorites.refreshAll')}
              title={translate(locale, 'favorites.refreshAll')}
              aria-busy={refreshingAll}
              onClick={() => void handleRefreshAll()}
              disabled={routeStops.length === 0 || refreshingAll}
              className={topBarIconButtonClass}
            >
              <RefreshIcon className={`h-[18px] w-[18px] ${refreshingAll ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              aria-label={translate(locale, 'favorites.backupTitle')}
              title={translate(locale, 'favorites.backup')}
              onClick={() => {
                setBackupOpen(true);
                setBackupMessage(null);
              }}
              className={topBarIconButtonClass}
            >
              <ArchiveIcon className="h-[18px] w-[18px]" />
            </button>
          </>
        }
      />
      <WaterDropPullToRefresh
        locale={locale}
        onRefresh={handleRefreshAll}
        disabled={
          backupOpen ||
          activeId !== null ||
          selectedStop !== null ||
          selectedRoute !== null
        }
      >
      <section aria-label={translate(locale, 'nav.favorites')} className="space-y-3 px-4 pt-2">
        {favorites.length === 0 ? (
          <EmptyState
            locale={locale}
            title={translate(locale, 'favorites.empty')}
            description={translate(locale, 'favorites.emptyHint')}
          >
            <a
              href="#/nearby"
              className="pressable inline-flex min-h-11 items-center rounded-full bg-[var(--color-text)] px-5 text-sm font-semibold text-[var(--color-bg)]"
            >
              {translate(locale, 'nav.nearby')}
            </a>
            <a
              href="#/search"
              className="pressable inline-flex min-h-11 items-center rounded-full bg-[var(--color-fill)] px-5 text-sm font-semibold text-[var(--color-text)]"
            >
              {translate(locale, 'nav.search')}
            </a>
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {routeStops.length > 0 ? (
              <ul className="card-flat overflow-hidden rounded-[24px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]">
                {routeStops.map((item) => (
                  <SwipeableFavoriteRow
                    key={item.id}
                    id={item.id}
                    open={openSwipeId === item.id}
                    isFirst={favorites[0]?.id === item.id}
                    locale={locale}
                    ariaName={favoriteAriaName(item, locale)}
                    className="inset-divider inset-divider-route"
                    onOpen={openSwipe}
                    onClose={closeSwipe}
                    onPin={() => handlePin(item)}
                    onDelete={() => handleRemoveWithUndo(item)}
                  >
                    <FavoriteRouteStopRow
                      item={item}
                      entry={etaMap[item.id]}
                      locale={locale}
                      onSelect={() => openActions(item)}
                    />
                  </SwipeableFavoriteRow>
                ))}
              </ul>
            ) : null}
            {stopFavorites.length > 0 ? (
              <section aria-label={translate(locale, 'favorites.stopsSection')} className="space-y-3">
                <h2 className="px-1 text-[12.5px] font-semibold tracking-[0.005em] text-[var(--color-text-muted)]">
                  {translate(locale, 'favorites.stopsSection')}
                </h2>
                <ul className="space-y-3">
                  {stopFavorites.map((item) => (
                    <SwipeableFavoriteRow
                      key={item.id}
                      id={item.id}
                      open={openSwipeId === item.id}
                      isFirst={favorites[0]?.id === item.id}
                      locale={locale}
                      ariaName={favoriteAriaName(item, locale)}
                      className="card-flat overflow-hidden rounded-[24px] [box-shadow:var(--color-card-shadow)]"
                      onOpen={openSwipe}
                      onClose={closeSwipe}
                      onPin={() => handlePin(item)}
                      onDelete={() => handleRemoveWithUndo(item)}
                    >
                      <div className="flex items-center gap-1 pr-1 pl-4">
                        <button
                          type="button"
                          data-swipe-primary="true"
                          onClick={() => setSelectedStop(stopRefFromFavorite(item))}
                          className="pressable-row flex min-h-[64px] min-w-0 flex-1 items-center gap-2 py-2.5 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <ModeBadge mode={item.mode} locale={locale} />
                              {item.label ? (
                                <span className="truncate rounded-full bg-[var(--color-fill)] px-2 py-0.5 text-[11px] leading-none font-semibold text-[var(--color-text)]">
                                  {item.label}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-stop-title mt-1 truncate text-[var(--color-text)]">
                              {pickLocalized(item.stopName, locale)}
                            </p>
                            <p className="text-caption-optical mt-0.5 truncate text-[var(--color-text-muted)]">
                              {showOperatorLabel(item.operator, item.mode)
                                ? `${translate(locale, OPERATOR_LABEL_KEYS[item.operator])} · `
                                : ''}
                              {translate(locale, 'favorites.stopEta')}
                            </p>
                          </div>
                          <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--color-text-muted)]" />
                        </button>
                        <button
                          type="button"
                          aria-label={translate(locale, 'favorites.moreActions')}
                          onClick={() => openActions(item)}
                          className="pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)]"
                        >
                          <MoreIcon className="h-5 w-5" />
                        </button>
                      </div>
                    </SwipeableFavoriteRow>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}

        {selectedStop ? (
          <StopDetailSheet
            key={selectedStop.id}
            stop={selectedStop}
            locale={locale}
            onClose={() => setSelectedStop(null)}
            onOpenRoute={(route) => {
              setSelectedRoute({
                id: route.id,
                operator: route.operator,
                routeNumber: route.routeNumber,
                highlightedStopId: selectedStop.id,
              });
            }}
          />
        ) : null}

        <BottomSheet
          open={backupOpen}
          onClose={() => setBackupOpen(false)}
          title={translate(locale, 'favorites.backupTitle')}
          locale={locale}
        >
          <div className="space-y-3">
            <section className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
              <h3 className="text-[14px] font-bold text-[var(--color-text)]">
                {translate(locale, 'favorites.export')}
              </h3>
              <p className="mt-1 text-[12px] text-[var(--color-text-muted)]">
                {translate(locale, 'favorites.exportHint')}
              </p>
              <textarea
                readOnly
                rows={6}
                value={exportText}
                aria-label={translate(locale, 'favorites.export')}
                className="mt-2 w-full resize-none rounded-2xl border border-[var(--color-divider)] bg-[var(--color-bg)] p-3 font-mono text-xs text-[var(--color-text)]"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="pressable min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, copied ? 'common.copied' : 'common.copy')}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="pressable min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, 'common.download')}
                </button>
              </div>
            </section>
            <section className="rounded-[20px] border border-black/[0.03] bg-[var(--color-surface)] p-4">
              <h3 className="text-[14px] font-bold text-[var(--color-text)]">
                {translate(locale, 'favorites.import')}
              </h3>
              <p className="mt-1 text-[12px] text-[var(--color-text-muted)]">
                {translate(locale, 'favorites.importHint')}
              </p>
              <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-4 text-sm font-semibold text-[var(--color-text)]">
                {translate(locale, 'favorites.chooseFile')}
                <input type="file" accept="application/json,.json" onChange={handleFileChange} className="sr-only" />
              </label>
              <textarea
                rows={5}
                value={importText}
                maxLength={MAX_FAVORITES_IMPORT_BYTES}
                onChange={(event) => setImportText(event.target.value)}
                placeholder={translate(locale, 'favorites.importPlaceholder')}
                aria-label={translate(locale, 'favorites.import')}
                className="mt-2 w-full resize-none rounded-2xl border border-[var(--color-divider)] bg-[var(--color-bg)] p-3 font-mono text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-muted)]"
              />
              <button
                type="button"
                onClick={handleImport}
                className="pressable mt-2 min-h-11 rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
              >
                {translate(locale, 'favorites.importButton')}
              </button>
              {backupMessage ? (
                <p
                  role={backupMessage.tone === 'error' ? 'alert' : 'status'}
                  className={`mt-2 text-sm ${backupMessage.tone === 'error' ? 'text-danger' : 'text-[var(--color-accent-teal)]'}`}
                >
                  {backupMessage.text}
                </p>
              ) : null}
            </section>
          </div>
        </BottomSheet>

        <FavoriteActionsSheet
          item={activeItem}
          etaResult={activeEtaResult}
          locale={locale}
          refreshing={drawerRefreshing}
          refreshed={drawerRefreshed}
          onClose={() => setActiveId(null)}
          onRefresh={() => {
            void handleDrawerRefresh();
          }}
          onOpenTarget={handleOpenDrawerTarget}
        />

        {toast ? (
          <div
            role="status"
            aria-live="polite"
            className={`toast-in fixed bottom-[calc(86px+env(safe-area-inset-bottom))] left-1/2 z-[70] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2.5 rounded-full bg-[var(--color-text)] text-[13px] font-semibold whitespace-nowrap text-[var(--color-bg)] shadow-[0_8px_28px_rgba(0,0,0,0.22)] ${
              toast.kind === 'removed' ? 'py-1 pr-1 pl-4' : 'px-4 py-2.5'
            }`}
          >
            {toast.kind === 'removed' ? (
              <>
                <span className="truncate">{translate(locale, 'favorites.removed')}</span>
                <button
                  type="button"
                  onClick={handleUndoRemove}
                  className="pressable min-h-11 shrink-0 rounded-full bg-[var(--color-bg)] px-4 text-[13px] font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, 'common.undo')}
                </button>
              </>
            ) : (
              <span className="truncate">{favoriteSwipeCopy(locale).pinned}</span>
            )}
          </div>
        ) : null}

        {selectedRoute ? (
          <RouteDetailSheet
            key={selectedRoute.id + (selectedRoute.highlightedStopId ?? '')}
            target={selectedRoute}
            locale={locale}
            onClose={() => setSelectedRoute(null)}
          />
        ) : null}
      </section>
      </WaterDropPullToRefresh>
    </>
  );
}
