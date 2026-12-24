/**
 * 纯查询与辅助算法（Step 4）：
 * - 距离计算与格式化
 * - 站点 → 停靠路线反向索引（自然排序）
 * - search-index 检索与排序优先级
 * - 静态路线/站点/收藏 → EtaQuery 的安全构造（参数缺失返回 null）
 * 本文件不包含任何虚假数据与网络请求。
 */
import { normalizeDestinationLabel } from '../adapters/core/parse';
import type { EtaQuery } from '../adapters/registry';
import type {
  FavoriteRouteStop,
  FavoriteStop,
  LocalizedText,
  NormalizedRoute,
  OperatorCode,
  TransportMode,
} from '../types/transit';
import { matchesModeFilter, type UiModeFilter } from '../utils/modeFilter';
import type { SearchIndex, SearchIndexRoute, SearchIndexStop } from './loader';

const EARTH_RADIUS_M = 6_371_000;
/* -------------------------------------------------------------------------- */
/* 距离                                                                        */
/* -------------------------------------------------------------------------- */

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** 两点间大圆距离（Haversine，单位：米） */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(clamped));
}

/** 距离展示：< 1 km 显示 `180 m`，≥ 1 km 显示 `1.2 km` */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '--';
  if (meters < 999.5) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/* -------------------------------------------------------------------------- */
/* 路线号自然排序                                                              */
/* -------------------------------------------------------------------------- */

const TOKEN_RE = /\d+|\D+/g;

function tokenize(value: string): string[] {
  return value.match(TOKEN_RE) ?? [];
}

function isNumericToken(token: string): boolean {
  return /^\d+$/.test(token);
}

/** 自然排序：1 < 2 < 10 < 10A < 101M */
export function compareRouteNumbers(a: string, b: string): number {
  const left = tokenize(a);
  const right = tokenize(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index];
    const y = right[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNum = isNumericToken(x);
    const yNum = isNumericToken(y);
    if (xNum && yNum) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff;
      continue;
    }
    if (xNum !== yNum) return xNum ? -1 : 1;
    const diff = x.toLowerCase().localeCompare(y.toLowerCase());
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function boundRank(bound: string): number {
  switch (bound) {
    case 'O':
      return 0;
    case 'I':
      return 1;
    case 'UP':
      return 0;
    case 'DOWN':
      return 1;
    default:
      return 2;
  }
}

function compareRoutes(a: NormalizedRoute, b: NormalizedRoute): number {
  return (
    compareRouteNumbers(a.routeNumber, b.routeNumber) ||
    boundRank(a.bound) - boundRank(b.bound) ||
    (a.serviceType ?? '').localeCompare(b.serviceType ?? '') ||
    a.id.localeCompare(b.id)
  );
}

/** 构建 stopId → 停靠路线[] 反向索引；同一站点内按路线号自然排序 */
export function buildStopRoutesMap(routes: NormalizedRoute[]): Map<string, NormalizedRoute[]> {
  const map = new Map<string, NormalizedRoute[]>();
  for (const route of routes) {
    for (const stopId of route.stopIds) {
      let list = map.get(stopId);
      if (!list) {
        list = [];
        map.set(stopId, list);
      }
      if (!list.includes(route)) list.push(route);
    }
  }
  for (const list of map.values()) list.sort(compareRoutes);
  return map;
}

/* -------------------------------------------------------------------------- */
/* 搜索                                                                        */
/* -------------------------------------------------------------------------- */

export interface SearchTransitResult {
  routes: SearchIndexRoute[];
  stops: SearchIndexStop[];
  /** 截断前的总匹配数（路线 + 站点） */
  totalMatches: number;
}

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function compactQuery(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '');
}

function localizedFields(text: LocalizedText): string[] {
  return [text.zhHant, text.zhHans, text.en].map((item) => item.toLowerCase());
}

interface PreparedNumberToken {
  numeric: boolean;
  numberValue: number;
  lower: string;
}

interface PreparedNumberKey {
  original: string;
  tokens: PreparedNumberToken[];
}

function prepareNumberKey(value: string): PreparedNumberKey {
  return {
    original: value,
    tokens: tokenize(value).map((token) => {
      const numeric = isNumericToken(token);
      return {
        numeric,
        numberValue: numeric ? Number(token) : 0,
        lower: numeric ? token : token.toLowerCase(),
      };
    }),
  };
}

