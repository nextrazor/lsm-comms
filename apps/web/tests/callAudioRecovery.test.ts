import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { LocalTrackPublication, Room } from "livekit-client";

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
  if (origAudioWorkletNode === undefined) {
    delete (globalThis as Record<string, unknown>).AudioWorkletNode;
  } else {
    (globalThis as Record<string, unknown>).AudioWorkletNode = origAudioWorkletNode;
  }
});

function makeFakeRoom(onSetMic: (deviceId: string | undefined) => Promise<void>) {
  let healthyPub: LocalTrackPublication | undefined;
  const room = {
    localParticipant: {
      getTrackPublication: () => healthyPub,
      setMicrophoneEnabled: async (
        enabled: boolean,
        opts?: { deviceId?: string },
      ): Promise<void> => {
        if (!enabled) {
          healthyPub = undefined;
          return;
        }
        await onSetMic(opts?.deviceId);
        healthyPub = {
          isMuted: false,
          track: {
            isStopped: false,
            mediaStreamTrack: { readyState: "live", enabled: true },
            stop: () => {},
          },
        } as unknown as LocalTrackPublication;
      },
      unpublishTrack: async () => {
        healthyPub = undefined;
      },
      publishTrack: async () => {},
    },
  } as unknown as Room;
  return room;
}

test("enableMicrophoneResilient retries preferred headset on NotReadableError before falling back", async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, Math.min(ms, 15)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };

  try {
    const attempts: Array<string | undefined> = [];
    const room = makeFakeRoom(async (deviceId) => {
      attempts.push(deviceId);
      if (attempts.length === 1) {
        const busy = new Error("Microphone busy during cellular call");
        busy.name = "NotReadableError";
        throw busy;
      }
    });

    const res = await livekitResilience.enableMicrophoneResilient(room, {
      deviceId: "bt-headset-1",
    });

    assert.deepEqual(attempts, ["bt-headset-1", "bt-headset-1"]);
    assert.equal(res.clearedStaleDeviceId, false);
    assert.equal(res.usedFallbackDevice, false);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test("enableMicrophoneResilient falls back to default audio WITHOUT wiping preferred headset selection", async () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, Math.min(ms, 15)),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };

  try {
    const attempts: Array<string | undefined> = [];
    const room = makeFakeRoom(async (deviceId) => {
      attempts.push(deviceId);
      if (deviceId === "bt-headset-disconnected") {
        const notFound = new Error("Headset temporarily unavailable");
        notFound.name = "NotFoundError";
        throw notFound;
      }
    });

    const res = await livekitResilience.enableMicrophoneResilient(room, {
      deviceId: "bt-headset-disconnected",
    });

    assert.deepEqual(attempts, ["bt-headset-disconnected", undefined]);
    assert.equal(res.usedFallbackDevice, true);
    assert.equal(res.clearedStaleDeviceId, false);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test("mediaPrefs persists device labels and merges latest device selection during call recovery", () => {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    },
    sessionStorage: {
      getItem: (k: string) => sessionMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        sessionMap.set(k, v);
      },
      removeItem: (k: string) => {
        sessionMap.delete(k);
      },
    },
  };

  try {
    const initialCfg = {
      ...mediaPrefs.DEFAULT_MEDIA_CONFIG,
      audioEnabled: true,
      videoEnabled: false,
      audioInputDeviceId: "",
      audioOutputDeviceId: "",
    };
    mediaPrefs.saveActiveCallRecovery({
      kind: "meeting",
      meetingId: "mtg-bt-1",
      mediaConfig: initialCfg,
    });

    const updatedInCall = {
      ...initialCfg,
      audioInputDeviceId: "bt-in-1",
      audioInputDeviceLabel: "AirPods Pro",
      audioOutputDeviceId: "bt-out-1",
      audioOutputDeviceLabel: "AirPods Pro",
    };
    mediaPrefs.saveMediaConfig(updatedInCall);
    mediaPrefs.flushMediaConfig();
    mediaPrefs.updateActiveCallRecoveryMediaConfig(updatedInCall);

    const recovered = mediaPrefs.loadActiveCallRecovery();
    assert.ok(recovered);
    assert.equal(recovered.mediaConfig.audioInputDeviceId, "bt-in-1");
    assert.equal(recovered.mediaConfig.audioInputDeviceLabel, "AirPods Pro");

    // Even if session recovery still held old empty device IDs, merging prefers latest saved headset
    const merged = mediaPrefs.mergeRecoveredCallMediaConfig(initialCfg);
    assert.equal(merged.audioInputDeviceId, "bt-in-1");
    assert.equal(merged.audioInputDeviceLabel, "AirPods Pro");
    assert.equal(merged.audioOutputDeviceId, "bt-out-1");
    assert.equal(merged.audioOutputDeviceLabel, "AirPods Pro");
    assert.equal(merged.videoEnabled, false);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});
