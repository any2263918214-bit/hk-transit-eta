import { useEffect, useState, type SVGProps } from 'react';
import { translate } from '../i18n';
import type { FavoriteRouteStop, Locale } from '../types/transit';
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
  | 'reminders.errorGeneric';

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
 * apiBase 为空时直接不渲染，也不发任何提醒请求。
 */
export function ReminderButton({ favorite, apiBase, locale }: ReminderButtonProps) {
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