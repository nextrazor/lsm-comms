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
): void {
  onScroll();
  requestAnimationFrame(() => {
    if (shouldContinue()) onScroll();
  });
  window.setTimeout(() => {
    if (shouldContinue()) onScroll();
  }, 180);
}

export function getScrollToBottomBehavior(
  container: { scrollHeight: number; scrollTop: number; clientHeight: number } | null,
): ScrollBehavior {
  if (!container) return "smooth";
  return container.scrollHeight - container.scrollTop - container.clientHeight > 1500
    ? "auto"
    : "smooth";
}

export function observeNearBottomResize(
  container: HTMLElement,
  content: HTMLElement | null,
  canStickToBottom: () => boolean,
  thresholdPx = 48,
  isProgrammaticBottomScroll?: () => boolean,
  onUserScrollUp?: () => void,
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let lastClientHeight = container.clientHeight;
  let lastScrollHeight = container.scrollHeight;
  const observer = new ResizeObserver(() => {
    const prevDistBottom = lastScrollHeight - container.scrollTop - lastClientHeight;
    lastClientHeight = container.clientHeight;
    lastScrollHeight = container.scrollHeight;
    const forceStick = isProgrammaticBottomScroll?.() ?? false;
    if ((!forceStick && prevDistBottom > thresholdPx) || !canStickToBottom()) return;
    if (container.scrollHeight - container.scrollTop - container.clientHeight > 1) {
      container.scrollTop = container.scrollHeight;
    }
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
  if (onWheel) container.addEventListener("wheel", onWheel, { passive: true });
  if (onPointerDown) container.addEventListener("pointerdown", onPointerDown, { passive: true });
  if (onUserScrollUp) container.addEventListener("touchstart", onUserScrollUp, { passive: true });
  return () => {
    observer.disconnect();
    if (onWheel) container.removeEventListener("wheel", onWheel);
    if (onPointerDown) container.removeEventListener("pointerdown", onPointerDown);
    if (onUserScrollUp) container.removeEventListener("touchstart", onUserScrollUp);
  };
}
