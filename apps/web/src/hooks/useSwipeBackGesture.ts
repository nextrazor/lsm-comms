import { classifyTouchAxis, shouldBeginSwipeBack, shouldCommitSwipeBack } from "@lsm/shared/client";
import { type RefObject, useEffect, useRef } from "react";

const SETTLE_MS = 220;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/**
 * Interactive iOS-style edge swipe (≤ 28px from the left edge, phone viewports only):
 * the pane follows the finger and commits `onBack` once past the distance/velocity threshold.
 * Listeners are native + passive so vertical scrolling inside the pane is never blocked.
 * Pass `onBack = undefined` to disable (desktop panes, in-call chat).
 */
export function useSwipeBackGesture(
  targetRef: RefObject<HTMLElement | null>,
  onBack: (() => void) | undefined,
) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const enabled = Boolean(onBack);

  useEffect(() => {
    const el = targetRef.current;
    if (!enabled || !el) return;
    let start: { x: number; y: number; t: number } | null = null;
    let axisLocked = false;
    let settleTimer: number | null = null;

    const apply = (dx: number, animate: boolean) => {
      el.style.transition = animate
        ? `transform ${SETTLE_MS}ms ${EASE}, box-shadow ${SETTLE_MS}ms ${EASE}`
        : "none";
      el.style.transform = dx > 0 ? `translate3d(${dx}px, 0, 0)` : "";
      el.style.boxShadow = dx > 0 ? "-12px 0 28px -12px rgba(0, 0, 0, 0.45)" : "";
    };
    const clearInline = () => {
      el.style.transition = "";
      el.style.transform = "";
      el.style.boxShadow = "";
    };

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t || !shouldBeginSwipeBack(t.clientX, window.innerWidth))
        return;
      start = { x: t.clientX, y: t.clientY, t: performance.now() };
      axisLocked = false;
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!axisLocked) {
        const axis = classifyTouchAxis(dx, dy);
        if (axis === "pending") return;
        if (axis === "vertical" || dx <= 0) {
          start = null;
          return;
        }
        axisLocked = true;
      }
      apply(Math.max(0, dx), false);
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t || !axisLocked) {
        start = null;
        return;
      }
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const commit = shouldCommitSwipeBack(
        dx,
        dy,
        performance.now() - start.t,
        el.clientWidth || window.innerWidth,
      );
      start = null;
      apply(commit ? el.clientWidth || window.innerWidth : 0, true);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        if (!commit) return clearInline();
        onBackRef.current?.();
        // Keep the pane off-screen until React has committed the list view, then reset.
        requestAnimationFrame(() => requestAnimationFrame(clearInline));
      }, SETTLE_MS);
    };
    const onCancel = () => {
      if (start && axisLocked) apply(0, true);
      start = null;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      clearInline();
    };
  }, [enabled, targetRef]);
}
