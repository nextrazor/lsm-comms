import assert from "node:assert/strict";
import test from "node:test";
import {
  clampSidebarWidth,
  computeSidebarMaxWidth,
  loadSavedSidebarWidth,
  NAV_RAIL_COLLAPSED_WIDTH,
  NAV_RAIL_EXPANDED_WIDTH,
  parseSidebarWidth,
  RESIZABLE_SIDEBARS,
  resolveSidebarKeyboardResizeWidth,
  SIDEBAR_KEYBOARD_LARGE_STEP,
  SIDEBAR_KEYBOARD_STEP,
  SIDEBAR_MIN_MAIN_WIDTH,
  saveSidebarWidth,
} from "../src/components/ui/sidebarWidth.js";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => (store.has(k) ? (store.get(k) ?? null) : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    snapshot: () => Object.fromEntries(store.entries()),
  };
}

test("RESIZABLE_SIDEBARS: presets have valid bounds, unique storage keys, and calendar starts at minimum width", () => {
  const keys = new Set<string>();
  const testIds = new Set<string>();
  for (const cfg of Object.values(RESIZABLE_SIDEBARS)) {
    assert.ok(cfg.minWidth > 0);
    assert.ok(cfg.defaultWidth >= cfg.minWidth);
    assert.ok(cfg.maxWidth > cfg.defaultWidth || cfg.maxWidth >= cfg.defaultWidth);
    assert.ok(!keys.has(cfg.storageKey), `duplicate storageKey: ${cfg.storageKey}`);
    assert.ok(!testIds.has(cfg.testId), `duplicate testId: ${cfg.testId}`);
    keys.add(cfg.storageKey);
    testIds.add(cfg.testId);
  }
  assert.equal(RESIZABLE_SIDEBARS.calendar.defaultWidth, RESIZABLE_SIDEBARS.calendar.minWidth);
  assert.ok(RESIZABLE_SIDEBARS.calendar.maxWidth > RESIZABLE_SIDEBARS.calendar.minWidth);
});

test("computeSidebarMaxWidth: respects config cap and available viewport space", () => {
  const chats = RESIZABLE_SIDEBARS.chats;
  assert.equal(
    computeSidebarMaxWidth(chats, {
      viewportWidth: 1440,
      reservedWidth: NAV_RAIL_COLLAPSED_WIDTH + SIDEBAR_MIN_MAIN_WIDTH,
    }),
    chats.maxWidth,
  );
  // 840 - (88 + 340) = 412
  assert.equal(
    computeSidebarMaxWidth(chats, {
      viewportWidth: 840,
      reservedWidth: NAV_RAIL_COLLAPSED_WIDTH + SIDEBAR_MIN_MAIN_WIDTH,
    }),
    412,
  );
  // 840 - (196 + 340) = 304
  assert.equal(
    computeSidebarMaxWidth(chats, {
      viewportWidth: 840,
      reservedWidth: NAV_RAIL_EXPANDED_WIDTH + SIDEBAR_MIN_MAIN_WIDTH,
    }),
    304,
  );
  // Small viewport never drops below minWidth
  assert.equal(
    computeSidebarMaxWidth(RESIZABLE_SIDEBARS.calendar, {
      viewportWidth: 500,
      reservedWidth: NAV_RAIL_EXPANDED_WIDTH + SIDEBAR_MIN_MAIN_WIDTH,
    }),
    RESIZABLE_SIDEBARS.calendar.minWidth,
  );
  assert.equal(
    computeSidebarMaxWidth(chats, { viewportWidth: 0, reservedWidth: 400 }),
    chats.maxWidth,
  );
});

