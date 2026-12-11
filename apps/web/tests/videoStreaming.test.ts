import assert from "node:assert/strict";
import test from "node:test";
import { Track } from "livekit-client";
import {
  buildCameraCaptureOptions,
  buildCameraPublishOptions,
  buildScreenShareCaptureOptions,
  buildScreenSharePublishOptions,
  buildVideoStreamConfigFromPreset,
  getVideoStreamConfigSignature,
} from "../src/lib/videoStreaming.js";

test("videoStreaming: builds accurate LiveKit capture & publish options for all core presets", () => {
  // Active 720p 60fps low compression
  const activeCfg = buildVideoStreamConfigFromPreset("active");
  const activeScreenCap = buildScreenShareCaptureOptions(activeCfg, true);
  assert.equal(activeScreenCap.audio, true);
  assert.equal(activeScreenCap.contentHint, "motion");
  assert.deepEqual(activeScreenCap.resolution, { width: 1280, height: 720, frameRate: 60 });

  const activeScreenPub = buildScreenSharePublishOptions(activeCfg);
  // Must NOT pin `source` so setScreenShareEnabled preserves ScreenShare (video) + ScreenShareAudio (audio)
  assert.equal(activeScreenPub.source, undefined);
  assert.equal(activeScreenPub.simulcast, false);
  assert.equal(activeScreenPub.degradationPreference, "maintain-resolution");
  assert.equal(activeScreenPub.screenShareEncoding?.maxBitrate, 6_000_000);
  assert.equal(activeScreenPub.screenShareEncoding?.maxFramerate, 60);

  // Clean Text 4K 12fps
  const textCfg = buildVideoStreamConfigFromPreset("clean_text");
  const textScreenCap = buildScreenShareCaptureOptions(textCfg, false);
  assert.equal(textScreenCap.audio, false);
  assert.equal(textScreenCap.contentHint, "text");
  assert.deepEqual(textScreenCap.resolution, { width: 3840, height: 2160, frameRate: 12 });

  const textScreenPub = buildScreenSharePublishOptions(textCfg);
  assert.equal(textScreenPub.degradationPreference, "maintain-resolution");
  assert.equal(textScreenPub.screenShareEncoding?.maxBitrate, 6_000_000);
  assert.equal(textScreenPub.screenShareEncoding?.maxFramerate, 12);

  // Universal 1080p 30fps Camera
  const univCfg = buildVideoStreamConfigFromPreset("universal");
  const camCap = buildCameraCaptureOptions(univCfg, "cam-1");
  assert.equal(camCap.deviceId, "cam-1");
  assert.deepEqual(camCap.resolution, { width: 1920, height: 1080, frameRate: 30 });

  const camPub = buildCameraPublishOptions(univCfg);
  assert.equal(camPub.source, Track.Source.Camera);
  assert.equal(camPub.simulcast, true);
  assert.equal(camPub.videoEncoding?.maxBitrate, 2_800_000);
  assert.equal(camPub.videoEncoding?.maxFramerate, 30);

  // Config signature differentiates presets and codecs
  assert.notEqual(
    getVideoStreamConfigSignature(activeCfg),
    getVideoStreamConfigSignature(textCfg),
  );
  assert.notEqual(
    getVideoStreamConfigSignature(activeCfg),
    getVideoStreamConfigSignature({ ...activeCfg, codec: "h264" }),
  );
});

test("videoStreaming: buildScreenSharePublishOptions never overrides ScreenShareAudio source", () => {
  // livekit-client's LocalParticipant.setScreenShareEnabled passes the same publishOptions
  // to publishTrack() for both the video track (ScreenShare) and audio track (ScreenShareAudio),
  // and publishOptionsFor() overwrites `track.source = opts.source` whenever `opts.source` is truthy.
  const presets = ["universal", "active", "clean_text", "cinematic", "economy"] as const;
  for (const presetId of presets) {
    const cfg = buildVideoStreamConfigFromPreset(presetId);
    const pubOpts = buildScreenSharePublishOptions(cfg);
    assert.equal(
      pubOpts.source,
      undefined,
      `preset ${presetId} must not set publishOptions.source`,
    );

    const videoTrack = { source: Track.Source.ScreenShare };
    const audioTrack = { source: Track.Source.ScreenShareAudio };
    if (pubOpts.source) {
      videoTrack.source = pubOpts.source;
      audioTrack.source = pubOpts.source;
    }
    assert.equal(videoTrack.source, Track.Source.ScreenShare);
    assert.equal(audioTrack.source, Track.Source.ScreenShareAudio);
  }
});
