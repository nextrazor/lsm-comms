import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_MIC_HOTKEYS,
  DEFAULT_SCREEN_STREAM_CONFIG,
  findVirtualBackgroundPreset,
  getVirtualBackgroundsByPack,
  getVirtualBackgroundsForAudience,
  isMemeVirtualBackground,
  type MicHotkeysConfig,
  sanitizeMicHotkeysConfig,
  sanitizeVideoStreamConfig,
  VIRTUAL_BACKGROUND_PACK_META,
  VIRTUAL_BACKGROUNDS,
  type VideoStreamConfig,
  type VirtualBackgroundAudience,
  type VirtualBackgroundPack,
  type VirtualBackgroundPackMeta,
  type VirtualBackgroundPreset,
} from "@lsm/shared/client";

export {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_MIC_HOTKEYS,
  DEFAULT_SCREEN_STREAM_CONFIG,
  findVirtualBackgroundPreset,
  getVirtualBackgroundsByPack,
  getVirtualBackgroundsForAudience,
  isMemeVirtualBackground,
  type MicHotkeysConfig,
  sanitizeMicHotkeysConfig,
  sanitizeVideoStreamConfig,
  VIRTUAL_BACKGROUND_PACK_META,
  VIRTUAL_BACKGROUNDS,
  type VideoStreamConfig,
  type VirtualBackgroundAudience,
  type VirtualBackgroundPack,
  type VirtualBackgroundPackMeta,
  type VirtualBackgroundPreset,
};

export type NoiseSuppressionMode = "off" | "standard" | "enhanced";

export interface NoiseSuppressionConfig {
  mode: NoiseSuppressionMode;
  strength: number;
}

export const DEFAULT_NOISE_SUPPRESSION: NoiseSuppressionConfig = {
  mode: "standard",
  strength: 85,
};

export function sanitizeNoiseSuppressionConfig(
  raw: Partial<NoiseSuppressionConfig> | null | undefined,
): NoiseSuppressionConfig {
  const mode: NoiseSuppressionMode =
    raw?.mode === "off" || raw?.mode === "standard" || raw?.mode === "enhanced"
      ? raw.mode
      : DEFAULT_NOISE_SUPPRESSION.mode;
  const strength =
    typeof raw?.strength === "number" && Number.isFinite(raw.strength)
      ? Math.min(100, Math.max(0, Math.round(raw.strength)))
      : DEFAULT_NOISE_SUPPRESSION.strength;
  return { mode, strength };
}

export type BackgroundEffectMode = "none" | "blur" | "image";

export interface BackgroundEffectConfig {
  mode: BackgroundEffectMode;
  blurRadius: number;
  imageUrl: string | null;
  presetId: string | null;
}

export interface PreJoinMediaConfig {
  audioEnabled: boolean;
  videoEnabled: boolean;
  audioInputDeviceId: string;
  audioInputDeviceLabel?: string;
  videoInputDeviceId: string;
  videoInputDeviceLabel?: string;
  audioOutputDeviceId: string;
  audioOutputDeviceLabel?: string;
  backgroundEffect: BackgroundEffectConfig;
  noiseSuppression: NoiseSuppressionConfig;
  micVolumePercent?: number;
  screenShareAudioVolumePercent?: number;
  cameraStream?: VideoStreamConfig;
  screenShareStream?: VideoStreamConfig;
  micHotkeys?: MicHotkeysConfig;
}

const LEGACY_PRESET_MIGRATION: Record<string, string> = {
  "studio-indigo": "serious-branded-studio",
  "/backgrounds/studio-indigo.png": "serious-branded-studio",
  "office-soft": "serious-modern-office",
  "/backgrounds/office-soft.png": "serious-modern-office",
  "warm-minimal": "serious-architectural-minimal",
  "/backgrounds/warm-minimal.png": "serious-architectural-minimal",
  "dark-boardroom": "serious-executive-boardroom",
  "/backgrounds/dark-boardroom.png": "serious-executive-boardroom",
};

