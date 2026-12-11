import {
  BackupCodecPolicy,
  Track,
  VideoPresets,
  type TrackPublishOptions,
  type VideoCaptureOptions,
  type VideoCodec,
} from "livekit-client";

export type MobileVideoStreamPresetId =
  | "active"
  | "universal"
  | "clean_text"
  | "cinema_fhd"
  | "retina_qhd"
  | "slides_4k"
  | "data_saver"
  | "custom";

export type MobileVideoResolutionId = "360p" | "540p" | "720p" | "1080p" | "1440p" | "2160p";
export type MobileVideoFrameRateOption = 5 | 10 | 12 | 15 | 24 | 30 | 60;
export type MobileVideoCompressionLevel = "low" | "balanced" | "high";
export type MobileVideoContentHint = "motion" | "detail" | "text";
export type MobileVideoDegradationPreference =
  | "maintain-framerate"
  | "balanced"
  | "maintain-resolution";
export type MobileVideoCodecPreference = "auto" | "vp8" | "vp9" | "h264" | "av1";
export type MobileResolvedVideoCodec = Exclude<MobileVideoCodecPreference, "auto">;

export interface MobileVideoStreamConfig {
  presetId: MobileVideoStreamPresetId;
  resolution: MobileVideoResolutionId;
  frameRate: MobileVideoFrameRateOption;
  compression: MobileVideoCompressionLevel;
  codec: MobileVideoCodecPreference;
  contentHint: MobileVideoContentHint;
  degradationPreference: MobileVideoDegradationPreference;
}

export interface MobileVideoResolutionSpec {
  id: MobileVideoResolutionId;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
}

export const MOBILE_VIDEO_RESOLUTIONS: readonly MobileVideoResolutionSpec[] = [
  { id: "360p", label: "360p", shortLabel: "360p", width: 640, height: 360 },
  { id: "540p", label: "540p", shortLabel: "540p", width: 960, height: 540 },
  { id: "720p", label: "720p HD", shortLabel: "720p", width: 1280, height: 720 },
  { id: "1080p", label: "1080p FHD", shortLabel: "1080p", width: 1920, height: 1080 },
  { id: "1440p", label: "2K QHD", shortLabel: "2K", width: 2560, height: 1440 },
  { id: "2160p", label: "4K UHD", shortLabel: "4K", width: 3840, height: 2160 },
] as const;

export const MOBILE_VIDEO_FRAMERATES: readonly MobileVideoFrameRateOption[] = [
  5, 10, 12, 15, 24, 30, 60,
] as const;

export const MOBILE_VIDEO_COMPRESSIONS: readonly {
  id: MobileVideoCompressionLevel;
  label: string;
}[] = [
  { id: "low", label: "Низкая" },
  { id: "balanced", label: "Стандарт" },
  { id: "high", label: "Эконом" },
] as const;

export const MOBILE_VIDEO_CODECS: readonly {
  id: MobileVideoCodecPreference;
  label: string;
}[] = [
  { id: "auto", label: "Авто" },
  { id: "vp8", label: "VP8" },
  { id: "vp9", label: "VP9" },
  { id: "h264", label: "H.264" },
  { id: "av1", label: "AV1" },
] as const;

export interface MobileVideoPresetDef {
  id: Exclude<MobileVideoStreamPresetId, "custom">;
  tier: "primary" | "extra";
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  resolution: MobileVideoResolutionId;
  frameRate: MobileVideoFrameRateOption;
  compression: MobileVideoCompressionLevel;
  contentHint: MobileVideoContentHint;
  degradationPreference: MobileVideoDegradationPreference;
  recommendedCodec: MobileResolvedVideoCodec;
  maxBitrateBps: number;
}

export const MOBILE_VIDEO_PRESETS: readonly MobileVideoPresetDef[] = [
  {
    id: "active",
    tier: "primary",
    label: "Активный",
    shortLabel: "Активный",
    badge: "720p · 60 fps",
    description: "Низкая компрессия и 60 fps для максимально плавного движения",
    resolution: "720p",
    frameRate: 60,
    compression: "low",
    contentHint: "motion",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateBps: 4_500_000,
  },
  {
    id: "universal",
    tier: "primary",
    label: "Универсальный",
    shortLabel: "Универсальный",
    badge: "1080p · 30 fps",
    description: "Сбалансированный Full HD 30 fps для ежедневных встреч",
    resolution: "1080p",
    frameRate: 30,
    compression: "balanced",
    contentHint: "detail",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateBps: 2_800_000,
  },
  {
    id: "clean_text",
    tier: "primary",
    label: "Чистый текст",
    shortLabel: "Текст 4K",
    badge: "4K · 12 fps",
    description: "4K 12 fps (VP9, приоритет резкости) для документов, доски и мелких деталей",
    resolution: "2160p",
    frameRate: 12,
    compression: "low",
    contentHint: "text",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp9",
    maxBitrateBps: 5_000_000,
  },
  {
    id: "cinema_fhd",
    tier: "extra",
    label: "Плавный FHD",
    shortLabel: "FHD 60fps",
    badge: "1080p · 60 fps",
    description: "Full HD 60 fps с низкой компрессией",
    resolution: "1080p",
    frameRate: 60,
    compression: "low",
    contentHint: "motion",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateBps: 6_000_000,
  },
  {
    id: "retina_qhd",
    tier: "extra",
    label: "2K Retina",
    shortLabel: "2K 30fps",
    badge: "1440p · 30 fps",
    description: "Повышенная чёткость 1440p при 30 fps",
    resolution: "1440p",
    frameRate: 30,
    compression: "low",
    contentHint: "detail",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp9",
    maxBitrateBps: 4_500_000,
  },
  {
    id: "slides_4k",
    tier: "extra",
    label: "Слайды 4K",
    shortLabel: "4K 5fps",
    badge: "4K · 5 fps",
    description: "Статичный 4K-кадр при низком трафике",
    resolution: "2160p",
    frameRate: 5,
    compression: "low",
    contentHint: "text",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp8",
    maxBitrateBps: 3_000_000,
  },
  {
    id: "data_saver",
    tier: "extra",
    label: "Экономия",
    shortLabel: "Эконом",
    badge: "540p · 15 fps",
    description: "Стабильный поток на медленном LTE/VPN (< 0.7 Мбит/с)",
    resolution: "540p",
    frameRate: 15,
    compression: "high",
    contentHint: "detail",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateBps: 650_000,
  },
] as const;

