import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireBodyScrollLock, releaseBodyScrollLock } from './BottomSheet';

afterEach(() => {
  vi.unstubAllGlobals();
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