import assert from "node:assert/strict";
import test from "node:test";
import { BackupCodecPolicy, Track, VideoPresets } from "livekit-client";
import {
  buildMobileVideoCaptureOptions,
  buildMobileVideoConfigFromPreset,
  buildMobileVideoPublishOptions,
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  inferMobileContentHint,
  MOBILE_EXTRA_PRESETS,
  MOBILE_PRIMARY_PRESETS,
  type MobileVideoStreamConfig,
  matchMobilePresetId,
  resolveMobileVideoProfile,
  sanitizeMobileVideoStreamConfig,
} from "../src/videoPresets.ts";

test("videoPresets: resolves camera bitrates, resLabel, and SVC codec flags for all built-in presets", () => {
  const allPresets = [...MOBILE_PRIMARY_PRESETS, ...MOBILE_EXTRA_PRESETS];
  assert.equal(MOBILE_PRIMARY_PRESETS.length, 3);
  assert.equal(MOBILE_EXTRA_PRESETS.length, 4);

  const expectedCameraBitrates: Record<string, number> = {
    active: 4_500_000,
    universal: 2_800_000,
    clean_text: 5_000_000,
    cinema_fhd: 6_000_000,
    retina_qhd: 4_500_000,
    slides_4k: 3_000_000,
    data_saver: 650_000,
  };

  for (const preset of allPresets) {
    const cfg = buildMobileVideoConfigFromPreset(preset.id);
    const profile = resolveMobileVideoProfile(cfg);

    assert.equal(profile.presetId, preset.id);
    assert.equal(
      profile.maxBitrateBps,
      expectedCameraBitrates[preset.id],
      `preset ${preset.id} must use camera bitrate budget, not screen bitrate`,
    );
    assert.equal(profile.resLabel, `${profile.width}×${profile.height}`);
    assert.equal(
      profile.isSvcCodec,
      profile.codec === "vp9" || profile.codec === "av1",
      `preset ${preset.id} SVC flag mismatch`,
    );
    assert.equal(
      matchMobilePresetId(cfg.resolution, cfg.frameRate, cfg.compression),
      preset.id,
      `preset ${preset.id} must round-trip through matchMobilePresetId`,
    );
  }
});

test("videoPresets: buildMobileVideoCaptureOptions defaults to universal 1080p@30 and mirrors custom configs", () => {
  const defaultCap = buildMobileVideoCaptureOptions();
  assert.deepEqual(defaultCap, {
    resolution: { width: 1920, height: 1080, frameRate: 30 },
    frameRate: 30,
  });

  const cleanTextCap = buildMobileVideoCaptureOptions(
    buildMobileVideoConfigFromPreset("clean_text"),
  );
  assert.deepEqual(cleanTextCap, {
    resolution: { width: 3840, height: 2160, frameRate: 12 },
    frameRate: 12,
  });

  const dataSaverCap = buildMobileVideoCaptureOptions(
    buildMobileVideoConfigFromPreset("data_saver"),
  );
  assert.deepEqual(dataSaverCap, {
    resolution: { width: 960, height: 540, frameRate: 15 },
    frameRate: 15,
  });
});

test("videoPresets: buildMobileVideoPublishOptions selects simulcast layers by height boundary and disables for non-eligible profiles", () => {
  // 1080p balanced <=30fps non-SVC -> simulcast with h180 + h540
  const pub1080 = buildMobileVideoPublishOptions(DEFAULT_MOBILE_VIDEO_STREAM_CONFIG);
  assert.equal(pub1080.source, Track.Source.Camera);
  assert.equal(pub1080.videoCodec, "vp8");
  assert.equal(pub1080.backupCodec, false);
  assert.equal(pub1080.backupCodecPolicy, BackupCodecPolicy.PREFER_REGRESSION);
  assert.equal(pub1080.simulcast, true);
  assert.equal("scalabilityMode" in pub1080, false);
  assert.deepEqual(pub1080.videoSimulcastLayers, [VideoPresets.h180, VideoPresets.h540]);
  assert.deepEqual(pub1080.videoEncoding, {
    maxBitrate: 2_800_000,
    maxFramerate: 30,
    priority: "high",
  });

  // 720p balanced <=30fps non-SVC -> simulcast with h180 + h360 (below 1080p boundary)
  const custom720: MobileVideoStreamConfig = {
    presetId: "custom",
    resolution: "720p",
    frameRate: 24,
    compression: "balanced",
    codec: "h264",
    contentHint: "detail",
    degradationPreference: "balanced",
  };
  const pub720 = buildMobileVideoPublishOptions(custom720);
  assert.equal(pub720.videoCodec, "h264");
  assert.equal(pub720.backupCodec, false);
  assert.equal(pub720.simulcast, true);
  assert.equal("scalabilityMode" in pub720, false);
  assert.deepEqual(pub720.videoSimulcastLayers, [VideoPresets.h180, VideoPresets.h360]);

  // 60fps (active) and 540p high compression (data_saver) -> simulcast disabled, empty layers
  const pubActive = buildMobileVideoPublishOptions(buildMobileVideoConfigFromPreset("active"));
  assert.equal(pubActive.simulcast, false);
  assert.deepEqual(pubActive.videoSimulcastLayers, []);
  assert.equal(pubActive.backupCodec, false);
  assert.equal("scalabilityMode" in pubActive, false);

  const pubSaver = buildMobileVideoPublishOptions(buildMobileVideoConfigFromPreset("data_saver"));
  assert.equal(pubSaver.simulcast, false);
  assert.deepEqual(pubSaver.videoSimulcastLayers, []);
  assert.equal(pubSaver.videoEncoding?.maxBitrate, 650_000);
});

