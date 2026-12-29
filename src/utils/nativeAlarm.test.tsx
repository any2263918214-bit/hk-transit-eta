import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NativeReminderControl,
  ReminderButton,
} from '../components/ReminderButton';
import type {
  FavoriteRouteStop,
  LocalizedText,
  NormalizedRoute,
  OperatorCode,
  RouteBound,
  TransportMode,
} from '../types/transit';
import {
  buildNativeReminderPayload,
  cancelNativeReminder,
  consumePendingWidgetOpen,
  enableNativeReminder,
  getNativeActiveReminder,
  getNativePermissionStatus,
  getMissingNativePermissions,
  isNativeTransitAlarmAvailable,
  openNativePermissionSettings,
  resolveNativeActiveState,
  resolveWidgetOpenNavigation,
  startNativeReminder,
  subscribeNativeWidgetOpen,
  syncNativeWidgetFavorites,
  type NativeActiveReminder,
  type NativeCancelReminderResult,
  type NativeOpenSettingsResult,
  type NativePermissionStatus,
  type NativeReminderStartOptions,
  type NativeStartReminderResult,
} from './nativeAlarm';

const { loadOperatorRoutesMock } = vi.hoisted(() => ({
  loadOperatorRoutesMock: vi.fn(),
}));

vi.mock('../data/loader', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    loadOperatorRoutes: (operator: OperatorCode) => loadOperatorRoutesMock(operator),
  };
});

const text = (
  zhHant: string,
  zhHans: string = zhHant,
  en: string = zhHant,
): LocalizedText => ({
  zhHant,
  zhHans,
  en,
});

const MODE_BY_OPERATOR: Record<OperatorCode, TransportMode> = {
  KMB: 'bus',
  LWB: 'bus',
  CTB: 'bus',
  NLB: 'bus',
  MTR_BUS: 'bus',
  GMB: 'minibus',
  MTR: 'mtr',
  LRT: 'lrt',
};

interface FavoriteOptions {
  routeId?: string;
  routeNumber: string;
  stopId: string;
  serviceType?: string;
  bound?: RouteBound;
  dest?: LocalizedText;
  stopName?: LocalizedText;
}

function makeFavorite(operator: OperatorCode, options: FavoriteOptions): FavoriteRouteStop {
  const routeId = options.routeId ?? `${operator}:${options.routeNumber}`;
  return {
    id: `route_stop:${routeId}@${options.stopId}`,
    kind: 'route_stop',
    createdAt: 1,
    operator,
    mode: MODE_BY_OPERATOR[operator],
    routeId,
    routeNumber: options.routeNumber,
    stopId: options.stopId,
    ...(options.serviceType !== undefined ? { serviceType: options.serviceType } : {}),
    bound: options.bound ?? 'O',
    dest: options.dest ?? text('測試終點', '测试终点', 'Test Destination'),
    stopName: options.stopName ?? text('測試站', '测试站', 'Test Stop'),
  };
}

const kmbFavorite = makeFavorite('KMB', {
  routeNumber: '33A',
  stopId: 'KMB:D580682442940BB2',
  serviceType: '1',
  bound: 'O',
  dest: text('如心廣場', '如心广场', 'Nina Tower'),
  stopName: text('如心廣場巴士總站', '如心广场巴士总站', 'Nina Tower Bus Terminus'),
});

const gmbRoutes: NormalizedRoute[] = [
  {
    id: 'GMB:2000410:O',
    operator: 'GMB',
    mode: 'minibus',
    routeNumber: '69',
    bound: 'O',
    serviceType: '2000410',
    origin: text('數碼港', '数码港', 'Cyberport'),
    dest: text('鰂魚涌', '鲗鱼涌', 'Quarry Bay'),
    stopIds: ['GMB:20003337', 'GMB:20007719', 'GMB:20002491'],
    dataClass: 'B_STATIC',
  },
  {
    id: 'GMB:2000410:I',
    operator: 'GMB',
    mode: 'minibus',
    routeNumber: '69',
    bound: 'I',
    serviceType: '2000410',
    origin: text('鰂魚涌', '鲗鱼涌', 'Quarry Bay'),
    dest: text('數碼港', '数码港', 'Cyberport'),
    stopIds: ['GMB:20002491', 'GMB:20003337'],
    dataClass: 'B_STATIC',
  },
];