export function sanitizeBackgroundEffectForAudience(
  effect: BackgroundEffectConfig,
  allowMemePack: boolean,
): BackgroundEffectConfig {
  if (allowMemePack || effect.mode !== "image") return effect;
  if (isMemeVirtualBackground(effect.presetId) || isMemeVirtualBackground(effect.imageUrl)) {
    return { mode: "none", blurRadius: effect.blurRadius, imageUrl: null, presetId: null };
  }
  return effect;
}

export const DEFAULT_BACKGROUND_EFFECT: BackgroundEffectConfig = {
  mode: "none",
  blurRadius: 10,
  imageUrl: null,
  presetId: null,
};

export const DEFAULT_MEDIA_CONFIG: PreJoinMediaConfig = {
  audioEnabled: true,
  videoEnabled: true,
  audioInputDeviceId: "",
  audioInputDeviceLabel: "",
  videoInputDeviceId: "",
  videoInputDeviceLabel: "",
  audioOutputDeviceId: "",
  audioOutputDeviceLabel: "",
  backgroundEffect: { ...DEFAULT_BACKGROUND_EFFECT },
  noiseSuppression: { ...DEFAULT_NOISE_SUPPRESSION },
  micVolumePercent: AUDIO_VOLUME_DEFAULT_PERCENT,
  screenShareAudioVolumePercent: 100,
  cameraStream: { ...DEFAULT_CAMERA_STREAM_CONFIG },
  screenShareStream: { ...DEFAULT_SCREEN_STREAM_CONFIG },
  micHotkeys: { ...DEFAULT_MIC_HOTKEYS },
};

const STORAGE_KEY = "lsm_comms_media_prefs";
export const MEDIA_CONFIG_UPDATED_EVENT = "lsm:media-config-updated";
const MAX_PERSISTED_DATA_URL_LENGTH = 256 * 1024;
const MEDIA_CONFIG_SAVE_DEBOUNCE_MS = 250;

function sanitizeBackgroundEffect(
  raw: Partial<BackgroundEffectConfig> | null | undefined,
  forPersistence: boolean,
): BackgroundEffectConfig {
  const mode: BackgroundEffectMode =
    raw?.mode === "blur" || raw?.mode === "image" || raw?.mode === "none" ? raw.mode : "none";
  const blurRadius =
    typeof raw?.blurRadius === "number" && Number.isFinite(raw.blurRadius) && raw.blurRadius > 0
      ? Math.min(40, Math.max(2, Math.round(raw.blurRadius)))
      : 10;
  const imageUrl = typeof raw?.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl : null;
  const presetId = typeof raw?.presetId === "string" && raw.presetId.trim() ? raw.presetId : null;
  if (mode === "image") {
    if (!imageUrl) return { mode: "none", blurRadius, imageUrl: null, presetId: null };
    const migratedId =
      (presetId && LEGACY_PRESET_MIGRATION[presetId]) || LEGACY_PRESET_MIGRATION[imageUrl] || null;
    const preset =
      findVirtualBackgroundPreset(migratedId ?? presetId ?? imageUrl) ??
      findVirtualBackgroundPreset(imageUrl);
    if (preset) return { mode: "image", blurRadius, imageUrl: preset.url, presetId: preset.id };
    if (
      imageUrl.startsWith("blob:") ||
      (forPersistence &&
        imageUrl.startsWith("data:") &&
        imageUrl.length > MAX_PERSISTED_DATA_URL_LENGTH)
    ) {
      return { mode: "none", blurRadius, imageUrl: null, presetId: null };
    }
    return { mode: "image", blurRadius, imageUrl, presetId };
  }
  return { mode: mode === "blur" ? "blur" : "none", blurRadius, imageUrl: null, presetId: null };
}

function defaultMediaSnapshot(): PreJoinMediaConfig {
  return {
    ...DEFAULT_MEDIA_CONFIG,
    backgroundEffect: { ...DEFAULT_BACKGROUND_EFFECT },
    noiseSuppression: { ...DEFAULT_NOISE_SUPPRESSION },
    cameraStream: { ...DEFAULT_CAMERA_STREAM_CONFIG },
    screenShareStream: { ...DEFAULT_SCREEN_STREAM_CONFIG },
    micHotkeys: { ...DEFAULT_MIC_HOTKEYS },
  };
}

