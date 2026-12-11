import { useEffect, useRef, useState } from "react";
import {
  BackupCodecPolicy,
  LocalVideoTrack,
  Track,
  VideoPresets,
  type Room,
  type ScreenShareCaptureOptions,
  type TrackPublishOptions,
  type VideoCaptureOptions,
  type VideoCodec,
} from "livekit-client";
import {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  estimateVideoBitrateBps,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  formatVideoStreamSummary,
  getVideoResolutionSpec,
  getVideoStreamPreset,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  sanitizeVideoStreamConfig,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  VIDEO_STREAM_PRESETS,
  type ResolvedVideoCodec,
  type ResolvedVideoStreamProfile,
  type VideoCodecPreference,
  type VideoCompressionLevel,
  type VideoContentHint,
  type VideoDegradationPreference,
  type VideoFrameRateOption,
  type VideoResolutionId,
  type VideoStreamConfig,
  type VideoStreamPresetDefinition,
  type VideoStreamPresetId,
  type VideoStreamTarget,
} from "@lsm/shared";

export {
  buildVideoStreamConfigFromPreset,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  estimateVideoBitrateBps,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  formatVideoStreamSummary,
  getVideoResolutionSpec,
  getVideoStreamPreset,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  sanitizeVideoStreamConfig,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  VIDEO_STREAM_PRESETS,
  type ResolvedVideoCodec,
  type ResolvedVideoStreamProfile,
  type VideoCodecPreference,
  type VideoCompressionLevel,
  type VideoContentHint,
  type VideoDegradationPreference,
  type VideoFrameRateOption,
  type VideoResolutionId,
  type VideoStreamConfig,
  type VideoStreamPresetDefinition,
  type VideoStreamPresetId,
  type VideoStreamTarget,
};

let cachedSupportedCodecs: ResolvedVideoCodec[] | null = null;

export function detectSupportedBrowserVideoCodecs(): ResolvedVideoCodec[] {
  if (cachedSupportedCodecs) return cachedSupportedCodecs;
  if (typeof RTCRtpSender === "undefined" || typeof RTCRtpSender.getCapabilities !== "function") {
    return ["vp8", "h264"];
  }
  try {
    const caps = RTCRtpSender.getCapabilities("video");
    const mimes = new Set((caps?.codecs ?? []).map((c) => c.mimeType.toLowerCase()));
    const supported: ResolvedVideoCodec[] = [];
    if (mimes.has("video/vp8")) supported.push("vp8");
    if (mimes.has("video/vp9")) supported.push("vp9");
    if (mimes.has("video/h264")) supported.push("h264");
    if (mimes.has("video/av1")) supported.push("av1");
    cachedSupportedCodecs = supported.length > 0 ? supported : ["vp8"];
    return cachedSupportedCodecs;
  } catch {
    return ["vp8", "h264"];
  }
}

export function resolveSupportedCodec(
  preferred: ResolvedVideoCodec,
): { codec: ResolvedVideoCodec; fallbackWarning: string | null } {
  const supported = detectSupportedBrowserVideoCodecs();
  if (supported.includes(preferred)) {
    return { codec: preferred, fallbackWarning: null };
  }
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
  const profile = resolveVideoStreamProfile(config, "camera");
  return {
    ...(deviceId ? { deviceId } : {}),
    resolution: {
      width: profile.width,
      height: profile.height,
      frameRate: profile.frameRate,
    },
    frameRate: { ideal: profile.frameRate },
  };
}

