import {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  getVideoResolutionSpec,
  getVideoStreamPreset,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  type ResolvedVideoCodec,
  type ResolvedVideoStreamProfile,
  resolveVideoStreamProfile,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  VIDEO_STREAM_PRESETS,
  type VideoFrameRateOption,
  type VideoResolutionId,
  type VideoStreamConfig,
  type VideoStreamPresetDefinition,
  type VideoStreamTarget,
} from "@lsm/shared/client";
import {
  BackupCodecPolicy,
  type LocalVideoTrack,
  type Room,
  type ScreenShareCaptureOptions,
  Track,
  type TrackPublishOptions,
  type VideoCaptureOptions,
  type VideoCodec,
  VideoPresets,
} from "livekit-client";
import { useEffect, useRef, useState } from "react";

export {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  getVideoResolutionSpec,
  getVideoStreamPreset,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  type ResolvedVideoCodec,
  type ResolvedVideoStreamProfile,
  resolveVideoStreamProfile,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  VIDEO_STREAM_PRESETS,
  type VideoFrameRateOption,
  type VideoResolutionId,
  type VideoStreamConfig,
  type VideoStreamPresetDefinition,
  type VideoStreamTarget,
};

let cachedSupportedCodecs: ResolvedVideoCodec[] | null = null;

export function detectSupportedBrowserVideoCodecs(): ResolvedVideoCodec[] {
  if (cachedSupportedCodecs) return cachedSupportedCodecs;
  if (typeof RTCRtpSender === "undefined" || typeof RTCRtpSender.getCapabilities !== "function")
    return ["vp8", "h264"];
  try {
    const mimes = new Set(
      (RTCRtpSender.getCapabilities("video")?.codecs ?? []).map((c) => c.mimeType.toLowerCase()),
    );
    const supported: ResolvedVideoCodec[] = (["vp8", "vp9", "h264", "av1"] as const).filter((k) =>
      mimes.has(`video/${k}`),
    );
    cachedSupportedCodecs = supported.length > 0 ? supported : ["vp8"];
    return cachedSupportedCodecs;
  } catch {
    return ["vp8", "h264"];
  }
}

function resolveSupportedCodec(preferred: ResolvedVideoCodec): {
  codec: ResolvedVideoCodec;
  fallbackWarning: string | null;
} {
  const supported = detectSupportedBrowserVideoCodecs();
  if (supported.includes(preferred)) return { codec: preferred, fallbackWarning: null };
  const fallback: ResolvedVideoCodec = supported.includes("vp8") ? "vp8" : (supported[0] ?? "vp8");
  return {
    codec: fallback,
    fallbackWarning: `Кодек ${preferred.toUpperCase()} не поддерживается этим браузером — используется ${fallback.toUpperCase()}.`,
  };
}

export function buildCameraCaptureOptions(
  config: VideoStreamConfig = DEFAULT_CAMERA_STREAM_CONFIG,
  deviceId?: string,
): VideoCaptureOptions {
  const p = resolveVideoStreamProfile(config, "camera");
  return {
    ...(deviceId ? { deviceId } : {}),
    resolution: { width: p.width, height: p.height, frameRate: p.frameRate },
    frameRate: { ideal: p.frameRate },
  };
}

