import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createErrorResult } from '../adapters/core/http';
import { fetchEta } from '../adapters/registry';
import {
  createRouteStopFavorite,
  rawStopIdFromGlobalId,
  routeStopFavoriteId,
  routeToEtaQuery,
  type StopRef,
} from '../data/query';
import { loadOperatorRoutes, loadOperatorStops } from '../data/loader';
import {
  formatAdultFullFareSubtitle,
  formatFareFootnote,
  getRouteAdultFullFare,
  isAdultFullFareEligible,
  loadFares,
  type FaresPayload,
} from '../data/fares';
import { loadMtrStopLookup } from '../data/mtrStops';
import { usePolling } from '../hooks/usePolling';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useAlightReminderStore } from '../stores/alightReminderStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import type {
  EtaFetchResult,
  EtaPrediction,
  Locale,
  NormalizedRoute,
  NormalizedStop,
  OperatorCode,
} from '../types/transit';
import { localizeMtrEtaResult, type MtrStopLookup } from '../utils/mtrDestination';
import {
  buildNativeAlightStartOptions,
  hasValidStopCoordinates,
  isAlightEnabledNoticeStillActive,
  shouldOfferAlightReminder,
} from '../utils/alightReminder';
import { mergeEtaResultWithFallback, staleNoticeText } from '../utils/etaFallback';
import {
  enableNativeAlightReminder,
  getMissingNativeAlightPermissions,
  getNativeActiveAlightReminder,
  getNativePermissionStatus,
  isAlightReminderOperator,
  isNativeAlightReminderAvailable,
  openNativePermissionSettings,
  type NativePermissionTarget,
} from '../utils/nativeAlarm';
import {
  buildRouteVariantLabels,
  collectRouteVariants,
  etaCardColumnsClass,
  INITIAL_OBSERVER_SETTLE_MS,
  isCircularRoute,
  limitEtaTrips,
  selectEtaWindowIndices,
  shouldShowDirectionSwitch,
} from '../utils/routeDetail';
import { formatHkClock, formatHkClockFromMs, pickLocalized } from '../utils/timeFormat';
import {
  AlightInlineNotice,
  AlightStopButton,
  type AlightNoticeKey,
} from './AlightReminderControls';
import { BottomSheet } from './BottomSheet';
import type { EtaCountdownState } from './EtaCountdown';
import { FavoriteStarButton } from './FavoriteStarButton';
import { ChevronDownIcon, RefreshIcon, RoutePathIcon, StarIcon } from './icons';
import { RouteBadge } from './RouteBadge';
import { EmptyState, ErrorState, LoadingSkeleton } from './StatusViews';

type EtaEntry = EtaFetchResult | 'loading';

const CARD_SHELL_CLASS =
  'overflow-hidden rounded-[20px] border border-black/[0.05] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)] dark:border-white/[0.08]';

function EtaCell({
  item,
  index,
  locale,
  showDestination = false,
}: {
  item: EtaPrediction;
  index: number;
  locale: Locale;
  showDestination?: boolean;
}) {
  const departed = item.isDeparted === true;
  const minutes = item.minutesLeft;
  const arriving = !departed && minutes !== null && minutes <= 0;
  const destinationLabel = item.destination
    ? pickLocalized(item.destination, locale)
    : (item.direction ?? '');

  const state: EtaCountdownState = departed
    ? { kind: 'none', label: translate(locale, 'eta.departedShort') }
    : arriving
      ? { kind: 'arriving' }
      : minutes === null
        ? { kind: 'none', label: '--' }
        : { kind: 'minutes', minutes };
  const statusLabel = departed
    ? null
    : translate(locale, item.isScheduled ? 'eta.scheduledShort' : 'eta.liveBadge');
  const etaClock = formatHkClock(item.etaTimestamp);
  const timeLabel =
    etaClock === '--:--'
      ? (statusLabel ?? '')
      : `${etaClock}${statusLabel ? ` · ${statusLabel}` : ''}`;

  return (
    <div
      data-eta-cell="true"
      className="flex min-w-0 flex-col items-center justify-start px-1 py-3 text-center"
    >
      {/* 第 1 行：时刻 · 实时/预定（固定 20px 槽位，纯文字合并单行） */}
      <div
        data-eta-time="true"
        className="flex h-5 max-w-full min-w-0 items-center justify-center gap-1 leading-5 whitespace-nowrap"
      >
        {index === 0 && !item.isScheduled && !departed ? (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]"
          />
        ) : null}
        <span className="tabular-nums text-[11px] leading-5 font-medium whitespace-nowrap text-[var(--color-text-muted)]">
          {timeLabel}
        </span>
      </div>
      {/* 第 2 行：大号倒计时数字 / 状态（固定 30px 槽位） */}
      <div
        data-eta-number="true"
        className="flex h-[30px] w-full items-center justify-center"
      >
        {state.kind === 'minutes' ? (
          <span className="text-[26px] leading-none font-extrabold tabular-nums text-[var(--color-eta-blue)]">
            {state.minutes}
          </span>
        ) : state.kind === 'arriving' ? (
          <span className="text-[23px] leading-none font-extrabold tabular-nums text-[var(--color-eta-blue)]">
            {translate(locale, 'eta.arrivingTop')}
          </span>
        ) : state.kind === 'none' ? (
          <span className="text-[13px] leading-none font-medium whitespace-nowrap text-[var(--color-text-muted)]">
            {state.label}
          </span>
        ) : null}
      </div>
      {/* 第 3 行：单位（固定 16px 槽位） */}
      <div
        data-eta-unit="true"
        className="flex h-4 w-full items-center justify-center"
      >
        {state.kind === 'minutes' ? (
          <span className="text-[12px] leading-none font-bold whitespace-nowrap text-[var(--color-text)]">
            {translate(locale, 'eta.unit')}
          </span>
        ) : state.kind === 'arriving' ? (
          <span className="text-[12px] leading-none font-bold whitespace-nowrap text-[var(--color-text)]">
            {translate(locale, 'eta.arrivingBottom')}
          </span>
        ) : null}
      </div>
      {showDestination && destinationLabel ? (
        <span
          className="max-w-full truncate text-[12.5px] leading-none font-medium text-[var(--color-text-muted)]"
          title={destinationLabel}
        >
          {destinationLabel}
        </span>
      ) : null}
    </div>
  );
}

