import assert from "node:assert/strict";
import test from "node:test";
import { BackPriority, createBackStackManager } from "@lsm/shared/client";
import {
  BACK_SENTINEL_KEY,
  createWebBackHistoryController,
  type WebBackNavEnv,
} from "../src/lib/mobileBackNav.js";

function createMockBackEnv(initialUrl = "/") {
  const entries: Array<{ state: unknown; url: string }> = [{ state: null, url: initialUrl }];
  let index = 0;
  let pushCount = 0;
  let backCount = 0;
  const popListeners = new Set<() => void>();
  let timerSeq = 0;
  const timers = new Map<number, { fn: () => void; delayMs: number }>();

  const firePopState = () => {
    for (const listener of Array.from(popListeners)) {
      listener();
    }
  };

  const env: WebBackNavEnv = {
    history: {
      get state() {
        return entries[index]?.state ?? null;
      },
      pushState(data, _unused, url) {
        pushCount += 1;
        entries.splice(index + 1);
        entries.push({ state: data, url: String(url ?? entries[index]?.url ?? "/") });
        index = entries.length - 1;
      },
      back() {
        backCount += 1;
        if (index > 0) {
          index -= 1;
          firePopState();
        }
      },
    },
    getCurrentUrl: () => entries[index]?.url ?? "/",
    addPopStateListener(fn) {
      popListeners.add(fn);
      return () => {
        popListeners.delete(fn);
      };
    },
    schedule(fn, delayMs) {
      const id = ++timerSeq;
      timers.set(id, { fn, delayMs });
      return () => {
        timers.delete(id);
      };
    },
  };

  return {
    env,
    getIndex: () => index,
    getLength: () => entries.length,
    getState: () => entries[index]?.state ?? null,
    getPushCount: () => pushCount,
    getBackCount: () => backCount,
    replaceState(data: unknown, url = "/") {
      entries[index] = { state: data, url };
    },
    simulateUserBackGesture(): boolean {
      if (index === 0) return false; // Left the app!
      index -= 1;
      firePopState();
      return true;
    },
    flushTimers(maxDelayMs = Number.POSITIVE_INFINITY) {
      for (const [id, item] of Array.from(timers.entries())) {
        if (item.delayMs <= maxDelayMs) {
          timers.delete(id);
          item.fn();
        }
      }
    },
  };
}

test("WebBackHistoryController: does not push sentinel when inactive or when root has no layers", () => {
  const manager = createBackStackManager();
  const mock = createMockBackEnv("/chats");
  const ctrl = createWebBackHistoryController(manager, mock.env);

  const unsub = manager.register(() => true, { priority: BackPriority.SCREEN });
  assert.equal(mock.getPushCount(), 0);
  assert.equal(ctrl.isSentinelPushed(), false);

  unsub();
  ctrl.setActive(true);
  assert.equal(mock.getPushCount(), 0);
  assert.equal(ctrl.isSentinelPushed(), false);

  ctrl.destroy();
});

