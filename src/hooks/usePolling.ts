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

export interface PollingActivationState {
  hasActivated: boolean;
  paused: boolean;
}

/**
 * 计算一次「活跃状态同步」是否应立即补刷：
 * - 首次激活只尊重 runImmediately，避免与首屏已有 fetch 重复发包
 * - 从后台隐藏 / 离线 / 禁用恢复为活跃时立即补刷一次
 */
export function nextPollingActivation(
  previous: PollingActivationState,
  active: boolean,
  runImmediately: boolean,
): { next: PollingActivationState; shouldTick: boolean } {
  if (!active) {
    return {
      next: { hasActivated: previous.hasActivated, paused: true },
      shouldTick: false,
    };
  }
  const resumed = previous.hasActivated && previous.paused;
  return {
    next: { hasActivated: true, paused: false },
    shouldTick: runImmediately || resumed,
  };
}

/**
 * 纯调度器（不依赖 React，便于假时钟测试）：
 * 负责维护恢复补刷判定与唯一 interval 定时器。
 */
export class PollingTicker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private activation: PollingActivationState = { hasActivated: false, paused: false };

  constructor(private readonly tick: () => void) {}

  sync(active: boolean, intervalMs: number, runImmediately: boolean): void {
    const decision = nextPollingActivation(this.activation, active, runImmediately);
    this.activation = decision.next;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!active) return;
    if (decision.shouldTick) this.tick();
    this.timer = setInterval(this.tick, Math.max(1_000, intervalMs));
  }

  dispose(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

/**
 * 受控轮询：
 * 仅当 enabled && 页面可见 && 在线时才创建定时器；切后台、离线、禁用或卸载时自动清理；
 * 恢复活跃时立即补刷一次，避免旧倒计时冻结到下一轮。
 */
export function usePolling(
  callback: () => void | Promise<void>,
  options: PollingOptions,
): void {
  const { intervalMs, enabled = true, runImmediately = false } = options;
  const isVisible = usePageVisible();
  const isOnline = useOnlineStatus();
  const callbackRef = useRef(callback);
  const tickerRef = useRef<PollingTicker | null>(null);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    const tick = (): void => {
      try {
        const result = callbackRef.current();
        if (result && typeof (result as Promise<void>).then === 'function') {
          void Promise.resolve(result).catch(() => undefined);
        }
      } catch {
        // 轮询回调异常不应终止后续定时器
      }
    };
    const ticker = new PollingTicker(tick);
    tickerRef.current = ticker;
    return () => {
      ticker.dispose();
      if (tickerRef.current === ticker) tickerRef.current = null;
    };
  }, []);

  useEffect(() => {
    tickerRef.current?.sync(
      Boolean(enabled && isVisible && isOnline),
      intervalMs,
      runImmediately,
    );
  }, [enabled, isVisible, isOnline, intervalMs, runImmediately]);
}