export interface RouteStopSummaryProps {
  eta: EtaEntry | undefined;
  locale: Locale;
  onRetry: () => void;
}

/**
 * 路线沿途各站折叠行右侧摘要：仅蓝字 ETA（+ 读屏提示），不再渲染「预定班次」彩色胶囊。
 * 箭头由父级在右侧统一渲染，确保不同行严格对齐。
 */
export function RouteStopSummary({ eta, locale, onRetry }: RouteStopSummaryProps) {
  if (eta === undefined || eta === 'loading') {
    return (
      <span
        aria-hidden="true"
        className="flex min-w-[46px] shrink-0 items-center justify-end"
      >
        <span className="h-3.5 w-8 animate-pulse rounded bg-[var(--color-divider)]" />
      </span>
    );
  }
  if (eta.status === 'ended') {
    return (
      <span className="min-w-[46px] text-right text-[12px] font-medium text-[var(--color-text-muted)]">
        {translate(locale, 'eta.endedShort')}
      </span>
    );
  }
  const first = eta.items[0];
  if (!first || eta.status === 'empty') {
    return (
      <span className="min-w-[46px] text-right text-[12px] font-medium text-[var(--color-text-muted)]">
        —
      </span>
    );
  }
  if (eta.status !== 'ok' && eta.status !== 'stale') {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="tap-44 min-w-[46px] rounded-md text-right text-[12px] font-semibold text-[var(--color-text-muted)] underline decoration-dotted"
      >
        {translate(locale, 'common.retry')}
      </button>
    );
  }
  if (first.isDeparted) {
    return (
      <span className="min-w-[46px] text-right text-[12px] font-medium text-[var(--color-text-muted)]">
        —
      </span>
    );
  }
  const minutes = first.minutesLeft;
  const arriving = minutes !== null && minutes <= 0;
  return (
    <>
      <span
        data-stop-minutes="true"
        className="min-w-[46px] text-right tabular-nums text-[16px] leading-none font-bold whitespace-nowrap text-[var(--color-eta-blue)]"
      >
        {arriving
          ? translate(locale, 'eta.arriving')
          : minutes === null
            ? '—'
            : translate(locale, 'route.minutesShort', { n: minutes })}
      </span>
      {first.isScheduled ? (
        <span className="sr-only">{translate(locale, 'eta.scheduledBadge')}</span>
      ) : null}
    </>
  );
}

export interface StopEtaCardProps {
  eta: EtaEntry | undefined;
  locale: Locale;
  favoriteActive: boolean;
  onToggleFavorite: () => void;
  onRetry: () => void;
  /** 轻铁或多终点支线：在每班时刻下方极小标注终点，避免误看反方向/他支线列车 */
  showDestination?: boolean;
}

/**
 * 沿途站展开面板：全宽纯白圆角卡片
 * - 上半区：横向 1/2/3 列等分网格（时刻 · 实时/预定 小字 + 大号皇家蓝倒计时）
 * - 下半区：统一底栏（更新时间 + ☆ 收藏此站 / ★ 已收藏 胶囊）
 */
