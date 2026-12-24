import { memo, useEffect, useRef } from 'react';
import { translate } from '../i18n';
import { formatDistance } from '../data/query';
import type { Locale, NormalizedRoute, NormalizedStop } from '../types/transit';
import { pickLocalized } from '../utils/timeFormat';
import { FavoriteStarButton } from './FavoriteStarButton';
import { TransitArrivalRow, type ArrivalEtaEntry } from './TransitArrivalRow';

export interface CardRouteRow {
  route: NormalizedRoute;
  entry?: ArrivalEtaEntry;
}

/** 单张车站卡片的 ETA 加载状态（展示前 3 条路线，并记录已探测路线用于轮询） */
export interface StopCardEta {
  loading: boolean;
  failed: boolean;
  routeTotal: number | null;
  rows: CardRouteRow[];
  /** 已探测路线 ID（不超过单卡硬上限），45s 轮询仅刷新这些路线 */
  probedRouteIds: string[];
}

export interface NearbyStopCardProps {
  stop: NormalizedStop;
  distance: number;
  rank: number;
  locale: Locale;
  eta: StopCardEta | undefined;
  lazyLoad: boolean;
  onRequestEta: (stop: NormalizedStop) => void;
  onOpenStop: (stop: NormalizedStop) => void;
  /** 点击卡片内路线行时打开沿途各站时间轴 */
  onOpenRoute?: (route: NormalizedRoute, stop: NormalizedStop) => void;
  favoriteActive: boolean;
  onToggleFavorite: (stop: NormalizedStop, favoriteActive: boolean) => void;
}

const CARD_SHELL =
  'overflow-hidden rounded-[24px] border border-black/[0.03] bg-[var(--color-surface)] shadow-[0_1px_3px_rgba(17,24,39,0.04)]';

function RowSkeleton({ pulse }: { pulse: boolean }) {
  const pulseClass = pulse ? 'animate-pulse' : '';
  return (
    <li aria-hidden="true">
      <div className="flex min-h-[58px] items-center gap-2.5 px-4 py-2">
        <div className={`h-9 w-[58px] shrink-0 rounded-[10px] bg-[var(--color-surface-subtle)] ${pulseClass}`} />
        <div className="min-w-0 flex-1">
          <div className={`h-4 w-2/3 rounded bg-[var(--color-surface-subtle)] ${pulseClass}`} />
          <div className={`mt-2 h-3 w-1/3 rounded bg-[var(--color-surface-subtle)] ${pulseClass}`} />
        </div>
        <div className="flex h-[46px] w-[56px] shrink-0 items-center justify-center">
          <div className={`h-6 w-8 rounded bg-[var(--color-surface-subtle)] ${pulseClass}`} />
        </div>
      </div>
    </li>
  );
}

/**
 * 附近车站分组白卡：
 * - 卡片头部：实时红点 + 大号站名 + 首卡「最近」青绿徽章 + 右上角路线数 + 收藏星标
 * - 副标题：距离 / 步行分钟 / 路线数
 * - 主体：直接展示停靠的前 3 条路线实时 ETA（TransitArrivalRow）
 * - 底部条：路线多于 3 条时显示「另有 X 條班次 ›」，点击展开全站抽屉
 */
