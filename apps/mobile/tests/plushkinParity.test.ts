import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";
import * as realReact from "react";
import { computeSlashButtonToggle } from "../src/components/chat/composerFormattingHelpers.ts";

interface MockBridge {
  realReact: typeof realReact;
  writtenFiles: Array<{ path: string; content: string }>;
  sharedFiles: Array<{ uri: string; mimeType?: string }>;
  rnShares: Array<{ title?: string; message?: string }>;
  sharingAvailable: boolean;
}

const BRIDGE_SYMBOL = Symbol.for("lsm.mobile.test.plushkinBridge");

const bridge: MockBridge = {
  realReact,
  writtenFiles: [],
  sharedFiles: [],
  rnShares: [],
  sharingAvailable: true,
};

let hooks: ModuleHooks | null = null;
let plushkinExport!: typeof import("../src/components/plushkinExport.ts");
let meetingSubModals!: typeof import("../src/components/MeetingSubModals.tsx");
let plushkinUtils!: typeof import("../src/components/plushkinMeetingUtils.ts");

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL] = bridge;
  hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-file-system") return { url: "mock:pk-fs", shortCircuit: true };
      if (specifier === "expo-sharing") return { url: "mock:pk-sharing", shortCircuit: true };
      if (specifier === "expo-audio") return { url: "mock:pk-audio", shortCircuit: true };
      if (specifier === "expo-secure-store") return { url: "mock:pk-secure", shortCircuit: true };
      if (specifier === "livekit-client") return { url: "mock:pk-livekit", shortCircuit: true };
      if (specifier === "socket.io-client") return { url: "mock:pk-sio", shortCircuit: true };
      if (specifier === "react-native") return { url: "mock:pk-rn", shortCircuit: true };
      if (specifier === "@expo/vector-icons/Ionicons")
        return { url: "mock:pk-icons", shortCircuit: true };
      if (
        (specifier === "../ui" || specifier === "./ui") &&
        (context.parentURL?.includes("MeetingSubModals") ||
          context.parentURL?.includes("plushkinMeetingUtils"))
      ) {
        return { url: "mock:pk-ui", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:pk-fs") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.plushkinBridge")];
            class VirtualFile {
              constructor(dir, name) { this.path = dir + "/" + name; this.uri = "file://" + this.path; }
              create() {}
              write(content) { b.writtenFiles.push({ path: this.path, content: String(content) }); }
              delete() {}
            }
            module.exports = { Paths: { cache: "/pk-cache", document: "/pk-doc" }, File: VirtualFile };
          `,
        };
      }
      if (url === "mock:pk-sharing") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.plushkinBridge")];
            module.exports = {
              isAvailableAsync: async () => b.sharingAvailable,
              shareAsync: async (uri, opts) => { b.sharedFiles.push({ uri, mimeType: opts?.mimeType }); },
            };
          `,
        };
      }
      if (url === "mock:pk-audio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { RecordingPresets: { LOW_QUALITY: {} }, requestRecordingPermissionsAsync: async () => ({ granted: true }), useAudioRecorder: () => ({ stop: async () => {} }) };`,
        };
      }
      if (url === "mock:pk-secure") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };`,
        };
      }
      if (url === "mock:pk-livekit") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { AudioPresets: { speech: {} }, Track: { Source: {} } };`,
        };
      }
      if (url === "mock:pk-sio") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { io: () => ({}) };`,
        };
      }
      if (url === "mock:pk-rn") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.plushkinBridge")];
            module.exports = {
              Alert: { alert: () => {} },
              Platform: { OS: "android" },
              Pressable: () => null,
              Share: { share: async (p) => { b.rnShares.push(p); return { action: "sharedAction" }; } },
              Text: () => null,
              View: () => null,
            };
          `,
        };
      }
      if (url === "mock:pk-icons") {
        return { format: "commonjs", shortCircuit: true, source: `module.exports = () => null;` };
      }
      if (url === "mock:pk-ui") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `module.exports = { createThemedStyles: () => () => ({}) };`,
        };
      }
      return nextLoad(url, context);
    },
  });

  plushkinExport = await import("../src/components/plushkinExport.ts");
  meetingSubModals = await import("../src/components/MeetingSubModals.tsx");
  plushkinUtils = await import("../src/components/plushkinMeetingUtils.ts");
});

beforeEach(() => {
  bridge.writtenFiles.length = 0;
  bridge.sharedFiles.length = 0;
  bridge.rnShares.length = 0;
  bridge.sharingAvailable = true;
});

after(() => {
  hooks?.deregister();
  delete (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL];
});

