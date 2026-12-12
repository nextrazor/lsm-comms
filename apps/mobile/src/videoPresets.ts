import {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  EXTRA_VIDEO_STREAM_PRESETS,
  getVideoResolutionSpec,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  sanitizeVideoStreamConfig,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  type VideoStreamConfig,
} from "@lsm/shared/client";
import {
  BackupCodecPolicy,
  Track,
  type TrackPublishOptions,
  type VideoCaptureOptions,
  type VideoCodec,
  VideoPresets,
} from "livekit-client";

export type {
  VideoCodecPreference as MobileVideoCodecPreference,
  VideoCompressionLevel as MobileVideoCompressionLevel,
  VideoFrameRateOption as MobileVideoFrameRateOption,
  VideoResolutionId as MobileVideoResolutionId,
  VideoStreamConfig as MobileVideoStreamConfig,
} from "@lsm/shared/client";

export {
  buildVideoStreamConfigFromPreset as buildMobileVideoConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG as DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  EXTRA_VIDEO_STREAM_PRESETS as MOBILE_EXTRA_PRESETS,
  inferContentHintForProfile as inferMobileContentHint,
  matchVideoStreamPresetId as matchMobilePresetId,
  PRIMARY_VIDEO_STREAM_PRESETS as MOBILE_PRIMARY_PRESETS,
  VIDEO_CODEC_OPTIONS as MOBILE_VIDEO_CODECS,
  VIDEO_COMPRESSION_OPTIONS as MOBILE_VIDEO_COMPRESSIONS,
  VIDEO_FRAMERATES as MOBILE_VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS as MOBILE_VIDEO_RESOLUTIONS,
};
export const sanitizeMobileVideoStreamConfig = (raw?: Partial<VideoStreamConfig> | null) =>
  sanitizeVideoStreamConfig(raw, DEFAULT_CAMERA_STREAM_CONFIG);
export const resolveMobileVideoProfile = (config: VideoStreamConfig) => {
  const p = resolveVideoStreamProfile(config, "camera");
  const spec = getVideoResolutionSpec(p.resolutionId);
  return {
    ...p,
    resLabel: `${spec.width}×${spec.height}`,
    isSvcCodec: p.codec === "vp9" || p.codec === "av1",
  };
};
export const buildMobileVideoCaptureOptions = (
  config = DEFAULT_CAMERA_STREAM_CONFIG,
): VideoCaptureOptions => {
  const p = resolveMobileVideoProfile(config);
  return {
    resolution: { width: p.width, height: p.height, frameRate: p.frameRate },
    frameRate: p.frameRate,
  };
};
export const buildMobileVideoPublishOptions = (
  config = DEFAULT_CAMERA_STREAM_CONFIG,
): TrackPublishOptions => {
  const p = resolveMobileVideoProfile(config);
  return {
    source: Track.Source.Camera,
    videoCodec: p.codec as VideoCodec,
    backupCodec: p.isSvcCodec ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast: p.useSimulcast,
    ...(p.isSvcCodec && !p.useSimulcast ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: p.degradationPreference,
    videoEncoding: { maxBitrate: p.maxBitrateBps, maxFramerate: p.frameRate, priority: "high" },
    videoSimulcastLayers: p.useSimulcast
      ? p.height >= 1080
        ? [VideoPresets.h180, VideoPresets.h540]
        : [VideoPresets.h180, VideoPresets.h360]
      : [],
  };
};