test("clampSidebarWidth & parseSidebarWidth: clamp values and reject invalid strings", () => {
  const meetings = RESIZABLE_SIDEBARS.meetings;
  assert.equal(clampSidebarWidth(100, meetings), meetings.minWidth);
  assert.equal(clampSidebarWidth(900, meetings), meetings.maxWidth);
  assert.equal(clampSidebarWidth(410.6, meetings), 411);
  assert.equal(clampSidebarWidth(Number.NaN, meetings), meetings.defaultWidth);

  assert.equal(parseSidebarWidth("420", meetings), 420);
  assert.equal(parseSidebarWidth(" 305.4 ", meetings), 305);
  assert.equal(parseSidebarWidth("120", meetings), meetings.minWidth);
  assert.equal(parseSidebarWidth("999", meetings), meetings.maxWidth);
  assert.equal(parseSidebarWidth("", meetings), null);
  assert.equal(parseSidebarWidth("0", meetings), null);
  assert.equal(parseSidebarWidth("-200", meetings), null);
  assert.equal(parseSidebarWidth("wide", meetings), null);
  assert.equal(parseSidebarWidth(null, meetings), null);
});

test("loadSavedSidebarWidth & saveSidebarWidth: persist per-section independently and handle storage errors", () => {
  const storage = createMemoryStorage();
  assert.equal(
    loadSavedSidebarWidth(RESIZABLE_SIDEBARS.chats, null),
    RESIZABLE_SIDEBARS.chats.defaultWidth,
  );
  assert.equal(
    loadSavedSidebarWidth(RESIZABLE_SIDEBARS.calendar, storage),
    RESIZABLE_SIDEBARS.calendar.minWidth,
  );

  assert.equal(saveSidebarWidth(RESIZABLE_SIDEBARS.chats, 420, storage), true);
  assert.equal(saveSidebarWidth(RESIZABLE_SIDEBARS.calendar, 350, storage), true);
  assert.equal(saveSidebarWidth(RESIZABLE_SIDEBARS.mailFolders, 260, storage), true);

  assert.equal(loadSavedSidebarWidth(RESIZABLE_SIDEBARS.chats, storage), 420);
  assert.equal(loadSavedSidebarWidth(RESIZABLE_SIDEBARS.calendar, storage), 350);
  assert.equal(loadSavedSidebarWidth(RESIZABLE_SIDEBARS.mailFolders, storage), 260);
  assert.equal(
    loadSavedSidebarWidth(RESIZABLE_SIDEBARS.meetings, storage),
    RESIZABLE_SIDEBARS.meetings.defaultWidth,
  );

  assert.equal(saveSidebarWidth(RESIZABLE_SIDEBARS.calendar, 100, storage), true);
  assert.equal(
    loadSavedSidebarWidth(RESIZABLE_SIDEBARS.calendar, storage),
    RESIZABLE_SIDEBARS.calendar.minWidth,
  );

  const throwingStorage = {
    getItem(): string | null {
      throw new Error("SecurityError");
    },
    setItem(): void {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(
    loadSavedSidebarWidth(RESIZABLE_SIDEBARS.topics, throwingStorage),
    RESIZABLE_SIDEBARS.topics.defaultWidth,
  );
  assert.equal(saveSidebarWidth(RESIZABLE_SIDEBARS.topics, 300, throwingStorage), false);
});

test("resolveSidebarKeyboardResizeWidth: handles arrows, shift step, Home/End, and ignores unrelated keys", () => {
  const bounds = RESIZABLE_SIDEBARS.chats;
  assert.equal(
    resolveSidebarKeyboardResizeWidth(336, "ArrowRight", false, bounds),
    336 + SIDEBAR_KEYBOARD_STEP,
  );
  assert.equal(
    resolveSidebarKeyboardResizeWidth(336, "ArrowLeft", false, bounds),
    336 - SIDEBAR_KEYBOARD_STEP,
  );
  assert.equal(
    resolveSidebarKeyboardResizeWidth(336, "ArrowRight", true, bounds),
    336 + SIDEBAR_KEYBOARD_LARGE_STEP,
  );
  assert.equal(
    resolveSidebarKeyboardResizeWidth(336, "ArrowLeft", true, bounds),
    336 - SIDEBAR_KEYBOARD_LARGE_STEP,
  );
  assert.equal(resolveSidebarKeyboardResizeWidth(336, "Home", false, bounds), bounds.minWidth);
  assert.equal(resolveSidebarKeyboardResizeWidth(336, "End", false, bounds), bounds.maxWidth);
  assert.equal(resolveSidebarKeyboardResizeWidth(336, "Enter", false, bounds), null);
});
