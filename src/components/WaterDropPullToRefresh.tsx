import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';

/* -------------------------------------------------------------------------- */
/* 常量与物理公式                                                              */
/* -------------------------------------------------------------------------- */

export const SNAP_PULL = 88;
export const MAX_PULL = 126;
export const REST_PULL = 66;
export const SNAP_RELEASE_TRIGGER = SNAP_PULL * 0.92;
export const PULL_DAMPING_DENOMINATOR = 165;
export const RELEASE_DURATION_MS = 280;
export const SNAP_DURATION_MS = 520;
export const DONE_HOLD_MS = 550;
export const CLOSE_DURATION_MS = 340;
export const SATELLITE_PHASE_RATIO = 0.42;
export const GESTURE_LOCK_PX = 4;
export const VERTICAL_DOMINANCE_RATIO = 1.2;

export type WaterDropPhase =
  | 'idle'
  | 'pulling'
  | 'releasing'
  | 'snapping'
  | 'refreshing'
  | 'done'
  | 'closing';

export interface WaterDropSnapshot {
  phase: WaterDropPhase;
  /** 当前列表内容位移（px），仅通过 translate3d(0, pull, 0) 驱动 */
  pull: number;
  /** 当前阶段进度 0..1 */
  progress: number;
  /** 刷新旋转环角度（弧度） */
  spin: number;
  reducedMotion: boolean;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证空闲快照
export function createIdleWaterDropSnapshot(reducedMotion = false): WaterDropSnapshot {
  return { phase: 'idle', pull: 0, progress: 0, spin: 0, reducedMotion };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(k: number): number {
  return 1 - (1 - clamp01(k)) ** 3;
}

function easeInOutCubic(k: number): number {
  const x = clamp01(k);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** 阻尼位移：pull = MAX_PULL * (1 - exp(-dy / 165)) */
// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证阻尼公式
export function dampedPull(dy: number): number {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  return MAX_PULL * (1 - Math.exp(-dy / PULL_DAMPING_DENOMINATOR));
}

export interface StretchGeometry {
  t: number;
  baseHalf: number;
  r: number;
  cy: number;
  neckHalf: number;
}

/** 拉丝阶段几何：水滴紧贴顶栏底边 y = 0，颈部随张力收细至 ~0.72px 半宽 */
// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证拉丝几何
export function computeStretchGeometry(pull: number): StretchGeometry {
  const clampedPull = Math.min(MAX_PULL, Math.max(0, pull));
  const t = Math.min(1, clampedPull / SNAP_PULL);
  const baseHalf = 52 * (1 - 0.16 * Math.pow(t, 1.35));
  const r = 6.2 + 10.2 * Math.pow(t, 0.72);
  const cy = Math.max(r * 0.4, clampedPull - r - 8);
  const neckHalf =
    t < 0.22
      ? r * 0.94
      : Math.max(0.72, (1 - Math.pow((t - 0.22) / 0.78, 0.78)) * 10.5 + 0.72);
  return { t, baseHalf, r, cy, neckHalf };
}

export interface SnapMotion {
  /** 顶边残留液面阻尼回弹 */
  osc: number;
  /** 体积守恒晃动：sy = 1 + 0.17 * exp(-5.4k) * sin(15.5k)，sx = 1 / sy */
  sy: number;
  sx: number;
  /** 主水珠尖尾长度（px），从 22px 迅速收拢 */
  tailPx: number;
  /** 卫星子液滴阶段进度（前 42%），>1 表示已消失 */
  satelliteK: number;
  /** 轻量扩散波纹环扩散量 0..1 */
  ripple: number;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证断开晃动
export function computeSnapMotion(progress: number): SnapMotion {
  const k = clamp01(progress);
  const osc = Math.exp(-5.6 * k) * Math.cos(13.5 * k);
  const sy = 1 + 0.17 * Math.exp(-5.4 * k) * Math.sin(15.5 * k);
  const tailPx = 22 * Math.max(0, 1 - easeOutCubic(Math.min(1, k / 0.32)));
  const satelliteK = k / SATELLITE_PHASE_RATIO;
  const ripple = easeOutCubic(k);
  return { osc, sy, sx: 1 / sy, tailPx, satelliteK, ripple };
}

/* -------------------------------------------------------------------------- */
/* 视觉规范：Web 冰川雾蓝 / Android Native 冰透琉璃                             */
/* -------------------------------------------------------------------------- */

export type WaterDropVariant = 'glacier' | 'glass';

export interface WaterDropPalette {
  dark: boolean;
  gradientId: string;
  gradient: {
    cx: string;
    cy: string;
    r: string;
    stops: readonly (readonly [string, string, number?])[];
  };
  shadow: string;
  icon: string;
  track: string;
  accent: string;
  edgeStroke: string;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证浅色调色板
export const LIGHT_WATER_DROP_PALETTE: WaterDropPalette = {
  dark: false,
  gradientId: 'dropGradient',
  gradient: {
    cx: '38%',
    cy: '28%',
    r: '76%',
    stops: [
      ['0%', '#eef5fc'],
      ['34%', '#9cb7d1'],
      ['70%', '#537291'],
      ['100%', '#283d54'],
    ],
  },
  shadow: 'drop-shadow(0 8px 15px rgba(40,61,84,0.20))',
  icon: '#ffffff',
  track: 'rgba(255,255,255,0.34)',
  accent: '#3a5775',
  edgeStroke: 'url(#rimHighlight)',
};

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证深色调色板
export const DARK_WATER_DROP_PALETTE: WaterDropPalette = {
  dark: true,
  gradientId: 'dropGradient',
  gradient: {
    cx: '36%',
    cy: '26%',
    r: '78%',
    stops: [
      ['0%', '#f6f9fd'],
      ['36%', '#b5cce3'],
      ['72%', '#6888a8'],
      ['100%', '#314761'],
    ],
  },
  shadow: 'drop-shadow(0 9px 18px rgba(48,76,108,0.42))',
  icon: '#1a2838',
  track: 'rgba(26,40,56,0.22)',
  accent: '#9eb8d2',
  edgeStroke: 'url(#rimHighlight)',
};

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 Android 浅色冰透琉璃
export const LIGHT_GLASS_WATER_DROP_PALETTE: WaterDropPalette = {
  dark: false,
  gradientId: 'glassDropGradient',
  gradient: {
    cx: '36%',
    cy: '28%',
    r: '78%',
    stops: [
      ['0%', '#ffffff', 0.98],
      ['44%', '#c9e2ff', 0.72],
      ['78%', '#4e8fe0', 0.76],
      ['100%', '#1e4fa3', 0.88],
    ],
  },
  shadow: 'drop-shadow(0 8px 16px rgba(30,79,163,0.22))',
  icon: '#ffffff',
  track: 'rgba(255,255,255,0.34)',
  accent: '#214d8d',
  edgeStroke: 'rgba(255,255,255,0.75)',
};

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 Android 深色冰透琉璃
export const DARK_GLASS_WATER_DROP_PALETTE: WaterDropPalette = {
  dark: true,
  gradientId: 'glassDropGradient',
  gradient: {
    cx: '36%',
    cy: '26%',
    r: '78%',
    stops: [
      ['0%', '#f0f7ff', 0.95],
      ['42%', '#8ec5ff', 0.74],
      ['80%', '#2f70d6', 0.82],
      ['100%', '#143a7a', 0.92],
    ],
  },
  shadow: 'drop-shadow(0 8px 18px rgba(47,112,214,0.38))',
  icon: '#ffffff',
  track: 'rgba(255,255,255,0.34)',
  accent: '#7daef2',
  edgeStroke: 'rgba(255,255,255,0.75)',
};

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证边缘高光
export const RIM_HIGHLIGHT_STOPS = [
  ['0%', 'rgba(255,255,255,0.72)'],
  ['55%', 'rgba(255,255,255,0.12)'],
  ['100%', 'rgba(255,255,255,0.28)'],
] as const;

interface CapacitorEnvironmentWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

/** 仅探测 window.Capacitor，不引入 @capacitor/core 运行时依赖 */
function detectWaterDropVariant(): WaterDropVariant {
  if (typeof window === 'undefined') return 'glacier';
  try {
    const capacitor = (window as unknown as CapacitorEnvironmentWindow).Capacitor;
    return capacitor?.isNativePlatform?.() === true ? 'glass' : 'glacier';
  } catch {
    return 'glacier';
  }
}

function resolveWaterDropPalette(variant: WaterDropVariant, dark: boolean): WaterDropPalette {
  if (variant === 'glass') {
    return dark ? DARK_GLASS_WATER_DROP_PALETTE : LIGHT_GLASS_WATER_DROP_PALETTE;
  }
  return dark ? DARK_WATER_DROP_PALETTE : LIGHT_WATER_DROP_PALETTE;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证刷新中三语文案
export function waterDropStatusText(locale: Locale, phase: WaterDropPhase): string | null {
  if (phase === 'refreshing') return translate(locale, 'waterdrop.syncing');
  return null;
}

/* -------------------------------------------------------------------------- */
/* 纯逻辑状态机：手势、实时断开、刷新 Promise 生命周期                           */
/* -------------------------------------------------------------------------- */

export interface FrameScheduler {
  now(): number;
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(handle: number): void;
}

function fallbackNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

const defaultFrameScheduler: FrameScheduler = {
  now: fallbackNow,
  requestFrame: (callback) => {
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(callback);
    }
    if (typeof window !== 'undefined') {
      return window.setTimeout(() => callback(fallbackNow()), 16);
    }
    return 0;
  },
  cancelFrame: (handle) => {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(handle);
    } else if (typeof window !== 'undefined') {
      window.clearTimeout(handle);
    }
  },
};

export interface BeginGestureInput {
  scrollTop: number;
  x: number;
  y: number;
  disabled?: boolean;
}

export interface WaterDropControllerOptions {
  onRefresh: () => Promise<void> | void;
  reducedMotion?: boolean;
  onUpdate?: (snapshot: WaterDropSnapshot) => void;
  onHaptic?: () => void;
  scheduler?: FrameScheduler;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试注入调度器验证状态机
export class WaterDropRefreshController {
  private readonly onRefresh: () => Promise<void> | void;
  private readonly onUpdate?: (snapshot: WaterDropSnapshot) => void;
  private readonly onHaptic?: () => void;
  private readonly scheduler: FrameScheduler;
  private reducedMotion: boolean;
  private snapshot: WaterDropSnapshot;

  private tracking = false;
  private axis: 'none' | 'vertical' | 'ignored' = 'none';
  private startX = 0;
  private startY = 0;
  private phaseStart = 0;
  private phaseStartPull = 0;
  private spinStart = 0;
  private refreshResolved = false;
  private generation = 0;
  private rafId: number | null = null;

  constructor(options: WaterDropControllerOptions) {
    this.onRefresh = options.onRefresh;
    this.onUpdate = options.onUpdate;
    this.onHaptic = options.onHaptic;
    this.scheduler = options.scheduler ?? defaultFrameScheduler;
    this.reducedMotion = options.reducedMotion ?? false;
    this.snapshot = createIdleWaterDropSnapshot(this.reducedMotion);
  }

  getSnapshot(): WaterDropSnapshot {
    return this.snapshot;
  }

  setReducedMotion(next: boolean): void {
    if (this.reducedMotion === next) return;
    this.reducedMotion = next;
    if (this.snapshot.phase === 'idle') {
      this.emit({ ...this.snapshot, reducedMotion: next });
    }
  }

  /**
   * 手势开始：仅当滚动容器在顶部且当前空闲时接管候选。
   * 真正是否进入下拉需由 moveGesture 验证向下且 |dy| > |dx| * 1.2。
   */
  beginGesture({ scrollTop, x, y, disabled = false }: BeginGestureInput): boolean {
    if (disabled || scrollTop > 0.5 || this.snapshot.phase !== 'idle') return false;
    this.tracking = true;
    this.axis = 'none';
    this.startX = x;
    this.startY = y;
    return true;
  }

  /** 返回是否已由本组件接管（接管时调用方应阻止原生滚动） */
  moveGesture(x: number, y: number, scrollTop = 0): boolean {
    if (!this.tracking) return false;
    const phase = this.snapshot.phase;
    if (phase !== 'idle' && phase !== 'pulling') return false;

    if (scrollTop > 0.5) {
      if (phase === 'pulling') {
        this.tracking = false;
        this.axis = 'none';
        this.startRelease();
      }
      return false;
    }

    if (this.axis === 'ignored') return false;

    if (this.axis === 'vertical') {
      const dy = y - this.startY;
      if (dy <= 0) {
        this.emitPull(0);
        return true;
      }
      const pull = dampedPull(dy);
      if (pull >= SNAP_PULL) {
        this.emitPull(pull);
        this.triggerBreak();
        return true;
      }
      this.emitPull(pull);
      return true;
    }

    const dx = x - this.startX;
    const dy = y - this.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < GESTURE_LOCK_PX && absY < GESTURE_LOCK_PX) return false;

    if (dy > 0 && absY > absX * VERTICAL_DOMINANCE_RATIO) {
      this.axis = 'vertical';
      const pull = dampedPull(dy);
      if (pull >= SNAP_PULL) {
        this.emitPull(pull);
        this.triggerBreak();
        return true;
      }
      this.emitPull(pull);
      return true;
    }

    // 横向滑动、向上拖拽或方向不明确：锁定忽略，避免误触下拉刷新/抢走原生手势
    this.axis = 'ignored';
    return false;
  }

  endGesture(): void {
    if (!this.tracking) return;
    const axis = this.axis;
    this.tracking = false;
    this.axis = 'none';
    if (axis !== 'vertical' || this.snapshot.phase !== 'pulling') return;
    if (this.snapshot.pull >= SNAP_RELEASE_TRIGGER) {
      this.triggerBreak();
    } else {
      this.startRelease();
    }
  }

  cancelGesture(): void {
    if (!this.tracking) return;
    const wasPulling = this.snapshot.phase === 'pulling';
    this.tracking = false;
    this.axis = 'none';
    if (wasPulling) this.startRelease();
  }

  /** 组件卸载：取消 rAF 与代际，重置位移，防止回调泄漏/残留位移 */
  dispose(): void {
    this.generation += 1;
    this.stopFrame();
    this.tracking = false;
    this.axis = 'none';
    this.snapshot = createIdleWaterDropSnapshot(this.reducedMotion);
  }

  private emit(next: WaterDropSnapshot): void {
    this.snapshot = next;
    this.onUpdate?.(next);
  }

  private emitPull(pull: number): void {
    this.emit({
      phase: 'pulling',
      pull,
      progress: 0,
      spin: 0,
      reducedMotion: this.reducedMotion,
    });
  }

  private triggerBreak(): void {
    if (this.snapshot.phase !== 'pulling') return;
    const startPull = this.snapshot.pull;
    this.tracking = false;
    this.axis = 'none';
    this.onHaptic?.();

    const generation = ++this.generation;
    this.refreshResolved = false;
    this.spinStart = this.scheduler.now();
    this.phaseStart = this.spinStart;
    this.phaseStartPull = startPull;

    if (this.reducedMotion) {
      this.emit({
        phase: 'refreshing',
        pull: REST_PULL,
        progress: 0,
        spin: 0,
        reducedMotion: true,
      });
      this.scheduleFrame();
    } else {
      this.emit({
        phase: 'snapping',
        pull: startPull,
        progress: 0,
        spin: 0,
        reducedMotion: false,
      });
      this.scheduleFrame();
    }
    this.startRefresh(generation);
  }

  private startRefresh(generation: number): void {
    let result: Promise<void> | void;
    try {
      result = this.onRefresh();
    } catch {
      this.onRefreshSettled(generation);
      return;
    }
    Promise.resolve(result).then(
      () => this.onRefreshSettled(generation),
      () => this.onRefreshSettled(generation),
    );
  }

  private onRefreshSettled(generation: number): void {
    if (generation !== this.generation || this.refreshResolved) return;
    this.refreshResolved = true;
    if (this.snapshot.phase === 'refreshing') {
      this.phaseStart = this.scheduler.now();
      this.emit({
        phase: 'done',
        pull: REST_PULL,
        progress: 0,
        spin: this.snapshot.spin,
        reducedMotion: this.reducedMotion,
      });
      this.scheduleFrame();
    }
    // phase === 'snapping' 时由 rAF 在 520ms 结束时读取 refreshResolved 并进入 done
  }

  private startRelease(): void {
    const startPull = this.snapshot.pull;
    if (startPull <= 0.25) {
      this.finishIdle(this.generation);
      return;
    }
    this.phaseStart = this.scheduler.now();
    this.phaseStartPull = startPull;
    this.emit({
      phase: 'releasing',
      pull: startPull,
      progress: 0,
      spin: 0,
      reducedMotion: this.reducedMotion,
    });
    this.scheduleFrame();
  }

  private finishIdle(generation: number): void {
    if (generation !== this.generation) return;
    this.stopFrame();
    this.tracking = false;
    this.axis = 'none';
    this.emit(createIdleWaterDropSnapshot(this.reducedMotion));
  }

  private scheduleFrame(): void {
    if (this.rafId !== null) return;
    const generation = this.generation;
    this.rafId = this.scheduler.requestFrame((time) => {
      this.rafId = null;
      if (generation !== this.generation) return;
      this.onFrame(time);
    });
  }

  private stopFrame(): void {
    if (this.rafId === null) return;
    this.scheduler.cancelFrame(this.rafId);
    this.rafId = null;
  }

  private onFrame(time: number): void {
    const phase = this.snapshot.phase;
    if (phase === 'snapping') {
      const k = clamp01((time - this.phaseStart) / SNAP_DURATION_MS);
      const pull =
        this.phaseStartPull + (REST_PULL - this.phaseStartPull) * easeOutCubic(k);
      const spin = ((time - this.spinStart) / 700) * Math.PI * 2;
      this.emit({
        phase: 'snapping',
        pull,
        progress: k,
        spin,
        reducedMotion: false,
      });
      if (k < 1) {
        this.scheduleFrame();
        return;
      }
      this.phaseStart = time;
      if (this.refreshResolved) {
        this.emit({
          phase: 'done',
          pull: REST_PULL,
          progress: 0,
          spin,
          reducedMotion: false,
        });
      } else {
        this.emit({
          phase: 'refreshing',
          pull: REST_PULL,
          progress: 0,
          spin,
          reducedMotion: false,
        });
      }
      this.scheduleFrame();
      return;
    }

    if (phase === 'refreshing') {
      const spin = ((time - this.spinStart) / 700) * Math.PI * 2;
      this.emit({ ...this.snapshot, spin });
      this.scheduleFrame();
      return;
    }

    if (phase === 'done') {
      const k = clamp01((time - this.phaseStart) / DONE_HOLD_MS);
      if (k < 1) {
        this.emit({ ...this.snapshot, progress: k });
        this.scheduleFrame();
        return;
      }
      this.phaseStart = time;
      this.phaseStartPull = REST_PULL;
      this.emit({
        ...this.snapshot,
        phase: 'closing',
        pull: REST_PULL,
        progress: 0,
      });
      this.scheduleFrame();
      return;
    }

    if (phase === 'closing') {
      const k = clamp01((time - this.phaseStart) / CLOSE_DURATION_MS);
      const pull = Math.max(0, REST_PULL * (1 - easeInOutCubic(k)));
      if (k < 1) {
        this.emit({ ...this.snapshot, pull, progress: k });
        this.scheduleFrame();
        return;
      }
      this.finishIdle(this.generation);
      return;
    }

    if (phase === 'releasing') {
      const k = clamp01((time - this.phaseStart) / RELEASE_DURATION_MS);
      const bounce = 1 + 0.05 * Math.sin(9 * k) * Math.exp(-4.5 * k);
      const pull = Math.max(0, this.phaseStartPull * (1 - easeOutCubic(k)) * bounce);
      if (k < 1) {
        this.emit({ ...this.snapshot, pull, progress: k });
        this.scheduleFrame();
        return;
      }
      this.finishIdle(this.generation);
    }
  }
}

// eslint-disable-next-line react-refresh/only-export-components -- 供组件与测试读取减动效偏好
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/* -------------------------------------------------------------------------- */
/* 主题与减动效检测                                                            *//* -------------------------------------------------------------------------- */


function prefersDarkMode(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function useMediaPreference(kind: 'dark' | 'reduced', initial: () => boolean): boolean {
  const [matches, setMatches] = useState(initial);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const query =
      kind === 'dark' ? '(prefers-color-scheme: dark)' : '(prefers-reduced-motion: reduce)';
    const media = window.matchMedia(query);
    const handleChange = (): void => setMatches(media.matches);
    handleChange();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
      return () => media.removeEventListener('change', handleChange);
    }
    if (typeof media.addListener === 'function') {
      media.addListener(handleChange);
      return () => media.removeListener(handleChange);
    }
    return undefined;
  }, [kind]);
  return matches;
}

/* -------------------------------------------------------------------------- */
/* SVG 水滴渲染                                                                */
/* -------------------------------------------------------------------------- */

const SVG_WIDTH = 140;
const SVG_CENTER_X = SVG_WIDTH / 2;

export interface WaterDropIndicatorProps {
  snapshot: WaterDropSnapshot;
  palette: WaterDropPalette;
}

/**
 * 单独导出便于单测直接校验浅/深色渐变与 reduced-motion 降级渲染。
 */
export function WaterDropIndicator({ snapshot, palette }: WaterDropIndicatorProps) {
  const { phase, pull, progress, spin, reducedMotion } = snapshot;
  const restGeometry = computeStretchGeometry(REST_PULL);
  const geometry = reducedMotion ? restGeometry : computeStretchGeometry(pull);
  const cx = SVG_CENTER_X;
  const { r, cy } = geometry;

  const reducedSimple =
    reducedMotion &&
    (phase === 'refreshing' || phase === 'done' || phase === 'closing');
  const svgHeight = reducedSimple
    ? 74
    : Math.max(74, Math.ceil(geometry.cy + geometry.r + 14));

  const showSpinner = phase === 'snapping' || phase === 'refreshing';
  const showCheck = phase === 'done' || phase === 'closing';
  const spinning = showSpinner && !reducedMotion ? (spin * 180) / Math.PI : 0;

  const icon = (): ReactNode => {
    if (showSpinner) {
      return (
        <g transform={`translate(${cx} ${cy}) rotate(${spinning})`} data-waterdrop-icon="spinner">
          <circle r={7.5} fill="none" stroke={palette.track} strokeWidth={1.35} />
          <path
            d="M 0 -7.5 A 7.5 7.5 0 0 1 7.5 0"
            fill="none"
            stroke={palette.icon}
            strokeWidth={1.35}
            strokeLinecap="round"
          />
        </g>
      );
    }
    if (showCheck) {
      return (
        <g transform={`translate(${cx} ${cy})`} data-waterdrop-icon="check">
          <circle r={7.5} fill="none" stroke={palette.track} strokeWidth={1.35} />
          <path
            d="M -3.4 0.2 L -0.9 2.7 L 3.9 -3"
            fill="none"
            stroke={palette.icon}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    }
    return null;
  };

  const defs = (
    <defs>
      <radialGradient
        id={palette.gradientId}
        cx={palette.gradient.cx}
        cy={palette.gradient.cy}
        r={palette.gradient.r}
      >
        {palette.gradient.stops.map(([offset, color, opacity]) => (
          <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
        ))}
      </radialGradient>
      <linearGradient id="rimHighlight" x1="0%" y1="0%" x2="100%" y2="100%">
        {RIM_HIGHLIGHT_STOPS.map(([offset, color]) => (
          <stop key={offset} offset={offset} stopColor={color} />
        ))}
      </linearGradient>
      <radialGradient id="dropGlint" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="rgba(255,255,255,0.92)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </radialGradient>
    </defs>
  );

  if (reducedSimple) {
    return (
      <svg
        width={SVG_WIDTH}
        height={svgHeight}
        viewBox={`0 0 ${SVG_WIDTH} ${svgHeight}`}
        fill="none"
        aria-hidden="true"
        focusable="false"
        data-waterdrop-reduced="true"
        style={{ overflow: 'visible' }}
      >
        {defs}
        <g style={{ filter: palette.shadow }}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill={`url(#${palette.gradientId})`}
            stroke={palette.edgeStroke}
            strokeWidth={0.65}
          />
        </g>
        {icon()}
      </svg>
    );
  }

  const snapping = phase === 'snapping';
  const snap = computeSnapMotion(progress);
  const stretching = phase === 'pulling' || phase === 'releasing';
  const showNeck = stretching;
  const lineOpacity =
    phase === 'pulling'
      ? Math.min(1, geometry.t)
      : phase === 'releasing'
        ? Math.min(1, geometry.t) * 0.6
        : snapping
          ? Math.max(0, 1 - progress)
          : 0;

  const neckEndY = Math.max(10, cy - r * 0.55);
  const neckPath = `M ${cx - geometry.baseHalf} 0
    C ${cx - geometry.baseHalf * 0.45} ${neckEndY * 0.18}, ${cx - geometry.neckHalf * 1.4} ${neckEndY * 0.58}, ${cx - geometry.neckHalf} ${neckEndY}
    L ${cx + geometry.neckHalf} ${neckEndY}
    C ${cx + geometry.neckHalf * 1.4} ${neckEndY * 0.58}, ${cx + geometry.baseHalf * 0.45} ${neckEndY * 0.18}, ${cx + geometry.baseHalf} 0 Z`;

  const residualRx = Math.max(
    0.6,
    geometry.baseHalf * (0.45 + 0.55 * snap.osc) * (1 - 0.55 * progress),
  );
  const residualRy = Math.max(0.5, 1.4 + 2.2 * (1 - progress) + 1.1 * snap.osc);

  return (
    <svg
      width={SVG_WIDTH}
      height={svgHeight}
      viewBox={`0 0 ${SVG_WIDTH} ${svgHeight}`}
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-waterdrop-reduced="false"
      data-waterdrop-phase={phase}
      style={{ overflow: 'visible' }}
    >
      {defs}

      {/* 顶边随张力渐显的极细高光线 */}
      <line
        x1={cx - geometry.baseHalf - 10}
        x2={cx + geometry.baseHalf + 10}
        y1={0.6}
        y2={0.6}
        stroke={palette.accent}
        strokeWidth={0.75}
        strokeLinecap="round"
        opacity={lineOpacity * 0.78}
      />

      {showNeck && !reducedMotion ? (
        <g style={{ filter: palette.shadow }}>
          <path
            d={neckPath}
            fill={`url(#${palette.gradientId})`}
            stroke={palette.edgeStroke}
            strokeWidth={0.65}
            data-waterdrop-neck="true"
          />
          <ellipse
            cx={cx}
            cy={1.1}
            rx={geometry.baseHalf}
            ry={2.5}
            fill={`url(#${palette.gradientId})`}
            stroke={palette.edgeStroke}
            strokeWidth={0.65}
          />
        </g>
      ) : null}

      {snapping ? (
        <>
          {/* 顶边残留液面：阻尼回弹 */}
          <ellipse
            cx={cx}
            cy={1.1}
            rx={residualRx}
            ry={residualRy}
            fill={`url(#${palette.gradientId})`}
            stroke={palette.edgeStroke}
            strokeWidth={0.65}
            opacity={Math.max(0, 1 - progress)}
          />
          {/* 前 42%：微小卫星子液滴向上回吸到顶边并消失 */}
          {snap.satelliteK <= 1 ? (
            <circle
              cx={cx + 4 * Math.sin(Math.PI * snap.satelliteK)}
              cy={34 * (1 - easeOutCubic(snap.satelliteK))}
              r={3.5 * (1 - 0.45 * snap.satelliteK)}
              fill={`url(#${palette.gradientId})`}
              opacity={1 - snap.satelliteK}
            />
          ) : null}
          {/* 轻量扩散波纹环 */}
          <circle
            cx={cx}
            cy={cy}
            r={r + 8 + snap.ripple * 30}
            fill="none"
            stroke={palette.accent}
            strokeWidth={0.9}
            opacity={0.24 * (1 - progress)}
          />
        </>
      ) : null}

      {phase !== 'idle' ? (
        <g
          style={{ filter: palette.shadow }}
          transform={
            snapping
              ? `translate(${cx} ${cy}) scale(${snap.sx} ${snap.sy}) translate(${-cx} ${-cy})`
              : undefined
          }
        >
          {snapping && snap.tailPx > 0.05 ? (
            <path
              d={`M ${cx - r * 0.34} ${cy - r * 0.55}
                Q ${cx - 1.5} ${cy - r - snap.tailPx * 0.55} ${cx} ${cy - r - snap.tailPx}
                Q ${cx + 1.5} ${cy - r - snap.tailPx * 0.55} ${cx + r * 0.34} ${cy - r * 0.55} Z`}
              fill={`url(#${palette.gradientId})`}
            />
          ) : null}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill={`url(#${palette.gradientId})`}
            stroke={palette.edgeStroke}
            strokeWidth={0.65}
          />
          {/* 左上方弧形镜面高光 */}
          <path
            d={`M ${cx - r * 0.56} ${cy - r * 0.36}
              A ${r * 0.74} ${r * 0.74} 0 0 1 ${cx - r * 0.1} ${cy - r * 0.66}`}
            fill="none"
            stroke="rgba(255,255,255,0.78)"
            strokeWidth={Math.max(0.8, r * 0.065)}
            strokeLinecap="round"
            opacity={0.85}
          />
          {/* 细微高光圆点 */}
          <circle
            cx={cx - r * 0.34}
            cy={cy - r * 0.34}
            r={Math.max(0.8, r * 0.16)}
            fill="url(#dropGlint)"
            data-waterdrop-glint="true"
          />
        </g>
      ) : null}

      {phase !== 'idle' ? icon() : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 手势容器组件                                                                */
/* -------------------------------------------------------------------------- */

export interface WaterDropPullToRefreshProps {
  locale: Locale;
  onRefresh: () => Promise<void> | void;
  children: ReactNode;
  /** 抽屉/详情弹层打开等状态时禁止触发下拉刷新 */
  disabled?: boolean;
  /** 显式覆盖材质：Web 默认 glacier，Android Native 默认 glass */
  variant?: WaterDropVariant;
  className?: string;
}

function getWindowScrollTop(): number {
  if (typeof window === 'undefined') return 0;
  return (
    window.scrollY ||
    document.documentElement?.scrollTop ||
    document.body?.scrollTop ||
    0
  );
}

function triggerHapticFeedback(): void {
  try {
    navigator.vibrate?.(10);
  } catch {
    // 不支持震动的环境静默失败
  }
}

export function WaterDropPullToRefresh({
  locale,
  onRefresh,
  children,
  disabled = false,
  variant,
  className = '',
}: WaterDropPullToRefreshProps) {
  const dark = useMediaPreference('dark', prefersDarkMode);
  const reducedMotion = useMediaPreference('reduced', prefersReducedMotion);
  const [snapshot, setSnapshot] = useState<WaterDropSnapshot>(() =>
    createIdleWaterDropSnapshot(prefersReducedMotion()),
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const controllerRef = useRef<WaterDropRefreshController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = new WaterDropRefreshController({
      onRefresh: () => onRefreshRef.current(),
      reducedMotion,
      onHaptic: triggerHapticFeedback,
      onUpdate: (next) => setSnapshot(next),
    });
  }

  const touchActiveRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    controllerRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    if (!disabled) return;
    controllerRef.current?.cancelGesture();
    const pointerId = activePointerIdRef.current;
    activePointerIdRef.current = null;
    if (pointerId !== null) {
      try {
        rootRef.current?.releasePointerCapture(pointerId);
      } catch {
        // 合成事件环境不支持 pointer capture，忽略
      }
    }
  }, [disabled]);

  useEffect(() => {
    const controller = controllerRef.current;
    const root = rootRef.current;
    const content = contentRef.current;
    if (!controller || !root) return;

    const handleTouchStart = (event: TouchEvent): void => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      touchActiveRef.current = controller.beginGesture({
        scrollTop: getWindowScrollTop(),
        x: touch.clientX,
        y: touch.clientY,
        disabled: disabledRef.current,
      });
    };

    const handleTouchMove = (event: TouchEvent): void => {
      if (!touchActiveRef.current || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      const claimed = controller.moveGesture(
        touch.clientX,
        touch.clientY,
        getWindowScrollTop(),
      );
      if (claimed && event.cancelable) event.preventDefault();
    };

    const handleTouchEnd = (event: TouchEvent): void => {
      if (!touchActiveRef.current) return;
      if (event.touches.length > 0) {
        controller.cancelGesture();
        touchActiveRef.current = false;
        return;
      }
      touchActiveRef.current = false;
      controller.endGesture();
    };

    const handleTouchCancel = (): void => {
      if (!touchActiveRef.current) return;
      touchActiveRef.current = false;
      controller.cancelGesture();
    };

    root.addEventListener('touchstart', handleTouchStart, { passive: true });
    root.addEventListener('touchmove', handleTouchMove, { passive: false });
    root.addEventListener('touchend', handleTouchEnd, { passive: true });
    root.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      root.removeEventListener('touchstart', handleTouchStart);
      root.removeEventListener('touchmove', handleTouchMove);
      root.removeEventListener('touchend', handleTouchEnd);
      root.removeEventListener('touchcancel', handleTouchCancel);
      controller.dispose();
      if (content) {
        content.style.transform = '';
        content.style.willChange = '';
      }
    };
  }, []);

  useEffect(() => {
    const handleWindowPointerUp = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return;
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      controllerRef.current?.endGesture();
    };
    const handleWindowPointerCancel = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') return;
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      controllerRef.current?.cancelGesture();
    };
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    const controller = controllerRef.current;
    if (!controller) return;
    const started = controller.beginGesture({
      scrollTop: getWindowScrollTop(),
      x: event.clientX,
      y: event.clientY,
      disabled: disabledRef.current,
    });
    if (started) activePointerIdRef.current = event.pointerId;
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'mouse') return;
    if (activePointerIdRef.current !== event.pointerId) return;
    const controller = controllerRef.current;
    if (!controller) return;
    const claimed = controller.moveGesture(
      event.clientX,
      event.clientY,
      getWindowScrollTop(),
    );
    if (claimed) {
      if (event.cancelable) event.preventDefault();
      try {
        rootRef.current?.setPointerCapture(event.pointerId);
      } catch {
        // 合成事件环境不支持 pointer capture，忽略
      }
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'mouse') return;
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    try {
      rootRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    controllerRef.current?.endGesture();
  };

  const cancelPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'mouse') return;
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    try {
      rootRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    controllerRef.current?.cancelGesture();
  };

  const resolvedVariant = variant ?? detectWaterDropVariant();
  const palette = resolveWaterDropPalette(resolvedVariant, dark);
  const statusText = waterDropStatusText(locale, snapshot.phase);
  const visible =
    snapshot.phase !== 'idle' && snapshot.pull > 0.01;
  const overlayOpacity = reducedMotion && snapshot.phase === 'pulling'
    ? 0
    : snapshot.phase === 'closing'
      ? Math.max(0, 1 - snapshot.progress)
      : Math.min(1, snapshot.pull / 14);
  const closingScale =
    snapshot.phase === 'closing' ? 1 - 0.35 * snapshot.progress : 1;
  const active = snapshot.phase !== 'idle';
  const contentMoving = active || snapshot.pull > 0.01;

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`}
      data-waterdrop-root="true"
      data-waterdrop-variant={resolvedVariant}
      data-waterdrop-phase={snapshot.phase}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={cancelPointer}
    >
      <div
        aria-hidden={!visible || undefined}
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center"
        style={{ opacity: overlayOpacity }}
      >
        <div
          className="flex flex-col items-center"
          style={
            closingScale !== 1
              ? { transform: `scale(${closingScale})`, transformOrigin: 'top center' }
              : undefined
          }
        >
          <WaterDropIndicator snapshot={{ ...snapshot, reducedMotion }} palette={palette} />
          {statusText ? (
            <span
              role="status"
              aria-live="polite"
              className="mt-0.5 text-center text-[11px] leading-none font-medium tracking-[0.01em]"
              style={{ color: palette.accent, opacity: 0.84 }}
            >
              {statusText}
            </span>
          ) : null}
        </div>
      </div>

      <div
        ref={contentRef}
        data-waterdrop-content="true"
        style={
          contentMoving
            ? {
                transform: `translate3d(0, ${snapshot.pull}px, 0)`,
                willChange: 'transform',
              }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}