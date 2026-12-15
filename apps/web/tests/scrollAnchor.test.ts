import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  captureVisibleMessageAnchor,
  computeScrollBottomMetrics,
  observeNearBottomResize,
  restoreVisibleMessageAnchor,
  type ScrollAnchorContainer,
  type ScrollAnchorElement,
  shouldAutoScrollOnMessagesChange,
} from "../src/components/chat/scrollAnchor.js";

interface FakeItem {
  id: string;
  top: number;
  bottom: number;
}

function createFakeContainer(opts: {
  containerTop: number;
  scrollTop: number;
  scrollHeight: number;
  items: FakeItem[];
}): ScrollAnchorContainer & {
  setContainerTop: (v: number) => void;
  setItems: (next: FakeItem[]) => void;
} {
  let containerTop = opts.containerTop;
  let items = opts.items;

  const toElement = (item: FakeItem): ScrollAnchorElement => ({
    getAttribute(name: string) {
      return name === "data-message-id" ? item.id : null;
    },
    getBoundingClientRect() {
      return { top: item.top, bottom: item.bottom };
    },
  });

  return {
    scrollTop: opts.scrollTop,
    scrollHeight: opts.scrollHeight,
    getBoundingClientRect() {
      return { top: containerTop, bottom: containerTop + 600 };
    },
    querySelectorAll(selector: string) {
      if (selector !== "[data-message-id]") return [];
      return items.map(toElement);
    },
    querySelector(selector: string) {
      const match = /^\[data-message-id="(.+)"\]$/.exec(selector);
      const rawId = match?.[1];
      if (!rawId) return null;
      const targetId = rawId.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      const found = items.find((item) => item.id === targetId);
      return found ? toElement(found) : null;
    },
    setContainerTop(v: number) {
      containerTop = v;
    },
    setItems(next: FakeItem[]) {
      items = next;
    },
  };
}

test("captureVisibleMessageAnchor picks first visible message and restores scroll ignoring bottom height drift", () => {
  const container = createFakeContainer({
    containerTop: 100,
    scrollTop: 1200,
    scrollHeight: 5000,
    items: [
      { id: "m-above", top: 40, bottom: 95 },
      { id: "m-visible-1", top: 112, bottom: 168 },
      { id: "m-visible-2", top: 172, bottom: 230 },
    ],
  });

  const anchor = captureVisibleMessageAnchor(container);
  assert.equal(anchor.messageId, "m-visible-1");
  assert.equal(anchor.offsetTop, 12);

  // Simulate window shift: top content grew by +90px, bottom sentinel shrank scrollHeight by -600px
  container.scrollHeight = 4490;
  container.setItems([
    { id: "m-visible-1", top: 202, bottom: 258 },
    { id: "m-visible-2", top: 262, bottom: 320 },
  ]);

  const restored = restoreVisibleMessageAnchor(container, anchor);
  assert.equal(restored, true);
  // Must adjust strictly by the +90px top shift, NOT by the -510px net scrollHeight delta
  assert.equal(container.scrollTop, 1290);
});

test("restoreVisibleMessageAnchor stays accurate when container top shifts (e.g. pinned bar appears)", () => {
  const container = createFakeContainer({
    containerTop: 100,
    scrollTop: 800,
    scrollHeight: 3000,
    items: [{ id: "m-1", top: 120, bottom: 180 }],
  });

  const anchor = captureVisibleMessageAnchor(container);
  // Pinned bar adds 52px above container; both container and item move down by 52px
  container.setContainerTop(152);
  container.setItems([{ id: "m-1", top: 172, bottom: 232 }]);

  const restored = restoreVisibleMessageAnchor(container, anchor);
  assert.equal(restored, true);
  assert.equal(container.scrollTop, 800);
});

test("restoreVisibleMessageAnchor falls back to scrollHeight delta when anchor node is unmounted", () => {
  const container = createFakeContainer({
    containerTop: 0,
    scrollTop: 300,
    scrollHeight: 2000,
    items: [{ id: "m-gone", top: 10, bottom: 60 }],
  });

  const anchor = captureVisibleMessageAnchor(container);
  container.scrollHeight = 2450;
  container.setItems([{ id: "m-other", top: 10, bottom: 60 }]);

  const restored = restoreVisibleMessageAnchor(container, anchor);
  assert.equal(restored, false);
  assert.equal(container.scrollTop, 750);
});