export function StopEtaCard({
  eta,
  locale,
  favoriteActive,
  onToggleFavorite,
  onRetry,
  showDestination = false,
}: StopEtaCardProps) {
  const favoriteLabel = translate(
    locale,
    favoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
  );
  const updatedText = translate(locale, 'eta.timelineUpdated', {
    time: eta && eta !== 'loading' ? formatHkClockFromMs(eta.fetchedAt) : '--:--',
    n: 45,
  });

  let body: ReactNode;
  if (eta === undefined || eta === 'loading') {
    body = (
      <p
        role="status"
        aria-label={translate(locale, 'status.loading')}
        className="flex min-h-[76px] items-center justify-center px-4 py-5 text-[13px] font-medium text-[var(--color-text-muted)]"
      >
        {translate(locale, 'status.loading')}
      </p>
    );
  } else if (
    (eta.status === 'ok' || eta.status === 'stale') &&
    eta.items.length > 0
  ) {
    const items = eta.items.slice(0, 3);
    body = (
      <div className={`grid ${etaCardColumnsClass(items.length)} divide-x divide-[var(--color-divider)]`}>
        {items.map((item, index) => (
          <EtaCell
            key={`${item.seq}-${index}`}
            item={item}
            index={index}
            locale={locale}
            showDestination={showDestination}
          />
        ))}
      </div>
    );
  } else if (eta.status === 'ended') {
    body = (
      <p
        role="status"
        className="flex min-h-[76px] items-center justify-center px-4 py-5 text-center text-[13px] font-medium text-[var(--color-text-muted)]"
      >
        {translate(locale, 'eta.ended')}
      </p>
    );
  } else if (eta.status === 'empty') {
    body = (
      <p
        role="status"
        className="flex min-h-[76px] items-center justify-center px-4 py-5 text-center text-[13px] font-medium text-[var(--color-text-muted)]"
      >
        {translate(locale, 'eta.empty')}
      </p>
    );
  } else {
    // error / timeout / cors_blocked 等异常：居中提示 + 克制的重试按钮，保持卡片外形不变
    body = (
      <div
        role="alert"
        className="flex min-h-[76px] flex-col items-center justify-center gap-2 px-4 py-4 text-center"
      >
        <p className="text-[13px] font-medium text-[var(--color-text-muted)]">
          {translate(locale, 'eta.unavailable')}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="tap-44 pressable inline-flex h-7 items-center rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-3 text-[12px] font-semibold text-[var(--color-text)]"
        >
          {translate(locale, 'common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className={CARD_SHELL_CLASS}>
      {body}
      {eta && eta !== 'loading' && eta.status === 'stale' ? (
        <p
          role="status"
          className="border-t border-[var(--color-divider)] bg-warning-soft px-3 py-2 text-[12px] font-medium text-warning tabular-nums"
        >
          {staleNoticeText(locale, eta.fetchedAt)}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--color-divider)] bg-[var(--color-surface-subtle)] px-3 py-2">
        <span className="min-w-0 truncate text-[11.5px] text-[var(--color-text-muted)] tabular-nums">
          {updatedText}
        </span>
        <button
          type="button"
          aria-pressed={favoriteActive}
          aria-label={favoriteLabel}
          title={favoriteLabel}
          onClick={onToggleFavorite}
          className={`tap-44 pressable inline-flex h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12px] font-semibold ${
            favoriteActive
              ? 'border-[#FCD34D] bg-[#FEF3C7] text-[#B45309] dark:border-[#5B4416] dark:bg-[#3A2C12] dark:text-[#F4C469]'
              : 'border-black/[0.08] bg-[var(--color-surface)] text-[var(--color-text)] dark:border-white/10'
          }`}
        >
          <StarIcon filled={favoriteActive} className="h-3.5 w-3.5 shrink-0" />
          {translate(locale, favoriteActive ? 'eta.favorited' : 'eta.favoriteStop')}
        </button>
      </div>
    </div>
  );
}

export interface RouteDetailTarget {
  id: string;
  operator: OperatorCode;
  routeNumber: string;
  /** 当前上下文站点：用于高亮、自动滚动定位与首屏 ±4 窗口 */
  highlightedStopId?: string;
}

export interface RouteDetailSheetProps {
  target: RouteDetailTarget;
  locale: Locale;
  onClose: () => void;
}

export interface RouteFareTextProps {
  route: NormalizedRoute | null;
  locale: Locale;
  fares: FaresPayload | null;
}

/** 副标题旁的轻量成人全程票价；仅当前方向有唯一匹配票价时渲染。 */
export function RouteFareSubtitle({ route, locale, fares }: RouteFareTextProps) {
  const fare = getRouteAdultFullFare(route, fares?.data);
  const text = formatAdultFullFareSubtitle(fare, locale);
  if (!text) return null;
  return (
    <span
      data-route-fare-subtitle="true"
      className="shrink-0 text-[12px] leading-5 font-normal whitespace-nowrap text-[var(--color-text-muted)] opacity-80"
    >
      {text}
    </span>
  );
}

/** 抽屉底部成人参考票价脚注；仅当前方向有唯一匹配票价时渲染，日期来自 meta.asOf。 */
export function RouteFareFootnote({ route, locale, fares }: RouteFareTextProps) {
  const fare = getRouteAdultFullFare(route, fares?.data);
  const asOf = fares?.meta.asOf.trim() ?? '';
  if (fare === null || !asOf) return null;
  return (
    <p
      data-route-fare-footnote="true"
      className="mt-3 text-center text-[10.5px] leading-4 text-[var(--color-text-muted)] opacity-70"
    >
      {formatFareFootnote(asOf, locale)}
    </p>
  );
}

function fallbackStopRef(route: NormalizedRoute, stopId: string): StopRef {
  return {
    id: stopId,
    operator: route.operator,
    mode: route.mode,
    rawStopId: rawStopIdFromGlobalId(stopId, route.operator),
    name: { zhHant: stopId, zhHans: stopId, en: stopId },
  };
}

/**
 * 沿途各站实时到站时间轴抽屉：
 * - 仅当索引实际存在 >= 2 个方向/变体时渲染方向切换条
 * - 首屏仅拉取高亮站 ±4（最多 9 站）首班 ETA，其余随滚动或点击展开按需拉取
 * - 方向切换与关闭时递增代际 token，丢弃过期响应
 */
export function RouteDetailSheet({ target, locale, onClose }: RouteDetailSheetProps) {
  const [variants, setVariants] = useState<NormalizedRoute[] | null>(null);
  const [stopsById, setStopsById] = useState<Map<string, NormalizedStop> | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);
  const [etaByStop, setEtaByStop] = useState<Record<string, EtaEntry>>({});
  const [mtrLookup, setMtrLookup] = useState<MtrStopLookup | null>(null);
  const [fares, setFares] = useState<FaresPayload | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [alightNotice, setAlightNotice] = useState<{
    stopId: string;
    noticeKey: AlightNoticeKey | null;
    permissionIssues: NativePermissionTarget[];
  } | null>(null);
  const [alightBusyStopId, setAlightBusyStopId] = useState<string | null>(null);
  const activeAlight = useAlightReminderStore((state) => state.active);
  const refreshAlight = useAlightReminderStore((state) => state.refresh);
  const setAlightActive = useAlightReminderStore((state) => state.setActive);
  const cancelAlight = useAlightReminderStore((state) => state.cancel);

  const generationRef = useRef(0);
  const pendingRef = useRef<Set<string>>(new Set());
  /** 每个站点当前在途请求的 AbortController，切换方向/重新加载/卸载时统一中止 */
  const stopAbortRef = useRef<Map<string, AbortController>>(new Map());
  const loadedStopIdsRef = useRef<Set<string>>(new Set());
  const visibleStopIdsRef = useRef<Set<string>>(new Set());
  const etaByStopRef = useRef<Record<string, EtaEntry>>({});
  const stopElsRef = useRef<Map<string, HTMLLIElement>>(new Map());
  const initialLoadUntilRef = useRef(0);

  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);

  useEffect(() => {
    etaByStopRef.current = etaByStop;
  }, [etaByStop]);

  const resetEtaState = useCallback(() => {
    generationRef.current += 1;
    pendingRef.current.clear();
    for (const controller of stopAbortRef.current.values()) controller.abort();
    stopAbortRef.current.clear();
    loadedStopIdsRef.current.clear();
    visibleStopIdsRef.current.clear();
  }, []);

  useEffect(() => {
    let cancelled = false;
    resetEtaState();
    stopElsRef.current.clear();
    setVariants(null);
    setStopsById(null);
    setLoadError(null);
    setExpandedStopId(null);
    setEtaByStop({});
    Promise.all([loadOperatorRoutes(target.operator), loadOperatorStops(target.operator)])
      .then(([routes, stops]) => {
        if (cancelled) return;
        const matching = collectRouteVariants(routes, target.operator, target.routeNumber, target.id);
        const stopMap = new Map<string, NormalizedStop>();
        for (const stop of stops) stopMap.set(stop.id, stop);
        const initial = matching.find((route) => route.id === target.id) ?? matching[0];
        setVariants(matching);
        setStopsById(stopMap);
        setActiveId(initial ? initial.id : null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : null);
      });
    return () => {
      cancelled = true;
      resetEtaState();
    };
  }, [target.operator, target.routeNumber, target.id, reloadToken, resetEtaState]);

  useEffect(() => {
    resetEtaState();
    setExpandedStopId(null);
    setEtaByStop({});
    setAlightNotice(null);
    setAlightBusyStopId(null);
    return () => {
      resetEtaState();
    };
  }, [activeId, resetEtaState]);

  useEffect(() => {
    let cancelled = false;
    if (target.operator === 'MTR') {
      loadMtrStopLookup()
        .then((lookup) => {
          if (!cancelled) setMtrLookup(lookup);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [target.operator]);

  const activeRoute = (variants ? variants.find((route) => route.id === activeId) : null) ?? (variants ? variants[0] : null) ?? null;
  const variantLabels = useMemo(
    () => (variants ? buildRouteVariantLabels(variants, locale) : null),
    [variants, locale],
  );

  // 首次打开可覆盖运营商的路线详情时懒加载票价表；MTR / LRT 不发起票价请求。
  useEffect(() => {
    if (!activeRoute || !isAdultFullFareEligible(activeRoute) || fares !== null) return;
    let cancelled = false;
    void loadFares().then((payload) => {
      if (!cancelled) setFares(payload);
    });
    return () => {
      cancelled = true;
    };
  }, [activeRoute, fares]);

  useEffect(() => {
    if (
      !activeRoute ||
      !isNativeAlightReminderAvailable() ||
      !isAlightReminderOperator(activeRoute.operator)
    ) {
      return;
    }
    void refreshAlight();
  }, [activeRoute, refreshAlight]);

  // 全局状态条取消、提醒结束后原生 active 变为 null：同步清除本地「已开启」提示，
  // 避免状态条已消失但路线详情仍残留成功提示。
  useEffect(() => {
    if (isAlightEnabledNoticeStillActive(alightNotice, activeAlight, activeRoute?.id)) return;
    setAlightNotice(null);
  }, [activeRoute?.id, activeAlight, alightNotice]);

  // 用户从系统设置页返回 App 时，自动重查缺失权限并更新/清除引导条，
  // 避免已经打开定位或权限后仍看到过期的「未开启」提示。
  useEffect(() => {
    if (!alightNotice || alightNotice.permissionIssues.length === 0) return;
    if (!isNativeAlightReminderAvailable()) return;
    let cancelled = false;
    const refresh = (): void => {
      if (document.visibilityState !== 'visible') return;
      void getNativePermissionStatus()
        .then((status) => {
          if (cancelled) return;
          const missing = getMissingNativeAlightPermissions(status);
          setAlightNotice((previous) => {
            if (!previous || previous.permissionIssues.length === 0) return previous;
            if (missing.length === 0) return null;
            const unchanged =
              missing.length === previous.permissionIssues.length &&
              missing.every((target, index) => target === previous.permissionIssues[index]);
            return unchanged ? previous : { ...previous, permissionIssues: missing };
          });
        })
        .catch(() => undefined);
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [alightNotice]);

  const showEtaDestination = useMemo(() => {
    if (!activeRoute) return false;
    if (activeRoute.operator === 'LRT') return true;
    if (activeRoute.operator !== 'MTR' || !variants) return false;
    const activeDest = pickLocalized(activeRoute.dest, locale);
    return variants.some(
      (variant) =>
        variant.bound === activeRoute.bound && pickLocalized(variant.dest, locale) !== activeDest,
    );
  }, [activeRoute, variants, locale]);

  const loadStopEta = useCallback(
    async (stop: StopRef, route: NormalizedRoute, bypassCache: boolean): Promise<void> => {
      const stopId = stop.id;
      if (pendingRef.current.has(stopId)) return;
      const generation = generationRef.current;
      pendingRef.current.add(stopId);
      stopAbortRef.current.get(stopId)?.abort();
      const controller = new AbortController();
      stopAbortRef.current.set(stopId, controller);
      setEtaByStop((previous) =>
        previous[stopId] === undefined ? { ...previous, [stopId]: 'loading' } : previous,
      );
      try {
        const query = routeToEtaQuery(route, stop, variants ?? undefined);
        const result = query
          ? await fetchEta(query, { bypassCache, signal: controller.signal })
          : createErrorResult('error', 'client', '', Date.now());
        if (generationRef.current !== generation) return;
        loadedStopIdsRef.current.add(stopId);
        setEtaByStop((previous) => ({
          ...previous,
          [stopId]: mergeEtaResultWithFallback(previous[stopId], result),
        }));
      } catch (error) {
        if (generationRef.current !== generation) return;
        const message = error instanceof Error && error.message ? error.message : 'ETA 请求异常';
        setEtaByStop((previous) => ({
          ...previous,
          [stopId]: mergeEtaResultWithFallback(
            previous[stopId],
            createErrorResult('error', 'client', message, Date.now()),
          ),
        }));
      } finally {
        if (stopAbortRef.current.get(stopId) === controller) {
          stopAbortRef.current.delete(stopId);
        }
        if (generationRef.current === generation) pendingRef.current.delete(stopId);
      }
    },
    [variants],
  );

  const stopRefFor = useCallback(
    (route: NormalizedRoute, stopId: string): StopRef => {
      const normalized = stopsById?.get(stopId);
      return normalized ?? fallbackStopRef(route, stopId);
    },
    [stopsById],
  );

  const highlightedIndex = useMemo(() => {
    if (!activeRoute || !target.highlightedStopId) return null;
    const index = activeRoute.stopIds.indexOf(target.highlightedStopId);
    return index >= 0 ? index : null;
  }, [activeRoute, target.highlightedStopId]);

  const windowIndices = useMemo(
    () => selectEtaWindowIndices(activeRoute?.stopIds.length ?? 0, highlightedIndex),
    [activeRoute, highlightedIndex],
  );

  // 首屏仅自动拉取高亮站 ±4（最多 9 站）的首班 ETA
  useEffect(() => {
    if (!activeRoute || !stopsById || windowIndices.length === 0) return;
    for (const index of windowIndices) {
      const stopId = activeRoute.stopIds[index];
      if (!stopId) continue;
      void loadStopEta(stopRefFor(activeRoute, stopId), activeRoute, false);
    }
  }, [activeRoute, stopsById, windowIndices, loadStopEta, stopRefFor]);

  // 打开抽屉 / 切换方向后：有高亮站则居中定位；否则回到首站，避免停在上一方向的滚动位置
  useEffect(() => {
    if (!activeRoute) return;
    const highlightStopId =
      highlightedIndex !== null && target.highlightedStopId ? target.highlightedStopId : null;
    const firstStopId = activeRoute.stopIds[0];
    const frame = requestAnimationFrame(() => {
      if (highlightStopId) {
        stopElsRef.current.get(highlightStopId)?.scrollIntoView({
          block: 'center',
          behavior: 'instant',
        });
      } else if (firstStopId) {
        stopElsRef.current.get(firstStopId)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeRoute, highlightedIndex, target.highlightedStopId]);

  // 其余站随滚动可见按需拉取，并记录当前可见站供轮询/手动刷新使用
  useEffect(() => {
    if (!activeRoute || !stopsById || typeof IntersectionObserver === 'undefined') return;
    const route = activeRoute;
    // 首屏只由 ±4 窗口发起请求；观察器初始可见批次不额外发包，避免超过 ~9 个请求
    initialLoadUntilRef.current = Date.now() + 500;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const stopId = entry.target.getAttribute('data-stop-id');
          if (!stopId) continue;
          if (entry.isIntersecting) visibleStopIdsRef.current.add(stopId);
          else visibleStopIdsRef.current.delete(stopId);
          if (!entry.isIntersecting) continue;
          if (Date.now() < initialLoadUntilRef.current) continue;
          if (etaByStopRef.current[stopId] !== undefined) continue;
          void loadStopEta(stopRefFor(route, stopId), route, false);
        }
      },
      { rootMargin: '80px 0px' },
    );
    for (const element of stopElsRef.current.values()) observer.observe(element);
    const visible = visibleStopIdsRef.current;
    // 首屏窗口拉取完成后，补齐「自动滚动后已可见但不在 ±4 窗口内」的站（通常 1–2 个），
    // 避免可见行长期停在占位态；其余不可见站仍由滚动/点击展开按需拉取。
    const settleTimer = window.setTimeout(() => {
      for (const stopId of Array.from(visible)) {
        if (etaByStopRef.current[stopId] !== undefined) continue;
        if (pendingRef.current.has(stopId)) continue;
        void loadStopEta(stopRefFor(route, stopId), route, false);
      }
    }, INITIAL_OBSERVER_SETTLE_MS);
    return () => {
      window.clearTimeout(settleTimer);
      observer.disconnect();
      visible.clear();
    };
  }, [activeRoute, stopsById, loadStopEta, stopRefFor]);

  const refreshVisible = useCallback(
    async (bypassCache: boolean): Promise<void> => {
      if (!activeRoute || !stopsById) return;
      const ids =
        visibleStopIdsRef.current.size > 0
          ? Array.from(visibleStopIdsRef.current).filter((id) => loadedStopIdsRef.current.has(id))
          : windowIndices.map((index) => activeRoute.stopIds[index]).filter((id): id is string => Boolean(id));
      await Promise.all(
        ids.map((stopId) => loadStopEta(stopRefFor(activeRoute, stopId), activeRoute, bypassCache)),
      );
    },
    [activeRoute, stopsById, windowIndices, loadStopEta, stopRefFor],
  );

  const handleRefresh = async (): Promise<void> => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshVisible(true);
    } finally {
      setRefreshing(false);
    }
  };

  usePolling(() => refreshVisible(true), {
    intervalMs: 45_000,
    enabled: Object.keys(etaByStop).length > 0,
  });

  const handleToggleStop = (stop: StopRef): void => {
    if (!activeRoute) return;
    if (expandedStopId === stop.id) {
      setExpandedStopId(null);
      return;
    }
    setExpandedStopId(stop.id);
    if (etaByStopRef.current[stop.id] === undefined) {
      void loadStopEta(stop, activeRoute, false);
    }
  };

  const handleOpenAlightPermission = async (permissionTarget: NativePermissionTarget): Promise<void> => {
    try {
      await openNativePermissionSettings(permissionTarget);
    } catch {
      setAlightNotice((previous) => ({
        stopId: previous?.stopId ?? '',
        noticeKey: 'reminders.errorSettings',
        permissionIssues: [],
      }));
    }
  };

  const handleAlightToggle = async (
    route: NormalizedRoute,
    index: number,
    stopId: string,
    normalizedStop: NormalizedStop | undefined,
  ): Promise<void> => {
    const alreadyActive =
      activeAlight !== null &&
      activeAlight.routeId === route.id &&
      activeAlight.stopId === stopId;
    setAlightNotice(null);
    setAlightBusyStopId(stopId);
    try {
      if (alreadyActive) {
        await cancelAlight();
        setAlightNotice({
          stopId,
          noticeKey: 'alight.cancelledNotice',
          permissionIssues: [],
        });
        return;
      }
      if (index === 0 || !normalizedStop) return;
      const prevStop = stopsById?.get(route.stopIds[index - 1] ?? '');
      if (!hasValidStopCoordinates(prevStop)) return;
      const options = buildNativeAlightStartOptions(route, normalizedStop, prevStop, locale);
      if (!options) return;
      const result = await enableNativeAlightReminder(options);
      if (result.status === 'permissions_missing') {
        setAlightNotice({ stopId, noticeKey: null, permissionIssues: result.missing });
        return;
      }
      const activeNow = await getNativeActiveAlightReminder();
      setAlightActive(
        activeNow ?? {
          ...options,
          status: result.monitorStatus,
          startedAtMs: Date.now(),
        },
      );
      setAlightNotice({
        stopId,
        noticeKey: 'alight.enabledNotice',
        permissionIssues: [],
      });
    } catch {
      setAlightNotice({
        stopId,
        noticeKey: alreadyActive ? 'alight.errorCancel' : 'alight.errorGeneric',
        permissionIssues: [],
      });
    } finally {
      setAlightBusyStopId(null);
    }
  };

  const headerStopId =
    activeRoute && target.highlightedStopId && activeRoute.stopIds.includes(target.highlightedStopId)
      ? target.highlightedStopId
      : activeRoute?.stopIds[0];
  const headerFavoriteId =
    activeRoute && headerStopId ? routeStopFavoriteId(activeRoute.id, headerStopId) : null;
  const headerFavoriteActive =
    headerFavoriteId !== null && favorites.some((item) => item.id === headerFavoriteId);

  const header = (titleId: string, closeButton: ReactNode) =>
    activeRoute ? (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <RouteBadge
              operator={activeRoute.operator}
              mode={activeRoute.mode}
              routeNumber={activeRoute.routeNumber}
            />
            <h2
              id={titleId}
              className="min-w-0 truncate text-[20px] leading-tight font-bold text-[var(--color-text)]"
            >
              {translate(locale, 'eta.towards')} {pickLocalized(activeRoute.dest, locale) || '—'}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerFavoriteId && headerStopId ? (
              <FavoriteStarButton
                active={headerFavoriteActive}
                size="sm"
                className="border border-black/[0.06] bg-[var(--color-surface)] dark:border-white/10"
                label={translate(
                  locale,
                  headerFavoriteActive ? 'nearby.unfavoriteRoute' : 'nearby.favoriteRoute',
                )}
                onToggle={() => {
                  if (headerFavoriteActive) {
                    removeFavorite(headerFavoriteId);
                  } else {
                    addFavorite(createRouteStopFavorite(activeRoute, stopRefFor(activeRoute, headerStopId)));
                  }
                }}
              />
            ) : null}
            <button
              type="button"
              aria-label={translate(locale, 'common.refresh')}
              title={translate(locale, 'common.refresh')}
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="tap-44 pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[var(--color-surface)] text-[var(--color-text)] disabled:opacity-50 dark:border-white/10"
            >
              <RefreshIcon className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            </button>
            {closeButton}
          </div>
        </div>
        <p className="flex items-center gap-1.5 text-[13px] text-[var(--color-text-muted)]">
          <RoutePathIcon className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {translate(locale, OPERATOR_LABEL_KEYS[activeRoute.operator])} ·{' '}
            {isCircularRoute(activeRoute, locale)
              ? `${translate(locale, 'route.circular')} / ${pickLocalized(activeRoute.origin, locale) || pickLocalized(activeRoute.dest, locale)}`
              : `${pickLocalized(activeRoute.origin, locale)} ⇄ ${pickLocalized(activeRoute.dest, locale)}`}
          </span>
          <RouteFareSubtitle route={activeRoute} locale={locale} fares={fares} />
        </p>
        {variants && shouldShowDirectionSwitch(variants) ? (
          <div
            role="group"
            aria-label={translate(locale, 'search.direction')}
            className={`flex h-[38px] items-center gap-1 rounded-full border border-black/[0.04] bg-[var(--color-surface-subtle)] p-1 ${
              variants.length > 3 ? 'overflow-x-auto' : ''
            }`}
          >
            {variants.map((variant) => {
              const label = variantLabels?.get(variant.id) ?? pickLocalized(variant.dest, locale);
              const active = variant.id === activeRoute.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveId(variant.id)}
                  className={`pressable h-full rounded-full text-[12.5px] ${
                    variants.length > 3
                      ? 'shrink-0 px-3 whitespace-nowrap'
                      : 'min-w-0 flex-1 truncate px-2'
                  } ${
                    active
                      ? 'bg-[var(--color-segment-active)] font-bold text-[var(--color-surface)]'
                      : 'font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    ) : null;

  const summaryNode = (
    eta: EtaEntry | undefined,
    onRetry: () => void,
  ) => <RouteStopSummary eta={eta} locale={locale} onRetry={onRetry} />;

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={activeRoute ? translate(locale, 'eta.towards') + ' ' + pickLocalized(activeRoute.dest, locale) : target.routeNumber}
      locale={locale}
      header={header}
    >
      {loadError ? (
        <ErrorState locale={locale} onRetry={() => setReloadToken((value) => value + 1)} />
      ) : variants === null || stopsById === null ? (
        <LoadingSkeleton locale={locale} rows={4} />
      ) : !activeRoute ? (
        <EmptyState
          locale={locale}
          title={translate(locale, 'search.routeDetail')}
          description={translate(locale, 'search.noResults')}
        />
      ) : (
        <>
          {alightNotice ? (
            <AlightInlineNotice
              noticeKey={alightNotice.noticeKey}
              permissionIssues={alightNotice.permissionIssues}
              locale={locale}
              onOpenPermission={(permissionTarget) => {
                void handleOpenAlightPermission(permissionTarget);
              }}
            />
          ) : null}
          <ol className="overflow-hidden rounded-[24px] bg-[var(--color-surface)] p-2 shadow-[0_1px_3px_rgba(17,24,39,0.04)]">
            {activeRoute.stopIds.map((stopId, index) => {
              const stopRef = stopRefFor(activeRoute, stopId);
              const normalizedStop = stopsById.get(stopId);
              const highlighted = target.highlightedStopId === stopId;
              const expanded = expandedStopId === stopId;
              const eta = etaByStop[stopId];
              const favoriteId = routeStopFavoriteId(activeRoute.id, stopRef.id);
              const favoriteActive = favorites.some((item) => item.id === favoriteId);
              const isFirst = index === 0;
              const isLast = index === activeRoute.stopIds.length - 1;
              const prevStopId = index > 0 ? activeRoute.stopIds[index - 1] : undefined;
              const prevStop = prevStopId ? stopsById.get(prevStopId) : undefined;
              const canAdvanceAlight = !isFirst && hasValidStopCoordinates(prevStop);
              const nativeAlightAvailable = isNativeAlightReminderAvailable();
              const offerAlight = shouldOfferAlightReminder(
                activeRoute.operator,
                hasValidStopCoordinates(normalizedStop),
                nativeAlightAvailable,
              );
              const stopAlightActive =
                activeAlight !== null &&
                activeAlight.routeId === activeRoute.id &&
                activeAlight.stopId === stopId;
              return (
              <li
                key={`${activeRoute.id}-${stopId}`}
                data-stop-id={stopId}
                ref={(node) => {
                  if (node) stopElsRef.current.set(stopId, node);
                  else stopElsRef.current.delete(stopId);
                }}
                className="relative"
              >
                {!isFirst ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-[13px] h-[26px] w-[2px] bg-[#E5E2DA] dark:bg-[#33373D]"
                  />
                ) : null}
                {!isLast ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-[26px] bottom-0 left-[13px] w-[2px] bg-[#E5E2DA] dark:bg-[#33373D]"
                  />
                ) : null}
                <div
                  className={`relative flex items-center rounded-2xl ${
                    highlighted ? 'bg-[#E5F3F0] dark:bg-[#12332E]' : ''
                  }`}
                >
                  <div className="relative flex h-[52px] w-7 shrink-0 justify-center">
                    <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
                      {highlighted ? (
                        <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#0F766E]/20">
                          <span className="block h-3 w-3 rounded-full bg-[#0F766E]" />
                        </span>
                      ) : (
                        <span className="block h-[10px] w-[10px] rounded-full border-[2.5px] border-[#6B7280] bg-[var(--color-surface)]" />
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => handleToggleStop(stopRef)}
                    className="pressable-row flex min-h-[52px] min-w-0 flex-1 items-center gap-2 py-2 pr-2 text-left"
                  >
                    <span
                      className={`min-w-0 flex-1 truncate text-[16px] font-bold ${
                        highlighted
                          ? 'text-[#0F766E] dark:text-[#2DD4BF]'
                          : 'text-[var(--color-text)]'
                      }`}
                    >
                      {pickLocalized(stopRef.name, locale)}
                    </span>
                    <span
                      data-stop-summary="true"
                      className="flex shrink-0 items-center gap-2"
                    >
                      {summaryNode(eta, () => void loadStopEta(stopRef, activeRoute, true))}
                      <ChevronDownIcon
                        className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </button>
                  {offerAlight ? (
                    <AlightStopButton
                      active={stopAlightActive}
                      disabled={!canAdvanceAlight}
                      disabledHintKey={
                        isFirst ? 'alight.firstStopHint' : 'alight.prevStopMissingHint'
                      }
                      busy={alightBusyStopId === stopId}
                      locale={locale}
                      onClick={() => {
                        void handleAlightToggle(activeRoute, index, stopId, normalizedStop);
                      }}
                    />
                  ) : null}
                </div>
                {expanded ? (
                  <div className="py-2 pr-2 pl-7">
                    <StopEtaCard
                      eta={
                        eta === undefined || eta === 'loading'
                          ? eta
                          : limitEtaTrips(
                              localizeMtrEtaResult(eta, activeRoute.operator, mtrLookup, locale),
                            )
                      }
                      locale={locale}
                      favoriteActive={favoriteActive}
                      showDestination={showEtaDestination}
                      onToggleFavorite={() => {
                        if (favoriteActive) {
                          removeFavorite(favoriteId);
                        } else {
                          addFavorite(createRouteStopFavorite(activeRoute, stopRef));
                        }
                      }}
                      onRetry={() => void loadStopEta(stopRef, activeRoute, true)}
                    />
                  </div>
                ) : null}
              </li>
            );
            })}
          </ol>
          <RouteFareFootnote route={activeRoute} locale={locale} fares={fares} />
        </>
      )}
    </BottomSheet>
  );
}
