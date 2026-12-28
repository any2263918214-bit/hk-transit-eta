/**
 * 定位引擎：
 * - localStorage 最近一次成功坐标（≤6 小时）用于附近页首屏即时渲染
 * - 两阶段请求：先低精度快速首帧，再高精度 GPS 精修
 * - 代际 token 防竞态：手动重定位 / 切换 Tab 后丢弃旧回调，粗坐标不覆盖精坐标
 * - 仅当没有可用坐标且请求失败时才报告错误
 */

export type GeolocationStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable' | 'timeout';

export interface GeoCoords {
  lat: number;
  lng: number;
  accuracy: number;
}

export interface GeolocationSnapshot {
  status: GeolocationStatus;
  coords: GeoCoords | null;
  errorMessage: string | null;
  refreshing: boolean;
}

export interface GeoStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LOCATION_CACHE_KEY = 'hk-transit-eta:last-location:v1';
export const LOCATION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export const FAST_GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  maximumAge: 60_000,
  timeout: 4_000,
};

export const PRECISE_GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 15_000,
  timeout: 10_000,
};

/** 位移超过该阈值才替换旧锚点，避免微小 GPS 抖动导致列表跳动 */
export const MOVED_THRESHOLD_METERS = 25;
/** 新精度至少优于旧精度的 25% 才替换，避免无意义刷新 */
export const ACCURACY_IMPROVEMENT_RATIO = 0.75;

const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;
const TIMEOUT = 3;

interface NormalizedGeoError {
  code: number;
  message: string | null;
}

function isValidCoords(value: unknown): value is GeoCoords {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<GeoCoords>;
  return (
    typeof candidate.lat === 'number' &&
    Number.isFinite(candidate.lat) &&
    candidate.lat >= -90 &&
    candidate.lat <= 90 &&
    typeof candidate.lng === 'number' &&
    Number.isFinite(candidate.lng) &&
    candidate.lng >= -180 &&
    candidate.lng <= 180 &&
    typeof candidate.accuracy === 'number' &&
    Number.isFinite(candidate.accuracy) &&
    candidate.accuracy >= 0
  );
}

function resolveRuntimeStorage(): GeoStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveRuntimeGeolocation(): Geolocation | null {
  try {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return null;
    return navigator.geolocation ?? null;
  } catch {
    return null;
  }
}

/** 读取有效期内（≤6 小时）的最近一次成功定位；损坏/过期/异常数据直接剔除 */
export function readCachedLocation(
  storage: GeoStorage | null | undefined,
  nowMs: number,
): GeoCoords | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LOCATION_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      storage.removeItem(LOCATION_CACHE_KEY);
      return null;
    }
    const record = parsed as Partial<GeoCoords> & { timestamp?: unknown };
    const timestamp = record.timestamp;
    const age = typeof timestamp === 'number' ? nowMs - timestamp : Number.NaN;
    if (!Number.isFinite(age) || age < 0 || age > LOCATION_CACHE_TTL_MS) {
      storage.removeItem(LOCATION_CACHE_KEY);
      return null;
    }
    const coords: GeoCoords = {
      lat: record.lat as number,
      lng: record.lng as number,
      accuracy: record.accuracy as number,
    };
    if (!isValidCoords(coords)) {
      storage.removeItem(LOCATION_CACHE_KEY);
      return null;
    }
    return coords;
  } catch {
    return null;
  }
}

export function writeCachedLocation(
  storage: GeoStorage | null | undefined,
  coords: GeoCoords,
  nowMs: number,
): void {
  if (!storage || !isValidCoords(coords)) return;
  try {
    storage.setItem(LOCATION_CACHE_KEY, JSON.stringify({ ...coords, timestamp: nowMs }));
  } catch {
    // 隐私模式 / 存储已满：忽略缓存写入失败
  }
}

