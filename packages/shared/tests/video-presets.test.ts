import assert from "node:assert/strict";
import test from "node:test";
import {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  EXTRA_VIDEO_STREAM_PRESETS,
  estimateVideoBitrateBps,
  formatVideoBitrateMbps,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  sanitizeVideoStreamConfig,
  VIDEO_STREAM_PRESETS,
} from "../src/video-presets.js";

test("video-presets: core 3 presets match target resolutions, FPS, compression and codecs", () => {
  assert.equal(PRIMARY_VIDEO_STREAM_PRESETS.length, 3);
  assert.deepEqual(
    PRIMARY_VIDEO_STREAM_PRESETS.map((p) => p.id),
    ["active", "universal", "clean_text"],
  );
  assert.equal(EXTRA_VIDEO_STREAM_PRESETS.length, 4);
  assert.equal(VIDEO_STREAM_PRESETS.length, 7);

  const active = resolveVideoStreamProfile(buildVideoStreamConfigFromPreset("active"), "screen");
  assert.equal(active.width, 1280);
  assert.equal(active.height, 720);
  assert.equal(active.frameRate, 60);
  assert.equal(active.compression, "low");
  assert.equal(active.maxBitrateBps, 6_000_000);
  assert.equal(active.contentHint, "motion");
  assert.equal(active.degradationPreference, "maintain-resolution");
  assert.equal(active.codec, "vp8");
  assert.equal(active.useSimulcast, false);

  const univScreen = resolveVideoStreamProfile(
    buildVideoStreamConfigFromPreset("universal"),
    "screen",
  );
  assert.equal(univScreen.width, 1920);
  assert.equal(univScreen.height, 1080);
  assert.equal(univScreen.frameRate, 30);
  assert.equal(univScreen.compression, "balanced");
  assert.equal(univScreen.maxBitrateBps, 3_500_000);
  assert.equal(univScreen.contentHint, "detail");
  assert.equal(univScreen.degradationPreference, "maintain-resolution");
  assert.equal(univScreen.useSimulcast, false);

  const univCam = resolveVideoStreamProfile(
    buildVideoStreamConfigFromPreset("universal"),
    "camera",
  );
  assert.equal(univCam.maxBitrateBps, 2_800_000);
  assert.equal(univCam.useSimulcast, true);
  assert.equal(univCam.degradationPreference, "balanced");

  const text = resolveVideoStreamProfile(buildVideoStreamConfigFromPreset("clean_text"), "screen");
  assert.equal(text.width, 3840);
  assert.equal(text.height, 2160);
  assert.equal(text.frameRate, 12);
  assert.equal(text.compression, "low");
  assert.equal(text.maxBitrateBps, 6_000_000);
  assert.equal(text.contentHint, "text");
  assert.equal(text.degradationPreference, "maintain-resolution");
  assert.equal(text.codec, "vp9");
  assert.equal(text.backupCodec, "vp8");
  assert.equal(text.scalabilityMode, "L1T3");
});

test("video-presets: extra presets, custom profile resolution, sanitizer & matcher", () => {
  const fhd60 = resolveVideoStreamProfile(buildVideoStreamConfigFromPreset("cinema_fhd"), "screen");
  assert.equal(fhd60.width, 1920);
  assert.equal(fhd60.height, 1080);
  assert.equal(fhd60.frameRate, 60);
  assert.equal(fhd60.maxBitrateBps, 8_000_000);

  const retina = resolveVideoStreamProfile(
    buildVideoStreamConfigFromPreset("retina_qhd"),
    "screen",
  );
  assert.equal(retina.width, 2560);
  assert.equal(retina.height, 1440);
  assert.equal(retina.frameRate, 30);
  assert.equal(retina.codec, "vp9");

  const saver = resolveVideoStreamProfile(buildVideoStreamConfigFromPreset("data_saver"), "screen");
  assert.equal(saver.width, 960);
  assert.equal(saver.height, 540);
  assert.equal(saver.frameRate, 15);
  assert.equal(saver.maxBitrateBps, 750_000);

  assert.equal(matchVideoStreamPresetId("720p", 60, "low"), "active");
  assert.equal(matchVideoStreamPresetId("1080p", 30, "balanced"), "universal");
  assert.equal(matchVideoStreamPresetId("2160p", 12, "low"), "clean_text");
  assert.equal(matchVideoStreamPresetId("1440p", 24, "balanced"), "custom");

  const resolved4k30 = resolveVideoStreamProfile(
    sanitizeVideoStreamConfig({
      presetId: "custom",
      resolution: "2160p",
      frameRate: 30,
      compression: "low",
      codec: "auto",
    }),
    "screen",
  );
  assert.equal(resolved4k30.width, 3840);
  assert.equal(resolved4k30.height, 2160);
  assert.equal(resolved4k30.frameRate, 30);
  assert.equal(resolved4k30.codec, "vp9");
  assert.ok(resolved4k30.maxBitrateBps >= 8_000_000 && resolved4k30.maxBitrateBps <= 12_000_000);

  const sanitizedGarbage = sanitizeVideoStreamConfig(
    {
      presetId: "not_real" as never,
      resolution: "9999p" as never,
      frameRate: 144 as never,
      compression: "ultra" as never,
      codec: "mpeg2" as never,
    },
    DEFAULT_SCREEN_STREAM_CONFIG,
  );
  assert.deepEqual(sanitizedGarbage, DEFAULT_SCREEN_STREAM_CONFIG);
  assert.equal(
    resolveVideoStreamProfile(
      sanitizeVideoStreamConfig({ presetId: "active", codec: "h264" }),
      "screen",
    ).codec,
    "h264",
  );

  assert.deepEqual(inferContentHintForProfile("720p", 60), {
    contentHint: "motion",
    degradationPreference: "balanced",
  });
  assert.deepEqual(inferContentHintForProfile("2160p", 12), {
    contentHint: "text",
    degradationPreference: "maintain-resolution",
  });

  assert.equal(formatVideoBitrateMbps(6_000_000), "6.0 Мбит/с");
  assert.equal(formatVideoBitrateMbps(750_000), "750 Кбит/с");
  assert.equal(formatVideoBitrateMbps(12_000_000), "12 Мбит/с");
  assert.ok(
    estimateVideoBitrateBps(DEFAULT_CAMERA_STREAM_CONFIG, "camera") <
      estimateVideoBitrateBps(DEFAULT_SCREEN_STREAM_CONFIG, "screen"),
  );
});