function normalizeMediaConfig(raw: Partial<PreJoinMediaConfig>): PreJoinMediaConfig {
  const audioInputDeviceId =
    typeof raw.audioInputDeviceId === "string" ? raw.audioInputDeviceId : "";
  const videoInputDeviceId =
    typeof raw.videoInputDeviceId === "string" ? raw.videoInputDeviceId : "";
  const audioOutputDeviceId =
    typeof raw.audioOutputDeviceId === "string" ? raw.audioOutputDeviceId : "";
  return {
    audioEnabled:
      typeof raw.audioEnabled === "boolean" ? raw.audioEnabled : DEFAULT_MEDIA_CONFIG.audioEnabled,
    videoEnabled:
      typeof raw.videoEnabled === "boolean" ? raw.videoEnabled : DEFAULT_MEDIA_CONFIG.videoEnabled,
    audioInputDeviceId,
    audioInputDeviceLabel:
      audioInputDeviceId && typeof raw.audioInputDeviceLabel === "string"
        ? raw.audioInputDeviceLabel.trim()
        : "",
    videoInputDeviceId,
    videoInputDeviceLabel:
      videoInputDeviceId && typeof raw.videoInputDeviceLabel === "string"
        ? raw.videoInputDeviceLabel.trim()
        : "",
    audioOutputDeviceId,
    audioOutputDeviceLabel:
      audioOutputDeviceId && typeof raw.audioOutputDeviceLabel === "string"
        ? raw.audioOutputDeviceLabel.trim()
        : "",
    backgroundEffect: sanitizeBackgroundEffect(raw.backgroundEffect, true),
    noiseSuppression: sanitizeNoiseSuppressionConfig(raw.noiseSuppression),
    micVolumePercent: clampAudioVolumePercent(raw.micVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT),
    screenShareAudioVolumePercent:
      typeof raw.screenShareAudioVolumePercent === "number" &&
      Number.isFinite(raw.screenShareAudioVolumePercent)
        ? Math.min(150, Math.max(0, Math.round(raw.screenShareAudioVolumePercent)))
        : 100,
    cameraStream: sanitizeVideoStreamConfig(raw.cameraStream, DEFAULT_CAMERA_STREAM_CONFIG),
    screenShareStream: sanitizeVideoStreamConfig(
      raw.screenShareStream,
      DEFAULT_SCREEN_STREAM_CONFIG,
    ),
    micHotkeys: sanitizeMicHotkeysConfig(raw.micHotkeys),
  };
}

let pendingMediaConfigJson: string | null = null;
let mediaConfigTimer: ReturnType<typeof setTimeout> | null = null;
let flushListenersAttached = false;

export function flushMediaConfig(): void {
  if (mediaConfigTimer !== null) {
    clearTimeout(mediaConfigTimer);
    mediaConfigTimer = null;
  }
  if (pendingMediaConfigJson === null || typeof window === "undefined") {
    pendingMediaConfigJson = null;
    return;
  }
  const payload = pendingMediaConfigJson;
  pendingMediaConfigJson = null;
  try {
    window.localStorage.setItem(STORAGE_KEY, payload);
  } catch {
    /* ignore */
  }
}

function ensureFlushListeners(): void {
  if (
    flushListenersAttached ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  )
    return;
  flushListenersAttached = true;
  window.addEventListener("pagehide", flushMediaConfig);
  window.addEventListener("beforeunload", flushMediaConfig);
}

export function loadSavedMediaConfig(): PreJoinMediaConfig {
  if (typeof window === "undefined") return defaultMediaSnapshot();
  try {
    const raw = pendingMediaConfigJson ?? window.localStorage.getItem(STORAGE_KEY);
    return raw
      ? normalizeMediaConfig(JSON.parse(raw) as Partial<PreJoinMediaConfig>)
      : defaultMediaSnapshot();
  } catch {
    return defaultMediaSnapshot();
  }
}