export function clearCachedLocation(storage: GeoStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(LOCATION_CACHE_KEY);
  } catch {
    // ignore
  }
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function distanceMeters(a: GeoCoords, b: GeoCoords): number {
  const earthRadius = 6_371_000;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/**
 * 是否应该用新坐标替换当前锚点：
 * - 没有锚点：接受
 * - 位移 > 25m：接受（用户确实移动了）
 * - 精度明显更优（≤ 旧精度的 75%）：接受
 */
export function shouldReplaceCoords(current: GeoCoords | null, candidate: GeoCoords): boolean {
  if (!current) return true;
  if (distanceMeters(current, candidate) > MOVED_THRESHOLD_METERS) return true;
  return candidate.accuracy <= current.accuracy * ACCURACY_IMPROVEMENT_RATIO;
}

function normalizeCoords(position: GeolocationPosition): GeoCoords | null {
  const coords: GeoCoords = {
    lat: position.coords?.latitude,
    lng: position.coords?.longitude,
    accuracy: position.coords?.accuracy,
  };
  return isValidCoords(coords) ? coords : null;
}

function normalizeError(error: unknown): NormalizedGeoError {
  if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      code: typeof candidate.code === 'number' ? candidate.code : POSITION_UNAVAILABLE,
      message:
        typeof candidate.message === 'string' && candidate.message ? candidate.message : null,
    };
  }
  return { code: POSITION_UNAVAILABLE, message: null };
}

function statusForErrorCode(code: number): GeolocationStatus {
  if (code === PERMISSION_DENIED) return 'denied';
  if (code === TIMEOUT) return 'timeout';
  return 'unavailable';
}

export interface GeolocationEngineOptions {
  /** 不传则使用 navigator.geolocation；显式传 null 表示无定位能力 */
  geolocation?: Geolocation | null;
  /** 不传则使用 localStorage；显式传 null 表示禁用缓存 */
  storage?: GeoStorage | null;
  now?: () => number;
  onUpdate?: (snapshot: GeolocationSnapshot) => void;
}

export class GeolocationEngine {
  private readonly geolocationOption: Geolocation | null | undefined;
  private readonly storage: GeoStorage | null;
  private readonly now: () => number;
  private readonly onUpdate?: (snapshot: GeolocationSnapshot) => void;
  private snapshot: GeolocationSnapshot;
  private generation = 0;

  constructor(options: GeolocationEngineOptions = {}) {
    this.geolocationOption = options.geolocation;
    this.storage =
      options.storage !== undefined ? options.storage : resolveRuntimeStorage();
    this.now = options.now ?? Date.now;
    this.onUpdate = options.onUpdate;
    const cached = readCachedLocation(this.storage, this.now());
    this.snapshot = {
      status: cached ? 'granted' : 'idle',
      coords: cached,
      errorMessage: null,
      refreshing: false,
    };
  }

  getSnapshot(): GeolocationSnapshot {
    return this.snapshot;
  }

  /** 发起一次全新的两阶段定位；不读取 localStorage 缓存作为结果，手动刷新天然绕过旧缓存 */
  request(): void {
    const generation = ++this.generation;
    const geolocation =
      this.geolocationOption !== undefined
        ? this.geolocationOption
        : resolveRuntimeGeolocation();
    const current = this.snapshot.coords;

    if (!geolocation) {
      if (current) {
        this.update({ ...this.snapshot, status: 'granted', refreshing: false, errorMessage: null });
      } else {
        this.update({
          ...this.snapshot,
          status: 'unavailable',
          errorMessage: 'Geolocation is not supported on this device',
          refreshing: false,
        });
      }
      return;
    }

    this.update({
      ...this.snapshot,
      status: current ? 'granted' : 'locating',
      errorMessage: null,
      refreshing: true,
    });

    this.runPhase(
      generation,
      geolocation,
      FAST_GEOLOCATION_OPTIONS,
      (position) => {
        if (!this.isCurrent(generation)) return;
        const candidate = normalizeCoords(position);
        if (!candidate) {
          this.startPrecisePhase(generation, geolocation, null, false, {
            code: POSITION_UNAVAILABLE,
            message: null,
          });
          return;
        }
        const accepted = this.applyCandidate(generation, candidate, null, false);
        this.startPrecisePhase(
          generation,
          geolocation,
          candidate,
          accepted,
          null,
        );
      },
      (rawError) => {
        if (!this.isCurrent(generation)) return;
        const error = normalizeError(rawError);
        if (error.code === PERMISSION_DENIED) {
          this.failPermissionDenied(generation, error);
          return;
        }
        this.startPrecisePhase(generation, geolocation, null, false, error);
      },
    );
  }

  /** 取消在途请求并作废旧回调（切换 Tab / 卸载时使用）；保留已有坐标 */
  cancel(): void {
    this.generation += 1;
    const { coords, status, refreshing } = this.snapshot;
    if (!refreshing && status !== 'locating') return;
    this.update({
      ...this.snapshot,
      status: coords ? 'granted' : status === 'locating' ? 'idle' : status,
      refreshing: false,
    });
  }

