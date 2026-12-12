import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { AgentSpeechEventDTO } from "@lsm/shared/client";
import { DisconnectReason } from "livekit-client";
import { AgentAudioPlayer } from "../src/lib/agentAudioPlayer.js";
import { computeVideoGridLayout, DEFAULT_TILE_ASPECT_RATIO } from "../src/lib/videoGridLayout.js";

const origAudioWorkletNode = (globalThis as Record<string, unknown>).AudioWorkletNode;
let livekitResilience!: typeof import("../src/lib/livekitResilience.js");
let mediaPrefs!: typeof import("../src/lib/mediaPrefs.js");

before(async () => {
  if (typeof (globalThis as Record<string, unknown>).AudioWorkletNode === "undefined") {
    (globalThis as Record<string, unknown>).AudioWorkletNode = class MockAudioWorkletNode {};
  }
  livekitResilience = await import("../src/lib/livekitResilience.js");
  mediaPrefs = await import("../src/lib/mediaPrefs.js");
});

after(() => {
  if (origAudioWorkletNode === undefined)
    delete (globalThis as Record<string, unknown>).AudioWorkletNode;
  else (globalThis as Record<string, unknown>).AudioWorkletNode = origAudioWorkletNode;
});

test("videoGridLayout: optimal grid dimensions & container fit invariants", () => {
  assert.equal(DEFAULT_TILE_ASPECT_RATIO, 16 / 9);
  assert.equal(computeVideoGridLayout(1280, 720, 0), null);
  assert.equal(computeVideoGridLayout(0, 720, 4), null);
  assert.equal(computeVideoGridLayout(1280, -10, 4), null);
  assert.deepEqual(computeVideoGridLayout(1280, 720, 1), {
    cols: 1,
    rows: 1,
    tileWidth: 1280,
    tileHeight: 720,
  });
  const twoDesktop = computeVideoGridLayout(1280, 720, 2);
  assert.ok(twoDesktop);
  assert.equal(twoDesktop.cols, 2);
  assert.equal(twoDesktop.rows, 1);
  const fourDesktop = computeVideoGridLayout(1280, 720, 4);
  assert.ok(fourDesktop);
  assert.equal(fourDesktop.cols, 2);
  assert.equal(fourDesktop.rows, 2);
  const sixDesktop = computeVideoGridLayout(1280, 720, 6);
  assert.ok(sixDesktop);
  assert.equal(sixDesktop.cols, 3);
  assert.equal(sixDesktop.rows, 2);
  const twoMobile = computeVideoGridLayout(390, 844, 2);
  assert.ok(twoMobile);
  assert.equal(twoMobile.cols, 1);
  assert.equal(twoMobile.rows, 2);

  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [390, 844],
    [768, 1024],
  ] as const) {
    for (let count = 1; count <= 16; count++) {
      const gap = 12;
      const layout = computeVideoGridLayout(w, h, count, gap);
      assert.ok(layout, `Expected layout for ${w}x${h} count=${count}`);
      assert.ok(layout.cols * layout.rows >= count);
      assert.ok(layout.cols * layout.tileWidth + gap * (layout.cols - 1) <= w);
      assert.ok(layout.rows * layout.tileHeight + gap * (layout.rows - 1) <= h);
      assert.ok(layout.tileWidth >= 1 && layout.tileHeight >= 1);
    }
  }
});

