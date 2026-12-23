import { useEffect, useMemo, useRef, useState } from 'react';
import { clearEtaCache } from '../adapters/core/cache';
import { FavoriteStarButton } from '../components/FavoriteStarButton';
import { ModeBadge } from '../components/ModeBadge';
import { ModeFilterPills } from '../components/ModeFilterPills';
import { StopDetailSheet } from '../components/StopDetailSheet';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  LocationDeniedView,
} from '../components/StatusViews';
import { RefreshIcon } from '../components/icons';
import { loadManifest, loadOperatorStops } from '../data/loader';
import {
  createStopFavorite,
  formatDistance,
  haversineMeters,
  stopFavoriteId,
  type StopRef,
} from '../data/query';
import { useGeolocation } from '../hooks/useGeolocation';
import { OPERATOR_LABEL_KEYS, translate } from '../i18n';
import { useFavoritesStore } from '../stores/favoritesStore';
import { useFilterStore } from '../stores/filterStore';
import { useLocaleStore } from '../stores/localeStore';
import {
  OPERATOR_CODES,
  type NormalizedStop,
  type OperatorCode,
  type TransportMode,
} from '../types/transit';
import { showOperatorLabel } from '../utils/operatorLabel';
import { pickLocalized } from '../utils/timeFormat';

const PAGE_SIZE = 25;

/**
 * 定位被拒时的快捷站：仅使用官方 stationCode，坐标从已加载的真实 stops-mtr.json 读取。
 * 这些站只作为「参考锚点」，UI 会明确标注非 GPS 定位。
 */
const QUICK_STATION_CODES = ['TSW', 'MOK', 'CEN', 'CAB', 'SHT', 'TUM', 'YUL', 'ADM'] as const;

