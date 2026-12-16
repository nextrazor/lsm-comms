import {
  CHAT_LONG_PRESS_MS,
  clampSwipeReplyOffset,
  classifyTouchAxis,
  exceedsLongPressSlop,
  shouldCommitSwipeReply,
  type TouchAxis,
} from "@lsm/shared/client";
import {
  type MouseEvent,
  type TouchEvent as ReactTouchEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { shouldSuppressNativeContextMenu } from "../lib/chatTelegramHelpers";

interface TouchPoint {
  x: number;
  y: number;
}

interface Options {
  enabled: boolean;
  onLongPress: (point: TouchPoint) => void;
  /** When provided, a leftward horizontal swipe reveals a reply indicator and commits a reply. */
  onSwipeReply?: () => void;
}

interface GestureState {
  startX: number;
  startY: number;
  axis: TouchAxis;
  timer: number | null;
  offset: number;
  el: HTMLElement;
}

const SWIPE_PROGRESS_PX = 56;

/**
 * Drag frames bypass React: the row transform and the CSS vars driving `.lsm-swipe-reply-indicator`
 * are written straight to the element, so a swipe never re-renders the message row.
 */
function paintSwipe(el: HTMLElement, offset: number) {
  el.style.transform = offset ? `translateX(${offset}px)` : "";
  el.style.transition = offset ? "none" : "";
  el.style.setProperty("--lsm-swipe-offset", `${offset}px`);
  el.style.setProperty("--lsm-swipe-progress", String(Math.min(1, -offset / SWIPE_PROGRESS_PX)));
}

const haptic = (ms: number) => {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function")
    navigator.vibrate(ms);
};

/**
 * Touch-only gestures for chat rows: long-press (380ms, cancelled by >8px movement so vertical
 * scrolling never opens a menu) and Telegram-style horizontal swipe-to-reply.
 */
export function useMessageTouchGestures({ enabled, onLongPress, onSwipeReply }: Options) {
  const stateRef = useRef<GestureState | null>(null);
  const firedAtRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const optsRef = useRef({ onLongPress, onSwipeReply });
  optsRef.current = { onLongPress, onSwipeReply };

  const clearTimer = useCallback(() => {
    const s = stateRef.current;
    if (s && s.timer !== null) {
      window.clearTimeout(s.timer);
      s.timer = null;
    }
  }, []);

  const scheduleOffset = useCallback((el: HTMLElement, value: number) => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      paintSwipe(el, value);
    });
  }, []);

  const reset = useCallback(() => {
    clearTimer();
    const s = stateRef.current;
    stateRef.current = null;
    // Only rows that were actually dragged get touched; release snaps back via the CSS transition.
    if (s && s.offset !== 0) scheduleOffset(s.el, 0);
  }, [clearTimer, scheduleOffset]);

  useEffect(
    () => () => {
      clearTimer();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [clearTimer],
  );

  const onTouchStart = useCallback(
    (e: ReactTouchEvent<HTMLElement>) => {
      if (!enabled) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const t = e.touches[0];
      if (!t) return;
      const point = { x: t.clientX, y: t.clientY };
      const timer = window.setTimeout(() => {
        const s = stateRef.current;
        if (!s || s.axis === "horizontal") return;
        s.timer = null;
        firedAtRef.current = Date.now();
        haptic(12);
        optsRef.current.onLongPress(point);
      }, CHAT_LONG_PRESS_MS);
      stateRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        axis: "pending",
        timer,
        offset: 0,
        el: e.currentTarget,
      };
    },
    [enabled, reset],
  );

  const onTouchMove = useCallback(
    (e: ReactTouchEvent<HTMLElement>) => {
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const s = stateRef.current;
      const t = e.touches[0];
      if (!s || !t) return;
      const dx = t.clientX - s.startX;
      const dy = t.clientY - s.startY;
      if (exceedsLongPressSlop(dx, dy)) clearTimer();
      if (s.axis === "pending") s.axis = classifyTouchAxis(dx, dy);
      if (s.axis !== "horizontal" || !optsRef.current.onSwipeReply) return;
      const next = clampSwipeReplyOffset(dx);
      if (shouldCommitSwipeReply(next) !== shouldCommitSwipeReply(s.offset)) haptic(8);
      s.offset = next;
      scheduleOffset(s.el, next);
    },
    [clearTimer, reset, scheduleOffset],
  );

  const onTouchEnd = useCallback(() => {
    const s = stateRef.current;
    if (s?.axis === "horizontal" && shouldCommitSwipeReply(s.offset))
      optsRef.current.onSwipeReply?.();
    reset();
  }, [reset]);

  const isContextMenuSuppressed = useCallback(
    () => shouldSuppressNativeContextMenu(firedAtRef.current, Date.now()),
    [],
  );

  /** Swallows the synthetic click that follows a long-press so the row does not also activate. */
  const onClickCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    if (shouldSuppressNativeContextMenu(firedAtRef.current, Date.now())) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  /** Android Chrome fires native `contextmenu` right after touch long-press: swallow it for 650ms. */
  const onContextMenuCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    if (shouldSuppressNativeContextMenu(firedAtRef.current, Date.now())) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return {
    isContextMenuSuppressed,
    handlers: enabled
      ? {
          onTouchStart,
          onTouchMove,
          onTouchEnd,
          onTouchCancel: reset,
          onClickCapture,
          onContextMenuCapture,
        }
      : undefined,
  };
}
