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
  VIDEO_STREAM_PRESETS,
} from "../src/lib/videoStreaming.js";

test("videoStreaming: builds accurate LiveKit capture & publish options for all core presets", () => {
  const activeCfg = buildVideoStreamConfigFromPreset("active");
  const activeCap = buildScreenShareCaptureOptions(activeCfg, true);
  assert.equal(activeCap.audio, true);
  assert.equal(activeCap.contentHint, "motion");
  assert.deepEqual(activeCap.resolution, { width: 1280, height: 720, frameRate: 60 });
  const activePub = buildScreenSharePublishOptions(activeCfg);
  assert.equal(activePub.source, undefined);
  assert.equal(activePub.simulcast, false);
  assert.equal(activePub.degradationPreference, "maintain-resolution");
  assert.equal(activePub.screenShareEncoding?.maxBitrate, 6_000_000);
  assert.equal(activePub.screenShareEncoding?.maxFramerate, 60);

  const textCfg = buildVideoStreamConfigFromPreset("clean_text");
  const textCap = buildScreenShareCaptureOptions(textCfg, false);
  assert.equal(textCap.audio, false);
  assert.equal(textCap.contentHint, "text");
  assert.deepEqual(textCap.resolution, { width: 3840, height: 2160, frameRate: 12 });
  const textPub = buildScreenSharePublishOptions(textCfg);
  assert.equal(textPub.degradationPreference, "maintain-resolution");
  assert.equal(textPub.screenShareEncoding?.maxBitrate, 6_000_000);
  assert.equal(textPub.screenShareEncoding?.maxFramerate, 12);

  const univCfg = buildVideoStreamConfigFromPreset("universal");
  const camCap = buildCameraCaptureOptions(univCfg, "cam-1");
  assert.equal(camCap.deviceId, "cam-1");
  assert.deepEqual(camCap.resolution, { width: 1920, height: 1080, frameRate: 30 });
  const camPub = buildCameraPublishOptions(univCfg);
  assert.equal(camPub.source, Track.Source.Camera);
  assert.equal(camPub.simulcast, true);
  assert.equal(camPub.videoEncoding?.maxBitrate, 2_800_000);
  assert.equal(camPub.videoEncoding?.maxFramerate, 30);

  assert.notEqual(getVideoStreamConfigSignature(activeCfg), getVideoStreamConfigSignature(textCfg));
  assert.notEqual(
    getVideoStreamConfigSignature(activeCfg),
    getVideoStreamConfigSignature({ ...activeCfg, codec: "h264" }),
  );
});

test("videoStreaming: buildScreenSharePublishOptions never overrides ScreenShareAudio source", () => {
  for (const preset of VIDEO_STREAM_PRESETS) {
    const presetId = preset.id;
    const pubOpts = buildScreenSharePublishOptions(buildVideoStreamConfigFromPreset(presetId));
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