export function NearbyPage() {
  const locale = useLocaleStore((state) => state.locale);
  const nearbyMode = useFilterStore((state) => state.nearbyMode);
  const setNearbyMode = useFilterStore((state) => state.setNearbyMode);
  const favorites = useFavoritesStore((state) => state.favorites);
  const addFavorite = useFavoritesStore((state) => state.addFavorite);
  const removeFavorite = useFavoritesStore((state) => state.removeFavorite);

  const [stops, setStops] = useState<NormalizedStop[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedStop, setSelectedStop] = useState<StopRef | null>(null);
  const [quickStationId, setQuickStationId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const { status: geoStatus, coords, requestLocation } = useGeolocation();
  const requestedRef = useRef(false);

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    requestLocation();
  }, [requestLocation]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    (async () => {
      try {
        const manifest = await loadManifest();
        const available = OPERATOR_CODES.filter((code): code is OperatorCode => {
          const summary = manifest.operators[code];
          return Boolean(summary && summary.status !== 'skipped' && summary.stops > 0);
        });
        const lists = await Promise.all(available.map((code) => loadOperatorStops(code)));
        if (cancelled) return;
        setStops(lists.flat());
        setReady(true);
      } catch {
        if (cancelled) return;
        setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const quickStations = useMemo(() => {
    const railStops = stops.filter((stop) => stop.operator === 'MTR');
    const result: NormalizedStop[] = [];
    for (const code of QUICK_STATION_CODES) {
      const hit = railStops.find((stop) => stop.stationCode === code || stop.rawStopId === code);
      if (hit) result.push(hit);
    }
    return result;
  }, [stops]);

  const quickStation = useMemo(
    () => quickStations.find((stop) => stop.id === quickStationId) ?? null,
    [quickStations, quickStationId],
  );

  const gpsCoords = geoStatus === 'granted' ? coords : null;
  const anchorLat = gpsCoords ? gpsCoords.lat : (quickStation?.lat ?? null);
  const anchorLng = gpsCoords ? gpsCoords.lng : (quickStation?.lng ?? null);
  const hasAnchor = anchorLat !== null && anchorLng !== null;

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [nearbyMode, anchorLat, anchorLng]);

  const ranked = useMemo(() => {
    if (anchorLat === null || anchorLng === null) return [];
    const filtered: NormalizedStop[] =
      nearbyMode === 'all'
        ? stops
        : stops.filter((stop) => stop.mode === (nearbyMode as TransportMode));
    return filtered
      .map((stop) => ({
        stop,
        distance: haversineMeters(anchorLat, anchorLng, stop.lat, stop.lng),
      }))
      .sort((a, b) => a.distance - b.distance || a.stop.id.localeCompare(b.stop.id));
  }, [anchorLat, anchorLng, stops, nearbyMode]);

  const handleRefresh = (): void => {
    clearEtaCache();
    setReloadToken((value) => value + 1);
    if (!gpsCoords) requestLocation();
  };

  const locating = geoStatus === 'idle' || geoStatus === 'locating';
  const canRetryLocation = geoStatus === 'denied' || geoStatus === 'unavailable' || geoStatus === 'timeout';

  return (
    <section aria-label={translate(locale, 'nav.nearby')} className="space-y-3">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
        <div className="min-w-0 text-sm text-muted">
          {locating ? (
            <span>{translate(locale, 'nearby.locating')}</span>
          ) : gpsCoords ? (
            <span className="tabular-nums">
              {translate(locale, 'nearby.accuracy', { m: Math.round(gpsCoords.accuracy) })}
            </span>
          ) : (
            <span>{translate(locale, 'status.locationDeniedTitle')}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={requestLocation}
            className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-xs font-medium text-ink hover:border-muted"
          >
            {translate(locale, 'status.locationRetry')}
          </button>
          <button
            type="button"
            aria-label={translate(locale, 'common.refresh')}
            title={translate(locale, 'common.refresh')}
            onClick={handleRefresh}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-muted hover:text-ink"
          >
            <RefreshIcon className="h-5 w-5" />
          </button>
        </div>
      </div>

      <ModeFilterPills value={nearbyMode} onChange={setNearbyMode} locale={locale} />

      {!gpsCoords && quickStations.length > 0 ? (
        <section aria-label={translate(locale, 'nearby.quickStations')} className="rounded-xl border border-line bg-surface p-3">
          {quickStation ? (
            <p role="status" className="mb-2 text-xs text-muted">
              {translate(locale, 'nearby.anchorNote', {
                name: pickLocalized(quickStation.name, locale),
              })}
            </p>
          ) : null}
          <p className="text-xs font-medium text-muted">
            {translate(locale, 'nearby.quickStations')}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {quickStations.map((station) => {
              const active = quickStation?.id === station.id;
              return (
                <button
                  key={station.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setQuickStationId(station.id)}
                  className={`min-h-11 rounded-full border px-3 text-sm font-medium transition-colors ${
                    active
                      ? 'border-ink bg-ink text-surface'
                      : 'border-line bg-surface text-ink hover:border-muted'
                  }`}
                >
                  {pickLocalized(station.name, locale)}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {canRetryLocation && !gpsCoords && !quickStation ? (
        <LocationDeniedView locale={locale} onRetry={requestLocation} />
      ) : null}

      {loadError && stops.length === 0 ? (
        <ErrorState
          locale={locale}
          onRetry={() => setReloadToken((value) => value + 1)}
        />
      ) : !ready ? (
        <LoadingSkeleton locale={locale} rows={3} />
      ) : !hasAnchor ? (
        locating ? (
          <LoadingSkeleton locale={locale} rows={3} />
        ) : null
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 pt-1">
            <h2 className="text-sm font-semibold text-ink">
              {translate(locale, 'nearby.stops')}
            </h2>
            <span className="text-xs tabular-nums text-muted">
              {Math.min(visibleCount, ranked.length)} / {ranked.length}
            </span>
          </div>

          {ranked.length === 0 ? (
            <EmptyState
              locale={locale}
              title={translate(locale, 'nearby.noStops')}
              description={translate(locale, 'status.emptyDescription')}
            />
          ) : (
            <>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                {ranked.slice(0, visibleCount).map(({ stop, distance }) => {
                  const favoriteId = stopFavoriteId(stop.id);
                  const favoriteActive = favorites.some((item) => item.id === favoriteId);
                  return (
                    <li key={stop.id} className="flex items-center gap-1 pr-1">
                      <button
                        type="button"
                        onClick={() => setSelectedStop(stop)}
                        className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm font-semibold text-ink">
                              {pickLocalized(stop.name, locale)}
                            </span>
                            <ModeBadge mode={stop.mode} locale={locale} />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                            {showOperatorLabel(stop.operator, stop.mode) ? (
                              <>
                                <span>{translate(locale, OPERATOR_LABEL_KEYS[stop.operator])}</span>
                                <span aria-hidden="true">·</span>
                              </>
                            ) : null}
                            <span className="tabular-nums">{formatDistance(distance)}</span>
                          </div>
                        </div>
                      </button>
                      <FavoriteStarButton
                        active={favoriteActive}
                        label={translate(
                          locale,
                          favoriteActive ? 'nearby.unfavoriteStop' : 'nearby.favoriteStop',
                        )}
                        onToggle={() => {
                          if (favoriteActive) {
                            removeFavorite(favoriteId);
                          } else {
                            addFavorite(createStopFavorite(stop));
                          }
                        }}
                      />
                    </li>
                  );
                })}
              </ul>

              {visibleCount < ranked.length ? (
                <button
                  type="button"
                  onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}
                  className="mt-3 min-h-12 w-full rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:border-muted"
                >
                  {translate(locale, 'nearby.showMore')}
                </button>
              ) : null}
            </>
          )}
        </>
      )}

      {selectedStop ? (
        <StopDetailSheet
          key={selectedStop.id}
          stop={selectedStop}
          locale={locale}
          onClose={() => setSelectedStop(null)}
        />
      ) : null}
    </section>
  );
}
