/**
 * Unified Video Streaming Presets, Resolutions, FPS & Compression Profiles
 * shared across Web/PWA, Desktop (Electron), and Mobile (React Native).
 *
 * Calibrated empirically against live LiveKit SFU WebRTC publisher -> subscriber
 * benchmarks (VP8, VP9, H.264, AV1).
 */

export type VideoStreamTarget = "screen" | "camera";

export type VideoStreamPresetId =
  | "active"
  | "universal"
  | "clean_text"
  | "cinema_fhd"
  | "retina_qhd"
  | "slides_4k"
  | "data_saver"
  | "custom";

export type VideoResolutionId = "360p" | "540p" | "720p" | "1080p" | "1440p" | "2160p";

export type VideoFrameRateOption = 5 | 10 | 12 | 15 | 24 | 30 | 60;

/**
 * Compression level directly controls bitrate budget and encoder quantization (QP):
 * - "low"      : high bitrate budget, minimal quantization artifacts (crisp text & smooth 60fps motion)
 * - "balanced" : optimal quality/bandwidth ratio for everyday meetings
 * - "high"     : bandwidth-saving bitrate cap for weak VPN / mobile networks
 */
export type VideoCompressionLevel = "low" | "balanced" | "high";

export type VideoContentHint = "motion" | "detail" | "text";

export type VideoDegradationPreference =
  | "maintain-framerate"
  | "balanced"
  | "maintain-resolution";

export type VideoCodecPreference = "auto" | "vp8" | "vp9" | "h264" | "av1";

export type ResolvedVideoCodec = Exclude<VideoCodecPreference, "auto">;

export interface VideoResolutionSpec {
  id: VideoResolutionId;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
}

export const VIDEO_RESOLUTIONS: readonly VideoResolutionSpec[] = [
  { id: "360p", label: "360p (640×360)", shortLabel: "360p", width: 640, height: 360 },
  { id: "540p", label: "540p (960×540)", shortLabel: "540p", width: 960, height: 540 },
  { id: "720p", label: "720p HD (1280×720)", shortLabel: "720p", width: 1280, height: 720 },
  { id: "1080p", label: "1080p Full HD (1920×1080)", shortLabel: "1080p", width: 1920, height: 1080 },
  { id: "1440p", label: "1440p 2K QHD (2560×1440)", shortLabel: "2K", width: 2560, height: 1440 },
  { id: "2160p", label: "2160p 4K UHD (3840×2160)", shortLabel: "4K", width: 3840, height: 2160 },
] as const;

export const VIDEO_FRAMERATES: readonly VideoFrameRateOption[] = [5, 10, 12, 15, 24, 30, 60] as const;

export const VIDEO_COMPRESSION_OPTIONS: readonly {
  id: VideoCompressionLevel;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "low",
    label: "Низкая компрессия",
    shortLabel: "Низкая",
    description: "Повышенный битрейт и минимум артефактов сжатия (максимум чёткости)",
  },
  {
    id: "balanced",
    label: "Сбалансированная",
    shortLabel: "Стандарт",
    description: "Оптимальное качество при умеренной нагрузке на канал",
  },
  {
    id: "high",
    label: "Экономия трафика",
    shortLabel: "Эконом",
    description: "Минимальный расход трафика для нестабильных сетей и VPN",
  },
] as const;

export const VIDEO_CODEC_OPTIONS: readonly {
  id: VideoCodecPreference;
  label: string;
  description: string;
}[] = [
  {
    id: "auto",
    label: "Авто",
    description: "Подбирает лучший кодек под пресет (VP9 для 2K/4K, VP8 для 60fps и совместимости)",
  },
  {
    id: "vp8",
    label: "VP8",
    description: "Максимальная совместимость и минимальная задержка кодирования (идеален для 60 fps)",
  },
  {
    id: "vp9",
    label: "VP9",
    description: "Высокая чёткость мелкого текста в 2K/4K при меньшем битрейте (с fallback на VP8)",
  },
  {
    id: "h264",
    label: "H.264",
    description: "Аппаратное ускорение на 720p/1080p, совместим со всеми устройствами",
  },
  {
    id: "av1",
    label: "AV1",
    description: "Максимальная эффективность сжатия (выше нагрузка на CPU, с fallback на VP8)",
  },
] as const;

