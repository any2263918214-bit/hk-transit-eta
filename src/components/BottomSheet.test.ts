import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  acquireBodyScrollLock,
  getSheetHistoryIds,
  openSheetHistory,
  releaseBodyScrollLock,
  removeSheetHistory,
  requestSheetHistoryClose,
  rubberBandOffset,
  shouldCloseSheetAfterSwipe,
} from './BottomSheet';

interface FakeHistoryEntry {
  state: unknown;
  url: string;
}

function createFakeWindow(initialUrl = 'https://example.test/hk-transit-eta/#nearby') {
  let entries: FakeHistoryEntry[] = [{ state: null, url: initialUrl }];
  let index = 0;
  let backCalls = 0;
  const listeners = new Map<string, Set<(event: Event) => void>>();

  const dispatch = (type: string): void => {
    for (const listener of listeners.get(type) ?? []) {
      listener({ type } as Event);
    }
  };

  const history = {
    get state(): unknown {
      return entries[index]?.state ?? null;
    },
    pushState(state: unknown, _unused: string, url?: string | URL | null): void {
      const nextUrl = url == null ? (entries[index]?.url ?? initialUrl) : String(url);
      entries = entries.slice(0, index + 1);
      entries.push({ state, url: nextUrl });
      index = entries.length - 1;
    },
    back(): void {
      backCalls += 1;
      if (index > 0) {
        index -= 1;
        dispatch('popstate');
      }
    },
  };

  const location = {
    get href(): string {
      return entries[index]?.url ?? initialUrl;
    },
  };

  const win = {
    history,
    location,
    addEventListener(type: string, listener: (event: Event) => void): void {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: (event: Event) => void): void {
      listeners.get(type)?.delete(listener);
    },
  };

  return {
    win,
    history,
    location,
    get backCalls(): number {
      return backCalls;
    },
    get state(): unknown {
      return history.state;
    },
  };
}

