import assert from "node:assert/strict";
import test from "node:test";
import { Track, type Room } from "livekit-client";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  applyGainToRemoteAudioTrack,
  clampAudioVolumePercent,
  clampScreenAudioVolumePercent,
  computeEffectiveRemoteGain,
  RemoteParticipantVolumeManager,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
  type RemoteAudioTrackLike,
} from "../src/lib/participantAudioVolume.js";

test("participantAudioVolume: clamps volume strictly within 10..150%", () => {
  assert.equal(AUDIO_VOLUME_MIN_PERCENT, 10);
  assert.equal(AUDIO_VOLUME_MAX_PERCENT, 150);
  assert.equal(AUDIO_VOLUME_DEFAULT_PERCENT, 100);

  assert.equal(clampAudioVolumePercent(0), 10);
  assert.equal(clampAudioVolumePercent(-50), 10);
  assert.equal(clampAudioVolumePercent(10), 10);
  assert.equal(clampAudioVolumePercent(74.6), 75);
  assert.equal(clampAudioVolumePercent(150), 150);
  assert.equal(clampAudioVolumePercent(250), 150);
  assert.equal(clampAudioVolumePercent(Number.NaN), 100);
  assert.equal(clampAudioVolumePercent(undefined), 100);
});

test("participantAudioVolume: computes effective gain for local & mobile remote senders", () => {
  assert.equal(computeEffectiveRemoteGain({ localVolumePercent: 100 }), 1);
  assert.equal(computeEffectiveRemoteGain({ localVolumePercent: 150 }), 1.5);
  assert.equal(computeEffectiveRemoteGain({ localVolumePercent: 10 }), 0.1);
  assert.equal(computeEffectiveRemoteGain({ localVolumePercent: 120, muted: true }), 0);

  // When sender applied gain locally (Web/Desktop), do not double-apply on receiver
  assert.equal(
    computeEffectiveRemoteGain({
      localVolumePercent: 120,
      remoteMicInfo: { volumePercent: 150, appliedLocally: true },
    }),
    1.2,
  );

  // When sender is on Mobile (appliedLocally: false), receiver multiplies by sender's mic volume
  assert.equal(
    computeEffectiveRemoteGain({
      localVolumePercent: 100,
      remoteMicInfo: { volumePercent: 140, appliedLocally: false },
    }),
    1.4,
  );
  assert.equal(
    computeEffectiveRemoteGain({
      localVolumePercent: 150,
      remoteMicInfo: { volumePercent: 150, appliedLocally: false },
    }),
    2.25,
  );
});

test("participantAudioVolume: switches to WebAudio AudioContext >100% and detaches safely <=100%", () => {
  const calls: string[] = [];
  const fakeCtx = { state: "running", resume: async () => {} } as unknown as AudioContext;
  let currentVolume = 1;
  let currentCtx: AudioContext | undefined;

  const track: RemoteAudioTrackLike = {
    setVolume(v: number) {
      // Simulate HTMLAudioElement IndexSizeError if setAudioContext(undefined) happens while > 1
      if (!currentCtx && v > 1) {
        throw new Error(`IndexSizeError: volume ${v} > 1 without AudioContext`);
      }
      currentVolume = v;
      calls.push(`setVolume(${v})`);
    },
    setAudioContext(ctx: AudioContext | undefined) {
      if (!ctx && currentVolume > 1) {
        throw new Error(`IndexSizeError: detaching AudioContext while elementVolume=${currentVolume}`);
      }
      currentCtx = ctx;
      calls.push(`setAudioContext(${ctx ? "ctx" : "undefined"})`);
    },
  };

  const boostedTracks = new WeakSet<RemoteAudioTrackLike>();
  const opts = {
    getBoostAudioContext: () => fakeCtx,
    boostedTracks,
  };

  // Boost to 145% -> must attach AudioContext before setVolume(1.45)
  const r1 = applyGainToRemoteAudioTrack(track, 1.45, opts);
  assert.equal(r1.usedWebAudioBoost, true);
  assert.equal(r1.appliedGain, 1.45);
  assert.deepEqual(calls, ["setAudioContext(ctx)", "setVolume(1.45)"]);

  // Drop back to 80% -> must call setVolume(0.8) BEFORE setAudioContext(undefined)!
  calls.length = 0;
  const r2 = applyGainToRemoteAudioTrack(track, 0.8, opts);
  assert.equal(r2.usedWebAudioBoost, false);
  assert.equal(r2.appliedGain, 0.8);
  assert.deepEqual(calls, ["setVolume(0.8)", "setAudioContext(undefined)"]);
});

test("participantAudioVolume: regulates ScreenShareAudio (0..150%) independently from Microphone", () => {
  assert.equal(SCREEN_AUDIO_VOLUME_MIN_PERCENT, 0);
  assert.equal(SCREEN_AUDIO_VOLUME_MAX_PERCENT, 150);
  assert.equal(SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT, 100);
  assert.equal(clampScreenAudioVolumePercent(-10), 0);
  assert.equal(clampScreenAudioVolumePercent(0), 0);
  assert.equal(clampScreenAudioVolumePercent(45), 45);
  assert.equal(clampScreenAudioVolumePercent(150), 150);
  assert.equal(clampScreenAudioVolumePercent(300), 150);

  let micVol = -1;
  let screenVol = -1;
  const micTrack = { setVolume(v: number) { micVol = v; } };
  const screenTrack = { setVolume(v: number) { screenVol = v; } };

  const fakeRoom = {
    remoteParticipants: new Map([
      [
        "user:presenter",
        {
          identity: "user:presenter",
          metadata: "",
          audioTrackPublications: new Map([
            ["mic", { source: Track.Source.Microphone, track: micTrack }],
            ["scr", { source: Track.Source.ScreenShareAudio, track: screenTrack }],
          ]),
        },
      ],
    ]),
  } as unknown as Room;

  const manager = new RemoteParticipantVolumeManager();
  manager.syncRoom(fakeRoom, {
    localParticipantVolumes: { "user:presenter": 80 },
    localScreenShareVolumes: { "user:presenter": 25 },
    remoteMicVolumes: {},
    agentVoiceMuted: false,
  });
  assert.equal(micVol, 0.8);
  assert.equal(screenVol, 0.25);

  // Muting stream to 0% must NOT mute presenter's microphone!
  manager.syncRoom(fakeRoom, {
    localParticipantVolumes: { "user:presenter": 90 },
    localScreenShareVolumes: { "user:presenter": 0 },
    remoteMicVolumes: {},
    agentVoiceMuted: false,
  });
  assert.equal(micVol, 0.9);
  assert.equal(screenVol, 0);
  manager.dispose();
});