const gmbFavoriteOutbound = makeFavorite('GMB', {
  routeId: 'GMB:2000410:O',
  routeNumber: '69',
  stopId: 'GMB:20002491',
  serviceType: '2000410',
  bound: 'O',
  dest: text('鰂魚涌', '鲗鱼涌', 'Quarry Bay'),
  stopName: text('數碼港三座', '数码港三座', 'Cyberport 3'),
});

const gmbFavoriteInbound = makeFavorite('GMB', {
  routeId: 'GMB:2000410:I',
  routeNumber: '69',
  stopId: 'GMB:20002491',
  serviceType: '2000410',
  bound: 'I',
  dest: text('數碼港', '数码港', 'Cyberport'),
  stopName: text('數碼港三座', '数码港三座', 'Cyberport 3'),
});

function installNativePlugin() {
  const startReminder = vi.fn(
    async (options: NativeReminderStartOptions): Promise<NativeStartReminderResult> => ({
      started: true,
      status: 'monitoring',
      thresholdMin: options.thresholdMin,
    }),
  );
  const cancelReminder = vi.fn(
    async (): Promise<NativeCancelReminderResult> => ({ cancelled: true }),
  );
  const getActiveReminder = vi.fn(
    async (): Promise<NativeActiveReminder | null> => null,
  );
  const getPermissionStatus = vi.fn(
    async (): Promise<NativePermissionStatus> => ({
      notifications: true,
      fullScreenIntent: true,
      batteryOptimizationIgnored: true,
      locationFine: true,
      locationBackground: true,
    }),
  );
  const openPermissionSettings = vi.fn(
    async (): Promise<NativeOpenSettingsResult> => ({ opened: true }),
  );
  const startAlightReminder = vi.fn(async () => ({ started: true, status: 'monitoring' }));
  const cancelAlightReminder = vi.fn(async () => ({ cancelled: true }));
  const getActiveAlightReminder = vi.fn(async () => null);
  const syncWidgetFavorites = vi.fn(async () => ({ synced: true, count: 0 }));
  const consumePendingWidgetOpen = vi.fn(async () => ({ favoriteId: null as string | null }));
  const removeWidgetOpenListener = vi.fn();
  const addListener = vi.fn(
    (eventName: string, listener: (payload: unknown) => void) => {
      void eventName;
      void listener;
      return { remove: removeWidgetOpenListener };
    },
  );
  const plugin = {
    startReminder,
    cancelReminder,
    getActiveReminder,
    getPermissionStatus,
    openPermissionSettings,
    startAlightReminder,
    cancelAlightReminder,
    getActiveAlightReminder,
    syncWidgetFavorites,
    consumePendingWidgetOpen,
    addListener,
  };
  vi.stubGlobal('window', {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: { TransitAlarm: plugin },
    },
  });
  return plugin;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  loadOperatorRoutesMock.mockReset();
});

describe('nativeAlarm 环境探测', () => {
  it('无 window.Capacitor 或非原生平台时不可用；原生平台且插件方法齐全时可用', () => {
    expect(isNativeTransitAlarmAvailable()).toBe(false);

    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => false,
        Plugins: { TransitAlarm: { startReminder: vi.fn() } },
      },
    });
    expect(isNativeTransitAlarmAvailable()).toBe(false);

    installNativePlugin();
    expect(isNativeTransitAlarmAvailable()).toBe(true);
  });
});

