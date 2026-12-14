import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";
import * as realReact from "react";
import type { UserPresenceDTO } from "../src/types.ts";

interface HookCapture<T> {
  subscribe: (cb: () => void) => () => void;
  getSnapshot: () => T;
}

interface MockBridge {
  realReact: typeof realReact;
  secureStore: Map<string, string>;
  secureStoreShouldFail: boolean;
  virtualFiles: Map<string, string>;
  onSyncExternalStore: ((capture: HookCapture<unknown>) => void) | null;
}

const BRIDGE_SYMBOL = Symbol.for("lsm.mobile.test.nativeBridge");

const bridge: MockBridge = {
  realReact,
  secureStore: new Map(),
  secureStoreShouldFail: false,
  virtualFiles: new Map(),
  onSyncExternalStore: null,
};

let registeredHooks: ModuleHooks | null = null;
let realtimeStores!: typeof import("../src/realtimeStores.ts");
let dateHelpers!: typeof import("../src/ui/dateHelpers.ts");
let themeMod!: typeof import("../src/theme.ts");
let storageMod!: typeof import("../src/storage.ts");
let virtualBgMod!: typeof import("../src/virtualBackgrounds.ts");
let chatUtilsMod!: typeof import("../src/chatUtils.ts");

function captureStoreHook<T>(invokeHook: () => T): {
  initial: T;
  subscribe: (cb: () => void) => () => void;
  getSnapshot: () => T;
} {
  let captured: HookCapture<unknown> | null = null;
  bridge.onSyncExternalStore = (entry) => {
    captured = entry;
  };
  try {
    const initial = invokeHook();
    assert.ok(captured !== null, "Expected hook to call useSyncExternalStore");
    const typed = captured as HookCapture<T>;
    return { initial, subscribe: typed.subscribe, getSnapshot: typed.getSnapshot };
  } finally {
    bridge.onSyncExternalStore = null;
  }
}

before(async () => {
  (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL] = bridge;
  registeredHooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "expo-secure-store") {
        return { url: "mock:expo-secure-store", shortCircuit: true };
      }
      if (specifier === "expo-file-system") {
        return { url: "mock:expo-file-system", shortCircuit: true };
      }
      if (specifier === "react" && context.parentURL?.includes("realtimeStores")) {
        return { url: "mock:react-sync-store", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:expo-secure-store") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.nativeBridge")];
            module.exports = {
              getItemAsync: async (key) => {
                if (b.secureStoreShouldFail) throw new Error("SecureStore unavailable");
                return b.secureStore.has(key) ? b.secureStore.get(key) : null;
              },
              setItemAsync: async (key, value) => {
                if (b.secureStoreShouldFail) throw new Error("SecureStore unavailable");
                b.secureStore.set(key, String(value));
              },
              deleteItemAsync: async (key) => {
                if (b.secureStoreShouldFail) throw new Error("SecureStore unavailable");
                b.secureStore.delete(key);
              },
            };
          `,
        };
      }
      if (url === "mock:expo-file-system") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.nativeBridge")];
            class VirtualFile {
              constructor(dir, name) { this.path = dir + "/" + name; }
              get exists() { return b.virtualFiles.has(this.path); }
              textSync() { return b.virtualFiles.get(this.path) ?? ""; }
              create() { if (!b.virtualFiles.has(this.path)) b.virtualFiles.set(this.path, ""); }
              write(content) { b.virtualFiles.set(this.path, String(content)); }
              delete() { b.virtualFiles.delete(this.path); }
            }
            module.exports = { Paths: { document: "/virtual-doc" }, File: VirtualFile };
          `,
        };
      }
      if (url === "mock:react-sync-store") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `
            const b = globalThis[Symbol.for("lsm.mobile.test.nativeBridge")];
            module.exports = {
              ...b.realReact,
              useCallback: (fn) => fn,
              useSyncExternalStore: (subscribe, getSnapshot) => {
                if (b.onSyncExternalStore) b.onSyncExternalStore({ subscribe, getSnapshot });
                return getSnapshot();
              },
            };
          `,
        };
      }
      return nextLoad(url, context);
    },
  });

  realtimeStores = await import("../src/realtimeStores.ts");
  dateHelpers = await import("../src/ui/dateHelpers.ts");
  themeMod = await import("../src/theme.ts");
  storageMod = await import("../src/storage.ts");
  virtualBgMod = await import("../src/virtualBackgrounds.ts");
  chatUtilsMod = await import("../src/chatUtils.ts");
});