test("WebBackHistoryController: walks nested layers on sequential back gestures and exits cleanly at root", () => {
  const manager = createBackStackManager();
  const mock = createMockBackEnv("/");
  const ctrl = createWebBackHistoryController(manager, mock.env);
  ctrl.setActive(true);

  const closed: string[] = [];
  let unsubTab: (() => void) | null = null;
  let unsubChat: (() => void) | null = null;
  let unsubModal: (() => void) | null = null;

  unsubTab = manager.register(
    () => {
      closed.push("tab");
      unsubTab?.();
      return true;
    },
    { priority: BackPriority.TAB },
  );
  unsubChat = manager.register(
    () => {
      closed.push("chat");
      unsubChat?.();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );
  unsubModal = manager.register(
    () => {
      closed.push("modal");
      unsubModal?.();
      return true;
    },
    { priority: BackPriority.MODAL },
  );

  // Only ONE sentinel pushed even with 3 nested layers open
  assert.equal(mock.getPushCount(), 1);
  assert.equal(mock.getIndex(), 1);
  assert.ok(typeof (mock.getState() as Record<string, unknown>)[BACK_SENTINEL_KEY] === "string");

  // Gesture #1: closes Modal, re-pushes sentinel because Chat + Tab remain
  assert.equal(mock.simulateUserBackGesture(), true);
  assert.deepEqual(closed, ["modal"]);
  mock.flushTimers(0);
  assert.equal(ctrl.isSentinelPushed(), true);
  assert.equal(mock.getIndex(), 1);

  // Gesture #2: closes Chat, re-pushes sentinel because Tab remains
  assert.equal(mock.simulateUserBackGesture(), true);
  assert.deepEqual(closed, ["modal", "chat"]);
  mock.flushTimers(0);
  assert.equal(ctrl.isSentinelPushed(), true);
  assert.equal(mock.getIndex(), 1);

  // Gesture #3: pops Tab -> now at root, sentinel is NOT re-pushed
  assert.equal(mock.simulateUserBackGesture(), true);
  assert.deepEqual(closed, ["modal", "chat", "tab"]);
  mock.flushTimers(0);
  assert.equal(ctrl.isSentinelPushed(), false);
  assert.equal(mock.getIndex(), 0);

  // Gesture #4 at root: leaves app cleanly on first swipe
  assert.equal(mock.simulateUserBackGesture(), false);
  ctrl.destroy();
});

test("WebBackHistoryController: UI close pops sentinel silently without firing handlers and rapid transitions reuse sentinel", () => {
  const manager = createBackStackManager();
  const mock = createMockBackEnv("/");
  const ctrl = createWebBackHistoryController(manager, mock.env, { cleanupDelayMs: 50 });
  ctrl.setActive(true);

  let modalACalled = false;
  const unsubA = manager.register(
    () => {
      modalACalled = true;
      return true;
    },
    { priority: BackPriority.MODAL },
  );
  assert.equal(mock.getPushCount(), 1);

  // Close Modal A via UI button and immediately open Modal B before 50ms cleanup runs
  unsubA();
  const unsubB = manager.register(() => true, { priority: BackPriority.MODAL });
  mock.flushTimers(100);
  assert.equal(mock.getBackCount(), 0);
  assert.equal(mock.getPushCount(), 1);
  assert.equal(ctrl.isSentinelPushed(), true);

  // Close Modal B via UI button -> after cleanup delay, sentinel is popped silently
  unsubB();
  mock.flushTimers(100);
  assert.equal(mock.getBackCount(), 1);
  assert.equal(mock.getIndex(), 0);
  assert.equal(ctrl.isSentinelPushed(), false);
  assert.equal(modalACalled, false);

  ctrl.destroy();
});

test("WebBackHistoryController: handles non-dismissible modals, external replaceState, and desktop resize", () => {
  const manager = createBackStackManager();
  const mock = createMockBackEnv("/");
  const ctrl = createWebBackHistoryController(manager, mock.env);
  ctrl.setActive(true);

  let incomingSwipes = 0;
  const unsubIncoming = manager.register(
    () => {
      incomingSwipes += 1;
      return true; // consumes back without closing (e.g. ringing incoming call)
    },
    { priority: BackPriority.MODAL },
  );

  // Back swipe during ringing call is consumed and sentinel is restored
  assert.equal(mock.simulateUserBackGesture(), true);
  assert.equal(incomingSwipes, 1);
  mock.flushTimers(0);
  assert.equal(ctrl.isSentinelPushed(), true);

  // If external code calls replaceState (e.g. clearing /m/slug -> /), cleanup doesn't call history.back()
  mock.replaceState(null, "/");
  unsubIncoming();
  mock.flushTimers(100);
  assert.equal(mock.getBackCount(), 0);
  assert.equal(ctrl.isSentinelPushed(), false);

  // Switching to desktop cleans up sentinel; switching back to mobile re-arms sentinel
  const unsubChat = manager.register(() => true, { priority: BackPriority.SCREEN });
  assert.equal(ctrl.isSentinelPushed(), true);
  ctrl.setActive(false);
  mock.flushTimers(100);
  assert.equal(ctrl.isSentinelPushed(), false);
  assert.equal(mock.getBackCount(), 1);

  ctrl.setActive(true);
  assert.equal(ctrl.isSentinelPushed(), true);
  unsubChat();
  ctrl.destroy();
});
