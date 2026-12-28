import { useEffect, useState, type SVGProps } from 'react';
import { translate, type TranslationKey } from '../i18n';
import type { FavoriteRouteStop, Locale } from '../types/transit';
import {
  cancelNativeReminder,
  enableNativeReminder,
  isNativeTransitAlarmAvailable,
  openNativePermissionSettings,
  resolveNativeActiveState,
  triggerNativeTestAlarm,
  type NativePermissionTarget,
} from '../utils/nativeAlarm';
import {
  PushReminderError,
  cancelReminder,
  createReminder,
  detectPushSupport,
  ensurePushSubscription,
  getReminderErrorCode,
  listActiveReminders,
  normalizeReminderApiBase,
  reminderMatchesFields,
  resolveReminderFields,
  resolveReminderPayload,
} from '../utils/pushReminders';

export type ReminderNoticeKey =
  | 'reminders.iosHint'
  | 'reminders.enabledNotice'
  | 'reminders.cancelledNotice'
  | 'reminders.errorPermission'
  | 'reminders.errorLimit'
  | 'reminders.errorNetwork'
  | 'reminders.errorUnsupported'
  | 'reminders.errorCancel'
  | 'reminders.errorGeneric'
  | 'reminders.nativeEnabledNotice'
  | 'reminders.nativeTestStarted'
  | 'reminders.errorNativeTest'
  | 'reminders.errorSettings';

function BellIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={18}
      height={18}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21a2 2 0 0 0 4 0" />
    </svg>
  );
}

export interface ReminderControlProps {
  active: boolean;
  busy: boolean;
  checking: boolean;
  noticeKey: ReminderNoticeKey | null;
  locale: Locale;
  onToggle: () => void;
}

/** 纯展示层：便于静态断言各状态文案、aria 语义与 44px 触控高度 */
export function ReminderControl({
  active,
  busy,
  checking,
  noticeKey,
  locale,
  onToggle,
}: ReminderControlProps) {
  const label = translate(locale, active ? 'reminders.activeLabel' : 'reminders.enableLabel');
  const isError = noticeKey?.startsWith('reminders.error') ?? false;
  const disabled = busy || checking;
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={active}
        aria-busy={disabled}
        disabled={disabled}
        className={`pressable inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border px-4 text-[14px] font-semibold ${
          active
            ? 'border-[var(--color-tint)] bg-[var(--color-accent-soft)] text-[var(--color-tint-strong)]'
            : 'border-[var(--color-separator)] bg-[var(--color-surface)] text-[var(--color-text)]'
        } disabled:opacity-60`}
      >
        <BellIcon className="h-[18px] w-[18px] shrink-0" />
        <span className="truncate">{label}</span>
      </button>
      <p
        role="status"
        aria-live="polite"
        className={
          noticeKey
            ? `px-1 text-center text-[12.5px] leading-snug ${
                isError ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-muted)]'
              }`
            : 'sr-only'
        }
      >
        {noticeKey ? translate(locale, noticeKey) : ''}
      </p>
    </div>
  );
}

export interface NativeReminderControlProps {
  active: boolean;
  busy: boolean;
  checking: boolean;
  noticeKey: ReminderNoticeKey | null;
  permissionIssues: readonly NativePermissionTarget[];
  locale: Locale;
  onToggle: () => void;
  onOpenPermission: (target: NativePermissionTarget) => void;
  onTestAlarm: () => void;
}

const NATIVE_PERMISSION_COPY: Record<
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
  batteryOptimization: {
    labelKey: 'reminders.nativePermissionBattery',
    actionKey: 'reminders.nativeOpenBattery',
  },
};