beforeEach(() => {
  bridge.secureStore.clear();
  bridge.secureStoreShouldFail = false;
  bridge.virtualFiles.clear();
  realtimeStores.presenceStore.clear();
  realtimeStores.typingStore.clear();
});

after(() => {
  chatUtilsMod?.flushChatDrafts();
  registeredHooks?.deregister();
  delete (globalThis as Record<symbol, unknown>)[BRIDGE_SYMBOL];
});

test("realtimeStores: presenceStore deduplicates identical states, isolates listeners per userId, and notifies on clear", () => {
  const { presenceStore, usePresence } = realtimeStores;

  const hookU1 = captureStoreHook(() => usePresence("u-1"));
  const hookU2 = captureStoreHook(() => usePresence("u-2"));
  const hookNull = captureStoreHook(() => usePresence(null));

  assert.equal(hookU1.initial, undefined);
  assert.equal(hookNull.initial, undefined);

  let u1Calls = 0;
  let u2Calls = 0;
  let nullCalls = 0;
  const unsub1 = hookU1.subscribe(() => {
    u1Calls += 1;
  });
  const unsub2 = hookU2.subscribe(() => {
    u2Calls += 1;
  });
  const unsubNull = hookNull.subscribe(() => {
    nullCalls += 1;
  });

  const onlineU1: UserPresenceDTO = {
    userId: "u-1",
    status: "online",
    lastSeenAt: "2026-12-12T10:00:00Z",
  };
  presenceStore.set(onlineU1);
  assert.equal(u1Calls, 1);
  assert.equal(u2Calls, 0);
  assert.equal(nullCalls, 0);
  assert.deepEqual(hookU1.getSnapshot(), onlineU1);

  // Identical (status, lastSeenAt) must be deduplicated without triggering re-renders
  presenceStore.set({ ...onlineU1 });
  assert.equal(u1Calls, 1);

  // Changing lastSeenAt or status triggers exactly one notification for that user only
  presenceStore.setMany([
    { userId: "u-1", status: "offline", lastSeenAt: "2026-12-12T10:05:00Z" },
    { userId: "u-2", status: "online", lastSeenAt: "2026-12-12T10:05:00Z" },
  ]);
  assert.equal(u1Calls, 2);
  assert.equal(u2Calls, 1);
  assert.equal(hookU1.getSnapshot()?.status, "offline");
  assert.equal(hookU2.getSnapshot()?.status, "online");

  // Unsubscribing stops future updates while remaining subscribers still receive clear()
  unsub1();
  presenceStore.clear();
  assert.equal(u1Calls, 2);
  assert.equal(u2Calls, 2);
  assert.equal(hookU1.getSnapshot(), undefined);
  assert.equal(hookU2.getSnapshot(), undefined);

  unsub2();
  unsubNull();
});

