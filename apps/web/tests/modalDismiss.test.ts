import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { CalendarEventDTO, ExchangeAccountDTO } from "@lsm/shared/client";
import { isRescheduleFormDirty } from "../src/components/calendar/calendarHelpers.js";
import { isExchangeFormDirty } from "../src/components/exchangeFormUtils.js";
import {
  BACKDROP_DRAG_TOLERANCE_PX,
  BackdropDismissTracker,
  markOverlayDismissed,
  resetOverlayDismissStateForTest,
} from "../src/lib/modalDismiss.js";

const WEB_COMPONENTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/components",
);

const BACKDROP = { id: "backdrop" };
const DIALOG_INPUT = { id: "dialog-input" };

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsx(full));
    else if (entry.isFile() && entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

test("BackdropDismissTracker dismisses only on clean primary click starting and ending on backdrop", () => {
  resetOverlayDismissStateForTest();
  const tracker = new BackdropDismissTracker();

  tracker.handlePointerDown(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 40, clientY: 50 },
    true,
  );
  tracker.handlePointerUp({
    target: BACKDROP,
    currentTarget: BACKDROP,
    button: 0,
    clientX: 42,
    clientY: 53,
  });
  const closed = tracker.handleClick(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 42, clientY: 53 },
    true,
  );
  assert.equal(closed, true);

  // Subsequent stray click without a new pointerdown must not close again.
  const stray = tracker.handleClick(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 42, clientY: 53 },
    true,
  );
  assert.equal(stray, false);
});

test("BackdropDismissTracker blocks text-selection drag-out from inside dialog onto backdrop", () => {
  resetOverlayDismissStateForTest();
  const tracker = new BackdropDismissTracker();

  // User presses mouse inside an input/text in dialog, drags past dialog border, releases on backdrop.
  tracker.handlePointerDown(
    { target: DIALOG_INPUT, currentTarget: BACKDROP, button: 0, clientX: 250, clientY: 200 },
    true,
  );
  tracker.handlePointerUp({
    target: BACKDROP,
    currentTarget: BACKDROP,
    button: 0,
    clientX: 12,
    clientY: 200,
  });
  // Browser synthesizes click on common ancestor (the backdrop element itself).
  const closed = tracker.handleClick(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 12, clientY: 200 },
    true,
  );
  assert.equal(closed, false);
});

test("BackdropDismissTracker blocks drag from backdrop into dialog, long backdrop drag, non-primary button, cancel/blur, and disabled state", () => {
  resetOverlayDismissStateForTest();
  const tracker = new BackdropDismissTracker();

  // 1. Press on backdrop, release inside dialog -> click on backdrop must NOT close.
  tracker.handlePointerDown(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 20, clientY: 20 },
    true,
  );
  tracker.handlePointerUp({
    target: DIALOG_INPUT,
    currentTarget: BACKDROP,
    button: 0,
    clientX: 22,
    clientY: 22,
  });
  assert.equal(
    tracker.handleClick(
      { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 22, clientY: 22 },
      true,
    ),
    false,
  );

  // 2. Dragging across backdrop farther than BACKDROP_DRAG_TOLERANCE_PX must NOT close.
  tracker.handlePointerDown(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 10, clientY: 10 },
    true,
  );
  tracker.handlePointerUp({
    target: BACKDROP,
    currentTarget: BACKDROP,
    button: 0,
    clientX: 10 + BACKDROP_DRAG_TOLERANCE_PX + 2,
    clientY: 10,
  });
  assert.equal(
    tracker.handleClick(
      {
        target: BACKDROP,
        currentTarget: BACKDROP,
        button: 0,
        clientX: 10 + BACKDROP_DRAG_TOLERANCE_PX + 2,
        clientY: 10,
      },
      true,
    ),
    false,
  );

  // 3. Right-click (button 2) and middle-click (button 1) must NOT close.
  for (const button of [1, 2]) {
    tracker.handlePointerDown(
      { target: BACKDROP, currentTarget: BACKDROP, button, clientX: 30, clientY: 30 },
      true,
    );
    assert.equal(
      tracker.handleClick(
        { target: BACKDROP, currentTarget: BACKDROP, button, clientX: 30, clientY: 30 },
        true,
      ),
      false,
    );
  }

  // 4. pointercancel / window blur resets armed state.
  tracker.handlePointerDown(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 30, clientY: 30 },
    true,
  );
  tracker.reset();
  assert.equal(
    tracker.handleClick(
      { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 30, clientY: 30 },
      true,
    ),
    false,
  );

  // 5. Disabled modal never closes.
  tracker.handlePointerDown(
    { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 30, clientY: 30 },
    true,
  );
  assert.equal(
    tracker.handleClick(
      { target: BACKDROP, currentTarget: BACKDROP, button: 0, clientX: 30, clientY: 30 },
      false,
    ),
    false,
  );
});

