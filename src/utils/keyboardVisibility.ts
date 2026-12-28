/**
 * 移动端输入态底栏显隐判定（纯函数，供 Hook 与单测共用）。
 * 目标：仅在移动端/触屏视口聚焦可编辑控件，或 visualViewport 明显被软键盘压缩时隐藏悬浮底栏；
 * 桌面正常窗口聚焦输入框不受影响。
 */

export const MOBILE_VIEWPORT_MAX_WIDTH = 768;
export const TOUCH_VIEWPORT_MAX_WIDTH = 1024;
export const KEYBOARD_SHRINK_THRESHOLD_PX = 120;

export interface EditableElementLike {
  tagName?: string;
  type?: string;
  disabled?: boolean;
  readOnly?: boolean;
  isContentEditable?: boolean;
}

export interface BottomBarVisibilityInput {
  activeEditable: boolean;
  viewportWidth: number;
  coarsePointer: boolean;
  keyboardInset: number;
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

/** 判断当前焦点元素是否属于会唤起软键盘的可编辑控件 */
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

/** visualViewport 高度与布局视口高度差，用于识别明显弹出软键盘的场景 */
export function computeKeyboardInset(
  innerHeight: number,
  visualViewportHeight: number | undefined,
): number {
  if (!Number.isFinite(innerHeight) || !Number.isFinite(visualViewportHeight)) return 0;
  return Math.max(0, innerHeight - (visualViewportHeight as number));
}

export function shouldHideBottomBar(input: BottomBarVisibilityInput): boolean {
  if (!input.activeEditable) return false;
  const width = Number.isFinite(input.viewportWidth) ? input.viewportWidth : 0;
  const mobileViewport = width > 0 && width <= MOBILE_VIEWPORT_MAX_WIDTH;
  const touchViewport =
    input.coarsePointer && width > 0 && width <= TOUCH_VIEWPORT_MAX_WIDTH;
  const keyboardOpen = input.keyboardInset >= KEYBOARD_SHRINK_THRESHOLD_PX;
  return mobileViewport || touchViewport || keyboardOpen;
}