export function buildCameraPublishOptions(
  config: VideoStreamConfig = DEFAULT_CAMERA_STREAM_CONFIG,
): TrackPublishOptions {
  const p = resolveVideoStreamProfile(config, "camera");
  const { codec } = resolveSupportedCodec(p.codec);
  const isSvc = codec === "vp9" || codec === "av1";
  const simulcast = p.useSimulcast && !isSvc;
  return {
    source: Track.Source.Camera,
    videoCodec: codec as VideoCodec,
    backupCodec: isSvc ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast,
    ...(isSvc && !simulcast ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: p.degradationPreference,
    videoEncoding: { maxBitrate: p.maxBitrateBps, maxFramerate: p.frameRate, priority: p.priority },
    videoSimulcastLayers: simulcast
      ? p.height >= 1080
        ? [VideoPresets.h180, VideoPresets.h540]
        : [VideoPresets.h180, VideoPresets.h360]
      : [],
  };
}

export function buildScreenShareCaptureOptions(
  config: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
  withAudio = true,
): ScreenShareCaptureOptions {
  const p = resolveVideoStreamProfile(config, "screen");
  return {
    audio: withAudio,
    contentHint: p.contentHint,
    resolution: { width: p.width, height: p.height, frameRate: p.frameRate },
    surfaceSwitching: "include",
    selfBrowserSurface: "exclude",
  };
}

// Keep `source` unset so setScreenShareEnabled can publish both ScreenShare video & ScreenShareAudio with distinct sources.
export function buildScreenSharePublishOptions(
  config: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
): TrackPublishOptions {
  const p = resolveVideoStreamProfile(config, "screen");
  const { codec } = resolveSupportedCodec(p.codec);
  const isSvc = codec === "vp9" || codec === "av1";
  return {
    videoCodec: codec as VideoCodec,
    backupCodec: isSvc ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast: false,
    ...(isSvc ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: p.degradationPreference,
    screenShareEncoding: {
      maxBitrate: p.maxBitrateBps,
      maxFramerate: p.frameRate,
      priority: p.priority,
    },
    screenShareSimulcastLayers: [],
  };
}

export function getVideoStreamConfigSignature(c: VideoStreamConfig): string {
  return [
    c.presetId,
    c.resolution,
    c.frameRate,
    c.compression,
    c.codec,
    c.contentHint,
    c.degradationPreference,
  ].join("|");
}

async function detectActiveSenderCodec(
  sender: RTCRtpSender | undefined,
): Promise<ResolvedVideoCodec | null> {
  if (!sender || typeof sender.getStats !== "function") return null;
  try {
    const stats = await sender.getStats();
    const codecs = new Map<string, string>();
    let codecId: string | null = null;
    stats.forEach((r) => {
      if (r.type === "codec" && typeof r.mimeType === "string")
        codecs.set(r.id, r.mimeType.toLowerCase());
      if (r.type === "outbound-rtp" && r.kind === "video" && r.codecId) codecId = String(r.codecId);
    });
    const mime = codecId ? (codecs.get(codecId) ?? "") : "";
    return (["vp9", "vp8", "h264", "av1"] as const).find((k) => mime.includes(k)) ?? null;
  } catch {
    return null;
  }
}

const buildTargetPubOpts = (
  target: VideoStreamTarget,
  config: VideoStreamConfig,
  codec: ResolvedVideoCodec,
): TrackPublishOptions =>
  target === "screen"
    ? { ...buildScreenSharePublishOptions({ ...config, codec }), source: Track.Source.ScreenShare }
    : buildCameraPublishOptions({ ...config, codec });

export interface LiveApplyVideoStreamResult {
  applied: boolean;
  republished: boolean;
  effectiveCodec: ResolvedVideoCodec;
  warning: string | null;
}

export async function applyVideoStreamConfigToLiveTrack(
  room: Room,
  track: LocalVideoTrack | null | undefined,
  target: VideoStreamTarget,
  config: VideoStreamConfig,
): Promise<LiveApplyVideoStreamResult> {
  const profile = resolveVideoStreamProfile(config, target);
  const { codec: targetCodec, fallbackWarning } = resolveSupportedCodec(profile.codec);
  const rawMst = track?.mediaStreamTrack;
  if (!track || track.isStopped || !rawMst || rawMst.readyState !== "live") {
    return {
      applied: false,
      republished: false,
      effectiveCodec: targetCodec,
      warning: fallbackWarning,
    };
  }
  const isSvcScreen = target === "screen" && (targetCodec === "vp9" || targetCodec === "av1");
  try {
    if ("contentHint" in rawMst) rawMst.contentHint = isSvcScreen ? "motion" : profile.contentHint;
  } catch {
    /* ignore */
  }
  if (typeof rawMst.applyConstraints === "function") {
    try {
      await rawMst.applyConstraints({
        width: { ideal: profile.width },
        height: { ideal: profile.height },
        frameRate: { ideal: profile.frameRate },
      });
    } catch {
      try {
        await rawMst.applyConstraints({ frameRate: { ideal: profile.frameRate } });
      } catch {
        /* ignore */
      }
    }
  }

  const activeCodec =
    (await detectActiveSenderCodec(track.sender)) ??
    (track.publishOptions?.videoCodec as ResolvedVideoCodec | undefined) ??
    null;
  const isSvc = targetCodec === "vp9" || targetCodec === "av1";
  const desiredSimulcast = profile.useSimulcast && !isSvc;
  const publishOpts = buildTargetPubOpts(target, config, targetCodec);

  if (
    (activeCodec !== null && activeCodec !== targetCodec) ||
    (target === "camera" && Boolean(track.isSimulcast) !== desiredSimulcast)
  ) {
    try {
      await room.localParticipant.unpublishTrack(track, false);
      const published = await room.localParticipant.publishTrack(rawMst, publishOpts);
      if (published?.track)
        await applySenderEncodingTuning(published.track as LocalVideoTrack, target, profile);
      return {
        applied: true,
        republished: true,
        effectiveCodec: targetCodec,
        warning: fallbackWarning,
      };
    } catch (err) {
      try {
        const published = await room.localParticipant.publishTrack(
          rawMst,
          buildTargetPubOpts(target, config, "vp8"),
        );
        if (published?.track)
          await applySenderEncodingTuning(published.track as LocalVideoTrack, target, {
            ...profile,
            codec: "vp8",
          });
        const detail = err instanceof Error ? err.message : "ошибка кодека";
        return {
          applied: true,
          republished: true,
          effectiveCodec: "vp8",
          warning: `Не удалось переключить кодек на ${targetCodec.toUpperCase()} (${detail}) — используется VP8.`,
        };
      } catch {
        return {
          applied: false,
          republished: false,
          effectiveCodec: activeCodec ?? "vp8",
          warning: "Не удалось переприменить параметры потока.",
        };
      }
    }
  }

  await applySenderEncodingTuning(track, target, profile);
  if (track.publishOptions) {
    track.publishOptions = {
      ...track.publishOptions,
      degradationPreference: profile.degradationPreference,
      ...(target === "screen"
        ? { screenShareEncoding: publishOpts.screenShareEncoding }
        : { videoEncoding: publishOpts.videoEncoding }),
    };
  }
  return {
    applied: true,
    republished: false,
    effectiveCodec: targetCodec,
    warning: fallbackWarning,
  };
}

async function applySenderEncodingTuning(
  track: LocalVideoTrack,
  target: VideoStreamTarget,
  profile: ResolvedVideoStreamProfile,
): Promise<void> {
  try {
    await track.setDegradationPreference(profile.degradationPreference);
  } catch {
    /* ignore */
  }
  const sender = track.sender;
  if (!sender || typeof sender.getParameters !== "function") return;
  try {
    const params = sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    const s = track.mediaStreamTrack?.getSettings?.();
    const srcLong = Math.max(s?.width ?? 0, s?.height ?? 0);
    const srcShort = Math.min(s?.width ?? 0, s?.height ?? 0);
    const tgtLong = Math.max(profile.width, profile.height);
    const tgtShort = Math.min(profile.width, profile.height);
    const topScale =
      srcLong > 0 && srcShort > 0 && (srcLong > tgtLong * 1.04 || srcShort > tgtShort * 1.04)
        ? Math.max(1, Number(Math.max(srcLong / tgtLong, srcShort / tgtShort).toFixed(3)))
        : 1;
    params.degradationPreference = profile.degradationPreference;

    if (params.encodings.length === 1) {
      const enc = params.encodings[0]!;
      enc.maxBitrate = profile.maxBitrateBps;
      enc.maxFramerate = profile.frameRate;
      enc.scaleResolutionDownBy = topScale;
      if (target === "screen" || profile.priority === "high") {
        enc.priority = "high";
        (enc as RTCRtpEncodingParameters & { networkPriority?: RTCPriorityType }).networkPriority =
          "high";
      }
    } else {
      const lastIdx = params.encodings.length - 1;
      for (let i = 0; i < params.encodings.length; i++) {
        const enc = params.encodings[i]!;
        if (i === lastIdx) {
          enc.maxBitrate = profile.maxBitrateBps;
          enc.maxFramerate = profile.frameRate;
          enc.scaleResolutionDownBy = topScale;
        } else {
          const factor = lastIdx - i === 1 ? 2 : 4;
          enc.maxFramerate = Math.min(profile.frameRate, factor === 2 ? 25 : 20);
          enc.maxBitrate = Math.max(120_000, Math.round(profile.maxBitrateBps / (factor * factor)));
          enc.scaleResolutionDownBy = Math.max(topScale, topScale * factor);
        }
      }
    }
    await sender.setParameters(params);
  } catch {
    try {
      const params = sender.getParameters();
      if (params.encodings?.length) {
        const top = params.encodings[params.encodings.length - 1]!;
        top.maxBitrate = profile.maxBitrateBps;
        top.maxFramerate = profile.frameRate;
        await sender.setParameters(params);
      }
    } catch {
      /* ignore */
    }
  }
}

export interface LiveVideoStreamStats {
  width: number;
  height: number;
  fps: number;
  bitrateKbps: number;
  codec: string;
  avgQp: number | null;
  limitation: "none" | "cpu" | "bandwidth" | "other";
  encodeMs: number | null;
}
interface RawOutboundSample {
  timestamp: number;
  bytesSent: number;
  framesEncoded: number;
  qpSum: number;
  totalEncodeTime: number;
}

export function useLiveVideoStreamStats(
  track: LocalVideoTrack | null | undefined,
  enabled: boolean,
  intervalMs = 1500,
): LiveVideoStreamStats | null {
  const [stats, setStats] = useState<LiveVideoStreamStats | null>(null);
  const prevRef = useRef<Map<string, RawOutboundSample>>(new Map());

  useEffect(() => {
    if (!enabled || !track || track.isStopped) {
      prevRef.current.clear();
      setStats(null);
      return;
    }
    let cancelled = false;
    prevRef.current.clear();

    const sampleOnce = async () => {
      const sender = track.sender;
      if (!sender || typeof sender.getStats !== "function") return;
      try {
        const reportMap = await sender.getStats();
        if (cancelled) return;
        const codecs = new Map<string, string>();
        reportMap.forEach((r) => {
          if (r.type === "codec" && typeof r.mimeType === "string")
            codecs.set(r.id, r.mimeType.replace(/^video\//i, "").toUpperCase());
        });
        let best: LiveVideoStreamStats | null = null;
        let bestPixels = -1;
        reportMap.forEach((r) => {
          if (r.type !== "outbound-rtp" || r.kind !== "video" || r.active === false) return;
          const id = String(r.id);
          const nowTs = Number(r.timestamp ?? 0);
          const bytesSent = Number(r.bytesSent ?? 0);
          const framesEncoded = Number(r.framesEncoded ?? 0);
          const qpSum = Number(r.qpSum ?? 0);
          const totalEncodeTime = Number(r.totalEncodeTime ?? 0);
          const prev = prevRef.current.get(id);
          prevRef.current.set(id, {
            timestamp: nowTs,
            bytesSent,
            framesEncoded,
            qpSum,
            totalEncodeTime,
          });
          const width = Number(r.frameWidth ?? 0);
          const height = Number(r.frameHeight ?? 0);
          const pixels = width * height;
          if (pixels <= 0 && !prev) return;
          let bitrateKbps = 0;
          let fps = Number(r.framesPerSecond ?? 0);
          let avgQp: number | null = null;
          let encodeMs: number | null = null;
          if (prev && nowTs > prev.timestamp) {
            const dtSec = (nowTs - prev.timestamp) / 1000;
            const dFrames = Math.max(0, framesEncoded - prev.framesEncoded);
            bitrateKbps = Math.round((Math.max(0, bytesSent - prev.bytesSent) * 8) / dtSec / 1000);
            if (dFrames > 0) {
              fps = Math.round(dFrames / dtSec);
              const dQp = Math.max(0, qpSum - prev.qpSum);
              const dEnc = Math.max(0, totalEncodeTime - prev.totalEncodeTime);
              if (dQp > 0) avgQp = Number((dQp / dFrames).toFixed(1));
              if (dEnc > 0) encodeMs = Number(((dEnc / dFrames) * 1000).toFixed(1));
            }
          }
          const rawLim = String(r.qualityLimitationReason ?? "none").toLowerCase();
          const limitation: LiveVideoStreamStats["limitation"] =
            rawLim === "cpu" || rawLim === "bandwidth" || rawLim === "other" ? rawLim : "none";
          if (pixels >= bestPixels) {
            bestPixels = pixels;
            best = {
              width,
              height,
              fps: Math.max(0, Math.round(fps)),
              bitrateKbps,
              codec: (r.codecId ? codecs.get(String(r.codecId)) : undefined) || "VP8",
              avgQp,
              limitation,
              encodeMs,
            };
          }
        });
        if (best) setStats(best);
      } catch {
        /* ignore */
      }
    };
    void sampleOnce();
    const timer = window.setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) void sampleOnce();
    }, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [track, enabled, intervalMs]);

  return stats;
}
