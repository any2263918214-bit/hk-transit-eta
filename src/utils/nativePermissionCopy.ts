import type { TranslationKey } from '../i18n';
import type { NativePermissionTarget } from './nativeAlarm';

/** 原生提醒权限项的统一系统设置引导文案 */
export const NATIVE_PERMISSION_COPY: Record<
  NativePermissionTarget,
  { labelKey: TranslationKey; actionKey: TranslationKey }
> = {
  notifications: {
    labelKey: 'reminders.nativePermissionNotifications',
    actionKey: 'reminders.nativeOpenNotifications',
  },
  fullScreenIntent: {
    labelKey: 'reminders.nativePermissionFullScreen',
    actionKey: 'reminders.nativeOpenFullScreen',
  },
  locationFine: {
    labelKey: 'reminders.nativePermissionLocationFine',
    actionKey: 'reminders.nativeOpenLocationFine',
  },
  locationBackground: {
    labelKey: 'reminders.nativePermissionLocationBackground',
    actionKey: 'reminders.nativeOpenLocationBackground',
  },
  batteryOptimization: {
    labelKey: 'reminders.nativePermissionBattery',
    actionKey: 'reminders.nativeOpenBattery',
  },
};