type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => unknown;
};

/** 在不支持 View Transition 或用户偏好减少动态效果时直接同步更新。 */
export function runViewTransition(update: () => void): void {
  if (typeof document === 'undefined') {
    update();
    return;
  }
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const doc = document as ViewTransitionDocument;
  if (prefersReducedMotion || typeof doc.startViewTransition !== 'function') {
    update();
    return;
  }
  doc.startViewTransition(update);
}
