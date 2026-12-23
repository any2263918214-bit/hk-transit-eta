import { useEffect, useRef } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import { usePageVisible } from './usePageVisible';

export interface PollingOptions {
  /** 轮询间隔毫秒（如 30_000–45_000） */
  intervalMs: number;
  /** 额外开关（如当前无收藏/无查询时为 false） */
  enabled?: boolean;
  /** 启用时是否立刻执行一次（默认 false，由调用方自行做首屏加载） */
  runImmediately?: boolean;
}

/**
 * 受控轮询：
 * 仅当 enabled && 页面可见 && 在线时才创建定时器；切后台、离线、禁用或卸载时自动清理。
 */
export function usePolling(
  callback: () => void | Promise<void>,
  options: PollingOptions,
): void {
  const { intervalMs, enabled = true, runImmediately = false } = options;
  const isVisible = usePageVisible();
  const isOnline = useOnlineStatus();
  const callbackRef = useRef(callback);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || !isVisible || !isOnline) return;
    let disposed = false;
    const tick = (): void => {
      if (disposed) return;
      try {
        const result = callbackRef.current();
        if (result && typeof (result as Promise<void>).then === 'function') {
          void Promise.resolve(result).catch(() => undefined);
        }
      } catch {
        // 轮询回调异常不应终止后续定时器
      }
    };
    if (runImmediately) tick();
    const timer = setInterval(tick, Math.max(1_000, intervalMs));
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [enabled, isVisible, isOnline, intervalMs, runImmediately]);
}
