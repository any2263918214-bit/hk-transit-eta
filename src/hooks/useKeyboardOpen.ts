import { useEffect, useState } from 'react';
import {
  computeKeyboardInset,
  isEditableElement,
  shouldHideBottomBar,
  type EditableElementLike,
} from '../utils/keyboardVisibility';

/**
 * 监听全局 focusin/focusout 与 visualViewport 缩放：
 * 移动端聚焦 input/textarea/contenteditable 或软键盘明显压缩视口时返回 true。
 * 只改变显示状态，不移除/重排页面元素，避免 blur 先于 click 导致点空搜索结果。
 */
export function useKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let frame: number | null = null;

    const compute = (): void => {
      const activeEditable = isEditableElement(
        document.activeElement as EditableElementLike | null,
      );
      const viewport = window.visualViewport;
      const keyboardInset = computeKeyboardInset(
        window.innerHeight || 0,
        viewport?.height,
      );
      const viewportWidth =
        window.innerWidth || document.documentElement?.clientWidth || 0;
      const coarsePointer =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      setKeyboardOpen(
        shouldHideBottomBar({
          activeEditable,
          viewportWidth,
          coarsePointer,
          keyboardInset,
        }),
      );
    };

    const schedule = (): void => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        compute();
      });
    };

    const onFocusIn = (): void => {
      compute();
    };
    const onFocusOut = (): void => {
      // 等焦点落定（例如点击清空按钮后立即 refocus 输入框），避免瞬间闪回底栏
      schedule();
    };
    const onViewportChange = (): void => {
      schedule();
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    compute();

    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('scroll', onViewportChange);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, []);

  return keyboardOpen;
}