/** 与 compareRouteNumbers 完全等价，但复用预分词的路线号 token，避免每次排序重复正则与分配 */
function comparePreparedNumberKeys(a: PreparedNumberKey, b: PreparedNumberKey): number {
  const left = a.tokens;
  const right = b.tokens;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index];
    const y = right[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x.numeric && y.numeric) {
      const diff = x.numberValue - y.numberValue;
      if (diff !== 0) return diff;
      continue;
    }
    if (x.numeric !== y.numeric) return x.numeric ? -1 : 1;
    const diff = x.lower.localeCompare(y.lower);
    if (diff !== 0) return diff;
  }
  return a.original.localeCompare(b.original);
}

interface PreparedSearchRoute {
  route: SearchIndexRoute;
  numberCompact: string;
  numberKey: PreparedNumberKey;
  placeFields: readonly string[];
  placeText: string;
}

interface PreparedSearchStop {
  stop: SearchIndexStop;
  fields: readonly string[];
  nameText: string;
}

const SEARCH_FIELD_SEPARATOR = '\u0000';

interface PreparedSearchIndex {
  routes: PreparedSearchRoute[];
  stops: PreparedSearchStop[];
}

const preparedSearchIndexCache = new WeakMap<SearchIndex, PreparedSearchIndex>();

function getPreparedSearchIndex(index: SearchIndex): PreparedSearchIndex {
  const cached = preparedSearchIndexCache.get(index);
  if (cached) return cached;
  const prepared: PreparedSearchIndex = {
    routes: index.routes.map((route) => {
      const placeFields = [...localizedFields(route.origin), ...localizedFields(route.dest)];
      return {
        route,
        numberCompact: route.routeNumber.toLowerCase().replace(/\s+/g, ''),
        numberKey: prepareNumberKey(route.routeNumber),
        placeFields,
        placeText: placeFields.join(SEARCH_FIELD_SEPARATOR),
      };
    }),
    stops: index.stops.map((stop) => {
      const fields = localizedFields(stop.name);
      return {
        stop,
        fields,
        nameText: fields.join(SEARCH_FIELD_SEPARATOR),
      };
    }),
  };
  // 预先把路线与站点分别按原始排序键排好；检索时只需按 rank 分桶，
  // 避免每次输入都对数千/上万条匹配项重复 localeCompare 排序。
  prepared.routes.sort(
    (a, b) =>
      comparePreparedNumberKeys(a.numberKey, b.numberKey) ||
      a.route.id.localeCompare(b.route.id),
  );
  prepared.stops.sort(
    (a, b) =>
      a.stop.name.zhHant.localeCompare(b.stop.name.zhHant) ||
      a.stop.id.localeCompare(b.stop.id),
  );
  preparedSearchIndexCache.set(index, prepared);
  return prepared;
}

/** 首次加载 search-index 后主动预计算归一化字段；未调用时 searchTransitIndex 也会按需初始化 */
export function prepareSearchIndex(index: SearchIndex): void {
  getPreparedSearchIndex(index);
}

function rankPreparedRoute(
  prepared: PreparedSearchRoute,
  compact: string,
  normalized: string,
): number | null {
  const numberCompact = prepared.numberCompact;
  if (numberCompact.length > 0) {
    if (numberCompact === compact) return 0;
    if (numberCompact.startsWith(compact)) return 1;
    if (numberCompact.includes(compact)) return 2;
  }
  if (normalized.length > 0) {
    const matched =
      !normalized.includes(SEARCH_FIELD_SEPARATOR) && prepared.placeText.includes(normalized)
        ? true
        : prepared.placeFields.some((field) => field.includes(normalized));
    if (matched) return 4;
  }
  return null;
}

function rankPreparedStop(prepared: PreparedSearchStop, normalized: string): number | null {
  if (normalized.length === 0) return null;
  const fields = prepared.fields;
  if (fields.some((field) => field === normalized)) return 0;
  if (fields.some((field) => field.startsWith(normalized))) return 1;
  const included =
    !normalized.includes(SEARCH_FIELD_SEPARATOR) && prepared.nameText.includes(normalized)
      ? true
      : fields.some((field) => field.includes(normalized));
  if (included) return 2;
  return null;
}