  private isCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  private update(next: GeolocationSnapshot): void {
    this.snapshot = next;
    this.onUpdate?.(next);
  }

  private runPhase(
    generation: number,
    geolocation: Geolocation,
    options: PositionOptions,
    onSuccess: (position: GeolocationPosition) => void,
    onError: (error: GeolocationPositionError) => void,
  ): void {
    try {
      geolocation.getCurrentPosition(
        (position) => {
          if (!this.isCurrent(generation)) return;
          onSuccess(position);
        },
        (error) => {
          if (!this.isCurrent(generation)) return;
          onError(error);
        },
        { ...options },
      );
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      onError(error as GeolocationPositionError);
    }
  }

  /**
   * 提交一个候选坐标：
   * - phase1 已接受时（phase1 非空且 accepted）：仅当 phase2 精度严格优于 phase1 才替换
   * - phase1 未被接受 / 失败：按位移 >25m 或精度明显更优的滞回规则与当前锚点比较
   */
  private applyCandidate(
    generation: number,
    candidate: GeoCoords,
    phase1: GeoCoords | null,
    phase1Accepted: boolean,
  ): boolean {
    if (!this.isCurrent(generation)) return false;
    const current = this.snapshot.coords;
    let accepted: boolean;
    if (phase1) {
      if (candidate.accuracy >= phase1.accuracy) {
        // 阶段 2 精度不比阶段 1 好：丢弃，严禁粗坐标回退覆盖精坐标
        accepted = false;
      } else if (phase1Accepted) {
        accepted = true;
      } else {
        accepted = shouldReplaceCoords(current, candidate);
      }
    } else {
      accepted = shouldReplaceCoords(current, candidate);
    }

    if (accepted) {
      writeCachedLocation(this.storage, candidate, this.now());
      this.update({
        ...this.snapshot,
        status: 'granted',
        coords: candidate,
        errorMessage: null,
      });
    } else if (current) {
      // 本次实际上拿到了可用定位（只是未超过滞回阈值）：续期缓存时间戳，避免 6 小时后误失效
      writeCachedLocation(this.storage, current, this.now());
      if (this.snapshot.status !== 'granted' || this.snapshot.errorMessage !== null) {
        this.update({
          ...this.snapshot,
          status: 'granted',
          errorMessage: null,
        });
      }
    }
    return accepted;
  }

  private startPrecisePhase(
    generation: number,
    geolocation: Geolocation,
    phase1: GeoCoords | null,
    phase1Accepted: boolean,
    phase1Error: NormalizedGeoError | null,
  ): void {
    if (!this.isCurrent(generation)) return;
    this.runPhase(
      generation,
      geolocation,
      PRECISE_GEOLOCATION_OPTIONS,
      (position) => {
        if (!this.isCurrent(generation)) return;
        const candidate = normalizeCoords(position);
        if (candidate) {
          this.applyCandidate(generation, candidate, phase1, phase1Accepted);
        } else if (!phase1 && !this.snapshot.coords) {
          this.failWithoutCoords(generation, phase1Error ?? {
            code: POSITION_UNAVAILABLE,
            message: null,
          });
          return;
        }
        this.finishRefreshing(generation);
      },
      (rawError) => {
        if (!this.isCurrent(generation)) return;
        const error = normalizeError(rawError);
        if (error.code === PERMISSION_DENIED) {
          this.failPermissionDenied(generation, error);
          return;
        }
        if (this.snapshot.coords) {
          // 粗定位或缓存已可用：精修失败不影响展示，保留当前锚点
          this.finishRefreshing(generation);
          return;
        }
        this.failWithoutCoords(generation, error ?? phase1Error);
      },
    );
  }

  private finishRefreshing(generation: number): void {
    if (!this.isCurrent(generation)) return;
    this.update({ ...this.snapshot, refreshing: false });
  }

  private failWithoutCoords(generation: number, error: NormalizedGeoError): void {
    if (!this.isCurrent(generation)) return;
    this.update({
      ...this.snapshot,
      status: statusForErrorCode(error.code),
      coords: null,
      errorMessage: error.message,
      refreshing: false,
    });
  }

  private failPermissionDenied(generation: number, error: NormalizedGeoError): void {
    if (!this.isCurrent(generation)) return;
    clearCachedLocation(this.storage);
    this.update({
      ...this.snapshot,
      status: 'denied',
      coords: null,
      errorMessage: error.message,
      refreshing: false,
    });
  }
}