import {
  DEFAULT_MIC_HOTKEYS,
  type MicHotkeysConfig,
  type PublicUser,
  sanitizeMicHotkeysConfig,
  normalizeServerUrl as sharedNormalizeUrl,
} from "@lsm/shared/client";
import * as SecureStore from "expo-secure-store";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
  sanitizeMobileVideoStreamConfig,
} from "./videoPresets";

export const DEFAULT_SERVER_URL = "https://comms.countryclub.dev";
const K = {
  url: "lsm_comms_server_url",
  token: "lsm_comms_auth_token",
  user: "lsm_comms_cached_user_v1",
  call: "lsm_comms_active_call_recovery_v1",
  ns: "lsm_comms_noise_suppression_mode_v1",
  video: "lsm_comms_video_stream_config_v1",
  micHotkeys: "lsm_comms_mic_hotkeys_v1",
} as const;
export type MobileNoiseSuppressionMode = "off" | "standard" | "enhanced";
export const DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE: MobileNoiseSuppressionMode = "standard";
export interface ActiveCallRecoveryState {
  kind: "direct_call" | "meeting";
  callId?: string;
  meetingId: string;
  initialAudio: boolean;
  initialVideo: boolean;
  savedAt: number;
}

const mem = new Map<string, string>();
export const normalizeServerUrl = (raw: string): string =>
  sharedNormalizeUrl(raw, DEFAULT_SERVER_URL);
async function readKey(k: string): Promise<string | null> {
  try {
    const v = await SecureStore.getItemAsync(k);
    if (v !== null) return v;
  } catch {
    /* fallback */
  }
  return mem.get(k) ?? null;
}
async function writeKey(k: string, v: string | null): Promise<void> {
  if (v === null) {
    mem.delete(k);
    try {
      await SecureStore.deleteItemAsync(k);
    } catch {
      /* ignore */
    }
    return;
  }
  mem.set(k, v);
  try {
    await SecureStore.setItemAsync(k, v);
  } catch {
    /* ignore */
  }
}
export async function getStoredServerUrl(): Promise<string> {
  const s = await readKey(K.url);
  if (!s) return DEFAULT_SERVER_URL;
  try {
    return normalizeServerUrl(s);
  } catch {
    return DEFAULT_SERVER_URL;
  }
}
export async function saveServerUrl(url: string): Promise<string> {
  const n = normalizeServerUrl(url);
  await writeKey(K.url, n);
  return n;
}
export const getStoredToken = () => readKey(K.token);
export const saveToken = (token: string | null) => writeKey(K.token, token);
export const saveActiveCallRecovery = (state: Omit<ActiveCallRecoveryState, "savedAt">) =>
  writeKey(K.call, JSON.stringify({ ...state, savedAt: Date.now() }));
export const clearActiveCallRecovery = () => writeKey(K.call, null);
export async function loadActiveCallRecovery(): Promise<ActiveCallRecoveryState | null> {
  const raw = await readKey(K.call);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<ActiveCallRecoveryState>;
    if (
      !p ||
      typeof p.savedAt !== "number" ||
      Date.now() - p.savedAt > 4 * 3600_000 ||
      !p.meetingId ||
      (p.kind !== "direct_call" && p.kind !== "meeting")
    ) {
      await clearActiveCallRecovery();
      return null;
    }
    return {
      kind: p.kind,
      callId: typeof p.callId === "string" ? p.callId : undefined,
      meetingId: p.meetingId,
      initialAudio: p.initialAudio !== false,
      initialVideo: Boolean(p.initialVideo),
      savedAt: p.savedAt,
    };
  } catch {
    await clearActiveCallRecovery();
    return null;
  }
}
export async function getNoiseSuppressionMode(): Promise<MobileNoiseSuppressionMode> {
  const raw = await readKey(K.ns);
  return raw === "off" || raw === "standard" || raw === "enhanced"
    ? raw
    : DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE;
}
export const saveNoiseSuppressionMode = (mode: MobileNoiseSuppressionMode) => writeKey(K.ns, mode);
export const buildMobileAudioCaptureOptions = (mode: MobileNoiseSuppressionMode) => ({
  echoCancellation: true,
  autoGainControl: true,
  noiseSuppression: mode !== "off",
  voiceIsolation: mode === "enhanced",
});
export async function getVideoStreamConfig(): Promise<MobileVideoStreamConfig> {
  const raw = await readKey(K.video);
  if (!raw) return { ...DEFAULT_MOBILE_VIDEO_STREAM_CONFIG };
  try {
    return sanitizeMobileVideoStreamConfig(JSON.parse(raw) as Partial<MobileVideoStreamConfig>);
  } catch {
    return { ...DEFAULT_MOBILE_VIDEO_STREAM_CONFIG };
  }
}
export const saveVideoStreamConfig = (config: MobileVideoStreamConfig) =>
  writeKey(K.video, JSON.stringify(sanitizeMobileVideoStreamConfig(config)));

export async function getMicHotkeysConfig(): Promise<MicHotkeysConfig> {
  const raw = await readKey(K.micHotkeys);
  if (!raw) return { ...DEFAULT_MIC_HOTKEYS };
  try {
    return sanitizeMicHotkeysConfig(JSON.parse(raw) as Partial<MicHotkeysConfig>);
  } catch {
    return { ...DEFAULT_MIC_HOTKEYS };
  }
}

export const saveMicHotkeysConfig = (config: MicHotkeysConfig) =>
  writeKey(K.micHotkeys, JSON.stringify(sanitizeMicHotkeysConfig(config)));

export async function getStoredUser(): Promise<PublicUser | null> {
  const raw = await readKey(K.user);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PublicUser>;
    return p && typeof p.id === "string" && typeof p.displayName === "string"
      ? (p as PublicUser)
      : null;
  } catch {
    return null;
  }
}

export const saveStoredUser = (user: PublicUser | null): Promise<void> =>
  writeKey(K.user, user ? JSON.stringify(user) : null);