test("shouldAutoScrollOnMessagesChange triggers only on appended tail messages", () => {
  assert.equal(shouldAutoScrollOnMessagesChange(null, "m-1", 0, 1), true);
  assert.equal(shouldAutoScrollOnMessagesChange("m-1", "m-2", 10, 11), true);
  // Reaction / edit / poll update / refreshLatest with same tail message must NOT scroll
  assert.equal(shouldAutoScrollOnMessagesChange("m-2", "m-2", 11, 11), false);
  // Prepending older messages keeps the same tail message
  assert.equal(shouldAutoScrollOnMessagesChange("m-2", "m-2", 11, 111), false);
  // Deleting the tail message must NOT force auto-scroll
  assert.equal(shouldAutoScrollOnMessagesChange("m-2", "m-1", 11, 10), false);
  assert.equal(shouldAutoScrollOnMessagesChange("m-1", null, 1, 0), false);
});

test("observeNearBottomResize keeps bottom pinned on shrink/growth only when previously at bottom", () => {
  const origRO = globalThis.ResizeObserver;
  let callback: ResizeObserverCallback | null = null;
  let disconnected = false;

  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe() {
      /* noop */
    }
    unobserve() {
      /* noop */
    }
    disconnect() {
      disconnected = true;
    }
  }

  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  try {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const fakeEl = {
      clientHeight: 600,
      clientWidth: 400,
      scrollHeight: 2000,
      scrollTop: 1400,
      getBoundingClientRect: () => ({ left: 100, top: 0, bottom: 600, right: 512 }),
      addEventListener(type: string, fn: (e: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: (e: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    let allowed = true;
    let programmatic = false;
    let userScrolledUpCalls = 0;
    const stop = observeNearBottomResize(
      fakeEl as unknown as HTMLElement,
      null,
      () => allowed,
      48,
      () => programmatic,
      () => {
        userScrolledUpCalls += 1;
      },
    );

    assert.ok(callback !== null);

    // Pinned bar or composer grows by 56px -> clientHeight shrinks to 544px
    fakeEl.clientHeight = 544;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 2000);

    // Clicking inside message content must NOT count as scrollbar drag
    for (const fn of listeners.get("pointerdown") ?? []) fn({ clientX: 250 });
    assert.equal(userScrolledUpCalls, 0);

    // Clicking on the vertical scrollbar track (clientX >= rect.left + clientWidth = 500) must release stick
    for (const fn of listeners.get("pointerdown") ?? []) fn({ clientX: 505 });
    assert.equal(userScrolledUpCalls, 1);

    // Wheel up releases stick; wheel down does not
    for (const fn of listeners.get("wheel") ?? []) fn({ deltaY: 100 });
    assert.equal(userScrolledUpCalls, 1);
    for (const fn of listeners.get("wheel") ?? []) fn({ deltaY: -40 });
    assert.equal(userScrolledUpCalls, 2);

    // User scrolls up by 120px (no longer at bottom)
    fakeEl.scrollTop = 1336;
    fakeEl.scrollHeight = 2080;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 1336);

    // Smooth scroll to bottom in flight while tall message arrives (> 48px away): must still stick
    programmatic = true;
    fakeEl.scrollHeight = 2280;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 2280);
    programmatic = false;

    // Return to bottom, but gate denies sticking (e.g., pending jump)
    fakeEl.scrollTop = 1736;
    allowed = false;
    fakeEl.clientHeight = 500;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 1736);

    stop();
    assert.equal(disconnected, true);
    assert.equal(listeners.get("wheel")?.size ?? 0, 0);
    assert.equal(listeners.get("pointerdown")?.size ?? 0, 0);
    assert.equal(listeners.get("touchstart")?.size ?? 0, 0);
    assert.equal(listeners.get("touchmove")?.size ?? 0, 0);
  } finally {
    globalThis.ResizeObserver = origRO;
  }
});