test("mobile/plushkinExport: exports transcript segments to .md, .txt, and .srt", async () => {
  const segments = [
    {
      id: "seg-1",
      speakerName: "Алексей",
      text: "Приветствуем всех на встрече",
      startedAt: "2026-06-01T10:00:00.000Z",
      endedAt: "2026-06-01T10:00:04.500Z",
    },
    {
      id: "seg-2",
      speakerName: "Мария",
      text: "Переходим к бюджету",
      startedAt: "2026-06-01T10:00:05.000Z",
    },
  ] as Parameters<typeof plushkinExport.exportTranscriptSegments>[2];

  await plushkinExport.exportTranscriptSegments("md", "Недельный синк", segments);
  await plushkinExport.exportTranscriptSegments("txt", "Недельный синк", segments);
  await plushkinExport.exportTranscriptSegments("srt", "Недельный синк", segments);

  assert.equal(bridge.writtenFiles.length, 3);
  assert.ok(bridge.writtenFiles[0]?.path.endsWith(".md"));
  assert.ok(bridge.writtenFiles[0]?.content.startsWith("# Недельный синк"));
  assert.ok(bridge.writtenFiles[0]?.content.includes("**["));

  assert.ok(bridge.writtenFiles[1]?.path.endsWith(".txt"));
  assert.ok(bridge.writtenFiles[1]?.content.includes("Алексей: Приветствуем всех на встрече"));

  assert.ok(bridge.writtenFiles[2]?.path.endsWith(".srt"));
  assert.ok(bridge.writtenFiles[2]?.content.includes("00:00:00,000 --> 00:00:04,500"));
  assert.ok(bridge.writtenFiles[2]?.content.includes("2\n00:00:05,000 --> "));
});

test("mobile/plushkinMeetingUtils: mention helpers and private dialogue subscriptions", () => {
  assert.equal(plushkinUtils.hasPlushkinMention("Привет, @плюшкин подведи итог"), true);
  assert.equal(plushkinUtils.hasPlushkinMention("Обычный текст"), false);
  assert.equal(plushkinUtils.stripPlushkinMention("@Plushkin кратко"), "кратко");
  assert.deepEqual(plushkinUtils.getCachedPrivateEntries("missing-id"), []);
  assert.equal(plushkinUtils.getPendingPrivatePrompt("missing-id"), null);

  let notified = 0;
  const unsub = plushkinUtils.subscribePrivateDialogue("meet-pk-1", () => {
    notified += 1;
  });
  plushkinUtils.cancelPendingPrivateQuestion("meet-pk-1");
  assert.equal(notified, 1);
  unsub();
});

test("mobile/MeetingSubModals: parseRoomControlPacket handles reaction, hand, mic_volume, breakout_chat", () => {
  const encode = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));

  assert.deepEqual(
    meetingSubModals.parseRoomControlPacket(
      encode({ type: "reaction", id: "r1", emoji: "🔥", senderName: "Олег" }),
    ),
    { kind: "reaction", id: "r1", emoji: "🔥", senderName: "Олег" },
  );

  assert.deepEqual(
    meetingSubModals.parseRoomControlPacket(encode({ type: "hand", raised: true })),
    { kind: "hand", raised: true },
  );

  assert.deepEqual(
    meetingSubModals.parseRoomControlPacket(
      encode({ type: "mic_volume", volumePercent: 999, appliedLocally: false }),
    ),
    { kind: "mic_volume", volumePercent: 150, appliedLocally: false },
  );

  assert.deepEqual(
    meetingSubModals.parseRoomControlPacket(
      encode({ type: "noise_suppression", mode: "enhanced", strength: 140 }),
    ),
    { kind: "noise_suppression", mode: "enhanced", strength: 100 },
  );

  assert.equal(
    meetingSubModals.parseRoomControlPacket(
      encode({ type: "noise_suppression", mode: "invalid", strength: 50 }),
    ),
    null,
  );

  assert.deepEqual(
    meetingSubModals.parseRoomControlPacket(
      encode({
        type: "breakout_chat",
        id: "b1",
        senderIdentity: "u-2",
        senderName: "Нина",
        text: "Готовы",
        sentAt: "2026-06-01T12:00:00Z",
      }),
    ),
    {
      kind: "breakout_chat",
      id: "b1",
      senderIdentity: "u-2",
      senderName: "Нина",
      text: "Готовы",
      sentAt: "2026-06-01T12:00:00Z",
    },
  );

  assert.equal(
    meetingSubModals.parseRoomControlPacket(new TextEncoder().encode("{bad json")),
    null,
  );
});

test("mobile/composerFormattingHelpers: computeSlashButtonToggle toggles slash menu without duplicating", () => {
  // First tap in empty Plushkin DM opens slash menu
  assert.deepEqual(
    computeSlashButtonToggle({ text: "", isPlushkinBotChat: true, slashTrigger: null }),
    { text: "/", selectionStart: 1, selectionEnd: 1, focus: true },
  );
  // Second tap dismisses standalone slash cleanly instead of appending "/ /"
  assert.deepEqual(
    computeSlashButtonToggle({
      text: "/",
      isPlushkinBotChat: true,
      slashTrigger: { startIndex: 0, endIndex: 1 },
    }),
    { text: "", selectionStart: 0, selectionEnd: 0, focus: false },
  );
  // Preserves surrounding draft text when toggling slash off
  assert.deepEqual(
    computeSlashButtonToggle({
      text: "Привет /sum",
      isPlushkinBotChat: true,
      slashTrigger: { startIndex: 7, endIndex: 11 },
    }),
    { text: "Привет", selectionStart: 6, selectionEnd: 6, focus: false },
  );
  // Group chat toggles @Плюшкин / cleanly
  const openGroup = computeSlashButtonToggle({
    text: "Олег,",
    isPlushkinBotChat: false,
    slashTrigger: null,
  });
  assert.equal(openGroup.text, "Олег, @Плюшкин /");
  assert.equal(openGroup.focus, true);
  assert.deepEqual(
    computeSlashButtonToggle({
      text: "@Плюшкин /",
      isPlushkinBotChat: false,
      slashTrigger: { startIndex: 9, endIndex: 10 },
    }),
    { text: "", selectionStart: 0, selectionEnd: 0, focus: false },
  );
});