afterEach(() => {
  for (const id of getSheetHistoryIds()) removeSheetHistory(id);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('BottomSheet 模块级滚动锁引用计数', () => {
  it('多层抽屉叠加时保持锁定，全部关闭后恢复原始 overflow 且不永久锁死', () => {
    const style = { overflow: 'auto' };
    vi.stubGlobal('document', { body: { style } });

    acquireBodyScrollLock();
    acquireBodyScrollLock();
    expect(style.overflow).toBe('hidden');

    // 关闭其中一层：仍有另一层打开，不能提前解锁
    releaseBodyScrollLock();
    expect(style.overflow).toBe('hidden');

    // 关闭最后一层：恢复原始值
    releaseBodyScrollLock();
    expect(style.overflow).toBe('auto');

    // 后续再次打开/关闭仍正常
    acquireBodyScrollLock();
    expect(style.overflow).toBe('hidden');
    releaseBodyScrollLock();
    expect(style.overflow).toBe('auto');
  });

  it('多余的 release 不会破坏当前锁定状态', () => {
    const style = { overflow: 'scroll' };
    vi.stubGlobal('document', { body: { style } });

    releaseBodyScrollLock();
    expect(style.overflow).toBe('scroll');

    acquireBodyScrollLock();
    releaseBodyScrollLock();
    releaseBodyScrollLock();
    expect(style.overflow).toBe('scroll');
  });
});

describe('BottomSheet History 栈管理', () => {
  it('打开抽屉会 pushState，且 URL/hash 保持不变', () => {
    const fake = createFakeWindow('https://example.test/hk-transit-eta/#nearby');
    vi.stubGlobal('window', fake.win);

    openSheetHistory('sheet-a', () => undefined);

    expect(fake.state).toEqual({ __hkTransitSheetId: 'sheet-a' });
    expect(fake.location.href).toBe('https://example.test/hk-transit-eta/#nearby');
    expect(getSheetHistoryIds()).toEqual(['sheet-a']);
  });

  it('触发 popstate 仅关闭栈顶抽屉，底层抽屉保持打开', () => {
    const fake = createFakeWindow();
    vi.stubGlobal('window', fake.win);
    const onCloseA = vi.fn();
    const onCloseB = vi.fn();

    openSheetHistory('sheet-a', onCloseA);
    openSheetHistory('sheet-b', onCloseB);

    // 第一次返回：只关闭最上层 B
    fake.history.back();
    expect(onCloseB).toHaveBeenCalledTimes(1);
    expect(onCloseA).not.toHaveBeenCalled();
    expect(getSheetHistoryIds()).toEqual(['sheet-a']);
    expect(fake.state).toEqual({ __hkTransitSheetId: 'sheet-a' });

    // 第二次返回：关闭 A
    fake.history.back();
    expect(onCloseA).toHaveBeenCalledTimes(1);
    expect(getSheetHistoryIds()).toEqual([]);
  });

  it('主动关闭栈顶只调用一次 history.back，onClose 仅触发一次且保留底层', () => {
    const fake = createFakeWindow();
    vi.stubGlobal('window', fake.win);
    const onCloseA = vi.fn();
    const onCloseB = vi.fn();

    openSheetHistory('sheet-a', onCloseA);
    openSheetHistory('sheet-b', onCloseB);

    requestSheetHistoryClose('sheet-b');
    requestSheetHistoryClose('sheet-b');

    expect(fake.backCalls).toBe(1);
    expect(onCloseB).toHaveBeenCalledTimes(1);
    expect(onCloseA).not.toHaveBeenCalled();
    expect(getSheetHistoryIds()).toEqual(['sheet-a']);
    expect(fake.state).toEqual({ __hkTransitSheetId: 'sheet-a' });
  });

  it('主动关闭单层抽屉会弹出对应历史条目且不双重触发回调', () => {
    const fake = createFakeWindow();
    vi.stubGlobal('window', fake.win);
    const onClose = vi.fn();

    openSheetHistory('sheet-a', onClose);
    requestSheetHistoryClose('sheet-a');

    expect(fake.backCalls).toBe(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getSheetHistoryIds()).toEqual([]);
    expect(fake.state).toBeNull();
  });

  it('直接 unmount 仅移除栈内条目，不误调用 history.back()', () => {
    const fake = createFakeWindow();
    vi.stubGlobal('window', fake.win);
    const onClose = vi.fn();

    openSheetHistory('sheet-a', onClose);
    removeSheetHistory('sheet-a');

    expect(fake.backCalls).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(getSheetHistoryIds()).toEqual([]);
    expect(fake.state).toEqual({ __hkTransitSheetId: 'sheet-a' });
  });
});

describe('BottomSheet 下滑关闭手势判定', () => {
  it('下滑 120px 关闭，短距离 30px 回弹不关闭', () => {
    expect(shouldCloseSheetAfterSwipe(120, 0, 0.2)).toBe(true);
    expect(shouldCloseSheetAfterSwipe(30, 0, 0.9)).toBe(false);
  });

  it('快速下滑 >= 0.5px/ms 且位移 >= 40px 时关闭', () => {
    expect(shouldCloseSheetAfterSwipe(40, 0, 0.5)).toBe(true);
    expect(shouldCloseSheetAfterSwipe(80, 0, 0.6)).toBe(true);
    expect(shouldCloseSheetAfterSwipe(80, 0, 0.49)).toBe(false);
  });

  it('横向位移超过纵向或向上拖动时不触发关闭', () => {
    expect(shouldCloseSheetAfterSwipe(120, 130, 0.9)).toBe(false);
    expect(shouldCloseSheetAfterSwipe(-120, 0, 0.9)).toBe(false);
  });

  it('向上拖动施加阻尼橡皮筋：位移被压缩且不超过尺寸上限，向下保持 1:1', () => {
    expect(rubberBandOffset(0)).toBe(0);
    expect(rubberBandOffset(72)).toBe(72);
    const lightUp = rubberBandOffset(-40);
    const deepUp = rubberBandOffset(-600);
    expect(lightUp).toBeLessThan(0);
    expect(Math.abs(lightUp)).toBeLessThan(40);
    expect(Math.abs(deepUp)).toBeLessThanOrEqual(160);
    expect(deepUp).toBeLessThan(lightUp);
  });
});