test("realtimeStores: typingStore merges typers, deduplicates names, and resets empty rooms to shared fallback", () => {
  const { typingStore, useTypingUsers } = realtimeStores;

  const hookC1 = captureStoreHook(() => useTypingUsers("conv-1"));
  const hookC2 = captureStoreHook(() => useTypingUsers("conv-2"));
  const emptyRef = hookC1.initial;
  assert.deepEqual(emptyRef, {});
  assert.equal(hookC2.initial, emptyRef);

  let c1Calls = 0;
  let c2Calls = 0;
  const unsub1 = hookC1.subscribe(() => {
    c1Calls += 1;
  });
  const unsub2 = hookC2.subscribe(() => {
    c2Calls += 1;
  });

  typingStore.setEntry("conv-1", "u-1", "Alice");
  assert.equal(c1Calls, 1);
  assert.equal(c2Calls, 0);
  assert.deepEqual(hookC1.getSnapshot(), { "u-1": "Alice" });

  // Duplicate displayName for same user in same room is a no-op
  typingStore.setEntry("conv-1", "u-1", "Alice");
  assert.equal(c1Calls, 1);

  // Second typer merges cleanly; deleting non-existent user is a no-op
  typingStore.setEntry("conv-1", "u-2", "Bob");
  assert.equal(c1Calls, 2);
  assert.deepEqual(hookC1.getSnapshot(), { "u-1": "Alice", "u-2": "Bob" });

  typingStore.deleteEntry("conv-1", "u-missing");
  assert.equal(c1Calls, 2);

  // Removing one typer leaves the other intact
  typingStore.deleteEntry("conv-1", "u-1");
  assert.equal(c1Calls, 3);
  assert.deepEqual(hookC1.getSnapshot(), { "u-2": "Bob" });

  // Removing the last typer deletes the map key and returns the stable EMPTY_TYPING reference
  typingStore.deleteEntry("conv-1", "u-2");
  assert.equal(c1Calls, 4);
  assert.equal(hookC1.getSnapshot(), emptyRef);

  // clear() notifies only conversations that actually had active typers
  typingStore.setEntry("conv-2", "u-3", "Charlie");
  assert.equal(c2Calls, 1);
  typingStore.clear();
  assert.equal(c1Calls, 4);
  assert.equal(c2Calls, 2);
  assert.equal(hookC2.getSnapshot(), emptyRef);

  unsub1();
  unsub2();
});

