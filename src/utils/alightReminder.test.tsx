import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AlightInlineNotice,
  AlightStatusBar,
  AlightStatusBarView,
  AlightStopButton,
} from '../components/AlightReminderControls';
import { translate } from '../i18n';
import { useAlightReminderStore } from '../stores/alightReminderStore';
import type {
  LocalizedText,
  NormalizedRoute,
  NormalizedStop,
} from '../types/transit';
import {
  buildNativeAlightStartOptions,
  hasValidStopCoordinates,
  isAlightEnabledNoticeStillActive,
  shouldOfferAlightReminder,
} from './alightReminder';
import {
  cancelNativeAlightReminder,
  enableNativeAlightReminder,
  getMissingNativeAlightPermissions,
  getNativeActiveAlightReminder,
  getNativePermissionStatus,
  isNativeAlightReminderAvailable,
  openNativePermissionSettings,
  startNativeAlightReminder,
  type NativeActiveAlightReminder,
  type NativeAlightStartOptions,
  type NativePermissionStatus,
} from './nativeAlarm';

const text = (zhHant: string, en = zhHant): LocalizedText => ({
  zhHant,
  zhHans: zhHant,
  en,
});

const kmbRoute: NormalizedRoute = {
  id: 'KMB:1A:O',
  operator: 'KMB',
  mode: 'bus',
  routeNumber: '1A',
  bound: 'O',
  origin: text('良景', 'Leung King'),
  dest: text('尖沙咀碼頭', 'Star Ferry'),
  stopIds: ['KMB:S0', 'KMB:S1', 'KMB:S2'],
  dataClass: 'B_STATIC',
};

const stops: NormalizedStop[] = [
  {
    id: 'KMB:S0',
    operator: 'KMB',
    mode: 'bus',
    rawStopId: 'S0',
    name: text('首站', 'First Stop'),
    lat: 22.3,
    lng: 114.17,
  },
  {
    id: 'KMB:S1',
    operator: 'KMB',
    mode: 'bus',
    rawStopId: 'S1',
    name: text('下一站', 'Next Stop'),
    lat: 22.31,
    lng: 114.18,
  },
  {
    id: 'KMB:S2',
    operator: 'KMB',
    mode: 'bus',
    rawStopId: 'S2',
    name: text('終點站', 'Terminus'),
    lat: 22.32,
    lng: 114.19,
  },
];

const startOptions: NativeAlightStartOptions = {
  operator: 'KMB',
  routeId: 'KMB:1A:O',
  routeNumber: '1A',
  destLabel: '尖沙咀碼頭',
  stopId: 'KMB:S1',
  stopName: '下一站',
  targetLat: 22.31,
  targetLng: 114.18,
  prevStopId: 'KMB:S0',
  prevStopName: '首站',
  prevLat: 22.3,
  prevLng: 114.17,
};

function installNativeAlightPlugin() {
  const getPermissionStatus = vi.fn(
    async (): Promise<NativePermissionStatus> => ({
      notifications: true,
      fullScreenIntent: true,
      batteryOptimizationIgnored: true,
      locationFine: true,
      locationBackground: true,
    }),
  );
  const startAlightReminder = vi.fn(
    async (): Promise<{ started: boolean; status?: string }> => ({
      started: true,
      status: 'monitoring',
    }),
  );
  const cancelAlightReminder = vi.fn(async (): Promise<{ cancelled: boolean }> => ({
    cancelled: true,
  }));
  const getActiveAlightReminder = vi.fn(
    async (): Promise<NativeActiveAlightReminder | null> => null,
  );
  const plugin = {
    startReminder: vi.fn(),
    cancelReminder: vi.fn(),
    getActiveReminder: vi.fn(),
    getPermissionStatus,
    openPermissionSettings: vi.fn(async () => ({ opened: true })),
    startAlightReminder,
    cancelAlightReminder,
    getActiveAlightReminder,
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
  vi.restoreAllMocks();
  useAlightReminderStore.setState({ active: null, loaded: false, busy: false });
});