/**
 * 在轻量 search-index 中检索。
 * 排序优先级：路线号精确 > 路线号前缀 > 路线号子串 > 站名 > 起讫点；
 * 每类结果按 limit 截断，totalMatches 为截断前总数。
 * 首次使用某个 index 引用时一次性预计算小写归一化字段与路线号分词，后续检索直接复用。
 */
export function searchTransitIndex(
  index: SearchIndex,
  query: string,
  modeFilter: UiModeFilter = 'all',
  limit = 30,
): SearchTransitResult {
  const normalized = normalizeQuery(query);
  const compact = compactQuery(query);
  if (!normalized) return { routes: [], stops: [], totalMatches: 0 };

  const prepared = getPreparedSearchIndex(index);
  const safeLimit = Math.max(0, Math.floor(limit));
  const exactRoutes: SearchIndexRoute[] = [];
  const prefixRoutes: SearchIndexRoute[] = [];
  const substringRoutes: SearchIndexRoute[] = [];
  const placeRoutes: SearchIndexRoute[] = [];
  let routeMatchCount = 0;
  for (const preparedRoute of prepared.routes) {
    if (!matchesModeFilter(preparedRoute.route.mode, modeFilter)) continue;
    const rank = rankPreparedRoute(preparedRoute, compact, normalized);
    if (rank === null) continue;
    routeMatchCount += 1;
    if (rank === 0) exactRoutes.push(preparedRoute.route);
    else if (rank === 1) prefixRoutes.push(preparedRoute.route);
    else if (rank === 2) substringRoutes.push(preparedRoute.route);
    else placeRoutes.push(preparedRoute.route);
  }
  const routeMatches = [...exactRoutes, ...prefixRoutes, ...substringRoutes, ...placeRoutes];

  const exactStops: SearchIndexStop[] = [];
  const prefixStops: SearchIndexStop[] = [];
  const substringStops: SearchIndexStop[] = [];
  let stopMatchCount = 0;
  for (const preparedStop of prepared.stops) {
    if (!matchesModeFilter(preparedStop.stop.mode, modeFilter)) continue;
    const rank = rankPreparedStop(preparedStop, normalized);
    if (rank === null) continue;
    stopMatchCount += 1;
    if (rank === 0) exactStops.push(preparedStop.stop);
    else if (rank === 1) prefixStops.push(preparedStop.stop);
    else substringStops.push(preparedStop.stop);
  }
  const stopMatches = [...exactStops, ...prefixStops, ...substringStops];

  return {
    routes: routeMatches.slice(0, safeLimit),
    stops: stopMatches.slice(0, safeLimit),
    totalMatches: routeMatchCount + stopMatchCount,
  };
}

/* -------------------------------------------------------------------------- */
/* ETA 查询构造                                                                */
/* -------------------------------------------------------------------------- */

/** 详情抽屉/收藏页所需的最小站点信息（不含坐标，避免为展示而编造经纬度） */
export interface StopRef {
  id: string;
  operator: OperatorCode;
  mode: TransportMode;
  rawStopId: string;
  name: LocalizedText;
  stationCode?: string;
}

/** routeToEtaQuery 只需要站点标识字段 */
export type RouteStopRef = Pick<StopRef, 'id' | 'operator' | 'rawStopId' | 'stationCode'>;

/** 从全局站 ID（`${operator}:${rawStopId}`）还原原始站码 */
export function rawStopIdFromGlobalId(globalId: string, operator: OperatorCode): string {
  const prefix = `${operator}:`;
  return globalId.startsWith(prefix) ? globalId.slice(prefix.length) : globalId;
}

/** 由搜索索引站点构造最小 StopRef（不涉及坐标） */
export function stopRefFromSearchStop(stop: SearchIndexStop): StopRef {
  return {
    id: stop.id,
    operator: stop.operator,
    mode: stop.mode,
    rawStopId: rawStopIdFromGlobalId(stop.id, stop.operator),
    name: stop.name,
  };
}

/** 由收藏项构造最小 StopRef */
export function stopRefFromFavorite(favorite: FavoriteStop | FavoriteRouteStop): StopRef {
  return {
    id: favorite.stopId,
    operator: favorite.operator,
    mode: favorite.mode,
    rawStopId: rawStopIdFromGlobalId(favorite.stopId, favorite.operator),
    name: favorite.stopName,
  };
}

function expectedDestFromLocalized(dest: LocalizedText | undefined): string | undefined {
  const normalized =
    normalizeDestinationLabel(dest?.zhHant) || normalizeDestinationLabel(dest?.en);
  return normalized || undefined;
}