test("BackdropDismissTracker ignores clicks that dismissed an inner popover or context menu", () => {
  resetOverlayDismissStateForTest();
  const tracker = new BackdropDismissTracker();

  // Case A: useDismissible closes on mousedown (after pointerdown, before click).
  tracker.handlePointerDown(
    {
      target: BACKDROP,
      currentTarget: BACKDROP,
      button: 0,
      clientX: 15,
      clientY: 15,
      timeStamp: 100,
    },
    true,
  );
  markOverlayDismissed(101);
  assert.equal(
    tracker.handleClick(
      {
        target: BACKDROP,
        currentTarget: BACKDROP,
        button: 0,
        clientX: 15,
        clientY: 15,
        timeStamp: 102,
      },
      true,
    ),
    false,
  );

  // Case B: ContextMenuSurface closes on pointerdown capture (same timeStamp).
  markOverlayDismissed(200);
  tracker.handlePointerDown(
    {
      target: BACKDROP,
      currentTarget: BACKDROP,
      button: 0,
      clientX: 15,
      clientY: 15,
      timeStamp: 200,
    },
    true,
  );
  assert.equal(
    tracker.handleClick(
      {
        target: BACKDROP,
        currentTarget: BACKDROP,
        button: 0,
        clientX: 15,
        clientY: 15,
        timeStamp: 205,
      },
      true,
    ),
    false,
  );

  // Next fresh click on backdrop (new timeStamp, no overlay dismissed) closes normally.
  tracker.handlePointerDown(
    {
      target: BACKDROP,
      currentTarget: BACKDROP,
      button: 0,
      clientX: 15,
      clientY: 15,
      timeStamp: 300,
    },
    true,
  );
  assert.equal(
    tracker.handleClick(
      {
        target: BACKDROP,
        currentTarget: BACKDROP,
        button: 0,
        clientX: 15,
        clientY: 15,
        timeStamp: 310,
      },
      true,
    ),
    true,
  );
});

test("isRescheduleFormDirty detects edits and clears when reverted", () => {
  const start = new Date(2026, 5, 15, 14, 30, 0, 0);
  const target = {
    startAt: start.toISOString(),
    effectiveDurationMinutes: 45,
    effectiveTitle: "Синк команды",
    isRecurring: true,
    meeting: { durationMinutes: 60 },
  } as unknown as CalendarEventDTO;

  const clean = {
    date: "2026-06-15",
    time: "14:30",
    duration: 45,
    title: "Синк команды",
    scope: "single" as const,
    notify: "auto" as const,
  };
  assert.equal(isRescheduleFormDirty(null, clean), false);
  assert.equal(isRescheduleFormDirty(target, clean), false);
  assert.equal(isRescheduleFormDirty(target, { ...clean, time: "15:00" }), true);
  assert.equal(isRescheduleFormDirty(target, { ...clean, title: "Другой синк" }), true);
  assert.equal(isRescheduleFormDirty(target, { ...clean, scope: "series" }), true);
  assert.equal(isRescheduleFormDirty(target, { ...clean, notify: "none" }), true);
});

test("isExchangeFormDirty detects edits for new and existing accounts", () => {
  const fresh = {
    ewsUrl: "",
    email: "user@corp.local",
    username: "user@corp.local",
    password: "",
    authType: "auto" as const,
    allowSelfSignedTls: true,
    pushMeetingsEnabled: true,
    syncCalendarEnabled: true,
    syncMailEnabled: true,
  };
  assert.equal(isExchangeFormDirty(null, "user@corp.local", fresh), false);
  assert.equal(
    isExchangeFormDirty(null, "user@corp.local", { ...fresh, ewsUrl: "mail.corp.local" }),
    true,
  );
  assert.equal(isExchangeFormDirty(null, "user@corp.local", { ...fresh, password: "x" }), true);

  const account = {
    ewsUrl: "https://mail.corp.local/EWS/Exchange.asmx",
    email: "user@corp.local",
    username: "CORP\\user",
    authType: "ntlm" as const,
    allowSelfSignedTls: false,
    pushMeetingsEnabled: true,
    syncCalendarEnabled: true,
    syncMailEnabled: false,
  } as unknown as ExchangeAccountDTO;
  const matched = {
    ewsUrl: account.ewsUrl,
    email: account.email,
    username: account.username,
    password: "",
    authType: account.authType,
    allowSelfSignedTls: account.allowSelfSignedTls,
    pushMeetingsEnabled: account.pushMeetingsEnabled,
    syncCalendarEnabled: account.syncCalendarEnabled,
    syncMailEnabled: account.syncMailEnabled,
  };
  assert.equal(isExchangeFormDirty(account, "user@corp.local", matched), false);
  assert.equal(
    isExchangeFormDirty(account, "user@corp.local", { ...matched, password: "p" }),
    true,
  );
  assert.equal(
    isExchangeFormDirty(account, "user@corp.local", { ...matched, syncMailEnabled: true }),
    true,
  );
});

test("no web dialog backdrop uses unsafe raw onClick e.target === e.currentTarget dismissal", () => {
  const unsafeBackdropRe =
    /role="dialog"[\s\S]{0,400}?onClick=\{\(e\)\s*=>\s*\{[\s\S]{0,120}?e\.target\s*===\s*e\.currentTarget/;
  const offenders: string[] = [];
  for (const file of walkTsx(WEB_COMPONENTS_DIR)) {
    const content = fs.readFileSync(file, "utf8");
    if (unsafeBackdropRe.test(content)) {
      offenders.push(path.relative(WEB_COMPONENTS_DIR, file));
    }
  }
  assert.deepEqual(offenders, []);
});
