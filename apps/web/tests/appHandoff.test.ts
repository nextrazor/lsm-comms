import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_OPEN_IN_APP_KEY,
  describeAppLink,
  getAutoOpenInApp,
  resolveBrowserHandoffTarget,
  setAutoOpenInApp,
  stripFromNotifParam,
} from "../src/lib/appHandoffPrefs.js";
import { resolveInAppLink } from "../src/lib/inviteLinkIntercept.js";

function withMockStorage(fn: () => void): void {
  const store = new Map<string, string>();
  const orig = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
  try {
    fn();
  } finally {
    if (orig) Object.defineProperty(globalThis, "localStorage", orig);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

test("auto-open-in-app preference defaults to false and persists changes", () => {
  withMockStorage(() => {
    assert.equal(getAutoOpenInApp(), false);
    setAutoOpenInApp(true);
    assert.equal(localStorage.getItem(AUTO_OPEN_IN_APP_KEY), "true");
    assert.equal(getAutoOpenInApp(), true);
    setAutoOpenInApp(false);
    assert.equal(getAutoOpenInApp(), false);
  });
});

test("resolveBrowserHandoffTarget prompts in regular browser and skips Desktop/PWA/root", () => {
  const url = "https://comms.example.com/m/standup";
  assert.equal(resolveBrowserHandoffTarget({ url, isDesktop: true, isStandalonePwa: false }), null);
  assert.equal(resolveBrowserHandoffTarget({ url, isDesktop: false, isStandalonePwa: true }), null);
  assert.equal(
    resolveBrowserHandoffTarget({
      url: "https://comms.example.com/",
      isDesktop: false,
      isStandalonePwa: false,
    }),
    null,
  );

  const target = resolveBrowserHandoffTarget({ url, isDesktop: false, isStandalonePwa: false });
  assert.deepEqual(target, {
    link: { kind: "meeting", slug: "standup" },
    schemeUrl: "lsmcomms://m/standup",
    fromNotification: false,
  });

  const notifTarget = resolveBrowserHandoffTarget({
    url: "https://comms.example.com/?openChat=conv-12&fromNotif=1",
    isDesktop: false,
    isStandalonePwa: false,
  });
  assert.deepEqual(notifTarget, {
    link: { kind: "chat", conversationId: "conv-12" },
    schemeUrl: "lsmcomms://openChat/conv-12",
    fromNotification: true,
  });
  assert.ok(describeAppLink({ kind: "meeting", slug: "standup" }).title.includes("встреч"));
});

test("stripFromNotifParam removes only fromNotif while preserving other params and hash", () => {
  assert.equal(
    stripFromNotifParam("https://comms.example.com/?openChat=c1&fromNotif=1#top"),
    "/?openChat=c1#top",
  );
  assert.equal(stripFromNotifParam("https://comms.example.com/m/weekly?fromNotif=1"), "/m/weekly");
});

test("resolveInAppLink intercepts same-origin and lsmcomms:// links and ignores foreign origins", () => {
  const origin = "https://comms.example.com";
  assert.deepEqual(resolveInAppLink("https://comms.example.com/m/team-sync", origin), {
    kind: "meeting",
    slug: "team-sync",
  });
  assert.deepEqual(resolveInAppLink("lsmcomms://openSection/mail", origin), {
    kind: "section",
    section: "mail",
  });
  assert.equal(resolveInAppLink("https://other.example.org/m/team-sync", origin), null);
});
