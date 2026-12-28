import { useEffect, useId, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { translate } from '../i18n';
import type { Locale } from '../types/transit';
import { CloseIcon } from './icons';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  locale: Locale;
  children: ReactNode;
  /** 自定义顶部区域（替代默认标题栏）；回调参数须挂到主标题元素的 id 上，并自行渲染 closeButton；第三个参数可用于渲染裸线框关闭按钮并保留 History 栈关闭逻辑 */
  header?: (titleId: string, closeButton: ReactNode, requestClose: () => void) => ReactNode;
}

/** 自定义头部共用的圆形关闭按钮：与收藏操作抽屉的刷新钮同尺寸同底色，保证同一行对齐 */
const HEADER_CLOSE_BUTTON_CLASS =
  'tap-44 pressable inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-fill)] text-[var(--color-text-muted)]';

/**
 * 模块级背景滚动锁引用计数：允许站点详情 -> 路线详情等多层抽屉叠加打开，
 * 仅 0→1 时保存原 overflow，1→0 时恢复，避免提前解锁或永久锁死页面滚动。
 */
let openSheetCount = 0;
let savedBodyOverflow: string | null = null;

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证引用计数
export function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  if (openSheetCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
  }
  openSheetCount += 1;
  document.body.style.overflow = 'hidden';
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证引用计数
export function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined' || openSheetCount === 0) return;
  openSheetCount -= 1;
  if (openSheetCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

/** 下滑关闭阈值：位移 >= 96px，或下滑速度 >= 0.5px/ms 且位移 >= 40px */
export const SHEET_SWIPE_CLOSE_DISTANCE = 96;
export const SHEET_SWIPE_VELOCITY = 0.5;
export const SHEET_SWIPE_MIN_DISTANCE = 40;
export const SHEET_SWIPE_TRANSITION_MS = 280;

const RUBBER_BAND_CONSTANT = 0.55;
const RUBBER_BAND_DIMENSION = 160;

/** 向上拖动时施加 Apple 风格橡皮筋阻尼，向下拖动保持 1:1 跟手。 */
// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证橡皮筋曲线
export function rubberBandOffset(deltaY: number): number {
  if (deltaY >= 0) return deltaY;
  const distance = Math.min(600, Math.abs(deltaY));
  const damped =
    (1 - 1 / ((distance * RUBBER_BAND_CONSTANT) / RUBBER_BAND_DIMENSION + 1)) *
    RUBBER_BAND_DIMENSION;
  return -damped;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证手势判定
export function shouldCloseSheetAfterSwipe(
  deltaY: number,
  deltaX: number,
  velocityY: number,
): boolean {
  if (deltaY <= 0 || deltaY <= Math.abs(deltaX)) return false;
  return (
    deltaY >= SHEET_SWIPE_CLOSE_DISTANCE ||
    (deltaY >= SHEET_SWIPE_MIN_DISTANCE && velocityY >= SHEET_SWIPE_VELOCITY)
  );
}

/**
 * 模块级抽屉 History 栈：
 * 打开时压入一条同 URL 的空历史记录；popstate（返回键/侧滑）只关闭栈顶；
 * 主动关闭仅在自身仍为栈顶条目时调用 history.back()，由 popstate 统一同步关闭状态。
 */
interface SheetHistoryEntry {
  id: string;
  onClose: () => void;
  closed: boolean;
  closedByPopstate: boolean;
  closingByHistory: boolean;
}

const sheetHistoryStack: SheetHistoryEntry[] = [];
let sheetHistorySequence = 0;
let pendingHistoryCloseId: string | null = null;
let listeningWindow: Window | null = null;

function getActiveWindow(): Window | null {
  return typeof window === 'undefined' ? null : window;
}

function getHistorySheetId(win: Window): string | undefined {
  const state = win.history.state as { __hkTransitSheetId?: unknown } | null;
  return state && typeof state.__hkTransitSheetId === 'string' ? state.__hkTransitSheetId : undefined;
}

function handleSheetPopState(): void {
  const win = getActiveWindow();
  const top = sheetHistoryStack[sheetHistoryStack.length - 1];
  if (!win || !top) return;

  // 当前 history 状态仍指向栈顶：不是返回动作（例如前进/无关 history 变化），不关闭
  if (getHistorySheetId(win) === top.id) return;

  const wasPendingActiveClose = pendingHistoryCloseId === top.id;
  if (wasPendingActiveClose) pendingHistoryCloseId = null;

  const index = sheetHistoryStack.lastIndexOf(top);
  if (index === -1 || top.closed) return;
  top.closed = true;
  top.closedByPopstate = !wasPendingActiveClose;
  sheetHistoryStack.splice(index, 1);
  try {
    top.onClose();
  } finally {
    detachPopstateListenerIfIdle();
  }
}

function attachPopstateListener(win: Window): void {
  if (listeningWindow === win) return;
  if (listeningWindow) {
    listeningWindow.removeEventListener('popstate', handleSheetPopState);
  }
  win.addEventListener('popstate', handleSheetPopState);
  listeningWindow = win;
}

function detachPopstateListenerIfIdle(): void {
  if (sheetHistoryStack.length > 0 || !listeningWindow) return;
  listeningWindow.removeEventListener('popstate', handleSheetPopState);
  listeningWindow = null;
  pendingHistoryCloseId = null;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 History 栈
export function createSheetHistoryId(): string {
  sheetHistorySequence += 1;
  return `sheet-${Date.now().toString(36)}-${sheetHistorySequence}`;
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 History 栈
export function openSheetHistory(id: string, onClose: () => void): void {
  sheetHistoryStack.push({
    id,
    onClose,
    closed: false,
    closedByPopstate: false,
    closingByHistory: false,
  });

  const win = getActiveWindow();
  if (!win) return;
  attachPopstateListener(win);
  const currentState = win.history.state;
  const baseState =
    currentState && typeof currentState === 'object'
      ? (currentState as Record<string, unknown>)
      : {};
  try {
    // 保持当前 hash / URL 完全不变，只追加一条可被返回键弹出的空历史记录
    win.history.pushState({ ...baseState, __hkTransitSheetId: id }, '', win.location.href);
  } catch {
    // 极端环境下 history 不可用：仍保留栈内关闭能力，主动关闭会走直接回调兜底
  }
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 History 栈
export function requestSheetHistoryClose(id: string): void {
  const entry = sheetHistoryStack.find((item) => item.id === id);
  if (!entry || entry.closed || entry.closingByHistory) return;

  const win = getActiveWindow();
  const top = sheetHistoryStack[sheetHistoryStack.length - 1];
  if (win && top === entry && getHistorySheetId(win) === id) {
    entry.closingByHistory = true;
    pendingHistoryCloseId = id;
    win.history.back();
    return;
  }

  // 非栈顶或 history 状态已偏离：不误动历史记录，直接关闭自身，避免误关下层
  entry.closed = true;
  const index = sheetHistoryStack.lastIndexOf(entry);
  if (index !== -1) sheetHistoryStack.splice(index, 1);
  try {
    entry.onClose();
  } finally {
    detachPopstateListenerIfIdle();
  }
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 History 栈
export function removeSheetHistory(id: string): void {
  const index = sheetHistoryStack.findIndex((item) => item.id === id);
  if (index !== -1) {
    const [entry] = sheetHistoryStack.splice(index, 1);
    if (entry) entry.closed = true;
  }
  if (pendingHistoryCloseId === id) pendingHistoryCloseId = null;
  detachPopstateListenerIfIdle();
}

// eslint-disable-next-line react-refresh/only-export-components -- 供单元测试验证 History 栈
export function getSheetHistoryIds(): string[] {
  return sheetHistoryStack.map((entry) => entry.id);
}

function isTopSheetHistory(id: string): boolean {
  return sheetHistoryStack[sheetHistoryStack.length - 1]?.id === id;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, [role="button"], [role="tab"], [contenteditable="true"]';

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lastY: number;
  lastTime: number;
  velocityY: number;
  hasSample: boolean;
}

function pointerTime(event: ReactPointerEvent<HTMLElement>): number {
  return typeof event.timeStamp === 'number' && event.timeStamp > 0 ? event.timeStamp : Date.now();
}

/**
 * 当前 Tab 内的底部详情抽屉（站点详情 / 路线站序 / 单站全路线 ETA）。
 * 暖米白抽屉 + 圆角顶部；支持点击遮罩、ESC、顶部下滑手势与系统返回键关闭；打开时锁定背景滚动。
 */
export function BottomSheet({ open, onClose, title, locale, children, header }: BottomSheetProps) {
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const sheetIdRef = useRef<string | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const id = createSheetHistoryId();
    sheetIdRef.current = id;
    openSheetHistory(id, () => onCloseRef.current());
    // 栈内层级越高 z-index 越大，保证即使页面 DOM 顺序不同，后打开的抽屉始终在最上层
    if (containerRef.current) {
      containerRef.current.style.zIndex = String(50 + getSheetHistoryIds().length);
    }
    return () => {
      sheetIdRef.current = null;
      closingRef.current = false;
      dragRef.current = null;
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (snapTimerRef.current !== null) {
        clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      removeSheetHistory(id);
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previouslyFocused = document.activeElement;
    restoreFocusRef.current =
      typeof HTMLElement !== 'undefined' && previouslyFocused instanceof HTMLElement
        ? previouslyFocused
        : null;

    const getFocusable = (): HTMLElement[] => {
      const dialog = dialogRef.current;
      if (!dialog) return [];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
    };

    const focusInitial = (): void => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const preferred = dialog.querySelector<HTMLElement>('[data-sheet-autofocus="true"]');
      const target = preferred ?? getFocusable()[0] ?? dialog;
      target.focus({ preventScroll: true });
    };
    focusInitial();

    const handleKeyDown = (event: KeyboardEvent): void => {
      const id = sheetIdRef.current;
      if (event.key === 'Escape') {
        if (!id) {
          onCloseRef.current();
          return;
        }
        if (!isTopSheetHistory(id)) return;
        event.preventDefault();
        requestSheetHistoryClose(id);
        return;
      }
      if (event.key !== 'Tab') return;
      // 多层叠加时仅栈顶抽屉处理焦点循环，避免底层抽屉抢占焦点
      if (id && !isTopSheetHistory(id)) return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    acquireBodyScrollLock();
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      releaseBodyScrollLock();
      const previous = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (previous?.isConnected && typeof previous.focus === 'function') {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const clearSnapTimer = (): void => {
    if (snapTimerRef.current !== null) {
      clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  };

  const clearCloseTimer = (): void => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const SHEET_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const reduceMotion = (): boolean => prefersReducedMotion();

  const resetDragStyles = (animate: boolean): void => {
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    clearSnapTimer();
    if (!dialog) return;
    if (!animate || reduceMotion()) {
      dialog.style.transition = '';
      dialog.style.transform = '';
      if (backdrop) {
        backdrop.style.transition = '';
        backdrop.style.opacity = '';
      }
      return;
    }
    dialog.style.transition = `transform ${SHEET_SWIPE_TRANSITION_MS}ms ${SHEET_EASE}`;
    dialog.style.transform = 'translateY(0px)';
    if (backdrop) {
      backdrop.style.transition = `opacity ${SHEET_SWIPE_TRANSITION_MS}ms ${SHEET_EASE}`;
      backdrop.style.opacity = '1';
    }
    snapTimerRef.current = setTimeout(() => {
      snapTimerRef.current = null;
      dialog.style.transition = '';
      dialog.style.transform = '';
      if (backdrop) {
        backdrop.style.transition = '';
        backdrop.style.opacity = '';
      }
    }, SHEET_SWIPE_TRANSITION_MS);
  };

  const requestClose = (): void => {
    const id = sheetIdRef.current;
    if (!id) {
      onCloseRef.current();
      return;
    }
    requestSheetHistoryClose(id);
  };

  const animateCloseAndRequest = (): void => {
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    closingRef.current = true;
    clearCloseTimer();
    clearSnapTimer();
    if (!dialog || reduceMotion()) {
      requestClose();
      return;
    }
    // 从当前拖拽位移直接接续到完全关闭，避免松手后先跳回原位
    dialog.style.transition = `transform ${SHEET_SWIPE_TRANSITION_MS}ms ${SHEET_EASE}`;
    dialog.style.transform = 'translateY(100%)';
    if (backdrop) {
      backdrop.style.transition = `opacity ${SHEET_SWIPE_TRANSITION_MS}ms ${SHEET_EASE}`;
      backdrop.style.opacity = '0';
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      requestClose();
    }, SHEET_SWIPE_TRANSITION_MS);
  };

  const applyDragOffset = (visualOffsetY: number): void => {
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    if (!dialog) return;
    dialog.style.transform = `translateY(${visualOffsetY}px)`;
    if (backdrop) {
      const height = dialog.offsetHeight || 420;
      const progress = Math.min(1, Math.max(0, visualOffsetY / height));
      backdrop.style.opacity = String(1 - progress);
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (closingRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) return;
    if (!dialogRef.current) return;
    clearCloseTimer();
    clearSnapTimer();
    const now = pointerTime(event);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: now,
      lastY: event.clientY,
      lastTime: now,
      velocityY: 0,
      hasSample: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器/测试环境不支持 pointer capture，退化为普通事件跟踪
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - session.startX;
    const deltaY = event.clientY - session.startY;
    if (Math.abs(deltaX) > 6 && Math.abs(deltaX) > Math.abs(deltaY)) {
      // 明确横向手势不接管抽屉
      dragRef.current = null;
      resetDragStyles(false);
      return;
    }
    if (Math.abs(deltaY) <= Math.abs(deltaX)) return;
    const now = pointerTime(event);
    const dt = now - session.lastTime;
    if (dt > 0) {
      const instantVelocity = (event.clientY - session.lastY) / dt;
      session.velocityY = session.hasSample
        ? session.velocityY * 0.3 + instantVelocity * 0.7
        : instantVelocity;
      session.hasSample = true;
      session.lastY = event.clientY;
      session.lastTime = now;
    }
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    if (dialog) dialog.style.transition = 'none';
    if (backdrop) backdrop.style.transition = 'none';
    applyDragOffset(rubberBandOffset(deltaY));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore pointer capture release errors
    }
    if (closingRef.current) return;

    const deltaX = cancelled ? 0 : event.clientX - session.startX;
    const rawDeltaY = cancelled ? 0 : event.clientY - session.startY;
    const deltaY = Math.max(0, rawDeltaY);
    const elapsedMs = Math.max(1, pointerTime(event) - session.startTime);
    const averageVelocity = deltaY / elapsedMs;
    const velocityY = cancelled
      ? 0
      : session.hasSample && rawDeltaY > 0
        ? Math.max(0, session.velocityY)
        : averageVelocity;

    const projectedDeltaY = deltaY + velocityY * 180;
    const shouldClose =
      !cancelled &&
      (shouldCloseSheetAfterSwipe(deltaY, deltaX, velocityY) ||
        (deltaY >= 24 && velocityY >= 0.35 && projectedDeltaY >= SHEET_SWIPE_CLOSE_DISTANCE));
    if (shouldClose) {
      animateCloseAndRequest();
    } else {
      resetDragStyles(true);
    }
  };

  if (!open) return null;

  const dragProps = {
    'data-sheet-drag-region': 'true',
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => finishDrag(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => finishDrag(event, true),
    style: { touchAction: 'none' as const },
  };

  const sheet = (
    <div ref={containerRef} className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        ref={backdropRef}
        type="button"
        tabIndex={-1}
        aria-label={translate(locale, 'common.close')}
        onClick={requestClose}
        className="absolute inset-0 bg-black/40"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative z-10 flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[var(--color-bg)] shadow-[0_-8px_30px_rgba(17,24,39,0.16)] focus:outline-none"
      >
        {header ? (
          <div
            {...dragProps}
            className="touch-none border-b border-[var(--color-divider)] px-4 pt-3 pb-2 select-none"
          >
            <div className="flex h-4 items-center justify-center">
              <span
                aria-hidden="true"
                className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20"
              />
            </div>
            {header(
              titleId,
              <button
                type="button"
                data-sheet-autofocus="true"
                onClick={requestClose}
                aria-label={translate(locale, 'common.close')}
                title={translate(locale, 'common.close')}
                className={HEADER_CLOSE_BUTTON_CLASS}
              >
                <CloseIcon className="h-4 w-4" />
              </button>,
              requestClose,
            )}
          </div>
        ) : (
          <div
            {...dragProps}
            className="touch-none border-b border-[var(--color-divider)] px-5 pt-3 pb-2 select-none"
          >
            <div className="flex h-4 items-center justify-center">
              <span
                aria-hidden="true"
                className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <h2
                id={titleId}
                className="min-w-0 truncate text-[17px] font-extrabold text-[var(--color-text)]"
              >
                {title}
              </h2>
              <button
                type="button"
                data-sheet-autofocus="true"
                onClick={requestClose}
                aria-label={translate(locale, 'common.close')}
                className="pressable -mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          style={{ overscrollBehaviorY: 'contain' }}
        >
          {children}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return sheet;
  return createPortal(sheet, document.body);
}
