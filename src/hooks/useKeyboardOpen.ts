import { useEffect, useState } from 'react';
import {
  KeyboardViewportTracker,
  type KeyboardDocumentLike,
} from '../utils/keyboardVisibility';

/**
 * 仅依据 visualViewport 真实高度判定软键盘是否打开：
 * Android 系统返回手势收起键盘不会触发 input blur，但只要视口高度恢复，
 * 底栏就会立即恢复显示；桌面端与无 visualViewport 环境默认始终显示。
 */
export function useKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!window.visualViewport) {
      setKeyboardOpen(false);
      return;
    }

    const tracker = new KeyboardViewportTracker(
      window,
      document as unknown as KeyboardDocumentLike,
      setKeyboardOpen,
    );
    tracker.start();
    return () => tracker.dispose();
  }, []);

  return keyboardOpen;
}