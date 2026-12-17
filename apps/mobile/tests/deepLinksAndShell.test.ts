import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";

interface MockBridge {
  secureStore: Map<string, string>;
  virtualFiles: Map<string, string>;
}

const BRIDGE_SYMBOL = Symbol.for("lsm.mobile.test.shellBridge");

const bridge: MockBridge = {
  secureStore: new Map(),
  virtualFiles: new Map(),
};

let hooks: ModuleHooks | null = null;
let deepLinks!: typeof import("../src/deep-links.ts");
let storage!: typeof import("../src/storage.ts");

function parseMockExpoUrl(rawUrl: string): {
  hostname: string | null;
  path: string | null;
  queryParams: Record<string, string | string[]>;
} {
  const u = new URL(rawUrl);
  const queryParams: Record<string, string | string[]> = {};
  for (const [k, v] of u.searchParams.entries()) {
    const existing = queryParams[k];
    if (existing === undefined) queryParams[k] = v;
    else if (Array.isArray(existing)) existing.push(v);
    else queryParams[k] = [existing, v];
  }
  const cleanPath = u.pathname.replace(/^\/+/, "");
  return {
    hostname: u.hostname || null,
    path: cleanPath || null,
    queryParams,
  };
}

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL] = bridge;
  const parserSrc = parseMockExpoUrl.toString();
  hooks = registerHooks({
    resolve(specifier, _context, nextResolve) {
      if (specifier === "expo-linking") return { url: "mock:dl-linking", shortCircuit: true };
      if (specifier === "expo-secure-store") return { url: "mock:dl-secure", shortCircuit: true };
      if (specifier === "expo-file-system") return { url: "mock:dl-fs", shortCircuit: true };
      return nextResolve(specifier, _context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:dl-linking") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `${parserSrc}\nmodule.exports = { parse: parseMockExpoUrl };`,
        };
      }
      if (url === "mock:dl-secure") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.shellBridge")];
            module.exports = {
              getItemAsync: async (k) => b.secureStore.get(k) ?? null,
              setItemAsync: async (k, v) => b.secureStore.set(k, String(v)),
              deleteItemAsync: async (k) => b.secureStore.delete(k),
            };
          `,
        };
      }
      if (url === "mock:dl-fs") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.shellBridge")];
            class VirtualFile {
              constructor(dir, name) { this.path = dir + "/" + name; }
              get exists() { return b.virtualFiles.has(this.path); }
              textSync() { return b.virtualFiles.get(this.path) ?? ""; }
              create() {}
              write(content) { b.virtualFiles.set(this.path, String(content)); }
              delete() { b.virtualFiles.delete(this.path); }
            }
            module.exports = { Paths: { document: "/dl-doc" }, File: VirtualFile };
          `,
        };
      }
      return nextLoad(url, context);
    },
  });

  deepLinks = await import("../src/deep-links.ts");
  storage = await import("../src/storage.ts");
});

beforeEach(() => {
  bridge.secureStore.clear();
  bridge.virtualFiles.clear();
});

after(() => {
  hooks?.deregister();
  delete (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL];
});

test("mobile/deep-links: parses OIDC callbacks, meeting slugs, chat invites, and workspace links", () => {
  assert.equal(
    deepLinks.buildMobileOidcLoginUrl("https://comms.company.ru/"),
    "https://comms.company.ru/api/v1/auth/oidc/login?client=mobile",
  );

  assert.deepEqual(
    deepLinks.extractOidcCallbackFromUrl("lsmcomms://oidc-callback?ticket=tkt-123"),
    { ticket: "tkt-123", error: undefined },
  );
  assert.deepEqual(
    deepLinks.extractOidcCallbackFromUrl(
      "https://comms.company.ru/oidc-callback?error=access_denied",
    ),
    { ticket: undefined, error: "access_denied" },
  );
  assert.equal(deepLinks.extractOidcCallbackFromUrl("lsmcomms://m/standup"), null);

  assert.equal(deepLinks.extractMeetingSlugFromUrl("lsmcomms://m/weekly-sync"), "weekly-sync");
  assert.equal(
    deepLinks.extractMeetingSlugFromUrl("https://comms.company.ru/m/team%20call"),
    "team call",
  );

  assert.equal(
    deepLinks.extractChatInviteTokenFromUrl("lsmcomms://chat-invite/inv_987"),
    "inv_987",
  );
  assert.equal(
    deepLinks.extractChatInviteTokenFromUrl("https://comms.company.ru/chat-invite/tok-abc?ref=1"),
    "tok-abc",
  );

  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openChat/conv-42?messageId=msg-7"),
    { kind: "chat", conversationId: "conv-42", messageId: "msg-7" },
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("https://comms.company.ru/?openSection=calendar"),
    { kind: "section", section: "calendar" },
  );
  assert.equal(
    deepLinks.extractWorkspaceDeepLink("https://comms.company.ru/?openSection=unknown"),
    null,
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openCall/call-9?conv=c-3&callAction=accept"),
    { kind: "call", callId: "call-9", conversationId: "c-3", action: "accept" },
  );
});

test("mobile/storage: persists UI/audio/push preferences with validation and clamping", async () => {
  assert.equal(await storage.getSoundEnabled(), true);
  let lastNotified: boolean | null = null;
  const unsub = storage.subscribeSoundEnabled((v) => {
    lastNotified = v;
  });
  await storage.saveSoundEnabled(false);
  assert.equal(lastNotified, false);
  assert.equal(storage.isSoundEnabledSync(), false);
  assert.equal(await storage.getSoundEnabled(), false);
  unsub();

  assert.equal(await storage.getCalendarViewMode(), "agenda");
  await storage.saveCalendarViewMode("week");
  assert.equal(await storage.getCalendarViewMode(), "week");

  assert.equal(await storage.getMailDensity(), "comfortable");
  await storage.saveMailDensity("compact");
  assert.equal(await storage.getMailDensity(), "compact");

  assert.equal(await storage.getDefaultOutgoingMicVolume(), 100);
  assert.equal(await storage.saveDefaultOutgoingMicVolume(240), 150);
  assert.equal(await storage.getDefaultOutgoingMicVolume(), 150);
  assert.equal(await storage.saveDefaultOutgoingMicVolume(2), 10);

  assert.equal(await storage.getNoiseSuppressionStrength(), 80);
  assert.equal(await storage.saveNoiseSuppressionStrength(-10), 0);
  assert.equal(await storage.saveNoiseSuppressionStrength(92.6), 93);
  assert.equal(await storage.getNoiseSuppressionStrength(), 93);

  assert.equal(await storage.getAudioOutputPreference(), "auto");
  await storage.saveAudioOutputPreference("speaker");
  assert.equal(await storage.getAudioOutputPreference(), "speaker");

  assert.deepEqual(await storage.getPushPrefs(), {
    notifyCalls: true,
    notifyMessages: true,
    notifyMail: true,
    notifyMeetings: true,
    privacyHideContent: false,
  });
  const savedPush = await storage.savePushPrefs({
    notifyMail: false,
    notifyMeetings: false,
    privacyHideContent: true,
  });
  assert.deepEqual(savedPush, {
    notifyCalls: true,
    notifyMessages: true,
    notifyMail: false,
    notifyMeetings: false,
    privacyHideContent: true,
  });
  assert.deepEqual(await storage.getPushPrefs(), savedPush);
});
