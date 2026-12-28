/**
 * 移动端软键盘底栏显隐判定。
 * 核心原则：只根据真实 visualViewport 高度相对正常基线的收缩判断软键盘是否打开，
 * 不依赖 focusin/focusout 或 activeElement，从而兼容 Android 系统返回手势收起键盘但不 blur 的行为。
 */

export const KEYBOARD_SHRINK_THRESHOLD_PX = 120;
export const TOUCH_VIEWPORT_MAX_WIDTH = 1024;

export interface EditableElementLike {
  tagName?: string;
  type?: string;
  disabled?: boolean;
  readOnly?: boolean;
  isContentEditable?: boolean;
  blur?: () => void;
}

export interface BottomBarVisibilityInput {
  baselineHeight: number;
  currentViewportHeight: number;
}

export interface KeyboardCapabilityInput {
  coarsePointer: boolean;
  maxTouchPoints: number;
  viewportWidth: number;
}

export interface KeyboardViewportLike {
  readonly height: number;
  addEventListener(type: 'resize' | 'scroll', listener: () => void): void;
  removeEventListener(type: 'resize' | 'scroll', listener: () => void): void;
}

export interface KeyboardWindowLike {
  readonly innerHeight?: number;
  readonly innerWidth?: number;
  readonly visualViewport?: KeyboardViewportLike | null;
  readonly matchMedia?: (query: string) => { matches: boolean };
  readonly navigator?: { readonly maxTouchPoints?: number };
  addEventListener(type: 'resize' | 'orientationchange', listener: () => void): void;
  removeEventListener(type: 'resize' | 'orientationchange', listener: () => void): void;
}

export interface KeyboardDocumentLike {
  readonly activeElement?: EditableElementLike | null;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'hidden',
  'image',
]);