test("dateHelpers & theme: Russian comment pluralization, date/mute labels, initials, and deterministic avatar colors", () => {
  // Russian plural forms including teen exceptions (11..14, 111..114)
  assert.equal(dateHelpers.formatCommentCountLabel(-5), "Прокомментировать");
  assert.equal(dateHelpers.formatCommentCountLabel(0), "Прокомментировать");
  assert.equal(dateHelpers.formatCommentCountLabel(1), "1 комментарий");
  assert.equal(dateHelpers.formatCommentCountLabel(2), "2 комментария");
  assert.equal(dateHelpers.formatCommentCountLabel(4), "4 комментария");
  assert.equal(dateHelpers.formatCommentCountLabel(5), "5 комментариев");
  assert.equal(dateHelpers.formatCommentCountLabel(11), "11 комментариев");
  assert.equal(dateHelpers.formatCommentCountLabel(12), "12 комментариев");
  assert.equal(dateHelpers.formatCommentCountLabel(14), "14 комментариев");
  assert.equal(dateHelpers.formatCommentCountLabel(21), "21 комментарий");
  assert.equal(dateHelpers.formatCommentCountLabel(22), "22 комментария");
  assert.equal(dateHelpers.formatCommentCountLabel(111), "111 комментариев");
  assert.equal(dateHelpers.formatCommentCountLabel(101), "101 комментарий");

  // Date/time formatting and zero-padding
  const sampleDate = new Date(2026, 0, 5, 7, 4);
  assert.equal(dateHelpers.formatDateInput(sampleDate), "2026-01-05");
  assert.equal(dateHelpers.formatTimeInput(sampleDate), "07:04");
  assert.deepEqual(dateHelpers.formatLocalDateParts(sampleDate), {
    dateStr: "2026-01-05",
    timeStr: "07:04",
  });
  assert.equal(dateHelpers.getLocalDateKey("not-a-date"), "");
  assert.equal(dateHelpers.formatMessageDateLabel("not-a-date"), "");

  // Today / Yesterday / past year date divider labels
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0);
  const oldYear = new Date(now.getFullYear() - 2, 5, 15, 12, 0);
  assert.equal(dateHelpers.formatMessageDateLabel(now.toISOString()), "Сегодня");
  assert.equal(dateHelpers.formatMessageDateLabel(yesterday.toISOString()), "Вчера");
  assert.ok(
    dateHelpers
      .formatMessageDateLabel(oldYear.toISOString())
      .includes(String(now.getFullYear() - 2)),
  );

  // Chat mute active / expired / temporary / permanent thresholds
  assert.equal(dateHelpers.isMuteActive(null), false);
  assert.equal(dateHelpers.isMuteActive("invalid"), false);
  assert.equal(dateHelpers.isMuteActive(new Date(Date.now() - 60_000).toISOString()), false);
  assert.equal(dateHelpers.formatChatMuteBanner(new Date(Date.now() - 60_000).toISOString()), null);
  assert.equal(dateHelpers.formatChatMuteShort(null), null);

  const tempMute = new Date(Date.now() + 2 * 3600_000).toISOString();
  assert.equal(dateHelpers.isMuteActive(tempMute), true);
  assert.ok(
    dateHelpers.formatChatMuteBanner(tempMute)?.startsWith("Вы не можете отправлять сообщения до "),
  );
  assert.ok(dateHelpers.formatChatMuteShort(tempMute)?.startsWith("Мут до "));

  const permByYear = "2099-01-01T00:00:00.000Z";
  assert.equal(
    dateHelpers.formatChatMuteBanner(permByYear),
    "Вы не можете отправлять сообщения в этом чате (мут навсегда)",
  );
  assert.equal(dateHelpers.formatChatMuteShort(permByYear), "Мут навсегда");

  const permByHorizon = new Date(Date.now() + 11 * 365 * 86400_000).toISOString();
  assert.equal(dateHelpers.formatChatMuteShort(permByHorizon), "Мут навсегда");

  // Initials & deterministic avatar color (including Cyrillic and edge inputs)
  assert.equal(themeMod.getInitials(""), "?");
  assert.equal(themeMod.getInitials("   "), "?");
  assert.equal(themeMod.getInitials("a"), "A");
  assert.equal(themeMod.getInitials("Плюшкин"), "ПЛ");
  assert.equal(themeMod.getInitials("  Иван   Петров  Сидоров "), "ИП");

  const colorA = themeMod.getAvatarColor("Иван Петров");
  const colorB = themeMod.getAvatarColor("Иван Петров");
  assert.equal(colorA, colorB);
  assert.match(colorA, /^#[0-9A-Fa-f]{6}$/);
  assert.match(themeMod.getAvatarColor(""), /^#[0-9A-Fa-f]{6}$/);
  assert.match(
    themeMod.getAvatarColor("Long-string-to-overflow-32bit-signed-int-hash-zzz"),
    /^#[0-9A-Fa-f]{6}$/,
  );
});

test("storage & virtualBackgrounds: active call TTL/corrupt cleanup, audio options, SecureStore fallback, and meme pack audience gate", async () => {
  // Server URL normalization and fallback on corrupt stored URL
  assert.equal(await storageMod.getStoredServerUrl(), storageMod.DEFAULT_SERVER_URL);
  const savedUrl = await storageMod.saveServerUrl("https://comms.corp.local///");
  assert.equal(savedUrl, "https://comms.corp.local");
  assert.equal(await storageMod.getStoredServerUrl(), "https://comms.corp.local");

  bridge.secureStore.set("lsm_comms_server_url", "javascript:alert(1)");
  assert.equal(await storageMod.getStoredServerUrl(), storageMod.DEFAULT_SERVER_URL);

  // In-memory fallback when SecureStore throws
  bridge.secureStoreShouldFail = true;
  await storageMod.saveToken("mem-only-token");
  assert.equal(await storageMod.getStoredToken(), "mem-only-token");
  await storageMod.saveToken(null);
  assert.equal(await storageMod.getStoredToken(), null);
  bridge.secureStoreShouldFail = false;

  // Active call recovery round-trip, 4-hour TTL expiration, and corrupt payload auto-cleanup
  await storageMod.saveActiveCallRecovery({
    kind: "direct_call",
    callId: "call-77",
    meetingId: "mtg-99",
    initialAudio: true,
    initialVideo: false,
  });
  const recovered = await storageMod.loadActiveCallRecovery();
  assert.ok(recovered);
  assert.equal(recovered.kind, "direct_call");
  assert.equal(recovered.callId, "call-77");
  assert.equal(recovered.meetingId, "mtg-99");
  assert.equal(recovered.initialAudio, true);
  assert.equal(recovered.initialVideo, false);

  // Expire beyond 4h TTL -> returns null and clears stored key
  const callKey = "lsm_comms_active_call_recovery_v1";
  const rawStored = bridge.secureStore.get(callKey);
  assert.ok(rawStored);
  const parsed = JSON.parse(rawStored) as Record<string, unknown>;
  parsed.savedAt = Date.now() - 4 * 3600_000 - 1_000;
  bridge.secureStore.set(callKey, JSON.stringify(parsed));
  assert.equal(await storageMod.loadActiveCallRecovery(), null);
  assert.equal(bridge.secureStore.has(callKey), false);

  // Corrupt JSON -> returns null and clears stored key
  bridge.secureStore.set(callKey, "{not-valid-json");
  assert.equal(await storageMod.loadActiveCallRecovery(), null);
  assert.equal(bridge.secureStore.has(callKey), false);

  // Audio capture options across all noise suppression modes
  assert.deepEqual(storageMod.buildMobileAudioCaptureOptions("off"), {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: false,
    voiceIsolation: false,
  });
  assert.deepEqual(storageMod.buildMobileAudioCaptureOptions("standard"), {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: true,
    voiceIsolation: false,
  });
  assert.deepEqual(storageMod.buildMobileAudioCaptureOptions("enhanced"), {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: true,
    voiceIsolation: true,
  });

  await storageMod.saveNoiseSuppressionMode("enhanced");
  assert.equal(await storageMod.getNoiseSuppressionMode(), "enhanced");
  bridge.secureStore.set("lsm_comms_noise_suppression_mode_v1", "bogus");
  assert.equal(
    await storageMod.getNoiseSuppressionMode(),
    storageMod.DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  );

  // Virtual background URL resolution and audience gating for meme pack
  assert.equal(virtualBgMod.resolveMobileVirtualBackgroundUrl("https://host/", ""), "");
  assert.equal(
    virtualBgMod.resolveMobileVirtualBackgroundUrl("https://host/", "https://cdn.test/bg.webp"),
    "https://cdn.test/bg.webp",
  );
  assert.equal(
    virtualBgMod.resolveMobileVirtualBackgroundUrl("https://host///", "backgrounds/office.webp"),
    "https://host/backgrounds/office.webp",
  );
  assert.equal(
    virtualBgMod.resolveMobileVirtualBackgroundUrl("https://host/", "/backgrounds/office.webp"),
    "https://host/backgrounds/office.webp",
  );

  const memePresets = virtualBgMod.getMobileVirtualBackgroundsByPack("meme");
  const seriousPresets = virtualBgMod.getMobileVirtualBackgroundsByPack("serious");
  const firstMeme = memePresets[0];
  const firstSerious = seriousPresets[0];
  assert.ok(firstMeme);
  assert.ok(firstSerious);

  // Saving meme preset with allowMemePack=true persists it; loading with allowMemePack=false sanitizes to none
  const savedMeme = await virtualBgMod.saveMobileVirtualBackground(
    { mode: "image", presetId: firstMeme.id },
    true,
  );
  assert.deepEqual(savedMeme, { mode: "image", presetId: firstMeme.id });
  assert.deepEqual(await virtualBgMod.loadMobileVirtualBackground(true), {
    mode: "image",
    presetId: firstMeme.id,
  });
  assert.deepEqual(
    await virtualBgMod.loadMobileVirtualBackground(false),
    virtualBgMod.DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );

  // Serious preset is accepted for external/restricted users; blur strips presetId
  assert.deepEqual(
    await virtualBgMod.saveMobileVirtualBackground(
      { mode: "image", presetId: firstSerious.id },
      false,
    ),
    { mode: "image", presetId: firstSerious.id },
  );
  assert.deepEqual(
    await virtualBgMod.saveMobileVirtualBackground(
      { mode: "blur", presetId: firstSerious.id },
      false,
    ),
    { mode: "blur", presetId: null },
  );
  assert.deepEqual(
    await virtualBgMod.saveMobileVirtualBackground(
      { mode: "image", presetId: "nonexistent-preset" },
      true,
    ),
    virtualBgMod.DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );
});

test("chatUtils: duration clock, waveform clamping/downsampling, mute helper, and persistent chat drafts", () => {
  // Duration clock edge cases
  assert.equal(chatUtilsMod.formatDurationClock(-10), "0:00");
  assert.equal(chatUtilsMod.formatDurationClock(0), "0:00");
  assert.equal(chatUtilsMod.formatDurationClock(9.9), "0:09");
  assert.equal(chatUtilsMod.formatDurationClock(65.7), "1:05");
  assert.equal(chatUtilsMod.formatDurationClock(3661), "61:01");

  // Waveform downsampling: empty fallback, shorter-than-target, longer-than-target, and [12, 100] clamp
  const emptyWave = chatUtilsMod.downsampleWaveform([], 10);
  assert.equal(emptyWave.length, 10);
  assert.ok(emptyWave.every((bar) => bar >= 20 && bar < 75));

  const clampedWave = chatUtilsMod.downsampleWaveform([-50, 0, 50, 250], 4);
  assert.deepEqual(clampedWave, [12, 12, 50, 100]);

  const downsampled = chatUtilsMod.downsampleWaveform([20, 40, 60, 80, 100, 100], 3);
  assert.deepEqual(downsampled, [30, 70, 100]);

  const upsampled = chatUtilsMod.downsampleWaveform([40, 80], 4);
  assert.equal(upsampled.length, 4);
  assert.ok(upsampled.every((bar) => bar >= 12 && bar <= 100));

  // Mute and preview helpers
  assert.equal(chatUtilsMod.isConversationMuted({ mutedUntil: null }), false);
  assert.equal(
    chatUtilsMod.isConversationMuted({ mutedUntil: new Date(Date.now() - 10_000).toISOString() }),
    false,
  );
  assert.equal(
    chatUtilsMod.isConversationMuted({ mutedUntil: new Date(Date.now() + 60_000).toISOString() }),
    true,
  );
  assert.equal(
    chatUtilsMod.formatMobilePreview("text", "Secret", "2026-01-01T00:00:00Z"),
    "Сообщение удалено",
  );

  // Persistent drafts store: dedup notifications, listener fault isolation, flush to virtual File, and delete when empty
  let listenerCalls = 0;
  const unsubThrowing = chatUtilsMod.subscribeChatDrafts(() => {
    throw new Error("listener boom");
  });
  const unsubGood = chatUtilsMod.subscribeChatDrafts(() => {
    listenerCalls += 1;
  });

  try {
    chatUtilsMod.setChatDraft("conv-draft-1", "Hello draft");
    assert.equal(listenerCalls, 1);
    assert.equal(chatUtilsMod.getChatDraft("conv-draft-1"), "Hello draft");

    // Duplicate draft write is a no-op
    chatUtilsMod.setChatDraft("conv-draft-1", "Hello draft");
    assert.equal(listenerCalls, 1);

    // Flush persists JSON snapshot immediately
    chatUtilsMod.flushChatDrafts();
    const persisted = bridge.virtualFiles.get("/virtual-doc/lsm_comms_chat_drafts_v1.json");
    assert.ok(persisted);
    assert.deepEqual(JSON.parse(persisted), { "conv-draft-1": "Hello draft" });
    assert.deepEqual(chatUtilsMod.getChatDraftsSnapshot(), { "conv-draft-1": "Hello draft" });

    // Clearing draft removes key and deletes backing file on flush
    chatUtilsMod.setChatDraft("conv-draft-1", "");
    assert.equal(listenerCalls, 2);
    assert.equal(chatUtilsMod.getChatDraft("conv-draft-1"), "");
    chatUtilsMod.setChatDraft("conv-draft-1", "");
    assert.equal(listenerCalls, 2);
    chatUtilsMod.flushChatDrafts();
    assert.equal(bridge.virtualFiles.has("/virtual-doc/lsm_comms_chat_drafts_v1.json"), false);
  } finally {
    unsubThrowing();
    unsubGood();
  }
});

test("mobile/storage: getMicHotkeysConfig & saveMicHotkeysConfig sanitize and persist hotkeys", async () => {
  assert.deepEqual(await storageMod.getMicHotkeysConfig(), { inApp: "KeyM", global: null });

  await storageMod.saveMicHotkeysConfig({ inApp: "ctrl+shift+m", global: null });
  assert.deepEqual(await storageMod.getMicHotkeysConfig(), {
    inApp: "Ctrl+Shift+KeyM",
    global: null,
  });

  await storageMod.saveMicHotkeysConfig({ inApp: null, global: null });
  assert.deepEqual(await storageMod.getMicHotkeysConfig(), { inApp: null, global: null });
});
