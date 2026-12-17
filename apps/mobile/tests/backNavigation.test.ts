import assert from "node:assert/strict";
import test from "node:test";
import {
  BackPriority,
  createBackStackManager,
  popTabHistory,
  pushTabHistory,
  ROOT_BACK_SCOPE,
} from "@lsm/shared/client";
import { isSwipeBackIntent, resolveSwipeBackStartX } from "../src/lib/mobileChatTelegramHelpers";

test("BackStackManager: dispatches by descending priority regardless of registration order", () => {
  const manager = createBackStackManager();
  const order: string[] = [];

  const unsubScreen = manager.register(
    () => {
      order.push("screen");
      return true;
    },
    { priority: BackPriority.SCREEN },
  );
  const unsubTab = manager.register(
    () => {
      order.push("tab");
      return true;
    },
    { priority: BackPriority.TAB },
  );
  const unsubCall = manager.register(
    () => {
      order.push("call");
      return true;
    },
    { priority: BackPriority.CALL },
  );
  const unsubMode = manager.register(
    () => {
      order.push("mode");
      return true;
    },
    { priority: BackPriority.SCREEN_MODE },
  );
  const unsubOverlay = manager.register(
    () => {
      order.push("overlay");
      return true;
    },
    { priority: BackPriority.OVERLAY },
  );

  assert.equal(manager.dispatch(), true);
  assert.deepEqual(order, ["overlay"]);

  unsubOverlay();
  assert.equal(manager.dispatch(), true);
  assert.deepEqual(order, ["overlay", "call"]);

  unsubCall();
  assert.equal(manager.dispatch(), true);
  assert.deepEqual(order, ["overlay", "call", "mode"]);

  unsubMode();
  assert.equal(manager.dispatch(), true);
  assert.deepEqual(order, ["overlay", "call", "mode", "screen"]);

  unsubScreen();
  assert.equal(manager.dispatch(), true);
  assert.deepEqual(order, ["overlay", "call", "mode", "screen", "tab"]);

  unsubTab();
  assert.equal(manager.dispatch(), false);
  assert.equal(manager.hasHandlers(), false);
});

test("BackStackManager: LIFO within same priority and falls through when handler returns false", () => {
  const manager = createBackStackManager();
  const calls: string[] = [];

  manager.register(
    () => {
      calls.push("parent");
      return true;
    },
    { priority: BackPriority.SCREEN },
  );
  manager.register(
    () => {
      calls.push("child-pass");
      return false;
    },
    { priority: BackPriority.SCREEN },
  );

  assert.equal(manager.dispatch(), true);
  assert.deepEqual(calls, ["child-pass", "parent"]);
});

test("BackStackManager: isolates modal scopes from root scope for nested Android Modal back presses", () => {
  const manager = createBackStackManager();
  const events: string[] = [];
  const modalScope = "modal-thread-1";

  manager.register(
    () => {
      events.push("root-chat");
      return true;
    },
    { scope: ROOT_BACK_SCOPE, priority: BackPriority.SCREEN },
  );
  const unsubSheet = manager.register(
    () => {
      events.push("thread-action-sheet");
      return true;
    },
    { scope: modalScope, priority: BackPriority.OVERLAY },
  );
  const unsubSearch = manager.register(
    () => {
      events.push("thread-search");
      return true;
    },
    { scope: modalScope, priority: BackPriority.SCREEN_MODE },
  );

  assert.equal(manager.getHandlerCount(ROOT_BACK_SCOPE), 1);
  assert.equal(manager.getHandlerCount(modalScope), 2);

  // Back inside Modal closes ActionSheet first, then search, then returns false so Modal closes
  assert.equal(manager.dispatch(modalScope), true);
  unsubSheet();
  assert.equal(manager.dispatch(modalScope), true);
  unsubSearch();
  assert.equal(manager.dispatch(modalScope), false);
  assert.deepEqual(events, ["thread-action-sheet", "thread-search"]);

  // Root handler was untouched until root dispatch
  assert.equal(manager.dispatch(ROOT_BACK_SCOPE), true);
  assert.deepEqual(events, ["thread-action-sheet", "thread-search", "root-chat"]);
});

