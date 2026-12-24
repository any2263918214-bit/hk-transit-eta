import { Component, type ReactNode } from 'react';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';

const APP_STORAGE_PREFIX = 'hk-transit-eta.';
const LOCALE_STORAGE_KEY = `${APP_STORAGE_PREFIX}locale`;

function readStoredLocale(): Locale {
  try {
    if (typeof localStorage === 'undefined') return 'zh-HK';
    const raw = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (!raw) return 'zh-HK';
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return 'zh-HK';
    const state = (parsed as { state?: unknown }).state;
    if (typeof state !== 'object' || state === null) return 'zh-HK';
    const locale = (state as { locale?: unknown }).locale;
    if (locale === 'zh-HK' || locale === 'zh-CN' || locale === 'en') return locale;
  } catch {
    // 隐私模式或损坏数据：回退默认 zh-HK
  }
  return 'zh-HK';
}

function clearAppLocalStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith(APP_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // 忽略存储访问异常
  }
}

async function resetAppState(): Promise<void> {
  clearAppLocalStorage();
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    }
  } catch {
    // 忽略 Cache Storage 异常
  }
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
    }
  } catch {
    // 忽略 Service Worker 注销异常
  }
}

export function ErrorBoundaryFallback({ locale }: { locale?: Locale }): ReactNode {
  const currentLocale = locale ?? readStoredLocale();
  const handleReload = (): void => {
    try {
      window.location.reload();
    } catch {
      // ignore
    }
  };
  const handleReset = (): void => {
    void resetAppState().finally(handleReload);
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-5 py-10 text-[var(--color-text)]">
      <section
        role="alert"
        aria-live="assertive"
        className="w-full max-w-sm rounded-[24px] border border-black/[0.04] bg-[var(--color-surface)] p-6 text-center shadow-[0_1px_3px_rgba(17,24,39,0.06)]"
      >
        <h1 className="text-[18px] leading-tight font-extrabold">
          {translate(currentLocale, 'errorBoundary.title')}
        </h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-text-muted)]">
          {translate(currentLocale, 'errorBoundary.description')}
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleReload}
            className="min-h-11 rounded-full bg-[var(--color-segment-active)] px-5 text-sm font-semibold text-[var(--color-surface)]"
          >
            {translate(currentLocale, 'errorBoundary.reload')}
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-11 rounded-full border border-[var(--color-divider)] bg-[var(--color-surface)] px-5 text-sm font-semibold text-[var(--color-text)]"
          >
            {translate(currentLocale, 'errorBoundary.reset')}
          </button>
        </div>
      </section>
    </main>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** 全局渲染错误边界：避免单条异常数据导致整站白屏，提供重载 / 清除快取重设出口 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    console.error('[hk-transit-eta] render error', error);
  }

  override render(): ReactNode {
    if (this.state.hasError) return <ErrorBoundaryFallback />;
    return this.props.children;
  }
}