function NearbyStopCardComponent({
  stop,
  distance,
  rank,
  locale,
  eta,
  lazyLoad,
  onRequestEta,
  onOpenStop,
  onOpenRoute,
  favoriteActive,
  onToggleFavorite,
}: NearbyStopCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const requestedRef = useRef(false);

  useEffect(() => {
    if (typeof eta === 'object') {
      requestedRef.current = true;
      return;
    }
    if (requestedRef.current) return;
    if (lazyLoad === false) {
      requestedRef.current = true;
      onRequestEta(stop);
      return;
    }
    const node = cardRef.current;
    if (node === null || typeof IntersectionObserver === 'undefined') {
      requestedRef.current = true;
      onRequestEta(stop);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible === false || requestedRef.current) return;
        requestedRef.current = true;
        onRequestEta(stop);
        observer.disconnect();
      },
      { rootMargin: '80px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [eta, lazyLoad, onRequestEta, stop]);

  const routeTotal = eta ? eta.routeTotal : null;
  const shownCount =
    eta && eta.rows.length > 0
      ? eta.rows.length
      : routeTotal !== null
        ? Math.min(3, routeTotal)
        : 0;
  const countText = routeTotal !== null ? `${shownCount} / ${routeTotal}` : '—';
  const walkMinutes = Math.max(1, Math.round(distance / 75));
  const metaText = translate(locale, 'nearby.cardMeta', {
    distance: formatDistance(distance),
    minutes: walkMinutes,
    routes: routeTotal !== null ? routeTotal : '—',
  });

  return (
    <article ref={cardRef} className={CARD_SHELL}>
      <div className="flex items-start gap-1 pr-2">
        <button
          type="button"
          onClick={() => onOpenStop(stop)}
          className="min-w-0 flex-1 px-4 pt-4 pb-2 text-left"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-live-dot)]"
            />
            <span className="truncate text-[20px] leading-tight font-extrabold tracking-tight text-[var(--color-text)]">
              {pickLocalized(stop.name, locale)}
            </span>
            {rank === 0 ? (
              <span className="shrink-0 rounded-full bg-[var(--color-accent-teal)] px-2 py-0.5 text-[10.5px] leading-none font-bold text-[var(--color-accent-ink)]">
                {translate(locale, 'nearby.recentBadge')}
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 truncate text-[13px] font-medium tabular-nums text-[var(--color-text-muted)]">
            {metaText}
          </p>
        </button>
        <div className="flex shrink-0 flex-col items-end pt-2">
          <span className="pr-1 text-[13px] font-semibold tabular-nums text-[var(--color-text-muted)]">
            {countText}
          </span>
          <FavoriteStarButton
            active={favoriteActive}
            label={translate(
              locale,
              favoriteActive ? 'nearby.unfavoriteStop' : 'nearby.favoriteStop',
            )}
            onToggle={() => onToggleFavorite(stop, favoriteActive)}
          />
        </div>
      </div>

      {!eta || (eta.loading && eta.rows.length === 0) ? (
        <ul className="divide-y divide-[var(--color-divider)] border-t border-[var(--color-divider)]">
          <RowSkeleton pulse={eta !== undefined} />
          <RowSkeleton pulse={eta !== undefined} />
          <RowSkeleton pulse={eta !== undefined} />
        </ul>
      ) : eta.failed ? (
        <p className="border-t border-[var(--color-divider)] px-4 py-3 text-xs text-[var(--color-text-muted)]">
          {translate(locale, 'nearby.noRouteData')}
        </p>
      ) : eta.rows.length === 0 ? (
        <p className="border-t border-[var(--color-divider)] px-4 py-3 text-xs text-[var(--color-text-muted)]">
          {translate(locale, 'nearby.noRoutes')}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-divider)] border-t border-[var(--color-divider)]">
          {eta.rows.map(({ route, entry }) => (
            <li key={route.id}>
              <TransitArrivalRow
                operator={route.operator}
                mode={route.mode}
                routeNumber={route.routeNumber}
                dest={route.dest}
                entry={entry}
                locale={locale}
                onSelect={() => {
                  if (onOpenRoute) onOpenRoute(route, stop);
                  else onOpenStop(stop);
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {eta && !eta.failed && routeTotal !== null && routeTotal > 3 ? (
        <button
          type="button"
          onClick={() => onOpenStop(stop)}
          className="flex min-h-11 w-full items-center justify-center border-t border-[var(--color-divider)] bg-[var(--color-surface-subtle)] px-4 text-[13px] font-bold text-[var(--color-accent-teal)]"
        >
          {translate(locale, 'nearby.moreRoutes', { n: routeTotal - 3 })}
        </button>
      ) : null}
    </article>
  );
}

/** 附近卡片：单卡 ETA 变化时其余卡片保持原引用跳过重渲染 */
export const NearbyStopCard = memo(NearbyStopCardComponent);