test("callResilience: DisconnectReason permanent vs recoverable classification & reconnect policy", () => {
  const {
    classifyDisconnectReason,
    createMobileRoomOptions,
    getOuterReconnectDelayMs,
    MobileResilientReconnectPolicy,
  } = livekitResilience;
  const { saveActiveCallRecovery, loadActiveCallRecovery, clearActiveCallRecovery } = mediaPrefs;
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.PARTICIPANT_REMOVED, false), {
    fatal: true,
    duplicateIdentity: false,
    message: "Вы были удалены из встречи организатором или модератором.",
  });
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.ROOM_DELETED, false), {
    fatal: true,
    duplicateIdentity: false,
    message: "Встреча завершена.",
  });
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.ROOM_CLOSED, false), {
    fatal: true,
    duplicateIdentity: false,
    message: "Встреча завершена.",
  });
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.DUPLICATE_IDENTITY, false), {
    fatal: true,
    duplicateIdentity: true,
    message: "Вы подключились к этому звонку с другого устройства или вкладки.",
  });

  for (const r of [
    undefined,
    DisconnectReason.UNKNOWN_REASON,
    DisconnectReason.CLIENT_INITIATED,
    DisconnectReason.SERVER_SHUTDOWN,
    DisconnectReason.STATE_MISMATCH,
    DisconnectReason.JOIN_FAILURE,
    DisconnectReason.MIGRATION,
    DisconnectReason.SIGNAL_CLOSE,
    DisconnectReason.CONNECTION_TIMEOUT,
    DisconnectReason.MEDIA_FAILURE,
  ]) {
    assert.deepEqual(classifyDisconnectReason(r, false), {
      fatal: false,
      duplicateIdentity: false,
      message: null,
    });
  }
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.SIGNAL_CLOSE, true), {
    fatal: true,
    duplicateIdentity: false,
    message: null,
  });

  const policy = new MobileResilientReconnectPolicy();
  for (let i = 0; i < 12; i++) {
    const d = policy.nextRetryDelayInMs({ retryCount: i, elapsedMs: i * 1000 });
    assert.equal(typeof d, "number");
    assert.ok((d ?? 0) > 0);
  }
  assert.equal(policy.nextRetryDelayInMs({ retryCount: 12, elapsedMs: 40_000 }), null);
  const d0 = getOuterReconnectDelayMs(0);
  const d99 = getOuterReconnectDelayMs(99);
  assert.ok(d0 >= 800 && d0 <= 1200);
  assert.ok(d99 >= 12000 && d99 <= 18000);
  assert.equal(createMobileRoomOptions().disconnectOnPageLeave, false);

  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  try {
    saveActiveCallRecovery({
      kind: "meeting",
      meetingId: "mtg-123",
      mediaConfig: {
        audioEnabled: true,
        videoEnabled: false,
        audioInputDeviceId: "",
        videoInputDeviceId: "",
        audioOutputDeviceId: "",
        backgroundEffect: { mode: "none", blurRadius: 10, imageUrl: null, presetId: null },
        noiseSuppression: { mode: "standard", strength: 85 },
      },
    });
    const loaded = loadActiveCallRecovery();
    assert.equal(loaded?.meetingId, "mtg-123");
    assert.equal(loaded?.kind, "meeting");
    const key = Array.from(store.keys())[0]!;
    const expired = JSON.parse(store.get(key)!) as Record<string, unknown>;
    expired.savedAt = Date.now() - 3 * 60 * 60 * 1000;
    store.set(key, JSON.stringify(expired));
    assert.equal(loadActiveCallRecovery(), null);
    assert.equal(store.size, 0);
    clearActiveCallRecovery();
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test("agentAudioPlayer: echo detection, LiveKit playback lifecycle & muted guard", () => {
  const events: Array<{ speaking: boolean; speechId: string | null }> = [];
  const player = new AgentAudioPlayer((speaking, speechId) => events.push({ speaking, speechId }));
  const makeSpeechEvent = (overrides: Partial<AgentSpeechEventDTO> = {}): AgentSpeechEventDTO => ({
    meetingId: "mtg-1",
    sessionId: "sess-1",
    speechId: "sp-1",
    agentName: "Плюшкин",
    text: "Планёрка по **LSM.Comms** перенесена на завтра.",
    chatMessageId: null,
    priority: "direct",
    ttsEngine: "teratts_v2",
    deliveredViaLivekit: true,
    audioBase64: null,
    audioMimeType: null,
    replyToSpeaker: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  });

  assert.equal(player.getIsPlaying(), false);
  assert.equal(player.isLikelyOwnEcho("планерка перенесена на завтра"), false);
  player.play(makeSpeechEvent());
  assert.equal(player.getIsPlaying(), true);
  assert.equal(player.isLikelyOwnEcho("планёрка перенесена на завтра"), true);
  assert.equal(player.isLikelyOwnEcho("совсем другой вопрос"), false);
  player.finishLivekitPlayback();
  assert.equal(player.getIsPlaying(), false);
  assert.deepEqual(events, [
    { speaking: true, speechId: "sp-1" },
    { speaking: false, speechId: null },
  ]);
  player.setMuted(true);
  player.play(makeSpeechEvent({ speechId: "sp-2", text: "Статус спринта обновлён" }));
  assert.equal(player.getIsPlaying(), false);
  assert.equal(player.isLikelyOwnEcho("статус спринта обновлен"), true);
});

test("virtual backgrounds: 12 serious + 12 meme packs, audience filtering, sanitization & legacy migration", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const {
    VIRTUAL_BACKGROUNDS,
    getVirtualBackgroundsByPack,
    getVirtualBackgroundsForAudience,
    isMemeVirtualBackground,
    sanitizeBackgroundEffectForAudience,
    loadSavedMediaConfig,
  } = await import("../src/lib/mediaStudio.ts");
  assert.equal(getVirtualBackgroundsByPack("serious").length, 12);
  assert.equal(getVirtualBackgroundsByPack("meme").length, 12);
  assert.equal(VIRTUAL_BACKGROUNDS.length, 24);

  const externalList = getVirtualBackgroundsForAudience(false);
  assert.equal(externalList.length, 12);
  assert.ok(externalList.every((item) => item.pack === "serious" && item.audience === "all"));
  assert.equal(getVirtualBackgroundsForAudience(true).length, 24);

  const publicDir = path.resolve(import.meta.dirname, "../public");
  for (const bg of VIRTUAL_BACKGROUNDS) {
    const filePath = path.join(publicDir, bg.url.replace(/^\/+/, ""));
    assert.ok(fs.existsSync(filePath), `Missing virtual background asset: ${filePath}`);
    assert.ok(fs.statSync(filePath).size > 10_000, `Asset looks unexpectedly small: ${filePath}`);
  }

  const memeEffect = {
    mode: "image" as const,
    blurRadius: 10,
    imageUrl: "/backgrounds/meme-this-is-fine.webp",
    presetId: "meme-this-is-fine",
  };
  assert.equal(isMemeVirtualBackground(memeEffect.presetId), true);
  assert.equal(isMemeVirtualBackground(memeEffect.imageUrl), true);
  const sanitizedExt = sanitizeBackgroundEffectForAudience(memeEffect, false);
  assert.equal(sanitizedExt.mode, "none");
  assert.equal(sanitizedExt.imageUrl, null);
  assert.equal(sanitizedExt.presetId, null);
  const sanitizedInt = sanitizeBackgroundEffectForAudience(memeEffect, true);
  assert.equal(sanitizedInt.mode, "image");
  assert.equal(sanitizedInt.presetId, "meme-this-is-fine");
  const seriousEffect = {
    mode: "image" as const,
    blurRadius: 10,
    imageUrl: "/backgrounds/serious-modern-office.webp",
    presetId: "serious-modern-office",
  };
  assert.deepEqual(sanitizeBackgroundEffectForAudience(seriousEffect, false), seriousEffect);

  const prevWindow = (globalThis as Record<string, unknown>).window;
  try {
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: () =>
          JSON.stringify({
            backgroundEffect: {
              mode: "image",
              blurRadius: 10,
              imageUrl: "/backgrounds/studio-indigo.png",
              presetId: "studio-indigo",
            },
          }),
        setItem: () => {},
      },
    };
    const migrated = loadSavedMediaConfig();
    assert.equal(migrated.backgroundEffect.mode, "image");
    assert.equal(migrated.backgroundEffect.presetId, "serious-branded-studio");
    assert.equal(migrated.backgroundEffect.imageUrl, "/backgrounds/serious-branded-studio.webp");
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test("phase3 perf guards: socketResilience isolation, debounced persistence, live store & bounded sets", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const srcDir = path.resolve(import.meta.dirname, "../src/lib");
  const sockSrc = fs.readFileSync(path.join(srcDir, "socketResilience.ts"), "utf8");
  assert.doesNotMatch(sockSrc, /livekit-client|videoStreaming|noiseSuppression/);
  const prefsSrc = fs.readFileSync(path.join(srcDir, "mediaPrefs.ts"), "utf8");
  assert.doesNotMatch(prefsSrc, /livekit-client|@sapphi-red|track-processors|mediapipe/);

  const { addBoundedSetEntry } = await import("../src/lib/uiHelpers.js");
  const bounded = new Set<string>();
  for (let i = 0; i < 10; i++) addBoundedSetEntry(bounded, `id-${i}`, 5);
  assert.equal(bounded.size, 5);
  assert.deepEqual([...bounded], ["id-5", "id-6", "id-7", "id-8", "id-9"]);
  assert.equal(addBoundedSetEntry(bounded, "id-9", 5), false);

  const { upsertPresence, getPresenceSnapshot, upsertConversationTyping, clearWorkspaceLiveStore } =
    await import("../src/lib/workspaceLiveStore.js");
  upsertPresence({ userId: "u1", status: "online", lastSeenAt: "2026-01-01T00:00:00Z" });
  assert.equal(getPresenceSnapshot("u1")?.status, "online");
  upsertConversationTyping("c1", "u1", "Alice", true, 5000);
  clearWorkspaceLiveStore();
  assert.equal(getPresenceSnapshot("u1"), undefined);

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const store = new Map<string, string>();
  let writes = 0;
  let events = 0;
  try {
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        get length() {
          return store.size;
        },
        key: (i: number) => [...store.keys()][i] ?? null,
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          writes++;
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      dispatchEvent: () => {
        events++;
        return true;
      },
    };
    const { saveChatDraft, loadChatDraft, flushChatDraft } = await import(
      "../src/lib/chatDrafts.js"
    );
    saveChatDraft("conv-1", { text: "hel" });
    saveChatDraft("conv-1", { text: "hello" });
    assert.equal(writes, 0);
    assert.equal(events, 0);
    assert.equal(loadChatDraft("conv-1").text, "hello");
    flushChatDraft("conv-1");
    assert.equal(writes, 1);
    assert.equal(events, 1);

    const { saveMediaConfig, loadSavedMediaConfig, flushMediaConfig, DEFAULT_MEDIA_CONFIG } =
      await import("../src/lib/mediaPrefs.js");
    const writesBefore = writes;
    saveMediaConfig({ ...DEFAULT_MEDIA_CONFIG, micVolumePercent: 125 });
    assert.equal(writes, writesBefore);
    assert.equal(loadSavedMediaConfig().micVolumePercent, 125);
    flushMediaConfig();
    assert.equal(writes, writesBefore + 1);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});