export interface VideoStreamConfig {
  presetId: VideoStreamPresetId;
  resolution: VideoResolutionId;
  frameRate: VideoFrameRateOption;
  compression: VideoCompressionLevel;
  codec: VideoCodecPreference;
  contentHint: VideoContentHint;
  degradationPreference: VideoDegradationPreference;
}

export interface VideoStreamPresetDefinition {
  id: Exclude<VideoStreamPresetId, "custom">;
  tier: "primary" | "extra";
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  resolution: VideoResolutionId;
  frameRate: VideoFrameRateOption;
  compression: VideoCompressionLevel;
  contentHint: VideoContentHint;
  degradationPreference: VideoDegradationPreference;
  recommendedCodec: ResolvedVideoCodec;
  maxBitrateScreenBps: number;
  maxBitrateCameraBps: number;
}

export const VIDEO_STREAM_PRESETS: readonly VideoStreamPresetDefinition[] = [
  {
    id: "active",
    tier: "primary",
    label: "Активный",
    shortLabel: "Активный",
    badge: "720p · 60 fps",
    description: "Низкая компрессия и 60 кадров/с для видео, анимаций, скролла и динамичных демо",
    resolution: "720p",
    frameRate: 60,
    compression: "low",
    contentHint: "motion",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateScreenBps: 6_000_000,
    maxBitrateCameraBps: 4_500_000,
  },
  {
    id: "universal",
    tier: "primary",
    label: "Универсальный",
    shortLabel: "Универсальный",
    badge: "1080p · 30 fps",
    description: "Сбалансированный Full HD 30 fps — подходит для большинства встреч и презентаций",
    resolution: "1080p",
    frameRate: 30,
    compression: "balanced",
    contentHint: "detail",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateScreenBps: 3_500_000,
    maxBitrateCameraBps: 2_800_000,
  },
  {
    id: "clean_text",
    tier: "primary",
    label: "Чистый текст",
    shortLabel: "Текст 4K",
    badge: "4K · 12 fps",
    description: "Пиксельная 4K-чёткость без размытия для кода, IDE, таблиц, чертежей и Figma",
    resolution: "2160p",
    frameRate: 12,
    compression: "low",
    contentHint: "text",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp9",
    maxBitrateScreenBps: 6_000_000,
    maxBitrateCameraBps: 5_000_000,
  },
  {
    id: "cinema_fhd",
    tier: "extra",
    label: "Плавный Full HD",
    shortLabel: "FHD 60fps",
    badge: "1080p · 60 fps",
    description: "Full HD при 60 fps с низкой компрессией — максимум плавности и чёткости",
    resolution: "1080p",
    frameRate: 60,
    compression: "low",
    contentHint: "motion",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateScreenBps: 8_000_000,
    maxBitrateCameraBps: 6_000_000,
  },
  {
    id: "retina_qhd",
    tier: "extra",
    label: "2K Retina",
    shortLabel: "2K 30fps",
    badge: "1440p · 30 fps",
    description: "Золотая середина для QHD/Retina: чётче 1080p и плавнее 4K 12 fps",
    resolution: "1440p",
    frameRate: 30,
    compression: "low",
    contentHint: "detail",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp9",
    maxBitrateScreenBps: 5_500_000,
    maxBitrateCameraBps: 4_500_000,
  },
  {
    id: "slides_4k",
    tier: "extra",
    label: "Слайды 4K",
    shortLabel: "4K 5fps",
    badge: "4K · 5 fps",
    description: "Чёткий 4K для статичных слайдов и документов при экономном расходе канала",
    resolution: "2160p",
    frameRate: 5,
    compression: "low",
    contentHint: "text",
    degradationPreference: "maintain-resolution",
    recommendedCodec: "vp8",
    maxBitrateScreenBps: 3_500_000,
    maxBitrateCameraBps: 3_000_000,
  },
  {
    id: "data_saver",
    tier: "extra",
    label: "Экономия трафика",
    shortLabel: "Эконом",
    badge: "540p · 15 fps",
    description: "Стабильный поток на медленном VPN, Wi-Fi или мобильной сети (< 0.8 Мбит/с)",
    resolution: "540p",
    frameRate: 15,
    compression: "high",
    contentHint: "detail",
    degradationPreference: "balanced",
    recommendedCodec: "vp8",
    maxBitrateScreenBps: 750_000,
    maxBitrateCameraBps: 650_000,
  },
] as const;