test("videoPresets: SVC codecs (vp9/av1) enable L1T3 scalability, vp8 backup codec, and disable simulcast", () => {
  // clean_text auto-selects vp9
  const pubCleanText = buildMobileVideoPublishOptions(
    buildMobileVideoConfigFromPreset("clean_text"),
  );
  assert.equal(pubCleanText.videoCodec, "vp9");
  assert.deepEqual(pubCleanText.backupCodec, { codec: "vp8" });
  assert.equal(pubCleanText.simulcast, false);
  assert.equal(pubCleanText.scalabilityMode, "L1T3");
  assert.deepEqual(pubCleanText.videoSimulcastLayers, []);
  assert.equal(pubCleanText.degradationPreference, "maintain-resolution");

  // Explicit av1 override on universal switches off simulcast in favor of SVC + vp8 fallback
  const pubAv1 = buildMobileVideoPublishOptions(
    buildMobileVideoConfigFromPreset("universal", "av1"),
  );
  assert.equal(pubAv1.videoCodec, "av1");
  assert.deepEqual(pubAv1.backupCodec, { codec: "vp8" });
  assert.equal(pubAv1.simulcast, false);
  assert.equal(pubAv1.scalabilityMode, "L1T3");
  assert.deepEqual(pubAv1.videoSimulcastLayers, []);

  // Explicit vp8 override on clean_text disables SVC & backupCodec cleanly
  const pubCleanVp8 = buildMobileVideoPublishOptions(
    buildMobileVideoConfigFromPreset("clean_text", "vp8"),
  );
  assert.equal(pubCleanVp8.videoCodec, "vp8");
  assert.equal(pubCleanVp8.backupCodec, false);
  assert.equal(pubCleanVp8.simulcast, false);
  assert.equal("scalabilityMode" in pubCleanVp8, false);
});

test("videoPresets: sanitizeMobileVideoStreamConfig handles null/corrupt inputs and infers custom hints", () => {
  assert.deepEqual(sanitizeMobileVideoStreamConfig(null), DEFAULT_MOBILE_VIDEO_STREAM_CONFIG);
  assert.deepEqual(sanitizeMobileVideoStreamConfig(undefined), DEFAULT_MOBILE_VIDEO_STREAM_CONFIG);
  assert.deepEqual(sanitizeMobileVideoStreamConfig({}), DEFAULT_MOBILE_VIDEO_STREAM_CONFIG);

  // Named preset overrides tampered resolution/fps but preserves valid explicit codec
  const sanitizedNamed = sanitizeMobileVideoStreamConfig({
    presetId: "active",
    resolution: "360p",
    frameRate: 5,
    codec: "h264",
  });
  assert.deepEqual(sanitizedNamed, buildMobileVideoConfigFromPreset("active", "h264"));

  // Custom config with invalid sub-fields falls back safely and infers contentHint/degradation
  const sanitizedCustom = sanitizeMobileVideoStreamConfig({
    presetId: "custom",
    resolution: "2160p",
    frameRate: 12,
    compression: "balanced",
    codec: "auto",
  });
  assert.equal(sanitizedCustom.presetId, "custom");
  assert.equal(sanitizedCustom.resolution, "2160p");
  assert.equal(sanitizedCustom.frameRate, 12);
  assert.deepEqual(inferMobileContentHint("2160p", 12), {
    contentHint: "text",
    degradationPreference: "maintain-resolution",
  });
  assert.equal(sanitizedCustom.contentHint, "text");
  assert.equal(sanitizedCustom.degradationPreference, "maintain-resolution");
  assert.equal(matchMobilePresetId("2160p", 12, "balanced"), "custom");

  // Unknown enum strings coerced via unknown cast fall back to camera defaults
  const corrupted = {
    presetId: "custom",
    resolution: "8k",
    frameRate: 144,
    compression: "ultra",
    codec: "theora",
  } as unknown as Partial<MobileVideoStreamConfig>;
  const recovered = sanitizeMobileVideoStreamConfig(corrupted);
  assert.equal(recovered.presetId, "custom");
  assert.equal(recovered.resolution, DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.resolution);
  assert.equal(recovered.frameRate, DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.frameRate);
  assert.equal(recovered.compression, DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.compression);
  assert.equal(recovered.codec, DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.codec);
});