describe('下车提醒运营商与环境可见性', () => {
  it('Web / 非原生环境隐藏；仅 Native + 巴士或小巴 + 有效坐标才显示', () => {
    expect(isNativeAlightReminderAvailable()).toBe(false);
    expect(shouldOfferAlightReminder('KMB', true)).toBe(false);
    expect(shouldOfferAlightReminder('GMB', true, false)).toBe(false);

    installNativeAlightPlugin();
    expect(isNativeAlightReminderAvailable()).toBe(true);
    expect(shouldOfferAlightReminder('KMB', true)).toBe(true);
    expect(shouldOfferAlightReminder('LWB', true)).toBe(true);
    expect(shouldOfferAlightReminder('CTB', true)).toBe(true);
    expect(shouldOfferAlightReminder('NLB', true)).toBe(true);
    expect(shouldOfferAlightReminder('MTR_BUS', true)).toBe(true);
    expect(shouldOfferAlightReminder('GMB', true)).toBe(true);

    expect(shouldOfferAlightReminder('MTR', true)).toBe(false);
    expect(shouldOfferAlightReminder('LRT', true)).toBe(false);
    expect(shouldOfferAlightReminder('KMB', false)).toBe(false);
    expect(hasValidStopCoordinates({ lat: 0, lng: 0 })).toBe(false);
    expect(hasValidStopCoordinates({ lat: Number.NaN, lng: 114.17 })).toBe(false);
    expect(hasValidStopCoordinates({ lat: 22.31, lng: 114.18 })).toBe(true);
  });

  it('Web 环境下调用下车桥接安全降级为 unavailable', async () => {
    vi.stubGlobal('window', {});
    await expect(startNativeAlightReminder(startOptions)).rejects.toMatchObject({
      code: 'unavailable',
    });
    await expect(cancelNativeAlightReminder()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(getNativeActiveAlightReminder()).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('下车提醒前一站坐标与 payload', () => {
  it('自动带入 stops[index - 1] 的前一站坐标；首站不传 prevStop；MTR 返回 null', () => {
    const secondStop = buildNativeAlightStartOptions(kmbRoute, stops[1]!, stops[0], 'zh-HK');
    expect(secondStop).toMatchObject({
      operator: 'KMB',
      routeId: 'KMB:1A:O',
      routeNumber: '1A',
      destLabel: '尖沙咀碼頭',
      stopId: 'KMB:S1',
      stopName: '下一站',
      targetLat: 22.31,
      targetLng: 114.18,
      prevStopId: 'KMB:S0',
      prevStopName: '首站',
      prevLat: 22.3,
      prevLng: 114.17,
    });

    const firstStop = buildNativeAlightStartOptions(kmbRoute, stops[0]!, undefined, 'en');
    expect(firstStop).toMatchObject({ stopName: 'First Stop', destLabel: 'Star Ferry' });
    expect(firstStop?.prevLat).toBeUndefined();
    expect(firstStop?.prevStopId).toBeUndefined();

    expect(
      buildNativeAlightStartOptions(
        { ...kmbRoute, operator: 'MTR', mode: 'mtr' },
        stops[1]!,
        stops[0],
        'zh-HK',
      ),
    ).toBeNull();
    expect(
      buildNativeAlightStartOptions(
        kmbRoute,
        { ...stops[1]!, lat: Number.NaN },
        stops[0],
        'zh-HK',
      ),
    ).toBeNull();
    // 前一站存在但缺少有效坐标：不能静默退回目标站动态半径（会变成到站才提醒）
    expect(
      buildNativeAlightStartOptions(
        kmbRoute,
        stops[1]!,
        { ...stops[0]!, lat: 0, lng: 0 },
        'zh-HK',
      ),
    ).toBeNull();
  });

  it('开启时校验通知/全屏/精准定位/后台定位/电池权限并传完整 payload', async () => {
    const plugin = installNativeAlightPlugin();
    await expect(enableNativeAlightReminder(startOptions)).resolves.toEqual({
      status: 'started',
      monitorStatus: 'monitoring',
    });
    expect(plugin.startAlightReminder).toHaveBeenCalledWith(startOptions);

    plugin.getPermissionStatus.mockResolvedValue({
      notifications: false,
      fullScreenIntent: true,
      batteryOptimizationIgnored: true,
      locationFine: false,
      locationBackground: false,
    });
    await expect(enableNativeAlightReminder(startOptions)).resolves.toEqual({
      status: 'permissions_missing',
      missing: ['notifications', 'locationFine', 'locationBackground'],
    });
    expect(plugin.startAlightReminder).toHaveBeenCalledTimes(1);

    expect(
      getMissingNativeAlightPermissions({
        notifications: true,
        fullScreenIntent: true,
        batteryOptimizationIgnored: true,
        locationFine: false,
        locationBackground: true,
      }),
    ).toEqual(['locationFine']);

    for (const target of ['locationFine', 'locationBackground'] as const) {
      await openNativePermissionSettings(target);
    }
    expect(plugin.openPermissionSettings).toHaveBeenNthCalledWith(1, {
      target: 'locationFine',
    });
    expect(plugin.openPermissionSettings).toHaveBeenNthCalledWith(2, {
      target: 'locationBackground',
    });
  });
});

describe('下车提醒 active 恢复与取消', () => {
  it('App 重开可恢复原生 active 状态，取消后清空并调用 cancelAlightReminder', async () => {
    const plugin = installNativeAlightPlugin();
    const activeReminder: NativeActiveAlightReminder = {
      ...startOptions,
      status: 'signal_weak',
      startedAtMs: 123456,
    };
    plugin.getActiveAlightReminder.mockResolvedValue(activeReminder);

    await useAlightReminderStore.getState().refresh();
    expect(useAlightReminderStore.getState().active).toMatchObject({
      operator: 'KMB',
      routeId: 'KMB:1A:O',
      stopId: 'KMB:S1',
      stopName: '下一站',
      targetLat: 22.31,
      targetLng: 114.18,
      prevStopId: 'KMB:S0',
      prevLat: 22.3,
      prevLng: 114.17,
      status: 'signal_weak',
      startedAtMs: 123456,
    });
    expect(plugin.getActiveAlightReminder).toHaveBeenCalledTimes(1);

    await useAlightReminderStore.getState().cancel();
    expect(plugin.cancelAlightReminder).toHaveBeenCalledTimes(1);
    expect(useAlightReminderStore.getState().active).toBeNull();
  });

  it('权限状态规范化 locationFine / locationBackground；无 active 时返回 null', async () => {
    const plugin = installNativeAlightPlugin();
    plugin.getPermissionStatus.mockResolvedValue({
      notifications: true,
      fullScreenIntent: true,
      batteryOptimizationIgnored: false,
      locationFine: true,
      locationBackground: false,
    });
    await expect(getNativePermissionStatus()).resolves.toEqual({
      notifications: true,
      fullScreenIntent: true,
      batteryOptimizationIgnored: false,
      locationFine: true,
      locationBackground: false,
    });
    await expect(getNativeActiveAlightReminder()).resolves.toBeNull();
  });
});

describe('下车提醒 UI 与三语文案', () => {
  it('Web 无 active 状态条不占空间；Native active 显示目标站、信号弱与取消', () => {
    vi.stubGlobal('window', {});
    expect(renderToStaticMarkup(<AlightStatusBar locale="zh-HK" />)).toBe('');
    expect(
      renderToStaticMarkup(
        <AlightStatusBarView active={null} locale="zh-HK" busy={false} onCancel={() => undefined} />,
      ),
    ).toBe('');

    const active: NativeActiveAlightReminder = {
      ...startOptions,
      status: 'signal_weak',
      startedAtMs: 1,
    };
    const html = renderToStaticMarkup(
      <AlightStatusBarView
        active={active}
        locale="zh-HK"
        busy={false}
        onCancel={() => undefined}
      />,
    );
    expect(html).toContain('data-alight-status-bar="true"');
    // BottomSheet 遮罩为 fixed inset-0 z-50，状态条必须在其之上才能点击取消
    expect(html).toContain('z-[60]');
    expect(html).toContain('下車提醒 · 下一站');
    expect(html).toContain('訊號較弱');
    expect(html).toContain('取消');
  });

  it('裸线框 44×44 按钮：首站 disabled 提示，active 显示取消语义', () => {
    const normal = renderToStaticMarkup(
      <AlightStopButton
        active={false}
        disabled={false}
        busy={false}
        locale="zh-CN"
        onClick={() => undefined}
      />,
    );
    expect(normal).toContain('data-alight-stop-button="true"');
    expect(normal).toContain('aria-label="下车提醒"');
    expect(normal).toContain('h-11 w-11');
    expect(normal).toContain('bg-transparent');

    const first = renderToStaticMarkup(
      <AlightStopButton
        active={false}
        disabled
        busy={false}
        locale="zh-CN"
        onClick={() => undefined}
      />,
    );
    expect(first).toContain('disabled=""');
    expect(first).toContain('首站没有前一站，无法提前 1 站提醒');

    const prevMissing = renderToStaticMarkup(
      <AlightStopButton
        active={false}
        disabled
        disabledHintKey="alight.prevStopMissingHint"
        busy={false}
        locale="zh-HK"
        onClick={() => undefined}
      />,
    );
    expect(prevMissing).toContain('disabled=""');
    expect(prevMissing).toContain('前一站缺少座標，無法提前 1 站提醒');

    const active = renderToStaticMarkup(
      <AlightStopButton
        active
        disabled={false}
        busy={false}
        locale="zh-HK"
        onClick={() => undefined}
      />,
    );
    expect(active).toContain('aria-pressed="true"');
    expect(active).toContain('aria-label="取消下車提醒"');
  });

  it('权限缺失内联引导包含定位与后台定位，并可跳转对应系统设置', () => {
    const html = renderToStaticMarkup(
      <AlightInlineNotice
        noticeKey={null}
        permissionIssues={[
          'notifications',
          'fullScreenIntent',
          'locationFine',
          'locationBackground',
          'batteryOptimization',
        ]}
        locale="zh-CN"
        onOpenPermission={() => undefined}
      />,
    );
    expect(html).toContain('sticky top-0');
    // 吸顶后必须使用不透明底色，避免滚动内容透过提示框重叠显示
    expect(html).toContain('bg-[var(--color-bg)]');
    expect(html).not.toContain('bg-[var(--color-fill)]');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('通知权限未开启');
    expect(html).toContain('全屏通知权限未开启');
    expect(html).toContain('data-alight-fullscreen-oem-hint="true"');
    expect(html).toContain('允许「锁屏显示」');
    expect(html).toContain('定位服务或定位权限未开启');
    expect(html).toContain('后台定位权限未开启');
    expect(html).toContain('打开定位设置');
    expect(html).toContain('允许后台定位');
    expect(html).toContain('忽略电池优化');
    expect(html).not.toContain('alert(');
  });

  it('全局取消或提醒结束后清除本地已开启提示，不误清权限/取消提示', () => {
    const enabled = { stopId: 'KMB:S1', noticeKey: 'alight.enabledNotice' };
    const active = { routeId: 'KMB:1A:O', stopId: 'KMB:S1' };
    expect(isAlightEnabledNoticeStillActive(enabled, active, 'KMB:1A:O')).toBe(true);
    // 全局状态条取消 / 提醒已结束：active 为 null，本地成功提示应被清除
    expect(isAlightEnabledNoticeStillActive(enabled, null, 'KMB:1A:O')).toBe(false);
    // 同一路线但 active 指向其他站，或切换了路线，也应清除
    expect(
      isAlightEnabledNoticeStillActive(enabled, { routeId: 'KMB:1A:O', stopId: 'KMB:S2' }, 'KMB:1A:O'),
    ).toBe(false);
    expect(isAlightEnabledNoticeStillActive(enabled, active, 'KMB:1A:I')).toBe(false);
    // 权限引导与取消提示不属于「已开启」提示，不应被该规则误清
    expect(
      isAlightEnabledNoticeStillActive(
        { stopId: 'KMB:S1', noticeKey: null },
        null,
        'KMB:1A:O',
      ),
    ).toBe(true);
    expect(
      isAlightEnabledNoticeStillActive(
        { stopId: 'KMB:S1', noticeKey: 'alight.cancelledNotice' },
        null,
        'KMB:1A:O',
      ),
    ).toBe(true);
  });

  it('三语下车提醒与定位权限文案正确', () => {
    expect(translate('zh-HK', 'alight.enableLabel')).toBe('下車提醒');
    expect(translate('zh-HK', 'alight.activeLabel', { stop: '旺角' })).toBe('下車提醒 · 旺角');
    expect(translate('zh-CN', 'alight.enableLabel')).toBe('下车提醒');
    expect(translate('zh-CN', 'alight.signalWeak')).toBe('信号较弱');
    expect(translate('en', 'alight.activeLabel', { stop: 'Mong Kok' })).toBe(
      'Alight alert · Mong Kok',
    );
    expect(translate('en', 'reminders.nativeOpenLocationBackground')).toBe(
      'Allow background location',
    );
    expect(translate('zh-HK', 'reminders.nativeFullScreenOemHint')).toContain('鎖屏顯示');
    expect(translate('en', 'reminders.nativeFullScreenOemHint')).toContain('Show on lock screen');
  });
});