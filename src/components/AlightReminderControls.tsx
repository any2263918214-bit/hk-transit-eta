import { useEffect, type SVGProps } from 'react';
import { translate } from '../i18n';
import { useAlightReminderStore } from '../stores/alightReminderStore';
import type { Locale } from '../types/transit';
import {
  isNativeAlightReminderAvailable,
  type NativeActiveAlightReminder,
  type NativePermissionTarget,
} from '../utils/nativeAlarm';
import { NATIVE_PERMISSION_COPY } from '../utils/nativePermissionCopy';

export type AlightNoticeKey =
  | 'alight.enabledNotice'
  | 'alight.cancelledNotice'
  | 'alight.errorGeneric'
  | 'alight.errorCancel'
  | 'reminders.errorSettings';

function AlightBellIcon(props: SVGProps<SVGSVGElement>) {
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

export interface AlightStopButtonProps {
  active: boolean;
  disabled: boolean;
  disabledHintKey?: 'alight.firstStopHint' | 'alight.prevStopMissingHint';
  busy: boolean;
  locale: Locale;
  onClick: () => void;
}

/** 沿途站点行右端的低调裸线框下车提醒按钮（44×44 热区，不改徽章/卡片配色） */
export function AlightStopButton({
  active,
  disabled,
  disabledHintKey,
  busy,
  locale,
  onClick,
}: AlightStopButtonProps) {
  const label = disabled
    ? translate(locale, disabledHintKey ?? 'alight.firstStopHint')
    : translate(locale, active ? 'alight.cancelButton' : 'alight.enableLabel');
  return (
    <button
      type="button"
      data-alight-stop-button="true"
      aria-label={label}
      title={label}
      aria-pressed={active}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={onClick}
      className={`tap-44 pressable mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-transparent disabled:opacity-35 ${
        active
          ? 'text-[var(--color-tint-strong)]'
          : 'text-[var(--color-text-muted)]'
      }`}
    >
      <AlightBellIcon className="h-[18px] w-[18px]" />
    </button>
  );
}

export interface AlightInlineNoticeProps {
  noticeKey: AlightNoticeKey | null;
  permissionIssues: readonly NativePermissionTarget[];
  locale: Locale;
  onOpenPermission: (target: NativePermissionTarget) => void;
}

/** 权限缺失 / 启停反馈的简洁内联提示（与上车提醒保持同一套视觉语言） */
export function AlightInlineNotice({
  noticeKey,
  permissionIssues,
  locale,
  onOpenPermission,
}: AlightInlineNoticeProps) {
  if (!noticeKey && permissionIssues.length === 0) return null;
  const isError = noticeKey?.includes('error') ?? false;
  return (
    <div
      data-alight-notice="true"
      className="sticky top-0 z-20 mb-2 space-y-2 rounded-2xl border border-[var(--color-separator)] bg-[var(--color-bg)] px-3 py-2.5 shadow-[0_6px_18px_rgba(17,24,39,0.08)]"
    >
      {noticeKey ? (
        <p
          role="status"
          aria-live="polite"
          className={`text-center text-[12.5px] leading-snug ${
            isError ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-muted)]'
          }`}
        >
          {translate(locale, noticeKey)}
        </p>
      ) : null}
      {permissionIssues.length > 0 ? (
        <div role="status" aria-live="polite" className="space-y-1.5">
          <p className="text-center text-[12.5px] leading-snug text-[var(--color-text)]">
            {translate(locale, 'reminders.nativePermissionHint')}
          </p>
          {permissionIssues.map((target) => {
            const copy = NATIVE_PERMISSION_COPY[target];
            return (
              <div key={target} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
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
                {target === 'fullScreenIntent' ? (
                  <p
                    data-alight-fullscreen-oem-hint="true"
                    className="text-[11.5px] leading-snug text-[var(--color-text-muted)]"
                  >
                    {translate(locale, 'reminders.nativeFullScreenOemHint')}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export interface AlightStatusBarViewProps {
  active: NativeActiveAlightReminder | null;
  locale: Locale;
  busy: boolean;
  onCancel: () => void;
}

/** 全局下车提醒状态条纯展示层：无 active 时不占任何像素 */
export function AlightStatusBarView({
  active,
  locale,
  busy,
  onCancel,
}: AlightStatusBarViewProps) {
  if (!active) return null;
  const weak = active.status === 'signal_weak';
  return (
    <div
      data-alight-status-bar="true"
      className="relative z-[60] mx-auto flex w-full max-w-lg items-center gap-2 border-b border-[var(--color-divider)] bg-[var(--color-surface)] px-4 py-1"
    >
      <AlightBellIcon className="h-4 w-4 shrink-0 text-[var(--color-tint-strong)]" />
      <span
        data-alight-status-label="true"
        className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--color-text)]"
      >
        {translate(locale, 'alight.activeLabel', { stop: active.stopName })}
      </span>
      {weak ? (
        <span
          role="status"
          aria-live="polite"
          className="shrink-0 text-[12px] font-medium text-warning"
        >
          {translate(locale, 'alight.signalWeak')}
        </span>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        className="tap-44 pressable inline-flex min-h-11 shrink-0 items-center rounded-full bg-transparent px-2 text-[13px] font-semibold text-[var(--color-tint-strong)] disabled:opacity-50"
      >
        {translate(locale, 'alight.cancel')}
      </button>
    </div>
  );
}

export function AlightStatusBar({ locale }: { locale: Locale }) {
  const active = useAlightReminderStore((state) => state.active);
  const busy = useAlightReminderStore((state) => state.busy);
  const refresh = useAlightReminderStore((state) => state.refresh);
  const cancel = useAlightReminderStore((state) => state.cancel);

  useEffect(() => {
    if (!isNativeAlightReminderAvailable()) return;
    void refresh();
  }, [refresh]);

  const activeKey = active ? `${active.routeId}|${active.stopId}|${active.status}` : '';

  useEffect(() => {
    if (!isNativeAlightReminderAvailable() || !activeKey) return;
    const sync = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const timer = window.setInterval(sync, 5_000);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
    };
  }, [activeKey, refresh]);

  return (
    <AlightStatusBarView
      active={active}
      locale={locale}
      busy={busy}
      onCancel={() => {
        void cancel().catch(() => undefined);
      }}
    />
  );
}