export const PRIMARY_VIDEO_STREAM_PRESETS: readonly VideoStreamPresetDefinition[] =
  VIDEO_STREAM_PRESETS.filter((p) => p.tier === "primary");

export const EXTRA_VIDEO_STREAM_PRESETS: readonly VideoStreamPresetDefinition[] =
  VIDEO_STREAM_PRESETS.filter((p) => p.tier === "extra");

const RESOLUTION_MAP = new Map<VideoResolutionId, VideoResolutionSpec>(
  VIDEO_RESOLUTIONS.map((r) => [r.id, r]),
);

const PRESET_MAP = new Map<Exclude<VideoStreamPresetId, "custom">, VideoStreamPresetDefinition>(
  VIDEO_STREAM_PRESETS.map((p) => [p.id, p]),
);

const VALID_PRESET_IDS = new Set<string>([...PRESET_MAP.keys(), "custom"]);
const VALID_FRAMERATES = new Set<number>(VIDEO_FRAMERATES);
const VALID_COMPRESSIONS = new Set<string>(["low", "balanced", "high"]);
const VALID_CONTENT_HINTS = new Set<string>(["motion", "detail", "text"]);
const VALID_DEGRADATIONS = new Set<string>([
  "maintain-framerate",
  "balanced",
  "maintain-resolution",
]);
const VALID_CODECS = new Set<string>(["auto", "vp8", "vp9", "h264", "av1"]);

export function getVideoResolutionSpec(id: VideoResolutionId): VideoResolutionSpec {
  return RESOLUTION_MAP.get(id) ?? VIDEO_RESOLUTIONS[3]!; // 1080p fallback
}

export function getVideoStreamPreset(
  id: VideoStreamPresetId,
): VideoStreamPresetDefinition | null {
  if (id === "custom") return null;
  return PRESET_MAP.get(id) ?? null;
}

