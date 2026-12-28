import { describe, expect, it } from 'vitest';
import {
  ACCURACY_IMPROVEMENT_RATIO,
  FAST_GEOLOCATION_OPTIONS,
  GeolocationEngine,
  LOCATION_CACHE_KEY,
  LOCATION_CACHE_TTL_MS,
  MOVED_THRESHOLD_METERS,
  PRECISE_GEOLOCATION_OPTIONS,
  readCachedLocation,
  writeCachedLocation,
  type GeoCoords,
  type GeoStorage,
  type GeolocationSnapshot,
} from './geolocation';

interface PendingCall {
  success: PositionCallback;
  error: PositionErrorCallback;
  options: PositionOptions;
}

class FakeGeolocation {
  calls: PendingCall[] = [];

  getCurrentPosition(
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions,
  ): void {
    this.calls.push({
      success,
      error: error ?? (() => undefined),
      options: options ?? {},
    });
  }
}

class MemoryStorage implements GeoStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function makePosition(lat: number, lng: number, accuracy: number): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  } as GeolocationPosition;
}

function makeError(code: number, message: string): GeolocationPositionError {
  return {
    code,
    message,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError;
}

function seedCache(
  storage: MemoryStorage,
  coords: GeoCoords,
  timestamp: number,
): void {
  storage.setItem(LOCATION_CACHE_KEY, JSON.stringify({ ...coords, timestamp }));
}

function setup(initialNow = 1_700_000_000_000) {
  let now = initialNow;
  const storage = new MemoryStorage();
  const geolocation = new FakeGeolocation();
  const updates: GeolocationSnapshot[] = [];
  const engine = new GeolocationEngine({
    geolocation: geolocation as unknown as Geolocation,
    storage,
    now: () => now,
    onUpdate: (snapshot) => updates.push(snapshot),
  });
  return {
    engine,
    storage,
    geolocation,
    updates,
    advanceTime: (ms: number) => {
      now += ms;
    },
    getNow: () => now,
  };
}

const HOME: GeoCoords = { lat: 22.3000, lng: 114.1700, accuracy: 100 };
const FAR: GeoCoords = { lat: 22.3100, lng: 114.1800, accuracy: 500 };

describe('定位缓存与两阶段 Geolocation 引擎', () => {
  it('有 ≤6 小时缓存时同步秒开：初始即为 granted + 缓存坐标；过期缓存被剔除', () => {
    const now = 1_700_000_000_000;
    const storage = new MemoryStorage();
    seedCache(storage, HOME, now - 60 * 60 * 1000);
    const engine = new GeolocationEngine({
      geolocation: new FakeGeolocation() as unknown as Geolocation,
      storage,
      now: () => now,
    });
    expect(engine.getSnapshot()).toEqual({
      status: 'granted',
      coords: HOME,
      errorMessage: null,
      refreshing: false,
    });

    seedCache(storage, HOME, now - LOCATION_CACHE_TTL_MS - 1);
    expect(readCachedLocation(storage, now)).toBeNull();
    const expiredEngine = new GeolocationEngine({
      geolocation: new FakeGeolocation() as unknown as Geolocation,
      storage,
      now: () => now,
    });
    expect(expiredEngine.getSnapshot().status).toBe('idle');
    expect(expiredEngine.getSnapshot().coords).toBeNull();
  });

  it('损坏/越界缓存不会被当作有效坐标，且存储异常不抛出', () => {
    const now = 1_700_000_000_000;
    const storage = new MemoryStorage();
    storage.setItem(LOCATION_CACHE_KEY, '{bad json');
    expect(readCachedLocation(storage, now)).toBeNull();
    storage.setItem(
      LOCATION_CACHE_KEY,
      JSON.stringify({ lat: 999, lng: 114, accuracy: 10, timestamp: now }),
    );
    expect(readCachedLocation(storage, now)).toBeNull();
    expect(readCachedLocation(null, now)).toBeNull();
    const throwingStorage: GeoStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => readCachedLocation(throwingStorage, now)).not.toThrow();
    expect(() => writeCachedLocation(throwingStorage, HOME, now)).not.toThrow();
  });

  it('两阶段参数严格符合约定：快速首帧先到并展示，随后高精度精修平滑更新', () => {
    const { engine, geolocation, storage, getNow } = setup();
    engine.request();

    expect(engine.getSnapshot().status).toBe('locating');
    expect(engine.getSnapshot().refreshing).toBe(true);
    expect(geolocation.calls).toHaveLength(1);
    expect(geolocation.calls[0]!.options).toEqual(FAST_GEOLOCATION_OPTIONS);
    expect(FAST_GEOLOCATION_OPTIONS).toEqual({
      enableHighAccuracy: false,
      maximumAge: 60_000,
      timeout: 4_000,
    });

    geolocation.calls[0]!.success(makePosition(22.3001, 114.1701, 420));
    const coarse = engine.getSnapshot();
    expect(coarse.status).toBe('granted');
    expect(coarse.coords).toEqual({ lat: 22.3001, lng: 114.1701, accuracy: 420 });
    expect(coarse.refreshing).toBe(true);

    expect(geolocation.calls).toHaveLength(2);
    expect(geolocation.calls[1]!.options).toEqual(PRECISE_GEOLOCATION_OPTIONS);
    expect(PRECISE_GEOLOCATION_OPTIONS).toEqual({
      enableHighAccuracy: true,
      maximumAge: 15_000,
      timeout: 10_000,
    });

    geolocation.calls[1]!.success(makePosition(22.3002, 114.1702, 18));
    const precise = engine.getSnapshot();
    expect(precise.coords).toEqual({ lat: 22.3002, lng: 114.1702, accuracy: 18 });
    expect(precise.status).toBe('granted');
    expect(precise.refreshing).toBe(false);
    expect(readCachedLocation(storage, getNow())).toEqual({
      lat: 22.3002,
      lng: 114.1702,
      accuracy: 18,
    });
  });

  it('有缓存后台刷新：微小位移且精度未明显更优时保持旧锚点不跳动，高精度阶段更优时才更新', () => {
    const { storage, geolocation } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 30_000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    cachedEngine.request();

    // 阶段 1 仅移动 ~1.5m、精度 90m（>100*0.75），不满足滞回阈值 → 保留缓存
    geolocation.calls[0]!.success(makePosition(22.30001, 114.17001, 90));
    expect(cachedEngine.getSnapshot().coords).toEqual(HOME);
    expect(cachedEngine.getSnapshot().refreshing).toBe(true);

    // 阶段 2 精度 20m（≤100*0.75）→ 平滑替换
    geolocation.calls[1]!.success(makePosition(22.300005, 114.170005, 20));
    expect(cachedEngine.getSnapshot().coords).toEqual({
      lat: 22.300005,
      lng: 114.170005,
      accuracy: 20,
    });
    expect(cachedEngine.getSnapshot().refreshing).toBe(false);
  });

  it('位移超过 25m 即使精度变差也更新到新区域；阶段 2 精度更差时丢弃不回退', () => {
    const { storage, geolocation } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 10_000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    expect(MOVED_THRESHOLD_METERS).toBe(25);
    expect(ACCURACY_IMPROVEMENT_RATIO).toBe(0.75);

    cachedEngine.request();
    geolocation.calls[0]!.success(makePosition(FAR.lat, FAR.lng, 500));
    expect(cachedEngine.getSnapshot().coords).toEqual(FAR);

    // 阶段 2 精度 800 比阶段 1 的 500 差 → 丢弃
    geolocation.calls[1]!.success(makePosition(22.315, 114.185, 800));
    expect(cachedEngine.getSnapshot().coords).toEqual(FAR);
    expect(cachedEngine.getSnapshot().refreshing).toBe(false);
  });

  it('手动刷新始终发起全新定位并绕过旧 localStorage 缓存，新坐标到达立即更新', () => {
    const { storage, geolocation } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 60_000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    // 有缓存不调用 request 时不会发起网络请求
    expect(geolocation.calls).toHaveLength(0);
    cachedEngine.request();
    expect(geolocation.calls).toHaveLength(1);
    expect(geolocation.calls[0]!.options).toEqual(FAST_GEOLOCATION_OPTIONS);

    geolocation.calls[0]!.success(makePosition(FAR.lat, FAR.lng, 500));
    expect(cachedEngine.getSnapshot().coords).toEqual(FAR);
    expect(cachedEngine.getSnapshot().refreshing).toBe(true);
  });

  it('权限拒绝（PERMISSION_DENIED）直接失败，不启动精确定位阶段也不继续等待', () => {
    const { engine, storage, geolocation } = setup();
    engine.request();
    geolocation.calls[0]!.error(makeError(1, 'User denied Geolocation'));
    expect(engine.getSnapshot()).toMatchObject({
      status: 'denied',
      coords: null,
      errorMessage: 'User denied Geolocation',
      refreshing: false,
    });
    expect(geolocation.calls).toHaveLength(1);
    expect(readCachedLocation(storage, 1_700_000_000_000)).toBeNull();
  });

  it('权限被撤销时清除旧缓存与坐标，避免展示过期定位', () => {
    const { geolocation, storage } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 1000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    cachedEngine.request();
    expect(geolocation.calls).toHaveLength(1);
    geolocation.calls[0]!.error(makeError(1, 'denied'));
    expect(cachedEngine.getSnapshot().status).toBe('denied');
    expect(cachedEngine.getSnapshot().coords).toBeNull();
    expect(readCachedLocation(storage, 1_700_000_000_000)).toBeNull();
  });

  it('两阶段都超时才报告 timeout；仅阶段 1 失败时继续请求阶段 2', () => {
    const { engine, geolocation } = setup();
    engine.request();
    geolocation.calls[0]!.error(makeError(3, 'phase1 timeout'));
    expect(geolocation.calls).toHaveLength(2);
    expect(geolocation.calls[1]!.options).toEqual(PRECISE_GEOLOCATION_OPTIONS);
    expect(engine.getSnapshot().status).toBe('locating');
    expect(engine.getSnapshot().refreshing).toBe(true);

    geolocation.calls[1]!.error(makeError(3, 'phase2 timeout'));
    expect(engine.getSnapshot()).toMatchObject({
      status: 'timeout',
      coords: null,
      errorMessage: 'phase2 timeout',
      refreshing: false,
    });
  });

  it('阶段 1 失败但阶段 2 成功仍正常显示，不报错', () => {
    const { engine, geolocation } = setup();
    engine.request();
    geolocation.calls[0]!.error(makeError(2, 'temporarily unavailable'));
    geolocation.calls[1]!.success(makePosition(22.31, 114.18, 25));
    expect(engine.getSnapshot()).toMatchObject({
      status: 'granted',
      coords: { lat: 22.31, lng: 114.18, accuracy: 25 },
      errorMessage: null,
      refreshing: false,
    });
  });

  it('有缓存时两阶段均失败/超时仍保留可用缓存锚点，不误显定位失败卡片', () => {
    const { geolocation, storage } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 5000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    cachedEngine.request();
    geolocation.calls[0]!.error(makeError(3, 'timeout'));
    geolocation.calls[1]!.error(makeError(2, 'unavailable'));
    expect(cachedEngine.getSnapshot()).toMatchObject({
      status: 'granted',
      coords: HOME,
      errorMessage: null,
      refreshing: false,
    });
  });

  it('用户重复点击手动定位：旧代际回包（含旧精定位）一律丢弃，不覆盖新请求结果', () => {
    const { engine, geolocation } = setup();
    engine.request();
    const firstFast = geolocation.calls[0]!;
    firstFast.success(makePosition(22.3001, 114.1701, 120));
    expect(geolocation.calls).toHaveLength(2);
    const firstPrecise = geolocation.calls[1]!;

    // 用户再次点击定位：开启新一代请求
    engine.request();
    expect(geolocation.calls).toHaveLength(3);
    const secondFast = geolocation.calls[2]!;

    // 旧精定位结果到达：必须忽略
    firstPrecise.success(makePosition(22.3002, 114.1702, 8));
    expect(engine.getSnapshot().coords).toEqual({ lat: 22.3001, lng: 114.1701, accuracy: 120 });

    // 旧快速回调迟到同样忽略
    firstFast.success(makePosition(22.99, 114.99, 5));
    expect(engine.getSnapshot().coords).toEqual({ lat: 22.3001, lng: 114.1701, accuracy: 120 });

    // 新请求结果生效
    secondFast.success(makePosition(22.31, 114.18, 60));
    expect(engine.getSnapshot().coords).toEqual({ lat: 22.31, lng: 114.18, accuracy: 60 });
    expect(geolocation.calls).toHaveLength(4);
  });

  it('切换 Tab / 卸载取消后在途回调被丢弃，保留缓存坐标并恢复非刷新状态', () => {
    const { storage, geolocation } = setup();
    seedCache(storage, HOME, 1_700_000_000_000 - 60_000);
    const cachedEngine = new GeolocationEngine({
      geolocation: geolocation as unknown as Geolocation,
      storage,
      now: () => 1_700_000_000_000,
    });
    cachedEngine.request();
    expect(cachedEngine.getSnapshot().refreshing).toBe(true);
    cachedEngine.cancel();
    expect(cachedEngine.getSnapshot()).toMatchObject({
      status: 'granted',
      coords: HOME,
      refreshing: false,
    });
    geolocation.calls[0]!.success(makePosition(FAR.lat, FAR.lng, 10));
    expect(cachedEngine.getSnapshot().coords).toEqual(HOME);
    expect(geolocation.calls).toHaveLength(1);
  });

  it('无缓存时阶段 2 精度不如阶段 1：丢弃阶段 2，保留阶段 1 精坐标而不回退粗坐标', () => {
    const { engine, geolocation } = setup();
    engine.request();
    geolocation.calls[0]!.success(makePosition(22.3, 114.17, 40));
    expect(engine.getSnapshot().coords).toEqual({ lat: 22.3, lng: 114.17, accuracy: 40 });
    geolocation.calls[1]!.success(makePosition(22.31, 114.18, 500));
    expect(engine.getSnapshot().coords).toEqual({ lat: 22.3, lng: 114.17, accuracy: 40 });
    expect(engine.getSnapshot().refreshing).toBe(false);
  });
});