export const MOBILE_PRIMARY_PRESETS = MOBILE_VIDEO_PRESETS.filter((p) => p.tier === "primary");
export const MOBILE_EXTRA_PRESETS = MOBILE_VIDEO_PRESETS.filter((p) => p.tier === "extra");

const PRESET_MAP = new Map<Exclude<MobileVideoStreamPresetId, "custom">, MobileVideoPresetDef>(
  MOBILE_VIDEO_PRESETS.map((p) => [p.id, p]),
);
const RES_MAP = new Map<MobileVideoResolutionId, MobileVideoResolutionSpec>(
  MOBILE_VIDEO_RESOLUTIONS.map((r) => [r.id, r]),
);

const BASE_BITRATE_30FPS: Record<MobileVideoResolutionId, number> = {
  "360p": 550_000,
  "540p": 1_050_000,
  "720p": 2_200_000,
  "1080p": 3_500_000,
  "1440p": 5_500_000,
  "2160p": 9_000_000,
};

const COMP_MULT: Record<MobileVideoCompressionLevel, number> = {
  low: 1.65,
  balanced: 1.0,
  high: 0.58,
};

export function buildMobileVideoConfigFromPreset(
  presetId: Exclude<MobileVideoStreamPresetId, "custom">,
  codec: MobileVideoCodecPreference = "auto",
): MobileVideoStreamConfig {
  const preset = PRESET_MAP.get(presetId) ?? PRESET_MAP.get("universal")!;
  return {
    presetId: preset.id,
    resolution: preset.resolution,
    frameRate: preset.frameRate,
    compression: preset.compression,
    codec,
    contentHint: preset.contentHint,
    degradationPreference: preset.degradationPreference,
  };
}

export const DEFAULT_MOBILE_VIDEO_STREAM_CONFIG: MobileVideoStreamConfig =
  buildMobileVideoConfigFromPreset("universal");

export function matchMobilePresetId(
  resolution: MobileVideoResolutionId,
  frameRate: MobileVideoFrameRateOption,
  compression: MobileVideoCompressionLevel,
): MobileVideoStreamPresetId {
  for (const preset of MOBILE_VIDEO_PRESETS) {
    if (
      preset.resolution === resolution &&
      preset.frameRate === frameRate &&
      preset.compression === compression
    ) {
      return preset.id;
    }
  }
  return "custom";
}

export function inferMobileContentHint(
  resolution: MobileVideoResolutionId,
  frameRate: MobileVideoFrameRateOption,
): { contentHint: MobileVideoContentHint; degradationPreference: MobileVideoDegradationPreference } {
  if (frameRate >= 48) {
    return { contentHint: "motion", degradationPreference: "balanced" };
  }
  if (frameRate <= 15 && (resolution === "1440p" || resolution === "2160p")) {
    return { contentHint: "text", degradationPreference: "maintain-resolution" };
  }
  if (resolution === "2160p") {
    return { contentHint: "detail", degradationPreference: "maintain-resolution" };
  }
  return { contentHint: "detail", degradationPreference: "balanced" };
}