export function buildCameraPublishOptions(
  config: VideoStreamConfig = DEFAULT_CAMERA_STREAM_CONFIG,
): TrackPublishOptions {
  const profile = resolveVideoStreamProfile(config, "camera");
  const { codec } = resolveSupportedCodec(profile.codec);
  const isSvcCodec = codec === "vp9" || codec === "av1";
  const simulcast = profile.useSimulcast && !isSvcCodec;

  return {
    source: Track.Source.Camera,
    videoCodec: codec as VideoCodec,
    backupCodec: isSvcCodec ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast,
    ...(isSvcCodec && !simulcast ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: profile.degradationPreference,
    videoEncoding: {
      maxBitrate: profile.maxBitrateBps,
      maxFramerate: profile.frameRate,
      priority: profile.priority,
    },
    ...(simulcast
      ? {
          videoSimulcastLayers:
            profile.height >= 1080
              ? [VideoPresets.h180, VideoPresets.h540]
              : [VideoPresets.h180, VideoPresets.h360],
        }
      : { videoSimulcastLayers: [] }),
  };
}

export function buildScreenShareCaptureOptions(
  config: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
  withAudio = true,
): ScreenShareCaptureOptions {
  const profile = resolveVideoStreamProfile(config, "screen");
  return {
    audio: withAudio,
    contentHint: profile.contentHint,
    resolution: {
      width: profile.width,
      height: profile.height,
      frameRate: profile.frameRate,
    },
    surfaceSwitching: "include",
    selfBrowserSurface: "exclude",
  };
}

export function buildScreenSharePublishOptions(
  config: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
): TrackPublishOptions {
  const profile = resolveVideoStreamProfile(config, "screen");
  const { codec } = resolveSupportedCodec(profile.codec);
  const isSvcCodec = codec === "vp9" || codec === "av1";

  // IMPORTANT: Do NOT set `source: Track.Source.ScreenShare` here!
  // `localParticipant.setScreenShareEnabled(true, captureOpts, publishOpts)` passes the same
  // `publishOpts` to `publishTrack()` for BOTH the screen video track (`Track.Source.ScreenShare`)
  // and the screen audio track (`Track.Source.ScreenShareAudio`). Setting `source` here overwrites
  // the audio track's source to `ScreenShare`, breaking simultaneous screen video + audio streaming.
  return {
    videoCodec: codec as VideoCodec,
    backupCodec: isSvcCodec ? { codec: "vp8" } : false,
    backupCodecPolicy: BackupCodecPolicy.PREFER_REGRESSION,
    simulcast: false,
    ...(isSvcCodec ? { scalabilityMode: "L1T3" as const } : {}),
    degradationPreference: profile.degradationPreference,
    screenShareEncoding: {
      maxBitrate: profile.maxBitrateBps,
      maxFramerate: profile.frameRate,
      priority: profile.priority,
    },
    screenShareSimulcastLayers: [],
  };
}

export function getVideoStreamConfigSignature(config: VideoStreamConfig): string {
  return [
    config.presetId,
    config.resolution,
    config.frameRate,
    config.compression,
    config.codec,
    config.contentHint,
    config.degradationPreference,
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
    stats.forEach((report) => {
      if (report.type === "codec" && typeof report.mimeType === "string") {
        codecs.set(report.id, report.mimeType.toLowerCase());
      }
      if (report.type === "outbound-rtp" && report.kind === "video" && report.codecId) {
        codecId = String(report.codecId);
      }
    });
    if (!codecId) return null;
    const mime = codecs.get(codecId) ?? "";
    if (mime.includes("vp9")) return "vp9";
    if (mime.includes("vp8")) return "vp8";
    if (mime.includes("h264")) return "h264";
    if (mime.includes("av1")) return "av1";
  } catch {
    // ignore stats errors
  }
  return null;
}

export interface LiveApplyVideoStreamResult {
  applied: boolean;
  republished: boolean;
  effectiveCodec: ResolvedVideoCodec;
  warning: string | null;
}

/**
 * Applies resolution, FPS, compression (bitrate), contentHint, degradationPreference,
 * and codec changes directly to a live LocalVideoTrack (screen share or camera)
 * WITHOUT tearing down the capture session or reopening the OS screen picker.
 */
export async function applyVideoStreamConfigToLiveTrack(
  room: Room,
  track: LocalVideoTrack | null | undefined,
  target: VideoStreamTarget,
  config: VideoStreamConfig,
): Promise<LiveApplyVideoStreamResult> {
  const profile = resolveVideoStreamProfile(config, target);
  const { codec: targetCodec, fallbackWarning } = resolveSupportedCodec(profile.codec);

  if (!track || track.isStopped) {
    return {
      applied: false,
      republished: false,
      effectiveCodec: targetCodec,
      warning: fallbackWarning,
    };
  }

  const rawMst = track.mediaStreamTrack;
  if (!rawMst || rawMst.readyState !== "live") {
    return {
      applied: false,
      republished: false,
      effectiveCodec: targetCodec,
      warning: fallbackWarning,
    };
  }

  // 1. Apply contentHint immediately (drives encoder screen-content & motion heuristics).
  // Note: LiveKit intentionally uses contentHint="motion" for SVC codecs (VP9/AV1) on ScreenShare
  // to avoid Chromium's L1T3 screenshare 5fps cap, so we only set text/detail for non-SVC codecs or camera.
  const isSvcScreen = target === "screen" && (targetCodec === "vp9" || targetCodec === "av1");
  try {
    if ("contentHint" in rawMst) {
      rawMst.contentHint = isSvcScreen ? "motion" : profile.contentHint;
    }
  } catch {
    // ignore unsupported browsers
  }

  // 2. Ask the capture track to adapt resolution & framerate (ideal = never overconstrains)
  if (typeof rawMst.applyConstraints === "function") {
    try {
      await rawMst.applyConstraints({
        width: { ideal: profile.width },
        height: { ideal: profile.height },
        frameRate: { ideal: profile.frameRate },
      });
    } catch {
      // Some virtual/system screen tracks ignore resize constraints — sender scaling handles it below.
      try {
        await rawMst.applyConstraints({ frameRate: { ideal: profile.frameRate } });
      } catch {
        // ignore
      }
    }
  }

  // 3. Determine whether codec or simulcast topology changed (requires seamless republish of the SAME MediaStreamTrack)
  const sender = track.sender;
  const activeCodec =
    (await detectActiveSenderCodec(sender)) ??
    ((track.publishOptions?.videoCodec as ResolvedVideoCodec | undefined) ?? null);
  const codecChanged = activeCodec !== null && activeCodec !== targetCodec;
  const isSvcCodec = targetCodec === "vp9" || targetCodec === "av1";
  const desiredSimulcast = profile.useSimulcast && !isSvcCodec;
  const simulcastChanged = target === "camera" && Boolean(track.isSimulcast) !== desiredSimulcast;

  const publishOpts: TrackPublishOptions =
    target === "screen"
      ? {
          ...buildScreenSharePublishOptions({ ...config, codec: targetCodec }),
          source: Track.Source.ScreenShare,
        }
      : buildCameraPublishOptions({ ...config, codec: targetCodec });

  if (codecChanged || simulcastChanged) {
    try {
      // Keep the MediaStreamTrack alive (stopOnUnpublish = false) so screen-share never re-prompts!
      await room.localParticipant.unpublishTrack(track, false);
      const published = await room.localParticipant.publishTrack(rawMst, publishOpts);
      const nextTrack = published?.track as LocalVideoTrack | undefined;
      if (nextTrack) {
        await applySenderEncodingTuning(nextTrack, target, profile);
      }
      return {
        applied: true,
        republished: true,
        effectiveCodec: targetCodec,
        warning: fallbackWarning,
      };
    } catch (err) {
      // Guaranteed recovery: republish with VP8 if advanced codec negotiation failed
      try {
        const safeOpts: TrackPublishOptions =
          target === "screen"
            ? {
                ...buildScreenSharePublishOptions({ ...config, codec: "vp8" }),
                source: Track.Source.ScreenShare,
              }
            : buildCameraPublishOptions({ ...config, codec: "vp8" });
        const published = await room.localParticipant.publishTrack(rawMst, safeOpts);
        const nextTrack = published?.track as LocalVideoTrack | undefined;
        if (nextTrack) {
          await applySenderEncodingTuning(nextTrack, target, { ...profile, codec: "vp8" });
        }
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

  // 4. Same codec & topology -> instant zero-interrupt RTCRtpSender.setParameters update!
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
    // ignore on older browsers
  }

  const sender = track.sender;
  if (!sender || typeof sender.getParameters !== "function") return;

  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }

    const settings = track.mediaStreamTrack?.getSettings?.();
    const srcW = settings?.width ?? 0;
    const srcH = settings?.height ?? 0;
    const srcLong = Math.max(srcW, srcH);
    const srcShort = Math.min(srcW, srcH);
    const targetLong = Math.max(profile.width, profile.height);
    const targetShort = Math.min(profile.width, profile.height);

    // If capture source stayed larger than target (common on macOS/Retina screen share),
    // compute exact scaleResolutionDownBy so WebRTC encodes at the chosen target resolution.
    let topScale = 1;
    if (srcLong > 0 && srcShort > 0 && (srcLong > targetLong * 1.04 || srcShort > targetShort * 1.04)) {
      topScale = Math.max(1, Number(Math.max(srcLong / targetLong, srcShort / targetShort).toFixed(3)));
    }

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
      // Simulcast layers ordered lowest -> highest (q, h, f)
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
          enc.maxBitrate = Math.max(
            120_000,
            Math.round(profile.maxBitrateBps / (factor * factor)),
          );
          enc.scaleResolutionDownBy = Math.max(topScale, topScale * factor);
        }
      }
    }

    await sender.setParameters(params);
  } catch {
    // Some browsers disallow changing scaleResolutionDownBy on certain SVC modes; retry bitrate+fps only
    try {
      const params = sender.getParameters();
      if (params.encodings && params.encodings.length > 0) {
        const top = params.encodings[params.encodings.length - 1]!;
        top.maxBitrate = profile.maxBitrateBps;
        top.maxFramerate = profile.frameRate;
        await sender.setParameters(params);
      }
    } catch {
      // ignore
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

/**
 * Polls live WebRTC outbound-rtp stats from a LocalVideoTrack's RTCRtpSender.
 * Runs only while `enabled` is true (e.g. when settings popover/modal or HUD is open).
 */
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
          if (r.type === "codec" && typeof r.mimeType === "string") {
            codecs.set(r.id, r.mimeType.replace(/^video\//i, "").toUpperCase());
          }
        });

        let best: LiveVideoStreamStats | null = null;
        let bestPixels = -1;

        reportMap.forEach((r) => {
          if (r.type !== "outbound-rtp" || r.kind !== "video") return;
          if (r.active === false) return;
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
            const dBytes = Math.max(0, bytesSent - prev.bytesSent);
            const dFrames = Math.max(0, framesEncoded - prev.framesEncoded);
            const dQp = Math.max(0, qpSum - prev.qpSum);
            const dEnc = Math.max(0, totalEncodeTime - prev.totalEncodeTime);
            bitrateKbps = Math.round((dBytes * 8) / dtSec / 1000);
            if (dFrames > 0) {
              fps = Math.round(dFrames / dtSec);
              if (dQp > 0) avgQp = Number((dQp / dFrames).toFixed(1));
              if (dEnc > 0) encodeMs = Number(((dEnc / dFrames) * 1000).toFixed(1));
            }
          }

          const rawLim = String(r.qualityLimitationReason ?? "none").toLowerCase();
          const limitation: LiveVideoStreamStats["limitation"] =
            rawLim === "cpu" || rawLim === "bandwidth" || rawLim === "other" ? rawLim : "none";

          const codec = (r.codecId ? codecs.get(String(r.codecId)) : undefined) || "VP8";

          if (pixels >= bestPixels) {
            bestPixels = pixels;
            best = {
              width,
              height,
              fps: Math.max(0, Math.round(fps)),
              bitrateKbps,
              codec,
              avgQp,
              limitation,
              encodeMs,
            };
          }
        });

        if (best) {
          setStats(best);
        }
      } catch {
        // ignore transient WebRTC stats errors
      }
    };

    void sampleOnce();
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void sampleOnce();
    }, intervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [track, enabled, intervalMs]);

  return stats;
}
