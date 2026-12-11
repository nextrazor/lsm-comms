import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { AgentSpeechEventDTO } from "@lsm/shared";
import { DisconnectReason } from "livekit-client";
import { AgentAudioPlayer } from "../src/lib/agentAudioPlayer.js";
import { computeVideoGridLayout, DEFAULT_TILE_ASPECT_RATIO } from "../src/lib/videoGridLayout.js";

// callResilience imports noiseSuppression -> @sapphi-red/web-noise-suppressor, which extends
// AudioWorkletNode at module evaluation time. Install a clean Node stub before dynamic import.
const originalAudioWorkletNode = (globalThis as Record<string, unknown>).AudioWorkletNode;
let callResilience!: typeof import("../src/lib/callResilience.js");

before(async () => {
  if (typeof (globalThis as Record<string, unknown>).AudioWorkletNode === "undefined") {
    (globalThis as Record<string, unknown>).AudioWorkletNode = class MockAudioWorkletNode {};
  }
  callResilience = await import("../src/lib/callResilience.js");
});

after(() => {
  if (originalAudioWorkletNode === undefined) {
    delete (globalThis as Record<string, unknown>).AudioWorkletNode;
  } else {
    (globalThis as Record<string, unknown>).AudioWorkletNode = originalAudioWorkletNode;
  }
});

test("videoGridLayout: optimal grid dimensions & container fit invariants", () => {
  assert.equal(DEFAULT_TILE_ASPECT_RATIO, 16 / 9);
  assert.equal(computeVideoGridLayout(1280, 720, 0), null);
  assert.equal(computeVideoGridLayout(0, 720, 4), null);
  assert.equal(computeVideoGridLayout(1280, -10, 4), null);

  // Desktop 16:9 container
  const one = computeVideoGridLayout(1280, 720, 1);
  assert.deepEqual(one, { cols: 1, rows: 1, tileWidth: 1280, tileHeight: 720 });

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

  // Portrait mobile container stacks vertically for 2 participants
  const twoMobile = computeVideoGridLayout(390, 844, 2);
  assert.ok(twoMobile);
  assert.equal(twoMobile.cols, 1);
  assert.equal(twoMobile.rows, 2);

  // Check overflow & capacity invariants across 1..16 participants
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
    saveActiveCallRecovery,
    loadActiveCallRecovery,
    clearActiveCallRecovery,
  } = callResilience;

  // Permanent disconnect reasons when user did NOT click leave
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

  // Recoverable disconnect reasons (network drop, ICE/signal failure, accidental browser pagehide)
  for (const reason of [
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
    assert.deepEqual(classifyDisconnectReason(reason, false), {
      fatal: false,
      duplicateIdentity: false,
      message: null,
    });
  }

  // Intentional leave is always fatal with no error banner
  assert.deepEqual(classifyDisconnectReason(DisconnectReason.SIGNAL_CLOSE, true), {
    fatal: true,
    duplicateIdentity: false,
    message: null,
  });

  // Mobile reconnect policy returns bounded delays for first 12 retries, then null
  const policy = new MobileResilientReconnectPolicy();
  for (let i = 0; i < 12; i++) {
    const delay = policy.nextRetryDelayInMs({ retryCount: i, elapsedMs: i * 1000 });
    assert.equal(typeof delay, "number");
    assert.ok((delay ?? 0) > 0);
  }
  assert.equal(policy.nextRetryDelayInMs({ retryCount: 12, elapsedMs: 40_000 }), null);

  // Outer reconnect delay clamps at max tier
  const d0 = getOuterReconnectDelayMs(0);
  const d99 = getOuterReconnectDelayMs(99);
  assert.ok(d0 >= 800 && d0 <= 1200);
  assert.ok(d99 >= 12000 && d99 <= 18000);

  // Critical mobile WebRTC invariant: disconnectOnPageLeave must be false
  const roomOpts = createMobileRoomOptions();
  assert.equal(roomOpts.disconnectOnPageLeave, false);

  // sessionStorage recovery roundtrip & TTL expiry with mocked window.sessionStorage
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

    // Expired record (> 2h) returns null and cleans up storage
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
  const player = new AgentAudioPlayer((speaking, speechId) => {
    events.push({ speaking, speechId });
  });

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

  // LiveKit playback notifies speaking state & enables echo detection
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

  // Muted player still records lastSpokenText for LiveKit echo guard but does not trigger speaking state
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

  const serious = getVirtualBackgroundsByPack("serious");
  const meme = getVirtualBackgroundsByPack("meme");
  assert.equal(serious.length, 12);
  assert.equal(meme.length, 12);
  assert.equal(VIRTUAL_BACKGROUNDS.length, 24);

  // External audience only sees serious backgrounds (zero meme backgrounds)
  const externalList = getVirtualBackgroundsForAudience(false);
  assert.equal(externalList.length, 12);
  assert.ok(externalList.every((item) => item.pack === "serious" && item.audience === "all"));

  // Internal audience sees both packs (24 total)
  const internalList = getVirtualBackgroundsForAudience(true);
  assert.equal(internalList.length, 24);

  // Every preset asset exists on disk in apps/web/public/backgrounds/
  const publicDir = path.resolve(import.meta.dirname, "../public");
  for (const bg of VIRTUAL_BACKGROUNDS) {
    const filePath = path.join(publicDir, bg.url.replace(/^\/+/, ""));
    assert.ok(fs.existsSync(filePath), `Missing virtual background asset: ${filePath}`);
    assert.ok(fs.statSync(filePath).size > 10_000, `Asset looks unexpectedly small: ${filePath}`);
  }

  // Audience sanitizer strips meme backgrounds for external users, keeps serious & custom
  const memeEffect = {
    mode: "image" as const,
    blurRadius: 10,
    imageUrl: "/backgrounds/meme-this-is-fine.jpg",
    presetId: "meme-this-is-fine",
  };
  assert.equal(isMemeVirtualBackground(memeEffect.presetId), true);
  assert.equal(isMemeVirtualBackground(memeEffect.imageUrl), true);

  const sanitizedForExternal = sanitizeBackgroundEffectForAudience(memeEffect, false);
  assert.equal(sanitizedForExternal.mode, "none");
  assert.equal(sanitizedForExternal.imageUrl, null);
  assert.equal(sanitizedForExternal.presetId, null);

  const sanitizedForInternal = sanitizeBackgroundEffectForAudience(memeEffect, true);
  assert.equal(sanitizedForInternal.mode, "image");
  assert.equal(sanitizedForInternal.presetId, "meme-this-is-fine");

  const seriousEffect = {
    mode: "image" as const,
    blurRadius: 10,
    imageUrl: "/backgrounds/serious-modern-office.jpg",
    presetId: "serious-modern-office",
  };
  assert.deepEqual(sanitizeBackgroundEffectForAudience(seriousEffect, false), seriousEffect);

  // Legacy preset IDs in localStorage migrate gracefully to new serious presets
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
    assert.equal(migrated.backgroundEffect.imageUrl, "/backgrounds/serious-branded-studio.jpg");
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});