test("computeScrollBottomMetrics keeps button visible whenever away from bottom even during initial stick", () => {
  const atBottom = computeScrollBottomMetrics(
    { scrollHeight: 3000, scrollTop: 2400, clientHeight: 600 },
    { hasMoreNewer: false, sticking: true, smoothScrolling: false },
  );
  assert.equal(atBottom.distBottom, 0);
  assert.equal(atBottom.nearBottom, true);
  assert.equal(atBottom.showScrollDown, false);

  // If layout drifted mid-conversation during initial stick window, button must still be shown
  const midChat = computeScrollBottomMetrics(
    { scrollHeight: 3000, scrollTop: 1500, clientHeight: 600 },
    { hasMoreNewer: false, sticking: true, smoothScrolling: false },
  );
  assert.equal(midChat.distBottom, 900);
  assert.equal(midChat.showScrollDown, true);

  // Active smooth scroll animation suppresses button flicker until animation settles
  const duringSmooth = computeScrollBottomMetrics(
    { scrollHeight: 3000, scrollTop: 1500, clientHeight: 600 },
    { hasMoreNewer: false, sticking: true, smoothScrolling: true },
  );
  assert.equal(duringSmooth.showScrollDown, false);

  // Detached history slice (hasMoreNewer) always shows scroll-to-bottom button
  const detached = computeScrollBottomMetrics(
    { scrollHeight: 3000, scrollTop: 2400, clientHeight: 600 },
    { hasMoreNewer: true, sticking: false, smoothScrolling: false },
  );
  assert.equal(detached.nearBottom, false);
  assert.equal(detached.showScrollDown, true);
});

test("observeNearBottomResize re-sticks when unhidden, notifies metrics on growth, and ignores simple taps", () => {
  const origRO = globalThis.ResizeObserver;
  let callback: ResizeObserverCallback | null = null;

  class MockResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe() {
      /* noop */
    }
    unobserve() {
      /* noop */
    }
    disconnect() {
      /* noop */
    }
  }

  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  try {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const fakeEl = {
      clientHeight: 0,
      clientWidth: 400,
      scrollHeight: 0,
      scrollTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 600, right: 400 }),
      addEventListener(type: string, fn: (e: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: (e: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    let canStick = true;
    let userScrollUpCount = 0;
    let metricsCalls = 0;
    const stop = observeNearBottomResize(
      fakeEl as unknown as HTMLElement,
      null,
      () => canStick,
      120,
      () => false,
      () => {
        userScrollUpCount += 1;
      },
      () => {
        metricsCalls += 1;
      },
    );

    assert.ok(callback !== null);

    // Container becomes visible (0 -> 600): must immediately stick to bottom
    fakeEl.clientHeight = 600;
    fakeEl.scrollHeight = 2600;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 2600);
    assert.equal(metricsCalls, 1);

    // Simple tap (touchstart without upward swipe) must NOT trigger onUserScrollUp
    for (const fn of listeners.get("touchstart") ?? []) fn({ touches: [{ clientY: 300 }] });
    for (const fn of listeners.get("touchmove") ?? []) fn({ touches: [{ clientY: 296 }] });
    assert.equal(userScrollUpCount, 0);

    // Finger dragging downward (clientY increases > 8px) scrolls up -> must trigger onUserScrollUp
    for (const fn of listeners.get("touchmove") ?? []) fn({ touches: [{ clientY: 325 }] });
    assert.equal(userScrollUpCount, 1);

    // Content grows while user is away from bottom -> must still invoke onMetricsChange so button updates
    canStick = false;
    fakeEl.scrollTop = 1000;
    fakeEl.scrollHeight = 3200;
    (callback as ResizeObserverCallback)([], {} as ResizeObserver);
    assert.equal(fakeEl.scrollTop, 1000);
    assert.equal(metricsCalls, 2);

    stop();
  } finally {
    globalThis.ResizeObserver = origRO;
  }
});

test("chat message rows must not use content-visibility:auto (prevents scrollHeight collapse oscillation)", () => {
  const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  assert.doesNotMatch(
    css,
    /\.lsm-message-row[^{]*\{[^}]*content-visibility\s*:\s*auto/i,
    "content-visibility:auto on .lsm-message-row collapses tall media rows off-screen and bounces scrollTop up",
  );
  assert.doesNotMatch(
    css,
    /\.lsm-message-row[^{]*\{[^}]*contain-intrinsic-size/i,
    "contain-intrinsic-size on .lsm-message-row causes scrollHeight oscillation on tall messages",
  );
});
