import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextPollingActivation, PollingTicker } from './usePolling';

afterEach(() => {
  vi.useRealTimers();
});

describe('usePolling 调度器', () => {
  it('首次挂载 runImmediately=false 不立即补刷，按间隔触发', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const ticker = new PollingTicker(tick);

    ticker.sync(true, 45_000, false);
    expect(tick).not.toHaveBeenCalled();

    vi.advanceTimersByTime(44_999);
    expect(tick).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(tick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(45_000);
    expect(tick).toHaveBeenCalledTimes(2);
    ticker.dispose();
  });

  it('首次挂载 runImmediately=true 只立即触发一次，随后按间隔触发', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const ticker = new PollingTicker(tick);

    ticker.sync(true, 30_000, true);
    expect(tick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    expect(tick).toHaveBeenCalledTimes(2);
    ticker.dispose();
  });

  it('hidden → visible 恢复时立即补刷，且不产生重复定时器或首次重复触发', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const ticker = new PollingTicker(tick);

    ticker.sync(true, 45_000, false);
    expect(tick).not.toHaveBeenCalled();

    vi.advanceTimersByTime(45_000);
    expect(tick).toHaveBeenCalledTimes(1);

    // 切后台：暂停并清除定时器
    ticker.sync(false, 45_000, false);
    vi.advanceTimersByTime(180_000);
    expect(tick).toHaveBeenCalledTimes(1);

    // 切回前台：立即补刷一次（不等待下一个 45s）
    ticker.sync(true, 45_000, false);
    expect(tick).toHaveBeenCalledTimes(2);

    // 仍在同一轮 timer 起点：未到 45s 不应再次触发
    vi.advanceTimersByTime(44_999);
    expect(tick).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1);
    expect(tick).toHaveBeenCalledTimes(3);
    ticker.dispose();
  });

  it('offline → online 恢复时立即补刷，之后仅保留单个定时器', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const ticker = new PollingTicker(tick);

    ticker.sync(true, 45_000, false);
    ticker.sync(false, 45_000, false);
    vi.advanceTimersByTime(90_000);
    expect(tick).not.toHaveBeenCalled();

    ticker.sync(true, 45_000, false);
    expect(tick).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(45_000);
    expect(tick).toHaveBeenCalledTimes(2);

    // 两次恢复之间旧 timer 已清理，不会出现双倍触发
    ticker.sync(false, 45_000, false);
    ticker.sync(true, 45_000, false);
    expect(tick).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(45_000);
    expect(tick).toHaveBeenCalledTimes(4);
    ticker.dispose();
  });

  it('禁用后再启用视为恢复活跃，立即补刷一次', () => {
    vi.useFakeTimers();
    const tick = vi.fn();
    const ticker = new PollingTicker(tick);

    ticker.sync(true, 45_000, false);
    ticker.sync(false, 45_000, false);
    ticker.sync(true, 45_000, false);
    expect(tick).toHaveBeenCalledTimes(1);
    ticker.dispose();
  });

  it('nextPollingActivation 首次挂载隐藏后首次可见不自动补刷', () => {
    const hiddenFirst = nextPollingActivation(
      { hasActivated: false, paused: false },
      false,
      false,
    );
    expect(hiddenFirst).toEqual({
      next: { hasActivated: false, paused: true },
      shouldTick: false,
    });
    const firstVisible = nextPollingActivation(hiddenFirst.next, true, false);
    expect(firstVisible).toEqual({
      next: { hasActivated: true, paused: false },
      shouldTick: false,
    });
  });
});