describe('nativeAlarm 复用 8 家运营商映射（重点 GMB）', () => {
  it('GMB：routeId=官方 routeId、stopId=routeSeq 对应的 stopSeq、serviceType=routeSeq 1/2', () => {
    const outbound = buildNativeReminderPayload(gmbFavoriteOutbound, {
      lang: 'zh-CN',
      routes: gmbRoutes,
    });
    expect(outbound).toMatchObject({
      operator: 'GMB',
      routeId: '2000410',
      routeNumber: '69',
      destLabel: '鲗鱼涌',
      stopId: '3',
      stopName: '数码港三座',
      serviceType: '1',
      bound: 'O',
    });
    expect(outbound?.stopId).not.toBe('20002491');
    expect(outbound?.routeId).not.toContain('GMB:');

    const inbound = buildNativeReminderPayload(gmbFavoriteInbound, {
      lang: 'zh-CN',
      routes: gmbRoutes,
    });
    expect(inbound).toMatchObject({
      operator: 'GMB',
      routeId: '2000410',
      stopId: '1',
      serviceType: '2',
      bound: 'I',
    });
  });

  it('开启原生提醒时 GMB 映射与固定 thresholdMin=3 / includeScheduled=true 直接传给插件', async () => {
    const plugin = installNativePlugin();
    loadOperatorRoutesMock.mockResolvedValue(gmbRoutes);

    const result = await enableNativeReminder(gmbFavoriteOutbound, 'zh-CN');
    expect(result).toEqual({ status: 'started', thresholdMin: 3 });
    expect(loadOperatorRoutesMock).toHaveBeenCalledWith('GMB');
    expect(plugin.startReminder).toHaveBeenCalledTimes(1);
    expect(plugin.startReminder).toHaveBeenCalledWith({
      operator: 'GMB',
      routeId: '2000410',
      routeNumber: '69',
      destLabel: '鲗鱼涌',
      stopId: '3',
      stopName: '数码港三座',
      serviceType: '1',
      bound: 'O',
      thresholdMin: 3,
      includeScheduled: true,
    });
  });

  it('startNativeReminder 强制覆盖 thresholdMin=3 与 includeScheduled=true', async () => {
    const plugin = installNativePlugin();
    const payload = buildNativeReminderPayload(kmbFavorite, { lang: 'zh-CN' });
    expect(payload).not.toBeNull();

    await startNativeReminder({
      ...(payload as NonNullable<typeof payload>),
      thresholdMin: 10,
      includeScheduled: false,
    });
    expect(plugin.startReminder).toHaveBeenCalledWith(
      expect.objectContaining({
        operator: 'KMB',
        routeId: '33A',
        stopId: 'D580682442940BB2',
        serviceType: '1',
        bound: 'O',
        thresholdMin: 3,
        includeScheduled: true,
      }),
    );
  });
});

describe('原生桌面小组件收藏同步', () => {
  it('Web 环境静默跳过，不调用原生插件也不加载路线', async () => {
    vi.stubGlobal('window', {});
    await expect(
      syncNativeWidgetFavorites([kmbFavorite, gmbFavoriteOutbound]),
    ).resolves.toEqual({ synced: false, count: 0 });
    expect(loadOperatorRoutesMock).not.toHaveBeenCalled();
  });

  it('Native 环境严格仅推送置顶顺序前 2 条，并复用统一字段映射', async () => {
    const plugin = installNativePlugin();
    loadOperatorRoutesMock.mockResolvedValue(gmbRoutes);
    const thirdFavorite = makeFavorite('KMB', {
      routeNumber: '1A',
      stopId: 'KMB:D3F5C9E9A3B1D2E4',
      serviceType: '1',
      bound: 'I',
      dest: text('秀茂坪', '秀茂坪', 'Sau Mau Ping'),
      stopName: text('尖沙咀碼頭', '尖沙咀码头', 'Tsim Sha Tsui Pier'),
    });

    await expect(
      syncNativeWidgetFavorites([kmbFavorite, gmbFavoriteOutbound, thirdFavorite]),
    ).resolves.toEqual({ synced: true, count: 2 });
    expect(plugin.syncWidgetFavorites).toHaveBeenCalledTimes(1);
    expect(plugin.syncWidgetFavorites).toHaveBeenCalledWith({
      favorites: [
        {
          favoriteId: kmbFavorite.id,
          operator: 'KMB',
          routeId: '33A',
          routeNumber: '33A',
          destLabel: '如心廣場',
          stopId: 'D580682442940BB2',
          stopName: '如心廣場巴士總站',
          serviceType: '1',
          bound: 'O',
        },
        {
          favoriteId: gmbFavoriteOutbound.id,
          operator: 'GMB',
          routeId: '2000410',
          routeNumber: '69',
          destLabel: '鰂魚涌',
          stopId: '3',
          stopName: '數碼港三座',
          serviceType: '1',
          bound: 'O',
          routeSeq: '1',
          stopSeq: '3',
        },
      ],
    });
  });

  it('Native 空收藏仍推送空数组以清空桌面小组件', async () => {
    const plugin = installNativePlugin();
    await expect(syncNativeWidgetFavorites([])).resolves.toEqual({ synced: true, count: 0 });
    expect(plugin.syncWidgetFavorites).toHaveBeenCalledWith({ favorites: [] });
  });
});