export function sanitizeMobileVideoStreamConfig(
  raw: Partial<MobileVideoStreamConfig> | null | undefined,
): MobileVideoStreamConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_MOBILE_VIDEO_STREAM_CONFIG };
  }
  const codec: MobileVideoCodecPreference =
    raw.codec === "auto" ||
    raw.codec === "vp8" ||
    raw.codec === "vp9" ||
    raw.codec === "h264" ||
    raw.codec === "av1"
      ? raw.codec
      : "auto";

  if (typeof raw.presetId === "string" && raw.presetId !== "custom") {
    const preset = PRESET_MAP.get(raw.presetId as Exclude<MobileVideoStreamPresetId, "custom">);
    if (preset) {
      return buildMobileVideoConfigFromPreset(preset.id, codec);
    }
  }

  const resolution: MobileVideoResolutionId =
    typeof raw.resolution === "string" && RES_MAP.has(raw.resolution as MobileVideoResolutionId)
      ? (raw.resolution as MobileVideoResolutionId)
      : DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.resolution;
  const frameRate: MobileVideoFrameRateOption =
    typeof raw.frameRate === "number" &&
    (MOBILE_VIDEO_FRAMERATES as readonly number[]).includes(raw.frameRate)
      ? (raw.frameRate as MobileVideoFrameRateOption)
      : DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.frameRate;
  const compression: MobileVideoCompressionLevel =
    raw.compression === "low" || raw.compression === "balanced" || raw.compression === "high"
      ? raw.compression
      : DEFAULT_MOBILE_VIDEO_STREAM_CONFIG.compression;

  const inferred = inferMobileContentHint(resolution, frameRate);
  return {
    presetId: matchMobilePresetId(resolution, frameRate, compression),
    resolution,
    frameRate,
    compression,
    codec,
    contentHint:
      raw.contentHint === "motion" || raw.contentHint === "detail" || raw.contentHint === "text"
        ? raw.contentHint
        : inferred.contentHint,
    degradationPreference:
      raw.degradationPreference === "maintain-framerate" ||
      raw.degradationPreference === "balanced" ||
      raw.degradationPreference === "maintain-resolution"
        ? raw.degradationPreference
        : inferred.degradationPreference,
  };
}

export function resolveMobileVideoProfile(config: MobileVideoStreamConfig) {
  const safe = sanitizeMobileVideoStreamConfig(config);
  const preset = safe.presetId !== "custom" ? PRESET_MAP.get(safe.presetId) : undefined;
  const res = RES_MAP.get(safe.resolution) ?? MOBILE_VIDEO_RESOLUTIONS[3]!;

  const maxBitrateBps = preset
    ? preset.maxBitrateBps
    : Math.min(
        10_000_000,
        Math.max(
          350_000,
          Math.round(
            (BASE_BITRATE_30FPS[safe.resolution] *
              Math.pow(safe.frameRate / 30, 0.58) *
              COMP_MULT[safe.compression] *
              0.82) /
              50_000,
          ) * 50_000,
        ),
      );

  const codec: MobileResolvedVideoCodec =
    safe.codec !== "auto"
      ? safe.codec
      : preset
        ? preset.recommendedCodec
        : (safe.resolution === "1440p" || safe.resolution === "2160p") && safe.frameRate <= 30
          ? "vp9"
          : "vp8";

  const isSvcCodec = codec === "vp9" || codec === "av1";
  const useSimulcast =
    !isSvcCodec &&
    safe.compression === "balanced" &&
    safe.frameRate <= 30 &&
    (safe.resolution === "720p" || safe.resolution === "1080p");

  return {
    presetId: safe.presetId,
    label: preset ? preset.label : `Свой (${res.shortLabel} · ${safe.frameRate} fps)`,
    shortLabel: preset ? preset.shortLabel : `${res.shortLabel} ${safe.frameRate}`,
    resLabel: res.shortLabel,
    width: res.width,
    height: res.height,
    frameRate: safe.frameRate,
    compression: safe.compression,
    maxBitrateBps,
    codec,
    isSvcCodec,
    useSimulcast,
    contentHint: safe.contentHint,
    degradationPreference: safe.degradationPreference,
  };
}

export function formatMobileBitrate(bps: number): string {
  if (bps < 1_000_000) return `${Math.round(bps / 1000)} Кбит/с`;
  const mbps = bps / 1_000_000;
  return `${mbps >= 10 ? mbps.toFixed(0) : mbps.toFixed(1)} Мбит/с`;
}

export function buildMobileVideoCaptureOptions(
  config: MobileVideoStreamConfig = DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
): VideoCaptureOptions {
  const profile = resolveMobileVideoProfile(config);
  return {
    resolution: {
      width: profile.width,
      height: profile.height,
      frameRate: profile.frameRate,
    },
    frameRate: profile.frameRate,
  };
}

export function buildMobileVideoPublishOptions(
  config: MobileVideoStreamConfig = DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
): TrackPublishOptions {
  const profile = resolveMobileVideoProfile(config);
  return {
    source: Track.Source.Camera,
    videoCodec: profile.codec as VideoCodec,
    backupCodec: profile.isSvcCodec ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast: profile.useSimulcast,
    ...(profile.isSvcCodec && !profile.useSimulcast ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: profile.degradationPreference,
    videoEncoding: {
      maxBitrate: profile.maxBitrateBps,
      maxFramerate: profile.frameRate,
      priority: "high",
    },
    ...(profile.useSimulcast
      ? {
          videoSimulcastLayers:
            profile.height >= 1080
              ? [VideoPresets.h180, VideoPresets.h540]
              : [VideoPresets.h180, VideoPresets.h360],
        }
      : { videoSimulcastLayers: [] }),
  };
}