test("BackStackManager: skips handler unregistered during dispatch and notifies subscribers once per change", () => {
  const manager = createBackStackManager();
  let notifications = 0;
  const unsubSub = manager.subscribe(() => {
    notifications += 1;
  });

  let lowCalled = false;
  const unsubLow = manager.register(
    () => {
      lowCalled = true;
      return true;
    },
    { priority: BackPriority.TAB },
  );
  const unsubHigh = manager.register(
    () => {
      unsubLow();
      return false;
    },
    { priority: BackPriority.OVERLAY },
  );

  assert.equal(notifications, 2);
  assert.equal(manager.dispatch(), false);
  assert.equal(lowCalled, false);
  assert.equal(notifications, 3);

  unsubHigh();
  unsubHigh(); // idempotent
  assert.equal(notifications, 4);
  unsubSub();
});

test("tab history: walks back across visited tabs to home tab and returns null at root", () => {
  type Tab = "chats" | "contacts" | "meetings" | "calendar" | "mail";
  let tab: Tab = "chats";
  let history: Tab[] = [];

  const go = (next: Tab) => {
    history = pushTabHistory(history, tab, next, "chats");
    tab = next;
  };

  go("meetings");
  go("calendar");
  go("mail");
  assert.deepEqual(history, ["chats", "meetings", "calendar"]);

  const back1 = popTabHistory(history, tab, "chats");
  assert.deepEqual(back1, { nextTab: "calendar", nextHistory: ["chats", "meetings"] });
  tab = back1.nextTab;
  history = back1.nextHistory;

  const back2 = popTabHistory(history, tab, "chats");
  assert.deepEqual(back2, { nextTab: "meetings", nextHistory: ["chats"] });
  tab = back2.nextTab;
  history = back2.nextHistory;

  const back3 = popTabHistory(history, tab, "chats");
  assert.deepEqual(back3, { nextTab: "chats", nextHistory: [] });
  tab = back3.nextTab;
  history = back3.nextHistory;

  // At home root with empty stack -> null allows OS exit
  assert.equal(popTabHistory(history, tab, "chats"), null);
});

test("tab history: deduplicates revisits, resets on home tab, and falls back to home from non-home tab", () => {
  type Tab = "chats" | "contacts" | "meetings" | "calendar";

  // chats -> meetings -> calendar -> meetings => back should go calendar -> chats (no loop)
  let history: Tab[] = [];
  history = pushTabHistory(history, "chats", "meetings", "chats");
  history = pushTabHistory(history, "meetings", "calendar", "chats");
  history = pushTabHistory(history, "calendar", "meetings", "chats");
  assert.deepEqual(history, ["chats", "calendar"]);

  // Direct navigation to home tab resets history
  assert.deepEqual(pushTabHistory(history, "meetings", "chats", "chats"), []);

  // Re-selecting current tab preserves history
  assert.deepEqual(pushTabHistory(["chats"], "meetings", "meetings", "chats"), ["chats"]);

  // Non-home tab with empty history falls back to home
  assert.deepEqual(popTabHistory<Tab>([], "contacts", "chats"), {
    nextTab: "chats",
    nextHistory: [],
  });
});

test("resolveSwipeBackStartX + isSwipeBackIntent rejects mid-screen drags before grant", () => {
  assert.equal(isSwipeBackIntent(20, 4, resolveSwipeBackStartX(18, 38, 20)), true);
  assert.equal(isSwipeBackIntent(350, 4, resolveSwipeBackStartX(200, 550, 350)), false);
  assert.equal(resolveSwipeBackStartX(null, 550, 350), 200);
  assert.equal(isSwipeBackIntent(350, 4, resolveSwipeBackStartX(null, 550, 350)), false);
  assert.equal(resolveSwipeBackStartX(null, 120, 100), 20);
  assert.equal(isSwipeBackIntent(100, 4, resolveSwipeBackStartX(null, 120, 100)), true);
  assert.equal(resolveSwipeBackStartX(null, Number.NaN, 100), Number.POSITIVE_INFINITY);
  assert.equal(
    isSwipeBackIntent(100, 4, resolveSwipeBackStartX(Number.POSITIVE_INFINITY, 550, 350)),
    false,
  );
  assert.equal(isSwipeBackIntent(100, 4, resolveSwipeBackStartX(null, 120, Number.NaN)), false);
});