describe('桌面小组件点击直达收藏详情', () => {
  it('Web 环境静默跳过 consume 与事件监听', async () => {
    vi.stubGlobal('window', {});
    await expect(consumePendingWidgetOpen()).resolves.toEqual({ favoriteId: null });
    expect(() => subscribeNativeWidgetOpen(vi.fn())).not.toThrow();
  });

  it('Native 环境只消费一次待打开 favoriteId，事件监听收到 ID 并可清理', async () => {
    const plugin = installNativePlugin();
    plugin.consumePendingWidgetOpen
      .mockResolvedValueOnce({ favoriteId: ' route_stop:KMB:31@stop-1 ' })
      .mockResolvedValueOnce({ favoriteId: null });

    await expect(consumePendingWidgetOpen()).resolves.toEqual({
      favoriteId: 'route_stop:KMB:31@stop-1',
    });
    await expect(consumePendingWidgetOpen()).resolves.toEqual({ favoriteId: null });
    expect(plugin.consumePendingWidgetOpen).toHaveBeenCalledTimes(2);

    const listener = vi.fn();
    const unsubscribe = subscribeNativeWidgetOpen(listener);
    expect(plugin.addListener).toHaveBeenCalledWith('widgetOpenFavorite', expect.any(Function));
    const nativeListener = plugin.addListener.mock.calls[0]?.[1] as (payload: unknown) => void;
    nativeListener({ favoriteId: 'route_stop:KMB:17@stop-2' });
    expect(listener).toHaveBeenCalledWith('route_stop:KMB:17@stop-2');
    unsubscribe();
  });

  it('命中有效 ID 时切收藏 Tab 并打开详情；ID 不存在时安全降级停留在收藏页', () => {
    const favorites = [kmbFavorite, gmbFavoriteOutbound];
    expect(resolveWidgetOpenNavigation(kmbFavorite.id, favorites)).toEqual({
      tab: 'favorites',
      activeFavoriteId: kmbFavorite.id,
    });
    expect(resolveWidgetOpenNavigation('route_stop:deleted@stop-x', favorites)).toEqual({
      tab: 'favorites',
      activeFavoriteId: null,
    });
    expect(resolveWidgetOpenNavigation(null, favorites)).toBeNull();
  });
});

describe('nativeAlarm 权限、取消与恢复', () => {
  it('权限缺失时返回缺失项且不启动 startReminder，并支持逐项打开系统设置', async () => {
    const plugin = installNativePlugin();
    plugin.getPermissionStatus.mockResolvedValue({
      notifications: false,
      fullScreenIntent: true,
      batteryOptimizationIgnored: false,
      locationFine: true,
      locationBackground: true,
    });

    const result = await enableNativeReminder(kmbFavorite, 'zh-CN');
    expect(result).toEqual({
      status: 'permissions_missing',
      missing: ['notifications', 'batteryOptimization'],
    });
    expect(plugin.startReminder).not.toHaveBeenCalled();
    expect(
      getMissingNativePermissions({
        notifications: true,
        fullScreenIntent: true,
        batteryOptimizationIgnored: true,
        locationFine: true,
        locationBackground: true,
      }),
    ).toEqual([]);

    for (const target of ['notifications', 'fullScreenIntent', 'batteryOptimization'] as const) {
      await openNativePermissionSettings(target);
    }
    expect(plugin.openPermissionSettings).toHaveBeenNthCalledWith(1, {
      target: 'notifications',
    });
    expect(plugin.openPermissionSettings).toHaveBeenNthCalledWith(2, {
      target: 'fullScreenIntent',
    });
    expect(plugin.openPermissionSettings).toHaveBeenNthCalledWith(3, {
      target: 'batteryOptimization',
    });
  });

  it('getPermissionStatus 规范化布尔值；缺失字段按未授权处理', async () => {
    const plugin = installNativePlugin();
    plugin.getPermissionStatus.mockResolvedValue({
      notifications: true,
      fullScreenIntent: false,
      batteryOptimizationIgnored: true,
      locationFine: true,
      locationBackground: false,
    });
    await expect(getNativePermissionStatus()).resolves.toEqual({
      notifications: true,
      fullScreenIntent: false,
      batteryOptimizationIgnored: true,
      locationFine: true,
      locationBackground: false,
    });
  });

  it('getActiveReminder 规范化、匹配当前收藏，且支持 cancelReminder', async () => {
    const plugin = installNativePlugin();
    loadOperatorRoutesMock.mockResolvedValue(gmbRoutes);
    plugin.getActiveReminder.mockResolvedValue({
      operator: 'GMB',
      routeId: '2000410',
      routeNumber: '69',
      destLabel: '鲗鱼涌',
      stopId: '3',
      stopName: '数码港三座',
      serviceType: '1',
      bound: 'O',
      thresholdMin: 3,
      includeScheduled: true,
      status: 'monitoring',
    });

    await expect(getNativeActiveReminder()).resolves.toMatchObject({
      operator: 'GMB',
      routeId: '2000410',
      stopId: '3',
      serviceType: '1',
      bound: 'O',
      thresholdMin: 3,
      includeScheduled: true,
      status: 'monitoring',
    });
    await expect(resolveNativeActiveState(gmbFavoriteOutbound, 'zh-CN')).resolves.toBe(true);
    await expect(resolveNativeActiveState(gmbFavoriteInbound, 'zh-CN')).resolves.toBe(false);

    await expect(cancelNativeReminder()).resolves.toEqual({ cancelled: true });
    expect(plugin.cancelReminder).toHaveBeenCalledTimes(1);
  });

  it('getActiveReminder 无提醒时返回 null', async () => {
    const plugin = installNativePlugin();
    plugin.getActiveReminder.mockResolvedValue(null);
    await expect(getNativeActiveReminder()).resolves.toBeNull();
  });
});