/** APK 原生闹钟模式的纯展示层：与 Web 端 ReminderControl 分离，确保网页端渲染零变化 */
export function NativeReminderControl({
  active,
  busy,
  checking,
  noticeKey,
  permissionIssues,
  locale,
  onToggle,
  onOpenPermission,
  onTestAlarm,
}: NativeReminderControlProps) {
  const label = translate(
    locale,
    active ? 'reminders.nativeActiveLabel' : 'reminders.enableLabel',
  );
  const isError = noticeKey?.startsWith('reminders.error') ?? false;
  const disabled = busy || checking;
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={active}
        aria-busy={disabled}
        disabled={disabled}
        className={`pressable inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border px-4 text-[14px] font-semibold ${
          active
            ? 'border-[var(--color-tint)] bg-[var(--color-accent-soft)] text-[var(--color-tint-strong)]'
            : 'border-[var(--color-separator)] bg-[var(--color-surface)] text-[var(--color-text)]'
        } disabled:opacity-60`}
      >
        <BellIcon className="h-[18px] w-[18px] shrink-0" />
        <span className="truncate">{label}</span>
      </button>
      <p
        role="status"
        aria-live="polite"
        className={
          noticeKey
            ? `px-1 text-center text-[12.5px] leading-snug ${
                isError ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-muted)]'
              }`
            : 'sr-only'
        }
      >
        {noticeKey ? translate(locale, noticeKey) : ''}
      </p>
      {permissionIssues.length > 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="space-y-1.5 rounded-2xl border border-[var(--color-separator)] bg-[var(--color-fill)] px-3 py-2.5"
        >
          <p className="text-center text-[12.5px] leading-snug text-[var(--color-text)]">
            {translate(locale, 'reminders.nativePermissionHint')}
          </p>
          {permissionIssues.map((target) => {
            const copy = NATIVE_PERMISSION_COPY[target];
            return (
              <div
                key={target}
                className="flex items-center justify-between gap-2"
              >
                <span className="min-w-0 text-[12px] leading-snug text-[var(--color-text-muted)]">
                  {translate(locale, copy.labelKey)}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenPermission(target)}
                  className="pressable inline-flex min-h-11 shrink-0 items-center rounded-full bg-[var(--color-surface)] px-3 text-[12px] font-semibold text-[var(--color-text)]"
                >
                  {translate(locale, copy.actionKey)}
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
      <button
        type="button"
        onClick={onTestAlarm}
        disabled={disabled}
        className="pressable mx-auto inline-flex min-h-11 items-center justify-center rounded-full px-3 text-[12px] font-medium text-[var(--color-text-muted)] underline decoration-[var(--color-separator)] underline-offset-4 disabled:opacity-60"
      >
        {translate(locale, 'reminders.nativeTestButton')}
      </button>
    </div>
  );
}

function noticeKeyForError(error: unknown): ReminderNoticeKey {
  if (error instanceof PushReminderError) {
    switch (error.code) {
      case 'ios_needs_home_screen':
        return 'reminders.iosHint';
      case 'permission_denied':
        return 'reminders.errorPermission';
      case 'active_limit_reached':
        return 'reminders.errorLimit';
      case 'network':
        return 'reminders.errorNetwork';
      case 'unsupported':
        return 'reminders.errorUnsupported';
      case 'invalid_route':
        return 'reminders.errorGeneric';
      case 'invalid_response':
      case 'server':
        return 'reminders.errorNetwork';
      default:
        return 'reminders.errorGeneric';
    }
  }
  const code = getReminderErrorCode(error);
  if (code === 'permission_denied') return 'reminders.errorPermission';
  if (code === 'active_limit_reached') return 'reminders.errorLimit';
  if (code === 'network' || code === 'server' || code === 'invalid_response') {
    return 'reminders.errorNetwork';
  }
  return 'reminders.errorGeneric';
}

export interface ReminderButtonProps {
  favorite: FavoriteRouteStop;
  apiBase: string;
  locale: Locale;
}

/**
 * 收藏详情抽屉里的「提前 3 分钟提醒」入口。
 * Web / Web Push 模式下 apiBase 为空时直接不渲染，也不发任何提醒请求。
 */
function WebReminderButton({ favorite, apiBase, locale }: ReminderButtonProps) {
  const base = normalizeReminderApiBase(apiBase);
  const [reminderId, setReminderId] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [noticeKey, setNoticeKey] = useState<ReminderNoticeKey | null>(null);

  useEffect(() => {
    if (!base) {
      setReminderId(null);
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    setNoticeKey(null);
    setReminderId(null);
    void (async () => {
      try {
        const active = await listActiveReminders(base);
        if (cancelled) return;
        if (active.length === 0) return;
        const fields = await resolveReminderFields(favorite, locale);
        if (cancelled) return;
        if (!fields) return;
        const match = active.find((item) => reminderMatchesFields(item, fields));
        if (!cancelled) setReminderId(match?.id ?? null);
      } catch (error) {
        if (cancelled) return;
        const key = noticeKeyForError(error);
        if (
          key === 'reminders.errorNetwork' ||
          key === 'reminders.errorPermission' ||
          key === 'reminders.errorUnsupported'
        ) {
          setNoticeKey(key);
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base, favorite, locale]);

  if (!base) return null;

  const handleEnable = async (): Promise<void> => {
    const support = detectPushSupport();
    if (support === 'ios_needs_home_screen') {
      setNoticeKey('reminders.iosHint');
      return;
    }
    if (support === 'permission_denied') {
      setNoticeKey('reminders.errorPermission');
      return;
    }
    if (support !== 'supported') {
      setNoticeKey('reminders.errorUnsupported');
      return;
    }
    setBusy(true);
    setNoticeKey(null);
    try {
      const subscription = await ensurePushSubscription(base);
      const payload = await resolveReminderPayload(favorite, locale, subscription);
      if (!payload) throw new PushReminderError('invalid_route');
      const created = await createReminder(base, payload);
      setReminderId(created.id);
      setNoticeKey('reminders.enabledNotice');
    } catch (error) {
      setNoticeKey(noticeKeyForError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (id: string): Promise<void> => {
    setBusy(true);
    setNoticeKey(null);
    try {
      await cancelReminder(base, id);
      setReminderId(null);
      setNoticeKey('reminders.cancelledNotice');
    } catch (error) {
      const code = getReminderErrorCode(error);
      if (code === 'not_found') {
        setReminderId(null);
        setNoticeKey('reminders.cancelledNotice');
      } else {
        setNoticeKey('reminders.errorCancel');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ReminderControl
      active={reminderId !== null}
      busy={busy}
      checking={checking}
      noticeKey={noticeKey}
      locale={locale}
      onToggle={() => {
        if (busy || checking) return;
        if (reminderId) {
          void handleCancel(reminderId);
        } else {
          void handleEnable();
        }
      }}
    />
  );
}

function NativeReminderButton({
  favorite,
  locale,
}: Pick<ReminderButtonProps, 'favorite' | 'locale'>) {
  const [active, setActive] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [noticeKey, setNoticeKey] = useState<ReminderNoticeKey | null>(null);
  const [permissionIssues, setPermissionIssues] = useState<NativePermissionTarget[]>([]);

  useEffect(() => {
    let cancelled = false;
    setActive(false);
    setChecking(true);
    setNoticeKey(null);
    setPermissionIssues([]);
    void (async () => {
      try {
        const activeNow = await resolveNativeActiveState(favorite, locale);
        if (!cancelled) setActive(activeNow);
      } catch {
        if (!cancelled) setActive(false);
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [favorite, locale]);

  const handleEnable = async (): Promise<void> => {
    setBusy(true);
    setNoticeKey(null);
    setPermissionIssues([]);
    try {
      const result = await enableNativeReminder(favorite, locale);
      if (result.status === 'permissions_missing') {
        setPermissionIssues(result.missing);
        return;
      }
      setActive(true);
      setNoticeKey('reminders.nativeEnabledNotice');
    } catch {
      setNoticeKey('reminders.errorGeneric');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (): Promise<void> => {
    setBusy(true);
    setNoticeKey(null);
    setPermissionIssues([]);
    try {
      await cancelNativeReminder();
      setActive(false);
      setNoticeKey('reminders.cancelledNotice');
    } catch {
      setNoticeKey('reminders.errorCancel');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPermission = async (target: NativePermissionTarget): Promise<void> => {
    setNoticeKey(null);
    try {
      await openNativePermissionSettings(target);
    } catch {
      setNoticeKey('reminders.errorSettings');
    }
  };

  const handleTestAlarm = async (): Promise<void> => {
    setBusy(true);
    setNoticeKey(null);
    setPermissionIssues([]);
    try {
      await triggerNativeTestAlarm();
      setActive(false);
      setNoticeKey('reminders.nativeTestStarted');
    } catch {
      setNoticeKey('reminders.errorNativeTest');
    } finally {
      setBusy(false);
    }
  };

  return (
    <NativeReminderControl
      active={active}
      busy={busy}
      checking={checking}
      noticeKey={noticeKey}
      permissionIssues={permissionIssues}
      locale={locale}
      onToggle={() => {
        if (busy || checking) return;
        if (active) {
          void handleCancel();
        } else {
          void handleEnable();
        }
      }}
      onOpenPermission={(target) => {
        void handleOpenPermission(target);
      }}
      onTestAlarm={() => {
        if (busy || checking) return;
        void handleTestAlarm();
      }}
    />
  );
}

/** 原生 APK 环境走本地闹钟桥接；网页/Web Push 环境保持原有实现不变 */
export function ReminderButton(props: ReminderButtonProps) {
  if (isNativeTransitAlarmAvailable()) {
    return <NativeReminderButton favorite={props.favorite} locale={props.locale} />;
  }
  return <WebReminderButton {...props} />;
}