/**
 * 推导 MTR 支线变体的允许终点站码（大写）。
 * 仅当同线同方向存在多个变体（如 EAL 羅湖/落馬洲、TKL 寶琳/康城）时生效：
 * - 主线（无同向兄弟变体）返回 undefined，不过滤短途/特别班次
 * - 若本路线终点站也是兄弟变体的停靠站（即兄弟线路越过本终点继续行驶），
 *   兄弟终点码一并放行（例：TKL DOWN 康城变体终点 TIK，北角方向 NOP 班次同可用）
 */
export function deriveMtrDestCodes(
  route: NormalizedRoute,
  allRoutes?: readonly NormalizedRoute[],
): string[] | undefined {
  if (route.operator !== 'MTR' || !allRoutes) return undefined;
  const lastStopId = route.stopIds[route.stopIds.length - 1];
  if (!lastStopId) return undefined;
  const terminalCode = rawStopIdFromGlobalId(lastStopId, 'MTR').trim().toUpperCase();
  if (!terminalCode) return undefined;
  const siblings = allRoutes.filter(
    (item) =>
      item.operator === 'MTR' &&
      item.routeNumber === route.routeNumber &&
      item.bound === route.bound &&
      item.id !== route.id,
  );
  if (siblings.length === 0) return undefined;
  const codes = new Set<string>([terminalCode]);
  for (const sibling of siblings) {
    if (!sibling.stopIds.includes(lastStopId)) continue;
    const siblingLast = sibling.stopIds[sibling.stopIds.length - 1];
    if (!siblingLast) continue;
    const siblingCode = rawStopIdFromGlobalId(siblingLast, 'MTR').trim().toUpperCase();
    if (siblingCode) codes.add(siblingCode);
  }
  return [...codes];
}

/**
 * 根据静态路线与站点构造统一 EtaQuery。
 * 任何运营商必填参数缺失、方向无法判定或站点不属于该路线时返回 null（不发非法请求）。
 * 可传入同运营者路线列表（用于推导 MTR 支线终点码并隔离同向变体）。
 */
export function routeToEtaQuery(
  route: NormalizedRoute,
  stop: RouteStopRef,
  allRoutes?: readonly NormalizedRoute[],
): EtaQuery | null {
  if (route.operator !== stop.operator) return null;
  if (!route.stopIds.includes(stop.id)) return null;
  const rawStopId = stop.rawStopId.trim();
  const routeNumber = route.routeNumber.trim();
  if (!rawStopId || !routeNumber) return null;

  switch (route.operator) {
    case 'KMB':
    case 'LWB': {
      const serviceType = route.serviceType?.trim();
      if (!serviceType) return null;
      if (route.bound !== 'O' && route.bound !== 'I') return null;
      return {
        operator: route.operator,
        stopId: rawStopId,
        route: routeNumber,
        serviceType,
        direction: route.bound,
      };
    }
    case 'CTB': {
      if (route.bound !== 'O' && route.bound !== 'I') return null;
      return { operator: 'CTB', stopId: rawStopId, route: routeNumber, direction: route.bound };
    }
    case 'NLB': {
      const routeId = route.serviceType?.trim();
      if (!routeId) return null;
      return { operator: 'NLB', routeId, stopId: rawStopId };
    }
    case 'MTR': {
      const line = routeNumber;
      const sta = (stop.stationCode ?? rawStopId).trim();
      if (!line || !sta) return null;
      if (route.bound !== 'UP' && route.bound !== 'DOWN') return null;
      const destCodes = deriveMtrDestCodes(route, allRoutes);
      return {
        operator: 'MTR',
        line,
        sta,
        direction: route.bound,
        ...(destCodes ? { destCodes } : {}),
      };
    }
    case 'LRT': {
      const expectedDest = expectedDestFromLocalized(route.dest);
      return {
        operator: 'LRT',
        stationId: rawStopId,
        routeNo: routeNumber,
        ...(expectedDest ? { expectedDest } : {}),
      };
    }
    case 'MTR_BUS':
      return { operator: 'MTR_BUS', routeName: routeNumber, stopId: rawStopId };
    case 'GMB': {
      const routeId = route.serviceType?.trim();
      if (!routeId) return null;
      const routeSeq = route.bound === 'O' ? '1' : route.bound === 'I' ? '2' : null;
      const stopIndex = route.stopIds.indexOf(stop.id);
      if (!routeSeq || stopIndex < 0) return null;
      return {
        operator: 'GMB',
        routeId,
        routeSeq,
        stopSeq: String(stopIndex + 1),
      };
    }
    default:
      return null;
  }
}