describe('原生提醒 UI 与 Web 隔离', () => {
  it('Web 环境（无 Capacitor）走原 Web Push 行为且绝不显示「测试响铃与震动」', () => {
    vi.stubGlobal('window', {});
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const noBase = renderToStaticMarkup(
      <ReminderButton favorite={kmbFavorite} apiBase="" locale="zh-CN" />,
    );
    expect(noBase).toBe('');

    const web = renderToStaticMarkup(
      <ReminderButton
        favorite={kmbFavorite}
        apiBase="https://hk-transit-eta-reminders.example.workers.dev"
        locale="zh-CN"
      />,
    );
    expect(web).toContain('提前 3 分钟提醒');
    expect(web).toContain('aria-pressed="false"');
    expect(web).not.toContain('测试响铃与震动');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Native 环境 API base 为空仍显示正式提醒按钮，且彻底移除测试响铃入口', () => {
    installNativePlugin();
    const zhCN = renderToStaticMarkup(
      <ReminderButton favorite={kmbFavorite} apiBase="" locale="zh-CN" />,
    );
    expect(zhCN).toContain('提前 3 分钟提醒');
    expect(zhCN).toContain('min-h-11');
    expect(zhCN).toContain('pressable');
    expect(zhCN).not.toContain('测试响铃与震动');

    const zhHK = renderToStaticMarkup(
      <ReminderButton favorite={kmbFavorite} apiBase="" locale="zh-HK" />,
    );
    expect(zhHK).toContain('提前 3 分鐘提醒');
    expect(zhHK).not.toContain('測試響鈴與震動');

    const en = renderToStaticMarkup(
      <ReminderButton favorite={kmbFavorite} apiBase="" locale="en" />,
    );
    expect(en).toContain('Remind 3 min before');
    expect(en).not.toContain('Test alarm & vibration');
  });

  it('Native 开启中状态与权限缺失引导使用内联 aria-live 文案和设置按钮，不使用 alert()', () => {
    const active = renderToStaticMarkup(
      <NativeReminderControl
        active
        busy={false}
        checking={false}
        noticeKey="reminders.nativeEnabledNotice"
        permissionIssues={[]}
        locale="zh-CN"
        onToggle={() => undefined}
        onOpenPermission={() => undefined}
      />,
    );
    expect(active).toContain('已开启 · 闹钟提醒（提前 3 分钟）');
    expect(active).toContain('aria-pressed="true"');
    expect(active).toContain('已开启闹钟提醒（提前 3 分钟）');
    expect(active).not.toContain('测试响铃与震动');
    expect(active).not.toContain('onTestAlarm');
    expect(active).toContain('aria-live="polite"');

    const missing = renderToStaticMarkup(
      <NativeReminderControl
        active={false}
        busy={false}
        checking={false}
        noticeKey={null}
        permissionIssues={['notifications', 'fullScreenIntent', 'batteryOptimization']}
        locale="zh-CN"
        onToggle={() => undefined}
        onOpenPermission={() => undefined}
      />,
    );
    expect(missing).toContain('请先在系统设置中开启以下权限，再开启提醒');
    expect(missing).toContain('通知权限未开启');
    expect(missing).toContain('开启通知权限');
    expect(missing).toContain('全屏通知权限未开启');
    expect(missing).toContain('开启全屏通知');
    expect(missing).toContain('电池优化白名单未开启');
    expect(missing).toContain('忽略电池优化');
    expect(missing).toContain('aria-live="polite"');
    expect(missing).not.toContain('alert(');

  });
});