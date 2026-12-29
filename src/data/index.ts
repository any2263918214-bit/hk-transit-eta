// 静态索引加载器与内存索引工具目录（Step 2 起提供前端读取器）。
export {
  DEFAULT_STATIC_MAX_RETRIES,
  DEFAULT_STATIC_REQUEST_TIMEOUT_MS,
  DEFAULT_STATIC_RETRY_BACKOFF_MS,
  DEFAULT_STATIC_RETRY_JITTER_MS,
  StaticIndexHttpError,
  StaticIndexLoader,
  StaticIndexTimeoutError,
  buildStaticDataUrl,
  clearStaticIndexCache,
  isRetryableHttpStatus,
  isRetryableStaticIndexError,
  loadAllAvailableStops,
  loadManifest,
  loadOperatorRoutes,
  loadOperatorStops,
  loadSearchIndex,
  operatorFileSlug,
} from './loader';
export type {
  AllAvailableStopsResult,
  FetchLike,
  SearchIndex,
  SearchIndexRoute,
  SearchIndexStop,
  StaticIndexLoaderOptions,
  StaticIndexRetryOptions,
} from './loader';

export {
  buildStopRoutesMap,
  compareRouteNumbers,
  createRouteStopFavorite,
  createStopFavorite,
  favoriteToEtaQuery,
  formatDistance,
  haversineMeters,
  rawStopIdFromGlobalId,
  routeStopFavoriteId,
  routeToEtaQuery,
  searchTransitIndex,
  stopFavoriteId,
  stopRefFromFavorite,
  stopRefFromSearchStop,
  type RouteStopRef,
  type SearchTransitResult,
  type StopRef,
} from './query';
export {
  clearStopRoutesCache,
  getRoutesForStop,
  loadStopRoutesMap,
} from './stopRoutes';

export { clearMtrStopLookupCache, loadMtrStopLookup } from './mtrStops';

export {
  EMPTY_FARES,
  buildFaresUrl,
  clearFaresCache,
  formatAdultFullFare,
  formatAdultFullFareSubtitle,
  formatFareFootnote,
  getRouteAdultFullFare,
  isAdultFullFareEligible,
  loadFares,
  parseFaresPayload,
} from './fares';
export type { FareMeta, FaresMap, FaresPayload, LoadFaresOptions } from './fares';
