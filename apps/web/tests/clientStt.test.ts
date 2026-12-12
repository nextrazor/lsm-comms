import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { type Room, RoomEvent, Track, TrackEvent } from "livekit-client";
import {
  computeVadDynamicThreshold,
  downsamplePcm,
  resolveActiveMicTrack,
  resumeAudioContextWithRecovery,
  STT_MIN_RMS_THRESHOLD,
  STT_NOISE_FLOOR_MAX,
  STT_NOISE_FLOOR_MULTIPLIER,
  subscribeLocalMicSync,
  updateNoiseFloorAfterLongChunk,
} from "../src/lib/sttAudioUtils.js";

function makeFakeMediaTrack(initialState: MediaStreamTrackState = "live") {
  const emitter = new EventEmitter();
  let state: MediaStreamTrackState = initialState;
  return {
    get readyState() {
      return state;
    },
    addEventListener(event: string, cb: () => void) {
      emitter.on(event, cb);
    },
    removeEventListener(event: string, cb: () => void) {
      emitter.off(event, cb);
    },
    emitEnded() {
      state = "ended";
      emitter.emit("ended");
    },
  } as unknown as MediaStreamTrack & { emitEnded: () => void };
}

function makeFakeRoom(opts: {
  rawTrack: MediaStreamTrack | null;
  processorTrack?: MediaStreamTrack | null;
  isMuted?: boolean;
  isMicrophoneEnabled?: boolean;
}) {
  const roomEmitter = new EventEmitter();
  const trackEmitter = new EventEmitter();
  let state = { ...opts };

  const lkTrack = {
    get mediaStreamTrack() {
      return state.rawTrack;
    },
    getProcessor() {
      return state.processorTrack ? { processedTrack: state.processorTrack } : undefined;
    },
    on(ev: string, cb: () => void) {
      trackEmitter.on(ev, cb);
      return lkTrack;
    },
    off(ev: string, cb: () => void) {
      trackEmitter.off(ev, cb);
      return lkTrack;
    },
  };

  const room = {
    localParticipant: {
      get isMicrophoneEnabled() {
        return state.isMicrophoneEnabled ?? true;
      },
      getTrackPublication(source: Track.Source) {
        if (source !== Track.Source.Microphone || !state.rawTrack) return undefined;
        return {
          isMuted: state.isMuted ?? false,
          track: lkTrack,
        };
      },
    },
    on(ev: string, cb: () => void) {
      roomEmitter.on(ev, cb);
      return room;
    },
    off(ev: string, cb: () => void) {
      roomEmitter.off(ev, cb);
      return room;
    },
  };

  return {
    room: room as unknown as Room,
    roomEmitter,
    trackEmitter,
    setState(patch: Partial<typeof state>) {
      state = { ...state, ...patch };
    },
  };
}

test("resolveActiveMicTrack prefers live processed track and falls back cleanly", () => {
  const raw = makeFakeMediaTrack("live");
  const proc = makeFakeMediaTrack("live");
  const externalProcessed = makeFakeMediaTrack("live");
  const { room, setState } = makeFakeRoom({ rawTrack: raw, processorTrack: proc });

  assert.deepEqual(resolveActiveMicTrack(room, externalProcessed), {
    enabled: true,
    track: externalProcessed,
  });

  externalProcessed.emitEnded();
  assert.deepEqual(resolveActiveMicTrack(room, externalProcessed), {
    enabled: true,
    track: proc,
  });

  proc.emitEnded();
  assert.deepEqual(resolveActiveMicTrack(room, externalProcessed), {
    enabled: true,
    track: raw,
  });

  setState({ isMuted: true });
  assert.deepEqual(resolveActiveMicTrack(room, null), {
    enabled: false,
    track: null,
  });
});

test("subscribeLocalMicSync reacts to ActiveDeviceChanged, TrackEvent.Restarted and ended", () => {
  const track1 = makeFakeMediaTrack("live");
  const track2 = makeFakeMediaTrack("live");
  const { room, roomEmitter, trackEmitter, setState } = makeFakeRoom({ rawTrack: track1 });

  let syncCount = 0;
  const unsub = subscribeLocalMicSync(room, () => {
    syncCount += 1;
  });
  assert.equal(syncCount, 1);

  roomEmitter.emit(RoomEvent.ActiveDeviceChanged);
  assert.equal(syncCount, 2);

  setState({ rawTrack: track2 });
  trackEmitter.emit(TrackEvent.Restarted);
  assert.equal(syncCount, 3);

  track2.emitEnded();
  assert.equal(syncCount, 4);

  unsub();
  roomEmitter.emit(RoomEvent.ActiveDeviceChanged);
  assert.equal(syncCount, 4);
});

test("resumeAudioContextWithRecovery does not hang on suspended resume and recovers on statechange", async () => {
  const emitter = new EventEmitter();
  let ctxState: AudioContextState = "suspended";
  let resumedCallbacks = 0;

  const fakeCtx = {
    get state() {
      return ctxState;
    },
    resume() {
      return new Promise<void>(() => {
        /* never resolves without user gesture */
      });
    },
    addEventListener(ev: string, cb: () => void) {
      emitter.on(ev, cb);
    },
    removeEventListener(ev: string, cb: () => void) {
      emitter.off(ev, cb);
    },
  } as unknown as AudioContext;

  const startedAt = Date.now();
  const cleanup = await resumeAudioContextWithRecovery(fakeCtx, {
    timeoutMs: 30,
    isAlive: () => true,
    onResumed: () => {
      resumedCallbacks += 1;
    },
  });
  assert.ok(Date.now() - startedAt < 500);

  ctxState = "running";
  emitter.emit("statechange");
  assert.equal(resumedCallbacks, 1);

  cleanup();
  emitter.emit("statechange");
  assert.equal(resumedCallbacks, 1);
});

test("VAD threshold supports quiet microphones and caps noise floor growth", () => {
  assert.equal(computeVadDynamicThreshold(0.002), STT_MIN_RMS_THRESHOLD);
  assert.ok(computeVadDynamicThreshold(0.002) < 0.011);

  const maxThreshold = computeVadDynamicThreshold(0.5);
  assert.equal(maxThreshold, STT_NOISE_FLOOR_MAX * STT_NOISE_FLOOR_MULTIPLIER);

  const raised = updateNoiseFloorAfterLongChunk(0.004, 0.08, 0.015);
  assert.equal(raised, STT_NOISE_FLOOR_MAX);

  const unchanged = updateNoiseFloorAfterLongChunk(0.004, 0.005, 0.015);
  assert.equal(unchanged, 0.004);
});

test("downsamplePcm downsamples 48kHz to 16kHz and copies matching rate", () => {
  const pcm48 = new Float32Array(480);
  pcm48.fill(0.25);
  const down = downsamplePcm(pcm48, 48_000, 16_000);
  assert.equal(down.length, 160);
  assert.ok(Math.abs(down[0]! - 0.25) < 1e-6);

  const pcm16 = new Float32Array([0.1, -0.2, 0.3]);
  const copy = downsamplePcm(pcm16, 16_000, 16_000);
  assert.notEqual(copy, pcm16);
  assert.deepEqual(Array.from(copy), Array.from(pcm16));
});
