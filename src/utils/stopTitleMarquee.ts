export const STOP_TITLE_MARQUEE_PAUSE_START_SECONDS = 1.5;
export const STOP_TITLE_MARQUEE_PAUSE_END_SECONDS = 1.2;
export const STOP_TITLE_MARQUEE_SPEED_PX_PER_SECOND = 40;
export const STOP_TITLE_MARQUEE_FADE_PX = 18;

export interface StopTitleMarqueePlanInput {
  scrollWidth: number;
  clientWidth: number;
  reducedMotion: boolean;
}

export interface StopTitleMarqueePlan {
  mode: 'static' | 'marquee' | 'reduced';
  overflow: boolean;
  distance: number;
  moveSeconds: number;
  totalSeconds: number;
}

/**
 * 计算超长站名是否需要滚动：
 * - 未溢出：静态左对齐，零动画；
 * - 已溢出 + prefers-reduced-motion：静态单行省略号；
 * - 已溢出：停顿 1.5s → 40px/s 向左滚出完整站名 → 停顿 1.2s → 40px/s 平滑复位循环。
 */
export function planStopTitleMarquee({
  scrollWidth,
  clientWidth,
  reducedMotion,
}: StopTitleMarqueePlanInput): StopTitleMarqueePlan {
  const overflow = scrollWidth - clientWidth > 0.5;
  if (!overflow) {
    return { mode: 'static', overflow: false, distance: 0, moveSeconds: 0, totalSeconds: 0 };
  }
  if (reducedMotion) {
    return { mode: 'reduced', overflow: true, distance: 0, moveSeconds: 0, totalSeconds: 0 };
  }
  const distance = scrollWidth - clientWidth + STOP_TITLE_MARQUEE_FADE_PX;
  const moveSeconds = distance / STOP_TITLE_MARQUEE_SPEED_PX_PER_SECOND;
  return {
    mode: 'marquee',
    overflow: true,
    distance,
    moveSeconds,
    totalSeconds:
      STOP_TITLE_MARQUEE_PAUSE_START_SECONDS +
      moveSeconds +
      STOP_TITLE_MARQUEE_PAUSE_END_SECONDS +
      moveSeconds,
  };
}

/** 按实际滚动距离生成纯 CSS transform 关键帧，保证停顿与匀速滚动时间精确。 */
export function buildStopTitleMarqueeKeyframes(
  animationName: string,
  plan: StopTitleMarqueePlan,
): string {
  if (plan.mode !== 'marquee' || plan.totalSeconds <= 0) return '';
  const pauseStartPct =
    (STOP_TITLE_MARQUEE_PAUSE_START_SECONDS / plan.totalSeconds) * 100;
  const moveEndPct =
    ((STOP_TITLE_MARQUEE_PAUSE_START_SECONDS + plan.moveSeconds) / plan.totalSeconds) * 100;
  const holdEndPct =
    ((STOP_TITLE_MARQUEE_PAUSE_START_SECONDS +
      plan.moveSeconds +
      STOP_TITLE_MARQUEE_PAUSE_END_SECONDS) /
      plan.totalSeconds) *
    100;
  const fmt = (value: number): string => value.toFixed(2);
  return `@keyframes ${animationName}{0%,${fmt(pauseStartPct)}%{transform:translateX(0)}${fmt(moveEndPct)}%,${fmt(holdEndPct)}%{transform:translateX(-${fmt(plan.distance)}px)}100%{transform:translateX(0)}}`;
}