/** 判断当前焦点元素是否属于会唤起软键盘的可编辑控件（仅用于键盘收起后的安全 blur） */
export function isEditableElement(element: EditableElementLike | null | undefined): boolean {
  if (!element) return false;
  if (element.disabled === true || element.readOnly === true) return false;
  const tag = element.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (element.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return element.isContentEditable === true;
}

function finitePositive(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** 视口收缩高度：仅当基线高于当前真实视口时为正数 */
export function computeKeyboardInset(
  baselineHeight: number,
  currentViewportHeight: number,
): number {
  const baseline = finitePositive(baselineHeight);
  const current = finitePositive(currentViewportHeight);
  if (baseline === 0 || current === 0) return 0;
  return Math.max(0, baseline - current);
}

/** 仅当真实视口高度比正常基线收缩超过 120px 时隐藏底栏 */
export function shouldHideBottomBar(input: BottomBarVisibilityInput): boolean {
  return (
    computeKeyboardInset(input.baselineHeight, input.currentViewportHeight) >
    KEYBOARD_SHRINK_THRESHOLD_PX
  );
}

/** 正常视口基准只增不减；恢复/浏览器栏收起时提升到新的最大正常高度 */
export function nextBaselineHeight(previousBaseline: number, currentHeight: number): number {
  const previous = finitePositive(previousBaseline);
  const current = finitePositive(currentHeight);
  if (current === 0) return previous;
  return Math.max(previous, current);
}

/** 桌面端（无触屏/无 coarse pointer）始终视为无软键盘，底栏保持显示 */
export function isSoftKeyboardCapableViewport(input: KeyboardCapabilityInput): boolean {
  const width = finitePositive(input.viewportWidth);
  if (width === 0 || width > TOUCH_VIEWPORT_MAX_WIDTH) return false;
  return input.coarsePointer || finitePositive(input.maxTouchPoints) > 0;
}

/**
 * visualViewport 高度追踪器：
 * - 启动时以当前真实视口高度作为正常基线；
 * - 监听 visualViewport.resize / scroll 与 window.resize，视口恢复时立即恢复底栏；
 * - 屏幕旋转后重新建立基线，避免把旋转高度差误判为软键盘；
 * - 键盘从打开恢复到关闭时，仅对仍聚焦的可编辑控件做安全 blur，清除残留聚焦圈。
 */
export class KeyboardViewportTracker {
  private baselineHeight = 0;
  private keyboardOpen = false;
  private started = false;
  private orientationResetPending = false;
  private orientationResetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly win: KeyboardWindowLike,
    private readonly doc: KeyboardDocumentLike,
    private readonly onChange: (open: boolean) => void,
  ) {}

  get currentOpen(): boolean {
    return this.keyboardOpen;
  }

  get currentBaseline(): number {
    return this.baselineHeight;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const viewport = this.win.visualViewport;
    if (!viewport) {
      // 无 visualViewport 环境默认始终显示底栏
      this.emit(false);
      return;
    }
    const initialHeight = finitePositive(viewport.height);
    this.baselineHeight = initialHeight;
    viewport.addEventListener('resize', this.handleVisualViewportChange);
    viewport.addEventListener('scroll', this.handleVisualViewportChange);
    this.win.addEventListener('resize', this.handleWindowResize);
    this.win.addEventListener('orientationchange', this.handleOrientationChange);
    this.evaluate();
  }

  dispose(): void {
    if (!this.started) return;
    this.started = false;
    this.clearOrientationTimer();
    const viewport = this.win.visualViewport;
    viewport?.removeEventListener('resize', this.handleVisualViewportChange);
    viewport?.removeEventListener('scroll', this.handleVisualViewportChange);
    this.win.removeEventListener('resize', this.handleWindowResize);
    this.win.removeEventListener('orientationchange', this.handleOrientationChange);
  }

  private evaluate(): void {
    const viewport = this.win.visualViewport;
    if (!viewport) {
      this.applyState(false);
      return;
    }
    const currentHeight = finitePositive(viewport.height);
    if (currentHeight === 0) return;

    if (!this.isKeyboardCapable()) {
      this.baselineHeight = nextBaselineHeight(this.baselineHeight, currentHeight);
      this.applyState(false);
      return;
    }

    if (this.baselineHeight === 0) {
      this.baselineHeight = currentHeight;
    } else if (currentHeight > this.baselineHeight) {
      this.baselineHeight = currentHeight;
    }

    this.applyState(
      shouldHideBottomBar({
        baselineHeight: this.baselineHeight,
        currentViewportHeight: currentHeight,
      }),
    );
  }

  private isKeyboardCapable(): boolean {
    const coarsePointer =
      typeof this.win.matchMedia === 'function' &&
      this.win.matchMedia('(pointer: coarse)').matches;
    const maxTouchPoints = this.win.navigator?.maxTouchPoints ?? 0;
    const viewportWidth =
      finitePositive(this.win.innerWidth) ||
      finitePositive(this.win.visualViewport?.height) ||
      0;
    return isSoftKeyboardCapableViewport({
      coarsePointer,
      maxTouchPoints,
      viewportWidth,
    });
  }

  private applyState(nextOpen: boolean): void {
    if (nextOpen === this.keyboardOpen) return;
    const wasOpen = this.keyboardOpen;
    this.keyboardOpen = nextOpen;
    if (wasOpen && !nextOpen) {
      const active = this.doc.activeElement;
      if (active && isEditableElement(active)) {
        try {
          active.blur?.();
        } catch {
          // 某些 WebView 在视图移除/切换期间 blur 可能抛错，忽略即可
        }
      }
    }
    this.onChange(nextOpen);
  }

  private emit(open: boolean): void {
    if (open === this.keyboardOpen) return;
    this.keyboardOpen = open;
    this.onChange(open);
  }

  private handleVisualViewportChange = (): void => {
    if (this.orientationResetPending) return;
    this.evaluate();
  };

  private handleWindowResize = (): void => {
    if (this.orientationResetPending) {
      this.completeOrientationReset();
      return;
    }
    this.evaluate();
  };

  private handleOrientationChange = (): void => {
    this.orientationResetPending = true;
    this.applyState(false);
    this.clearOrientationTimer();
    this.orientationResetTimer = setTimeout(() => {
      this.orientationResetTimer = null;
      this.completeOrientationReset();
    }, 250);
  };

  private completeOrientationReset(): void {
    this.orientationResetPending = false;
    this.clearOrientationTimer();
    const viewport = this.win.visualViewport;
    const currentHeight = finitePositive(viewport?.height);
    if (currentHeight > 0) this.baselineHeight = currentHeight;
    this.applyState(false);
  }

  private clearOrientationTimer(): void {
    if (this.orientationResetTimer !== null) {
      clearTimeout(this.orientationResetTimer);
      this.orientationResetTimer = null;
    }
  }
}