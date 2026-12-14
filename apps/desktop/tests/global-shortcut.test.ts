import assert from "node:assert/strict";
import Module from "node:module";
import test, { after, before } from "node:test";
import type * as GlobalShortcutMod from "../src/global-shortcut.js";

type ModuleLoader = (request: string, parent: unknown, isMain: boolean) => unknown;
const modInternal = Module as unknown as { _load: ModuleLoader };
const origLoad = modInternal._load;

modInternal._load = function mockedElectronLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === "electron") {
    return {
      globalShortcut: {
        register: () => true,
        unregister: () => {},
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

let globalShortcutMod!: typeof GlobalShortcutMod;

before(async () => {
  globalShortcutMod = await import("../src/global-shortcut.js");
});

after(() => {
  modInternal._load = origLoad;
});

function createFakeShortcutApi(blocked = new Set<string>()) {
  const registered = new Map<string, () => void>();
  const registerCalls: string[] = [];
  const unregisterCalls: string[] = [];
  return {
    registered,
    registerCalls,
    unregisterCalls,
    api: {
      register(acc: string, cb: () => void) {
        registerCalls.push(acc);
        if (blocked.has(acc)) return false;
        registered.set(acc, cb);
        return true;
      },
      unregister(acc: string) {
        unregisterCalls.push(acc);
        registered.delete(acc);
      },
    },
  };
}

test("desktop/global-shortcut: registers only when call is active AND window is unfocused", () => {
  const fake = createFakeShortcutApi();
  let triggered = 0;
  const mgr = globalShortcutMod.createGlobalMicHotkeyManager({
    api: fake.api,
    platform: "win32",
    initialHotkey: "Ctrl+Shift+KeyM",
    onTrigger: () => {
      triggered += 1;
    },
  });

  // Focused + no call -> not registered
  assert.equal(fake.registered.size, 0);

  // Unfocused + no call -> still not registered
  mgr.setWindowFocused(false);
  assert.equal(fake.registered.size, 0);

  // Call starts while unfocused -> registers immediately
  mgr.setCallActive(true);
  assert.equal(fake.registered.has("Control+Shift+M"), true);

  // Simulate OS shortcut trigger
  fake.registered.get("Control+Shift+M")?.();
  assert.equal(triggered, 1);

  // Window gains focus -> unregisters so in-app hotkey handles it without OS hijack
  mgr.setWindowFocused(true);
  assert.equal(fake.registered.size, 0);

  // Window blurs again during call -> re-registers
  mgr.setWindowFocused(false);
  assert.equal(fake.registered.has("Control+Shift+M"), true);

  // Call ends -> unregisters
  mgr.setCallActive(false);
  assert.equal(fake.registered.size, 0);

  mgr.dispose();
});

test("desktop/global-shortcut: setHotkey validates, probes OS availability, and handles conflicts", () => {
  const fake = createFakeShortcutApi(new Set(["Alt+M"]));
  const mgr = globalShortcutMod.createGlobalMicHotkeyManager({
    api: fake.api,
    platform: "win32",
    initialHotkey: null,
    onTrigger: () => {},
  });

  // Plain single letter rejected for global hotkey
  const invalidRes = mgr.setHotkey("KeyM");
  assert.equal(invalidRes.ok, false);
  assert.equal(mgr.getHotkey(), null);

  // Blocked by OS / another app -> rejected
  const conflictRes = mgr.setHotkey("Alt+KeyM");
  assert.equal(conflictRes.ok, false);
  assert.equal(mgr.getHotkey(), null);

  // Valid free combo -> probed (register + unregister) while idle, stored cleanly
  const okRes = mgr.setHotkey("Ctrl+Alt+KeyM");
  assert.equal(okRes.ok, true);
  assert.equal(okRes.hotkey, "Ctrl+Alt+KeyM");
  assert.equal(okRes.registered, false);
  assert.equal(fake.registered.size, 0);
  assert.equal(mgr.getHotkey(), "Ctrl+Alt+KeyM");

  // Disable via null
  const clearRes = mgr.setHotkey(null);
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.hotkey, null);
  assert.equal(mgr.getHotkey(), null);
});
