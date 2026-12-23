// 静态索引加载器与内存索引工具目录（Step 2 起提供前端读取器）。
export {
  StaticIndexLoader,
  buildStaticDataUrl,
  clearStaticIndexCache,
  loadManifest,
  loadOperatorRoutes,
  loadOperatorStops,
  loadSearchIndex,
  operatorFileSlug,
} from './loader';
export type {
  FetchLike,
  SearchIndex,
  SearchIndexRoute,
  SearchIndexStop,
  StaticIndexLoaderOptions,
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
