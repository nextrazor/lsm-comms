import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { resolveNotificationCallBackTarget } from "../src/hooks/useDesktopDeviceSync.js";
import {
  detectPushEnvironment,
  getCachedBrowserPushEndpoint,
  isPushAutoOptedOut,
  urlBase64ToUint8Array,
} from "../src/lib/pushClient.js";

const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const origNotificationDesc = Object.getOwnPropertyDescriptor(globalThis, "Notification");
const origLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function restoreProp(key: string, desc: PropertyDescriptor | undefined): void {
  if (desc) Object.defineProperty(globalThis, key, desc);
  else Reflect.deleteProperty(globalThis, key);
}

afterEach(() => {
  restoreProp("window", origWindowDesc);
  restoreProp("navigator", origNavigatorDesc);
  restoreProp("Notification", origNotificationDesc);
  restoreProp("localStorage", origLocalStorageDesc);
});

test("pushClient: detectPushEnvironment detects PWA standalone, iOS install need, and desktop suppression", () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  const mockNotif = { permission: "granted" };
  const mockNav = {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    platform: "iPhone",
    maxTouchPoints: 5,
    serviceWorker: {},
  };
  const mockWin: Record<string, unknown> = {
    isSecureContext: true,
    PushManager: class {},
    Notification: mockNotif,
    navigator: mockNav,
    matchMedia: () => ({ matches: false }),
    atob: (b64: string) => Buffer.from(b64, "base64").toString("binary"),
  };
  for (const [k, value] of [
    ["localStorage", mockLocalStorage],
    ["Notification", mockNotif],
    ["navigator", mockNav],
    ["window", mockWin],
  ] as const) {
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  }

  const iosBrowser = detectPushEnvironment();
  assert.equal(iosBrowser.isIos, true);
  assert.equal(iosBrowser.isStandalone, false);
  assert.equal(iosBrowser.needsIosInstall, true);
  assert.equal(iosBrowser.supported, true);
  assert.equal(iosBrowser.permission, "granted");

  mockWin.lsmDesktop = { isDesktop: true };
  const desktopEnv = detectPushEnvironment();
  assert.equal(desktopEnv.supported, false);
  assert.equal(desktopEnv.permission, "unsupported");

  assert.equal(getCachedBrowserPushEndpoint(), null);
  assert.equal(isPushAutoOptedOut(), false);
  store.set("lsm_push_opt_out", "1");
  assert.equal(isPushAutoOptedOut(), true);

  const bytes = urlBase64ToUint8Array("AQAB");
  assert.deepEqual([...bytes], [1, 0, 1]);
});

test("resolveNotificationCallBackTarget skips meeting conversations and falls back to callerId", () => {
  const convs = [
    { id: "dm-1", type: "dm" as const },
    { id: "meet-1", type: "meeting" as const },
  ];

  assert.deepEqual(resolveNotificationCallBackTarget({ conversationId: "dm-1" }, convs), {
    kind: "direct",
    conversationId: "dm-1",
  });
  assert.deepEqual(
    resolveNotificationCallBackTarget({ conversationId: "meet-1", callerId: "user-2" }, convs),
    { kind: "contact", callerId: "user-2" },
  );
  assert.equal(resolveNotificationCallBackTarget({ conversationId: "meet-1" }, convs), null);
});