export function saveMediaConfig(cfg: PreJoinMediaConfig): void {
  if (typeof window === "undefined") return;
  ensureFlushListeners();
  const normalized = normalizeMediaConfig(cfg);
  try {
    pendingMediaConfigJson = JSON.stringify(normalized);
  } catch {
    return;
  }
  if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent(MEDIA_CONFIG_UPDATED_EVENT, { detail: normalized }));
  }
  if (mediaConfigTimer !== null) clearTimeout(mediaConfigTimer);
  mediaConfigTimer = setTimeout(() => {
    flushMediaConfig();
  }, MEDIA_CONFIG_SAVE_DEBOUNCE_MS);
  (mediaConfigTimer as unknown as { unref?: () => void }).unref?.();
}

const ACTIVE_CALL_RECOVERY_KEY = "lsm_comms_active_call_recovery_v1";
const ACTIVE_CALL_RECOVERY_TTL_MS = 2 * 60 * 60 * 1000;

export interface ActiveCallRecoveryRecord {
  kind: "direct_call" | "meeting" | "guest_meeting";
  callId?: string;
  meetingId: string;
  guestChatToken?: string;
  mediaConfig: PreJoinMediaConfig;
  savedAt: number;
}

export function saveActiveCallRecovery(record: Omit<ActiveCallRecoveryRecord, "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      ACTIVE_CALL_RECOVERY_KEY,
      JSON.stringify({ ...record, savedAt: Date.now() } satisfies ActiveCallRecoveryRecord),
    );
  } catch {
    /* ignore */
  }
}

export function loadActiveCallRecovery(): ActiveCallRecoveryRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_CALL_RECOVERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveCallRecoveryRecord>;
    const validKind =
      parsed?.kind === "direct_call" ||
      parsed?.kind === "meeting" ||
      parsed?.kind === "guest_meeting";
    if (
      !validKind ||
      typeof parsed.meetingId !== "string" ||
      !parsed.meetingId ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > ACTIVE_CALL_RECOVERY_TTL_MS
    ) {
      window.sessionStorage.removeItem(ACTIVE_CALL_RECOVERY_KEY);
      return null;
    }
    return parsed as ActiveCallRecoveryRecord;
  } catch {
    return null;
  }
}

export function clearActiveCallRecovery(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(ACTIVE_CALL_RECOVERY_KEY);
  } catch {
    /* ignore */
  }
}

export function updateActiveCallRecoveryMediaConfig(mediaConfig: PreJoinMediaConfig): void {
  const existing = loadActiveCallRecovery();
  if (!existing) return;
  saveActiveCallRecovery({
    kind: existing.kind,
    callId: existing.callId,
    meetingId: existing.meetingId,
    guestChatToken: existing.guestChatToken,
    mediaConfig: normalizeMediaConfig(mediaConfig),
  });
}

export function mergeRecoveredCallMediaConfig(
  recovered: PreJoinMediaConfig,
  saved: PreJoinMediaConfig = loadSavedMediaConfig(),
): PreJoinMediaConfig {
  return normalizeMediaConfig({
    ...saved,
    ...recovered,
    audioInputDeviceId: saved.audioInputDeviceId || recovered.audioInputDeviceId,
    audioInputDeviceLabel: saved.audioInputDeviceId
      ? saved.audioInputDeviceLabel
      : recovered.audioInputDeviceLabel,
    audioOutputDeviceId: saved.audioOutputDeviceId || recovered.audioOutputDeviceId,
    audioOutputDeviceLabel: saved.audioOutputDeviceId
      ? saved.audioOutputDeviceLabel
      : recovered.audioOutputDeviceLabel,
    videoInputDeviceId: saved.videoInputDeviceId || recovered.videoInputDeviceId,
    videoInputDeviceLabel: saved.videoInputDeviceId
      ? saved.videoInputDeviceLabel
      : recovered.videoInputDeviceLabel,
  });
}
