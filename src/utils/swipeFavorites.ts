export const SWIPE_ACTIONS_WIDTH = 144;
export const SWIPE_OPEN_THRESHOLD = 56;
export const SWIPE_LOCK_DISTANCE = 8;
export const SWIPE_FLICK_VELOCITY = 0.45;
export const SWIPE_SETTLE_MS = 220;

function rubberBandDistance(distance: number): number {
  const clamped = Math.min(320, Math.max(0, distance));
  return (1 - 1 / ((clamped * 0.55) / 160 + 1)) * 160;
}

/** 左滑 1:1 跟手；右越界或超过 144px 时施加 Apple 风格橡皮筋阻尼 */
export function dampedSwipeOffset(rawDx: number): number {
  if (rawDx > 0) return rubberBandDistance(rawDx);
  if (rawDx < -SWIPE_ACTIONS_WIDTH) {
    return -SWIPE_ACTIONS_WIDTH - rubberBandDistance(Math.abs(rawDx) - SWIPE_ACTIONS_WIDTH);
  }
  return rawDx;
}

/** 松手后是否吸附到 -144px 展开态（超过 56px 或左滑速度足够快） */
export function shouldOpenSwipeRow(dx: number, velocityX: number): boolean {
  return (
    dx <= -SWIPE_OPEN_THRESHOLD ||
    (velocityX <= -SWIPE_FLICK_VELOCITY && dx <= -SWIPE_LOCK_DISTANCE)
  );
}

/** 已展开行向右拖回时是否收起 */
export function shouldCloseOpenSwipeRow(dx: number, velocityX: number): boolean {
  if (velocityX >= SWIPE_FLICK_VELOCITY && dx >= -SWIPE_ACTIONS_WIDTH + SWIPE_LOCK_DISTANCE) {
    return true;
  }
  return dx >= -SWIPE_ACTIONS_WIDTH / 2;
}

export type SwipeOpenAction =
  | { type: 'open'; id: string }
  | { type: 'close'; id: string }
  | { type: 'closeAll' };

/** 全局同时最多只允许 1 行处于展开态 */
export function reduceSwipeOpen(current: string | null, action: SwipeOpenAction): string | null {
  if (action.type === 'closeAll') return null;
  if (action.type === 'open') return action.id;
  return current === action.id ? null : current;
}