export function buildVideoStreamConfigFromPreset(
  presetId: Exclude<VideoStreamPresetId, "custom">,
  codec: VideoCodecPreference = "auto",
): VideoStreamConfig {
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

export const DEFAULT_SCREEN_STREAM_CONFIG: VideoStreamConfig =
  buildVideoStreamConfigFromPreset("universal");

export const DEFAULT_CAMERA_STREAM_CONFIG: VideoStreamConfig =
  buildVideoStreamConfigFromPreset("universal");

export function inferContentHintForProfile(
  resolution: VideoResolutionId,
  frameRate: VideoFrameRateOption,
): { contentHint: VideoContentHint; degradationPreference: VideoDegradationPreference } {
  if (frameRate >= 48) {
    // "balanced" avoids Chrome's WebRTC TWCC BWE 540p downscale deadlock when camera + 60fps screen share share a PeerConnection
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

export function sanitizeVideoStreamConfig(
  raw: Partial<VideoStreamConfig> | null | undefined,
  fallback: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
): VideoStreamConfig {
  if (!raw || typeof raw !== "object") {
    return { ...fallback };
  }

  const presetId: VideoStreamPresetId =
    typeof raw.presetId === "string" && VALID_PRESET_IDS.has(raw.presetId)
      ? (raw.presetId as VideoStreamPresetId)
      : fallback.presetId;

  const codec: VideoCodecPreference =
    typeof raw.codec === "string" && VALID_CODECS.has(raw.codec)
      ? (raw.codec as VideoCodecPreference)
      : fallback.codec;

  if (presetId !== "custom") {
    const preset = PRESET_MAP.get(presetId);
    if (preset) {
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
  }

  const resolution: VideoResolutionId =
    typeof raw.resolution === "string" && RESOLUTION_MAP.has(raw.resolution as VideoResolutionId)
      ? (raw.resolution as VideoResolutionId)
      : fallback.resolution;

  const frameRate: VideoFrameRateOption =
    typeof raw.frameRate === "number" && VALID_FRAMERATES.has(raw.frameRate)
      ? (raw.frameRate as VideoFrameRateOption)
      : fallback.frameRate;

  const compression: VideoCompressionLevel =
    typeof raw.compression === "string" && VALID_COMPRESSIONS.has(raw.compression)
      ? (raw.compression as VideoCompressionLevel)
      : fallback.compression;

  const inferred = inferContentHintForProfile(resolution, frameRate);
  const contentHint: VideoContentHint =
    typeof raw.contentHint === "string" && VALID_CONTENT_HINTS.has(raw.contentHint)
      ? (raw.contentHint as VideoContentHint)
      : inferred.contentHint;

  const degradationPreference: VideoDegradationPreference =
    typeof raw.degradationPreference === "string" &&
    VALID_DEGRADATIONS.has(raw.degradationPreference)
      ? (raw.degradationPreference as VideoDegradationPreference)
      : inferred.degradationPreference;

  return {
    presetId: "custom",
    resolution,
    frameRate,
    compression,
    codec,
    contentHint,
    degradationPreference,
  };
}

/**
 * Checks whether a custom combination matches one of the built-in presets,
 * returning that preset's id or "custom".
 */
export function matchVideoStreamPresetId(
  resolution: VideoResolutionId,
  frameRate: VideoFrameRateOption,
  compression: VideoCompressionLevel,
): VideoStreamPresetId {
  for (const preset of VIDEO_STREAM_PRESETS) {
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

export interface ResolvedVideoStreamProfile {
  presetId: VideoStreamPresetId;
  label: string;
  shortLabel: string;
  resolutionId: VideoResolutionId;
  width: number;
  height: number;
  frameRate: VideoFrameRateOption;
  compression: VideoCompressionLevel;
  maxBitrateBps: number;
  codec: ResolvedVideoCodec;
  backupCodec: "vp8" | false;
  useSimulcast: boolean;
  scalabilityMode?: "L1T3";
  contentHint: VideoContentHint;
  degradationPreference: VideoDegradationPreference;
  priority: "low" | "medium" | "high";
}

const BASE_BITRATE_30FPS_BPS: Record<VideoResolutionId, number> = {
  "360p": 550_000,
  "540p": 1_050_000,
  "720p": 2_200_000,
  "1080p": 3_500_000,
  "1440p": 5_500_000,
  "2160p": 9_000_000,
};

const COMPRESSION_MULTIPLIER: Record<VideoCompressionLevel, number> = {
  low: 1.65,
  balanced: 1.0,
  high: 0.58,
};

export function estimateVideoBitrateBps(
  config: VideoStreamConfig,
  target: VideoStreamTarget = "screen",
): number {
  const preset = getVideoStreamPreset(config.presetId);
  if (preset) {
    return target === "screen" ? preset.maxBitrateScreenBps : preset.maxBitrateCameraBps;
  }

  const base30 = BASE_BITRATE_30FPS_BPS[config.resolution] ?? 3_500_000;
  // Sub-linear frame rate scaling: low FPS (5-12fps) still needs strong per-frame I/P-frame budget
  // so static text stays razor-sharp, while 60fps needs ~1.65x budget vs 30fps.
  const fpsFactor = Math.pow(config.frameRate / 30, 0.58);
  const compFactor = COMPRESSION_MULTIPLIER[config.compression] ?? 1.0;
  const targetFactor = target === "screen" ? 1.0 : 0.82;

  const raw = Math.round((base30 * fpsFactor * compFactor * targetFactor) / 50_000) * 50_000;
  return Math.min(12_000_000, Math.max(350_000, raw));
}

export function resolveVideoStreamProfile(
  rawConfig: Partial<VideoStreamConfig> | null | undefined,
  target: VideoStreamTarget = "screen",
): ResolvedVideoStreamProfile {
  const fallback = target === "screen" ? DEFAULT_SCREEN_STREAM_CONFIG : DEFAULT_CAMERA_STREAM_CONFIG;
  const config = sanitizeVideoStreamConfig(rawConfig, fallback);
  const preset = getVideoStreamPreset(config.presetId);
  const resSpec = getVideoResolutionSpec(config.resolution);
  const maxBitrateBps = estimateVideoBitrateBps(config, target);

  let codec: ResolvedVideoCodec;
  if (config.codec !== "auto") {
    codec = config.codec;
  } else if (preset) {
    codec = preset.recommendedCodec;
  } else if (
    (config.resolution === "1440p" || config.resolution === "2160p") &&
    config.frameRate <= 30 &&
    config.contentHint !== "motion"
  ) {
    codec = "vp9";
  } else {
    codec = "vp8";
  }

  const isSvcCodec = codec === "vp9" || codec === "av1";
  const backupCodec: "vp8" | false = isSvcCodec ? "vp8" : false;

  // Screen shares, low-compression streams, 60fps, 2K/4K, and data-saver streams run best as a
  // dedicated single encoding layer so 100% of bitrate & encoder budget goes to the primary stream.
  // Standard balanced camera streams (720p/1080p <=30fps) keep simulcast for multi-party grids.
  const useSimulcast =
    target === "camera" &&
    !isSvcCodec &&
    config.compression === "balanced" &&
    config.frameRate <= 30 &&
    (config.resolution === "720p" || config.resolution === "1080p");

  const scalabilityMode: "L1T3" | undefined = isSvcCodec && !useSimulcast ? "L1T3" : undefined;

  const label = preset
    ? preset.label
    : `Свой (${resSpec.shortLabel} · ${config.frameRate} fps)`;
  const shortLabel = preset ? preset.shortLabel : `${resSpec.shortLabel} ${config.frameRate}`;

  const priority: "low" | "medium" | "high" =
    config.compression === "high" ? "medium" : target === "screen" ? "high" : "high";

  const degradationPreference: VideoDegradationPreference =
    target === "screen" && config.compression !== "high"
      ? "maintain-resolution"
      : config.degradationPreference;

  return {
    presetId: config.presetId,
    label,
    shortLabel,
    resolutionId: config.resolution,
    width: resSpec.width,
    height: resSpec.height,
    frameRate: config.frameRate,
    compression: config.compression,
    maxBitrateBps,
    codec,
    backupCodec,
    useSimulcast,
    scalabilityMode,
    contentHint: config.contentHint,
    degradationPreference,
    priority,
  };
}

export function formatVideoBitrateMbps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 Мбит/с";
  if (bps < 1_000_000) {
    return `${Math.round(bps / 1000)} Кбит/с`;
  }
  const mbps = bps / 1_000_000;
  return `${mbps >= 10 ? mbps.toFixed(0) : mbps.toFixed(1)} Мбит/с`;
}

export function formatVideoStreamSummary(
  config: VideoStreamConfig,
  target: VideoStreamTarget = "screen",
): string {
  const profile = resolveVideoStreamProfile(config, target);
  const res = getVideoResolutionSpec(profile.resolutionId).shortLabel;
  return `${profile.shortLabel} · ${res} ${profile.frameRate}fps`;
}
