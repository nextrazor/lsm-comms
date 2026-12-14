import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";

const secureStore = new Map<string, string>();
let hooks: ModuleHooks | null = null;
let deepLinks!: typeof import("../src/deep-links.ts");
let storage!: typeof import("../src/storage.ts");
let soundEffects!: typeof import("../src/soundEffects.ts");

before(async () => {
  (globalThis as Record<string, unknown>).__lsmTestStore = secureStore;
  hooks = registerHooks({
    resolve(specifier, _context, nextResolve) {
      if (specifier === "expo-linking") return { url: "mock:nt-linking", shortCircuit: true };
      if (specifier === "expo-secure-store") return { url: "mock:nt-secure", shortCircuit: true };
      if (specifier === "expo-file-system") return { url: "mock:nt-fs", shortCircuit: true };
      if (specifier === "expo-audio") return { url: "mock:nt-audio", shortCircuit: true };
      return nextResolve(specifier, _context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:nt-linking") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            module.exports = {
              parse: (raw) => {
                const u = new URL(raw);
                const queryParams = {};
                for (const [k, v] of u.searchParams.entries()) queryParams[k] = v;
                return {
                  hostname: u.hostname || null,
                  path: u.pathname.replace(/^\\/+/, "") || null,
                  queryParams,
                };
              },
            };
          `,
        };
      }
      if (url === "mock:nt-secure") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const s = globalThis.__lsmTestStore;
            module.exports = {
              getItemAsync: async (k) => s.get(k) ?? null,
              setItemAsync: async (k, v) => { s.set(k, String(v)); },
              deleteItemAsync: async (k) => { s.delete(k); },
            };
          `,
        };
      }
      if (url === "mock:nt-fs") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            class File { exists = false; size = 0; uri = "/tmp/x.wav"; create() {} write() {} }
            module.exports = { Paths: { cache: "/tmp", document: "/tmp" }, File };
          `,
        };
      }
      if (url === "mock:nt-audio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { createAudioPlayer: () => ({ addListener: () => ({ remove() {} }), play() {}, pause() {}, remove() {} }) };`,
        };
      }
      return nextLoad(url, context);
    },
  });

  deepLinks = await import("../src/deep-links.ts");
  storage = await import("../src/storage.ts");
  soundEffects = await import("../src/soundEffects.ts");
});

beforeEach(() => {
  secureStore.clear();
});

after(() => {
  hooks?.deregister();
  delete (globalThis as Record<string, unknown>).__lsmTestStore;
});

test("mobile deep links parse callAction accept/decline, messageId, and mail section", () => {
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openCall/call-77?callAction=accept&conv=conv-5"),
    { kind: "call", callId: "call-77", conversationId: "conv-5", action: "accept" },
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openCall/call-77?callAction=decline"),
    { kind: "call", callId: "call-77", action: "decline" },
  );
  assert.deepEqual(
    deepLinks.extractWorkspaceDeepLink("lsmcomms://openChat/conv-9?messageId=msg-123"),
    { kind: "chat", conversationId: "conv-9", messageId: "msg-123" },
  );
  assert.deepEqual(deepLinks.extractWorkspaceDeepLink("lsmcomms://workspace?openSection=mail"), {
    kind: "section",
    section: "mail",
  });
});

test("mobile notification storage prefs, persistent deviceId, and ringback WAV synthesis", async () => {
  const id1 = await storage.getOrCreateMobileDeviceId();
  const id2 = await storage.getOrCreateMobileDeviceId();
  assert.ok(id1.length >= 10);
  assert.equal(id1, id2);

  const initial = await storage.getPushPrefs();
  assert.deepEqual(initial, {
    notifyCalls: true,
    notifyMessages: true,
    notifyMail: true,
    privacyHideContent: false,
  });

  const saved = await storage.savePushPrefs({ notifyMail: false, privacyHideContent: true });
  assert.equal(saved.notifyMail, false);
  assert.equal(saved.privacyHideContent, true);
  assert.equal(saved.notifyCalls, true);

  const wavB64 = soundEffects.encodeToneProfileWavBase64("ringback");
  const bytes = Buffer.from(wavB64, "base64");
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString("ascii"), "WAVE");
  soundEffects.stopToneProfile();
});
