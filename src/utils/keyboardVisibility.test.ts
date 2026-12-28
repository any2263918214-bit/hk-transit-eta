import { describe, expect, it, vi } from 'vitest';
import {
  KEYBOARD_SHRINK_THRESHOLD_PX,
  KeyboardViewportTracker,
  computeKeyboardInset,
  isEditableElement,
  isSoftKeyboardCapableViewport,
  nextBaselineHeight,
  shouldHideBottomBar,
  type EditableElementLike,
  type KeyboardDocumentLike,
  type KeyboardWindowLike,
} from './keyboardVisibility';

type Listener = () => void;

function createEmitter() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, listener: Listener): void {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: Listener): void {
      listeners.get(type)?.delete(listener);
    },
    emit(type: string): void {
      listeners.get(type)?.forEach((listener) => listener());
    },
    count(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createTrackerEnv(options?: {
  initialHeight?: number;
  width?: number;
  coarse?: boolean;
  maxTouchPoints?: number;
  withVisualViewport?: boolean;
}) {
  const { initialHeight = 812, width = 375, coarse = true, maxTouchPoints = 5, withVisualViewport = true } = options ?? {};
  const height = { value: initialHeight };
  const viewportEvents = createEmitter();
  const windowEvents = createEmitter();
  const viewport = {
    get height(): number {
      return height.value;
    },
    addEventListener: viewportEvents.addEventListener,
    removeEventListener: viewportEvents.removeEventListener,
  };
  const win = {
    innerHeight: initialHeight,
    innerWidth: width,
    visualViewport: withVisualViewport ? viewport : null,
    matchMedia: () => ({ matches: coarse }),
    navigator: { maxTouchPoints },
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
  };
  const doc: { activeElement: EditableElementLike | null } = { activeElement: null };
  const changes: boolean[] = [];
  const tracker = new KeyboardViewportTracker(
    win as unknown as KeyboardWindowLike,
    doc as KeyboardDocumentLike,
    (open) => changes.push(open),
  );
  tracker.start();
  return {
    tracker,
    doc,
    changes,
    setHeight(value: number): void {
      height.value = value;
    },
    emitViewport(type: 'resize' | 'scroll' = 'resize'): void {
      viewportEvents.emit(type);
    },
    emitWindow(type: 'resize' | 'orientationchange' = 'resize'): void {
      windowEvents.emit(type);
    },
    viewportEvents,
    windowEvents,
  };
}

describe('移动端软键盘底栏隐藏判定', () => {
  it('识别会唤起软键盘的可编辑元素，排除按钮/复选框等非文本输入', () => {
    expect(isEditableElement({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isEditableElement({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isEditableElement({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableElement({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableElement({ tagName: 'INPUT', type: 'button' })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'text', disabled: true })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'text', readOnly: true })).toBe(false);
    expect(isEditableElement({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });

  it('仅当 baseline 与 current 视口高度差严格大于 120px 时才隐藏底栏', () => {
    const baseline = 812;
    expect(
      shouldHideBottomBar({
        baselineHeight: baseline,
        currentViewportHeight: baseline - KEYBOARD_SHRINK_THRESHOLD_PX,
      }),
    ).toBe(false);
    expect(
      shouldHideBottomBar({
        baselineHeight: baseline,
        currentViewportHeight: baseline - KEYBOARD_SHRINK_THRESHOLD_PX - 1,
      }),
    ).toBe(true);
    expect(shouldHideBottomBar({ baselineHeight: 812, currentViewportHeight: 812 })).toBe(false);
    expect(shouldHideBottomBar({ baselineHeight: 812, currentViewportHeight: 900 })).toBe(false);
    expect(shouldHideBottomBar({ baselineHeight: 0, currentViewportHeight: 500 })).toBe(false);
    expect(shouldHideBottomBar({ baselineHeight: 812, currentViewportHeight: 0 })).toBe(false);
  });

  it('computeKeyboardInset / nextBaselineHeight 安全处理边界值', () => {
    expect(computeKeyboardInset(812, 520)).toBe(292);
    expect(computeKeyboardInset(812, 812)).toBe(0);
    expect(computeKeyboardInset(812, 900)).toBe(0);
    expect(computeKeyboardInset(812, undefined as unknown as number)).toBe(0);
    expect(computeKeyboardInset(Number.NaN, 500)).toBe(0);
    expect(nextBaselineHeight(812, 520)).toBe(812);
    expect(nextBaselineHeight(812, 900)).toBe(900);
    expect(nextBaselineHeight(0, 812)).toBe(812);
  });

  it('仅在触屏/coarse 且宽度 ≤1024 的可唤起软键盘视口启用检测', () => {
    expect(isSoftKeyboardCapableViewport({ coarsePointer: true, maxTouchPoints: 0, viewportWidth: 375 })).toBe(true);
    expect(isSoftKeyboardCapableViewport({ coarsePointer: false, maxTouchPoints: 5, viewportWidth: 320 })).toBe(true);
    expect(isSoftKeyboardCapableViewport({ coarsePointer: true, maxTouchPoints: 5, viewportWidth: 1024 })).toBe(true);
    expect(isSoftKeyboardCapableViewport({ coarsePointer: true, maxTouchPoints: 5, viewportWidth: 1025 })).toBe(false);
    expect(isSoftKeyboardCapableViewport({ coarsePointer: false, maxTouchPoints: 0, viewportWidth: 1280 })).toBe(false);
  });

  it('visualViewport 高度缩小隐藏底栏，恢复时即使未触发 input blur 也立刻恢复', () => {
    const env = createTrackerEnv();
    // 模拟输入框仍处于聚焦状态，但不触发任何 blur/focusout
    env.doc.activeElement = { tagName: 'INPUT', type: 'search' };
    expect(env.tracker.currentOpen).toBe(false);
    expect(env.tracker.currentBaseline).toBe(812);

    env.setHeight(480);
    env.emitViewport('resize');
    expect(env.tracker.currentOpen).toBe(true);
    expect(env.changes).toEqual([true]);

    env.setHeight(812);
    env.emitViewport('resize');
    expect(env.tracker.currentOpen).toBe(false);
    expect(env.changes).toEqual([true, false]);

    env.tracker.dispose();
  });

  it('window.resize 携带恢复后的视口高度时同样立即恢复底栏', () => {
    const env = createTrackerEnv();
    env.setHeight(460);
    env.emitViewport('resize');
    expect(env.tracker.currentOpen).toBe(true);

    env.setHeight(812);
    env.emitWindow('resize');
    expect(env.tracker.currentOpen).toBe(false);
    expect(env.changes).toEqual([true, false]);
    env.tracker.dispose();
  });

  it('键盘收起时对仍聚焦的输入框做一次可选 blur，清除残留聚焦圈', () => {
    const blur = vi.fn();
    const env = createTrackerEnv();
    env.doc.activeElement = { tagName: 'INPUT', type: 'search', blur };

    env.setHeight(500);
    env.emitViewport('resize');
    expect(blur).not.toHaveBeenCalled();

    env.setHeight(812);
    env.emitViewport('resize');
    expect(blur).toHaveBeenCalledTimes(1);
    expect(env.changes).toEqual([true, false]);
    env.tracker.dispose();
  });

  it('桌面端或无 visualViewport 环境即使高度变化也始终显示底栏', () => {
    const desktop = createTrackerEnv({ coarse: false, maxTouchPoints: 0, width: 1280 });
    desktop.setHeight(400);
    desktop.emitViewport('resize');
    desktop.emitWindow('resize');
    expect(desktop.tracker.currentOpen).toBe(false);
    expect(desktop.changes).toEqual([]);
    desktop.tracker.dispose();

    const noViewport = createTrackerEnv({ withVisualViewport: false });
    noViewport.emitWindow('resize');
    noViewport.emitWindow('orientationchange');
    expect(noViewport.tracker.currentOpen).toBe(false);
    expect(noViewport.changes).toEqual([]);
    noViewport.tracker.dispose();
  });

  it('orientationchange 后重置基准，不把旋转高度差误判为软键盘', () => {
    const env = createTrackerEnv();
    env.setHeight(375);
    env.emitWindow('orientationchange');
    env.emitWindow('resize');
    expect(env.tracker.currentOpen).toBe(false);
    expect(env.tracker.currentBaseline).toBe(375);
    expect(env.changes).toEqual([]);

    env.setHeight(250);
    env.emitViewport('resize');
    expect(env.tracker.currentOpen).toBe(true);
    env.setHeight(375);
    env.emitViewport('resize');
    expect(env.tracker.currentOpen).toBe(false);
    expect(env.changes).toEqual([true, false]);
    env.tracker.dispose();
  });

  it('dispose 清理 visualViewport 与 window 监听', () => {
    const env = createTrackerEnv();
    expect(env.viewportEvents.count('resize')).toBe(1);
    expect(env.windowEvents.count('resize')).toBe(1);
    env.tracker.dispose();
    expect(env.viewportEvents.count('resize')).toBe(0);
    expect(env.viewportEvents.count('scroll')).toBe(0);
    expect(env.windowEvents.count('resize')).toBe(0);
    expect(env.windowEvents.count('orientationchange')).toBe(0);
  });
});