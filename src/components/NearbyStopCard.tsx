import { memo, useEffect, useRef, useState } from 'react';
import { translate } from '../i18n';
import { formatDistance } from '../data/query';
import { staleNoticeText } from '../utils/etaFallback';
import type { Locale, NormalizedRoute, NormalizedStop } from '../types/transit';
import { pickLocalized } from '../utils/timeFormat';
import { buildGoogleMapsWalkingUrl } from '../utils/mapsNavigation';
import { FavoriteStarButton } from './FavoriteStarButton';
import { NavigationArrowIcon } from './icons';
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
  'card-flat overflow-hidden rounded-[24px] bg-[var(--color-surface)] [box-shadow:var(--color-card-shadow)]';

const INSET_RULE = 'mx-4 h-[0.5px] bg-[var(--color-separator)]';

function RowSkeleton({ pulse }: { pulse: boolean }) {
  const pulseClass = pulse ? 'animate-pulse' : '';
  return (
    <li aria-hidden="true" className="inset-divider inset-divider-route">
      <div className="flex min-h-[76px] items-center gap-3.5 px-4 py-3.5">
        <div className={`h-[30px] w-[56px] shrink-0 rounded-[8px] bg-[var(--color-fill)] ${pulseClass}`} />
        <div className="min-w-0 flex-1">
          <div className={`h-4 w-2/3 rounded bg-[var(--color-fill)] ${pulseClass}`} />
          <div className={`mt-2 h-3 w-1/3 rounded bg-[var(--color-fill)] ${pulseClass}`} />
        </div>
        <div className="flex h-[48px] w-[72px] shrink-0 flex-col items-center justify-center text-center">
          <div className={`h-[22px] w-9 rounded bg-[var(--color-fill)] ${pulseClass}`} />
          <div className={`mt-1.5 h-2.5 w-5 rounded bg-[var(--color-fill)] ${pulseClass}`} />
        </div>
      </div>
    </li>
  );
}

/**
 * 附近车站分组纯平白卡：
 * - 卡片头部：19px 站名 + 柔和距离副标 + 右上角轻量空心星标（44px 热区）
 * - 主体：直接展示停靠的前 3 条路线实时 ETA，行间为跳过路线徽章的 Inset Divider
 * - 底部折叠行：「另有 N 条班次 ›」居中 tint 文字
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
  const [favoriteNotice, setFavoriteNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!favoriteNotice) return;
    const timer = window.setTimeout(() => setFavoriteNotice(null), 1400);
    return () => window.clearTimeout(timer);
  }, [favoriteNotice]);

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
  const walkMinutes = Math.max(1, Math.round(distance / 75));
  const subtitle =
    rank === 0
      ? `${translate(locale, 'nearby.recentBadge')} · ${formatDistance(distance)}`
      : `${formatDistance(distance)} · ${translate(locale, 'nearby.walkMinutes', {
          minutes: walkMinutes,
        })}`;
  const hasRows = Boolean(eta && !eta.failed && eta.rows.length > 0);
  const staleFetchedAt = eta
    ? eta.rows.reduce((latest, row) => {
        const entry = row.entry;
        if (entry && entry !== 'loading' && entry.status === 'stale') {
          return Math.max(latest, entry.fetchedAt);
        }
        return latest;
      }, 0)
    : 0;
  const stopName = pickLocalized(stop.name, locale);
  const mapsUrl = buildGoogleMapsWalkingUrl(stop.lat, stop.lng);
  const navigationLabel = translate(locale, 'nearby.navigateToStop', { stopName });

  return (
    <article ref={cardRef} data-card="nearby-stop" className={`relative ${CARD_SHELL}`}>
      {favoriteNotice ? (
        <p
          role="status"
          aria-live="polite"
          className="toast-in pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[var(--color-text)] px-3 py-1.5 text-[11px] leading-none font-semibold whitespace-nowrap text-[var(--color-bg)] shadow-[0_4px_16px_rgba(0,0,0,0.16)]"
        >
          {favoriteNotice}
        </p>
      ) : null}
      <div className="flex items-start gap-1 pr-2">
        <button
          type="button"
          onClick={() => onOpenStop(stop)}
          className="pressable-row min-h-[64px] min-w-0 flex-1 rounded-tl-[24px] px-4 pt-4 pb-3 text-left"
        >
          <h3 className="text-stop-title break-words text-[var(--color-text)]">
            {stopName}
          </h3>
          <p className="text-caption-optical mt-1 text-[var(--color-text-muted)] tabular-nums">
            {subtitle}
          </p>
        </button>
        <div className="flex shrink-0 items-start gap-1 pt-2">
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={navigationLabel}
              onClick={(event) => event.stopPropagation()}
              className="tap-44 pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent text-[var(--color-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)]"
            >
              <NavigationArrowIcon className="h-[20px] w-[20px]" />
            </a>
          ) : null}
          <FavoriteStarButton
            active={favoriteActive}
            label={translate(
              locale,
              favoriteActive ? 'nearby.unfavoriteStop' : 'nearby.favoriteStop',
            )}
            onToggle={() => {
              onToggleFavorite(stop, favoriteActive);
              setFavoriteNotice(
                translate(locale, favoriteActive ? 'favorites.removed' : 'favorites.added'),
              );
            }}
          />
        </div>
      </div>

      <div aria-hidden="true" className={INSET_RULE} />

      {!eta || (eta.loading && eta.rows.length === 0) ? (
        <ul>
          <RowSkeleton pulse={eta !== undefined} />
          <RowSkeleton pulse={eta !== undefined} />
          <RowSkeleton pulse={eta !== undefined} />
        </ul>
      ) : eta.failed ? (
        <p className="px-4 py-4 text-[13px] text-[var(--color-text-muted)]">
          {translate(locale, 'nearby.noRouteData')}
        </p>
      ) : eta.rows.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-[var(--color-text-muted)]">
          {translate(locale, 'nearby.noRoutes')}
        </p>
      ) : (
        <>
          {staleFetchedAt > 0 ? (
            <p
              role="status"
              className="bg-warning-soft px-4 py-2 text-[12px] font-medium text-warning tabular-nums"
            >
              {staleNoticeText(locale, staleFetchedAt)}
            </p>
          ) : null}
          <ul>
            {eta.rows.map(({ route, entry }) => (
              <li key={route.id} className="inset-divider inset-divider-route">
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
        </>
      )}

      {hasRows && routeTotal !== null && routeTotal > 3 ? (
        <>
          <div aria-hidden="true" className={INSET_RULE} />
          <button
            type="button"
            onClick={() => onOpenStop(stop)}
            className="pressable-row flex min-h-12 w-full items-center justify-center px-4 text-[13px] font-semibold tracking-[0.005em] text-[var(--color-tint-strong)]"
          >
            {translate(locale, 'nearby.moreRoutes', { n: routeTotal - 3 })}
          </button>
        </>
      ) : null}
    </article>
  );
}

/** 附近卡片：单卡 ETA 变化时其余卡片保持原引用跳过重渲染 */
export const NearbyStopCard = memo(NearbyStopCardComponent);
