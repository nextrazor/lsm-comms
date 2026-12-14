import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MEDIA_CONFIG,
  DEFAULT_MIC_HOTKEYS,
  flushMediaConfig,
  loadSavedMediaConfig,
  MEDIA_CONFIG_UPDATED_EVENT,
  saveMediaConfig,
} from "../src/lib/mediaPrefs.ts";

test("web/mediaPrefs: persists micHotkeys (inApp + global), dispatches update event, and preserves null", () => {
  const storage = new Map<string, string>();
  const dispatched: Array<{ type: string; detail: unknown }> = [];
  const origWindow = globalThis.window;
  const origCustomEvent = globalThis.CustomEvent;

  class MockCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  Object.defineProperty(globalThis, "CustomEvent", {
    value: MockCustomEvent,
    configurable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
      addEventListener: () => {},
      dispatchEvent: (ev: { type: string; detail?: unknown }) => {
        dispatched.push({ type: ev.type, detail: ev.detail });
        return true;
      },
    },
    configurable: true,
  });

  try {
    // Default config has KeyM in-app and null global
    const initial = loadSavedMediaConfig();
    assert.deepEqual(initial.micHotkeys, DEFAULT_MIC_HOTKEYS);

    // Save custom hotkeys
    saveMediaConfig({
      ...DEFAULT_MEDIA_CONFIG,
      micHotkeys: { inApp: "alt+k", global: "shift+ctrl+m" },
    });
    flushMediaConfig();

    const loaded = loadSavedMediaConfig();
    assert.deepEqual(loaded.micHotkeys, {
      inApp: "Alt+KeyK",
      global: "Ctrl+Shift+KeyM",
    });
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]?.type, MEDIA_CONFIG_UPDATED_EVENT);

    // Explicit null disables in-app hotkey
    saveMediaConfig({
      ...DEFAULT_MEDIA_CONFIG,
      micHotkeys: { inApp: null, global: null },
    });
    flushMediaConfig();
    assert.deepEqual(loadSavedMediaConfig().micHotkeys, { inApp: null, global: null });
  } finally {
    Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true });
    Object.defineProperty(globalThis, "CustomEvent", {
      value: origCustomEvent,
      configurable: true,
    });
  }
});
