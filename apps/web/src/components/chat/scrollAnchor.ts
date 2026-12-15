interface ScrollAnchorRect {
  top: number;
  bottom: number;
}

export interface ScrollAnchorElement {
  getAttribute(name: string): string | null;
  getBoundingClientRect(): ScrollAnchorRect;
}

export interface ScrollAnchorContainer {
  scrollTop: number;
  scrollHeight: number;
  getBoundingClientRect(): ScrollAnchorRect;
  querySelectorAll(
    selector: string,
  ): Iterable<ScrollAnchorElement> | ArrayLike<ScrollAnchorElement>;
  querySelector(selector: string): ScrollAnchorElement | null;
}

export interface VisibleMessageAnchor {
  messageId: string | null;
  offsetTop: number;
  prevScrollTop: number;
  prevScrollHeight: number;
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function captureVisibleMessageAnchor(
  container: ScrollAnchorContainer,
): VisibleMessageAnchor {
  const containerTop = container.getBoundingClientRect().top;
  const nodes = Array.from(container.querySelectorAll("[data-message-id]"));
  let chosen: { id: string; offsetTop: number } | null = null;

  for (const node of nodes) {
    const id = node.getAttribute("data-message-id");
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    const offsetTop = rect.top - containerTop;
    if (rect.bottom > containerTop + 1) {
      chosen = { id, offsetTop };
      break;
    }
    chosen = { id, offsetTop };
  }

  return {
    messageId: chosen?.id ?? null,
    offsetTop: chosen?.offsetTop ?? 0,
    prevScrollTop: container.scrollTop,
    prevScrollHeight: container.scrollHeight,
  };
}

export function restoreVisibleMessageAnchor(
  container: ScrollAnchorContainer,
  anchor: VisibleMessageAnchor,
): boolean {
  if (anchor.messageId) {
    const selector = `[data-message-id="${escapeAttrValue(anchor.messageId)}"]`;
    const target = container.querySelector(selector);
    if (target) {
      const containerTop = container.getBoundingClientRect().top;
      const nextOffsetTop = target.getBoundingClientRect().top - containerTop;
      const delta = nextOffsetTop - anchor.offsetTop;
      if (Math.abs(delta) > 0.5) {
        container.scrollTop += delta;
      }
      return true;
    }
  }

  const heightDelta = container.scrollHeight - anchor.prevScrollHeight;
  if (heightDelta !== 0) {
    container.scrollTop = anchor.prevScrollTop + heightDelta;
  }
  return false;
}

export function shouldAutoScrollOnMessagesChange(
  prevLastId: string | null,
  nextLastId: string | null,
  prevLen: number,
  nextLen: number,
): boolean {
  if (nextLen === 0 || !nextLastId) return false;
  if (prevLen === 0 || !prevLastId) return true;
  return nextLastId !== prevLastId && nextLen >= prevLen;
}

export function hasAppendedTailMessage(
  prevMessages: ReadonlyArray<{ id: string }>,
  nextMessages: ReadonlyArray<{ id: string }>,
): boolean {
  return shouldAutoScrollOnMessagesChange(
    prevMessages[prevMessages.length - 1]?.id ?? null,
    nextMessages[nextMessages.length - 1]?.id ?? null,
    prevMessages.length,
    nextMessages.length,
  );
}

export function scheduleInitialBottomScroll(
  onScroll: () => void,
  shouldContinue: () => boolean,
): () => void {
  let cancelled = false;
  const run = () => {
    if (!cancelled && shouldContinue()) onScroll();
  };
  onScroll();
  const raf = requestAnimationFrame(run);
  const t1 = window.setTimeout(run, 180);
  const t2 = window.setTimeout(run, 500);
  return () => {
    cancelled = true;
    cancelAnimationFrame(raf);
    window.clearTimeout(t1);
    window.clearTimeout(t2);
  };
}

export function getScrollToBottomBehavior(
  container: { scrollHeight: number; scrollTop: number; clientHeight: number } | null,
): ScrollBehavior {
  if (!container) return "smooth";
  return container.scrollHeight - container.scrollTop - container.clientHeight > 1500
    ? "auto"
    : "smooth";
}

export interface ScrollBottomMetrics {
  distBottom: number;
  nearBottom: boolean;
  showScrollDown: boolean;
}

export function computeScrollBottomMetrics(
  container: { scrollHeight: number; scrollTop: number; clientHeight: number },
  opts: {
    hasMoreNewer: boolean;
    sticking?: boolean;
    smoothScrolling?: boolean;
    nearThresholdPx?: number;
    showButtonThresholdPx?: number;
  },
): ScrollBottomMetrics {
  const distBottom = Math.max(
    0,
    container.scrollHeight - container.scrollTop - container.clientHeight,
  );
  const nearThreshold = opts.nearThresholdPx ?? 120;
  const showThreshold = opts.showButtonThresholdPx ?? 120;
  const nearBottom = (distBottom <= nearThreshold || Boolean(opts.sticking)) && !opts.hasMoreNewer;
  const showScrollDown = (!opts.smoothScrolling && distBottom > showThreshold) || opts.hasMoreNewer;
  return { distBottom, nearBottom, showScrollDown };
}

export function observeNearBottomResize(
  container: HTMLElement,
  content: HTMLElement | null,
  canStickToBottom: () => boolean,
  thresholdPx = 120,
  isProgrammaticBottomScroll?: () => boolean,
  onUserScrollUp?: () => void,
  onMetricsChange?: () => void,
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let lastClientHeight = container.clientHeight;
  let lastScrollHeight = container.scrollHeight;
  const observer = new ResizeObserver(() => {
    const wasHidden = lastClientHeight === 0 && container.clientHeight > 0;
    const prevDistBottom = lastScrollHeight - container.scrollTop - lastClientHeight;
    lastClientHeight = container.clientHeight;
    lastScrollHeight = container.scrollHeight;
    const forceStick = (isProgrammaticBottomScroll?.() ?? false) || wasHidden;
    if ((forceStick || prevDistBottom <= thresholdPx) && canStickToBottom()) {
      if (container.scrollHeight - container.scrollTop - container.clientHeight > 1) {
        container.scrollTop = container.scrollHeight;
      }
    }
    onMetricsChange?.();
  });
  observer.observe(container);
  if (content) observer.observe(content);
  const onWheel = onUserScrollUp
    ? (e: WheelEvent) => {
        if (e.deltaY < 0) onUserScrollUp();
      }
    : null;
  const onPointerDown = onUserScrollUp
    ? (e: PointerEvent) => {
        // Clicking/dragging the vertical scrollbar track should release bottom-stick immediately
        const rect = container.getBoundingClientRect();
        if (e.clientX >= rect.left + container.clientWidth) onUserScrollUp();
      }
    : null;
  let touchStartY: number | null = null;
  const onTouchStart = onUserScrollUp
    ? (e: TouchEvent) => {
        touchStartY = e.touches?.[0]?.clientY ?? null;
      }
    : null;
  const onTouchMove = onUserScrollUp
    ? (e: TouchEvent) => {
        if (touchStartY === null) return;
        const y = e.touches?.[0]?.clientY;
        // Dragging finger downward scrolls the message list upward toward older messages
        if (typeof y === "number" && y - touchStartY > 8) {
          touchStartY = null;
          onUserScrollUp();
        }
      }
    : null;
  if (onWheel) container.addEventListener("wheel", onWheel, { passive: true });
  if (onPointerDown) container.addEventListener("pointerdown", onPointerDown, { passive: true });
  if (onTouchStart) container.addEventListener("touchstart", onTouchStart, { passive: true });
  if (onTouchMove) container.addEventListener("touchmove", onTouchMove, { passive: true });
  return () => {
    observer.disconnect();
    if (onWheel) container.removeEventListener("wheel", onWheel);
    if (onPointerDown) container.removeEventListener("pointerdown", onPointerDown);
    if (onTouchStart) container.removeEventListener("touchstart", onTouchStart);
    if (onTouchMove) container.removeEventListener("touchmove", onTouchMove);
  };
}