/**
 * 收藏的 route_stop → EtaQuery。
 * GMB 需要路线站序才能推导 stopSeq、MTR 支线需要终点码推导 destCodes，因此可传入对应运营商路线列表。
 */
export function favoriteToEtaQuery(
  favorite: FavoriteRouteStop,
  routes?: NormalizedRoute[],
): EtaQuery | null {
  const rawStopId = rawStopIdFromGlobalId(favorite.stopId, favorite.operator);
  const routeNumber = favorite.routeNumber.trim();
  if (!rawStopId || !routeNumber) return null;

  switch (favorite.operator) {
    case 'KMB':
    case 'LWB': {
      const serviceType = favorite.serviceType?.trim();
      if (!serviceType) return null;
      if (favorite.bound !== 'O' && favorite.bound !== 'I') return null;
      return {
        operator: favorite.operator,
        stopId: rawStopId,
        route: routeNumber,
        serviceType,
        direction: favorite.bound,
      };
    }
    case 'CTB': {
      if (favorite.bound !== 'O' && favorite.bound !== 'I') return null;
      return { operator: 'CTB', stopId: rawStopId, route: routeNumber, direction: favorite.bound };
    }
    case 'NLB': {
      const routeId = favorite.serviceType?.trim();
      if (!routeId) return null;
      return { operator: 'NLB', routeId, stopId: rawStopId };
    }
    case 'MTR': {
      if (favorite.bound !== 'UP' && favorite.bound !== 'DOWN') return null;
      const route = routes?.find((item) => item.id === favorite.routeId);
      const destCodes = route ? deriveMtrDestCodes(route, routes) : undefined;
      return {
        operator: 'MTR',
        line: routeNumber,
        sta: rawStopId,
        direction: favorite.bound,
        ...(destCodes ? { destCodes } : {}),
      };
    }
    case 'LRT': {
      const expectedDest = expectedDestFromLocalized(favorite.dest);
      return {
        operator: 'LRT',
        stationId: rawStopId,
        routeNo: routeNumber,
        ...(expectedDest ? { expectedDest } : {}),
      };
    }
    case 'MTR_BUS':
      return { operator: 'MTR_BUS', routeName: routeNumber, stopId: rawStopId };
    case 'GMB': {
      const routeId = favorite.serviceType?.trim();
      const routeSeq = favorite.bound === 'O' ? '1' : favorite.bound === 'I' ? '2' : null;
      if (!routeId || !routeSeq) return null;
      const route = routes?.find((item) => item.id === favorite.routeId);
      if (!route) return null;
      const stopIndex = route.stopIds.indexOf(favorite.stopId);
      if (stopIndex < 0) return null;
      return { operator: 'GMB', routeId, routeSeq, stopSeq: String(stopIndex + 1) };
    }
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 收藏项构造                                                                  */
/* -------------------------------------------------------------------------- */

export function stopFavoriteId(stopId: string): string {
  return `stop:${stopId}`;
}

export function routeStopFavoriteId(routeId: string, stopId: string): string {
  return `route_stop:${routeId}@${stopId}`;
}

export function createStopFavorite(stop: StopRef, now: number = Date.now()): FavoriteStop {
  return {
    id: stopFavoriteId(stop.id),
    kind: 'stop',
    createdAt: now,
    operator: stop.operator,
    mode: stop.mode,
    stopId: stop.id,
    stopName: stop.name,
  };
}

export function createRouteStopFavorite(
  route: NormalizedRoute,
  stop: StopRef,
  now: number = Date.now(),
): FavoriteRouteStop {
  return {
    id: routeStopFavoriteId(route.id, stop.id),
    kind: 'route_stop',
    createdAt: now,
    operator: route.operator,
    mode: route.mode,
    routeId: route.id,
    routeNumber: route.routeNumber,
    stopId: stop.id,
    ...(route.serviceType !== undefined ? { serviceType: route.serviceType } : {}),
    bound: route.bound,
    dest: route.dest,
    stopName: stop.name,
  };
}
