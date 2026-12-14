import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MIC_HOTKEYS,
  formatMicHotkeyLabel,
  hasHotkeyModifier,
  hotkeyFromKeyboardEvent,
  isGlobalHotkeyValid,
  matchesMicHotkey,
  normalizeMicHotkey,
  sanitizeMicHotkeysConfig,
  toElectronAccelerator,
} from "../src/mic-hotkeys.js";

test("mic-hotkeys: normalizeMicHotkey canonicalizes modifier order and rejects invalid keys", () => {
  assert.equal(normalizeMicHotkey("m"), "KeyM");
  assert.equal(normalizeMicHotkey("KeyM"), "KeyM");
  assert.equal(normalizeMicHotkey("shift+ctrl+m"), "Ctrl+Shift+KeyM");
  assert.equal(normalizeMicHotkey("Cmd+Option+Shift+KeyA"), "Alt+Shift+Meta+KeyA");
  assert.equal(normalizeMicHotkey("f9"), "F9");
  assert.equal(normalizeMicHotkey("Ctrl+Space"), "Ctrl+Space");

  // Reserved / modifier-only / malformed values
  assert.equal(normalizeMicHotkey(""), null);
  assert.equal(normalizeMicHotkey("Escape"), null);
  assert.equal(normalizeMicHotkey("Ctrl"), null);
  assert.equal(normalizeMicHotkey("ControlLeft"), null);
  assert.equal(normalizeMicHotkey("Ctrl+KeyM+KeyA"), null);
  assert.equal(normalizeMicHotkey(null), null);
});

test("mic-hotkeys: sanitizeMicHotkeysConfig preserves explicit null (disabled) and defaults", () => {
  assert.deepEqual(sanitizeMicHotkeysConfig(undefined), DEFAULT_MIC_HOTKEYS);
  assert.deepEqual(sanitizeMicHotkeysConfig({}), DEFAULT_MIC_HOTKEYS);
  assert.deepEqual(sanitizeMicHotkeysConfig({ inApp: null, global: null }), {
    inApp: null,
    global: null,
  });
  assert.deepEqual(sanitizeMicHotkeysConfig({ inApp: "alt+k", global: "shift+ctrl+m" }), {
    inApp: "Alt+KeyK",
    global: "Ctrl+Shift+KeyM",
  });
});

test("mic-hotkeys: isGlobalHotkeyValid requires non-Shift modifier or function/lock key", () => {
  assert.equal(isGlobalHotkeyValid("KeyM"), false);
  assert.equal(isGlobalHotkeyValid("Shift+KeyM"), false);
  assert.equal(isGlobalHotkeyValid("Space"), false);
  assert.equal(isGlobalHotkeyValid(null), false);

  assert.equal(isGlobalHotkeyValid("Ctrl+Shift+KeyM"), true);
  assert.equal(isGlobalHotkeyValid("Alt+KeyM"), true);
  assert.equal(isGlobalHotkeyValid("Meta+Shift+KeyM"), true);
  assert.equal(isGlobalHotkeyValid("F9"), true);
  assert.equal(isGlobalHotkeyValid("Pause"), true);
});

test("mic-hotkeys: hotkeyFromKeyboardEvent and matchesMicHotkey work layout-independently (EN & RU)", () => {
  const ruM = {
    code: "KeyM",
    key: "ь",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
  };
  assert.equal(hotkeyFromKeyboardEvent(ruM), "KeyM");
  assert.equal(matchesMicHotkey("KeyM", ruM), true);
  assert.equal(matchesMicHotkey("Ctrl+KeyM", ruM), false);

  const combo = {
    code: "KeyM",
    key: "Ь",
    ctrlKey: true,
    altKey: false,
    shiftKey: true,
    metaKey: false,
  };
  assert.equal(hotkeyFromKeyboardEvent(combo), "Ctrl+Shift+KeyM");
  assert.equal(matchesMicHotkey("Ctrl+Shift+KeyM", combo), true);
  assert.equal(matchesMicHotkey("KeyM", combo), false);
  assert.equal(hasHotkeyModifier("Ctrl+Shift+KeyM"), true);
  assert.equal(hasHotkeyModifier("KeyM"), false);

  // Pure modifier press is ignored
  assert.equal(
    hotkeyFromKeyboardEvent({ code: "ControlLeft", key: "Control", ctrlKey: true }),
    null,
  );
});

test("mic-hotkeys: formatMicHotkeyLabel and toElectronAccelerator handle macOS and Windows", () => {
  assert.equal(formatMicHotkeyLabel(null, "win32"), "Не назначен");
  assert.equal(formatMicHotkeyLabel("KeyM", "win32"), "M");
  assert.equal(formatMicHotkeyLabel("Ctrl+Shift+KeyM", "win32"), "Ctrl+Shift+M");
  assert.equal(formatMicHotkeyLabel("Meta+Shift+KeyM", "darwin"), "⇧⌘M");
  assert.equal(formatMicHotkeyLabel("Ctrl+Alt+KeyM", "darwin"), "⌃⌥M");

  assert.equal(toElectronAccelerator("Ctrl+Shift+KeyM", "win32"), "Control+Shift+M");
  assert.equal(toElectronAccelerator("Meta+Shift+KeyM", "darwin"), "Shift+Command+M");
  assert.equal(toElectronAccelerator("Meta+KeyM", "win32"), "Super+M");
  assert.equal(toElectronAccelerator("F10", "darwin"), "F10");
  assert.equal(toElectronAccelerator("Numpad5", "win32"), "num5");
  assert.equal(toElectronAccelerator(null, "win32"), null);
});
