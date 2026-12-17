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
  nsStrength: "lsm_comms_noise_suppression_strength_v1",
  video: "lsm_comms_video_stream_config_v1",
  micHotkeys: "lsm_comms_mic_hotkeys_v1",
  soundEnabled: "lsm_comms_sound_enabled_v1",
  calendarView: "lsm_comms_calendar_view_mode_v1",
  mailDensity: "lsm_comms_mail_density_v1",
  micVolume: "lsm_comms_outgoing_mic_volume_v1",
  audioOutput: "lsm_comms_audio_output_pref_v1",
  virtualBgId: "lsm_comms_virtual_bg_id_v1",
  pushPrefs: "lsm_comms_push_prefs_v1",
  bgServiceEnabled: "lsm_comms_bg_service_enabled_v1",
  deviceId: "lsm_comms_mobile_device_id_v1",
} as const;

export type MobileNoiseSuppressionMode = "off" | "standard" | "enhanced";
export const DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE: MobileNoiseSuppressionMode = "standard";

export type MobileCalendarViewMode = "agenda" | "month" | "week";
export type MobileMailDensity = "comfortable" | "compact";
export type MobileAudioOutputPreference = "speaker" | "earpiece" | "auto";

export interface MobilePushPrefs {
  notifyCalls: boolean;
  notifyMessages: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
  privacyHideContent: boolean;
}

export const DEFAULT_MOBILE_PUSH_PREFS: MobilePushPrefs = {
  notifyCalls: true,
  notifyMessages: true,
  notifyMail: true,
  notifyMeetings: true,
  privacyHideContent: false,
};

export interface ActiveCallRecoveryState {
  kind: "direct_call" | "meeting";
  callId?: string;
  meetingId: string;
  initialAudio: boolean;
  initialVideo: boolean;
  savedAt: number;
}

const mem = new Map<string, string>();
let soundEnabledCache = true;
const soundListeners = new Set<(enabled: boolean) => void>();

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

function notifySoundEnabled(enabled: boolean): void {
  soundEnabledCache = enabled;
  for (const cb of soundListeners) {
    try {
      cb(enabled);
    } catch {
      /* ignore */
    }
  }
}

export const isSoundEnabledSync = (): boolean => soundEnabledCache;

export function subscribeSoundEnabled(cb: (enabled: boolean) => void): () => void {
  soundListeners.add(cb);
  return () => {
    soundListeners.delete(cb);
  };
}

export async function getSoundEnabled(): Promise<boolean> {
  const raw = await readKey(K.soundEnabled);
  const enabled = raw !== "0" && raw !== "false";
  soundEnabledCache = enabled;
  return enabled;
}

export async function saveSoundEnabled(enabled: boolean): Promise<boolean> {
  const safe = Boolean(enabled);
  notifySoundEnabled(safe);
  await writeKey(K.soundEnabled, safe ? "1" : "0");
  return safe;
}

export async function getCalendarViewMode(): Promise<MobileCalendarViewMode> {
  const raw = await readKey(K.calendarView);
  return raw === "agenda" || raw === "month" || raw === "week" ? raw : "agenda";
}
export const saveCalendarViewMode = (mode: MobileCalendarViewMode): Promise<void> =>
  writeKey(K.calendarView, mode);

export async function getMailDensity(): Promise<MobileMailDensity> {
  const raw = await readKey(K.mailDensity);
  return raw === "comfortable" || raw === "compact" ? raw : "comfortable";
}
export const saveMailDensity = (density: MobileMailDensity): Promise<void> =>
  writeKey(K.mailDensity, density);

const clampInt = (n: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;

export async function getDefaultOutgoingMicVolume(): Promise<number> {
  const raw = await readKey(K.micVolume);
  return raw === null ? 100 : clampInt(Number(raw), 10, 150, 100);
}
export async function saveDefaultOutgoingMicVolume(volume: number): Promise<number> {
  const clamped = clampInt(volume, 10, 150, 100);
  await writeKey(K.micVolume, String(clamped));
  return clamped;
}

export async function getNoiseSuppressionStrength(): Promise<number> {
  const raw = await readKey(K.nsStrength);
  return raw === null ? 80 : clampInt(Number(raw), 0, 100, 80);
}
export async function saveNoiseSuppressionStrength(strength: number): Promise<number> {
  const clamped = clampInt(strength, 0, 100, 80);
  await writeKey(K.nsStrength, String(clamped));
  return clamped;
}

export async function getAudioOutputPreference(): Promise<MobileAudioOutputPreference> {
  const raw = await readKey(K.audioOutput);
  return raw === "speaker" || raw === "earpiece" || raw === "auto" ? raw : "auto";
}
export const saveAudioOutputPreference = (pref: MobileAudioOutputPreference): Promise<void> =>
  writeKey(K.audioOutput, pref);

export async function getVirtualBackgroundId(): Promise<string | null> {
  const raw = await readKey(K.virtualBgId);
  return raw?.trim() ? raw.trim() : null;
}
export const saveVirtualBackgroundId = (id: string | null): Promise<void> =>
  writeKey(K.virtualBgId, id?.trim() || null);

export async function getPushPrefs(): Promise<MobilePushPrefs> {
  const raw = await readKey(K.pushPrefs);
  if (!raw) return { ...DEFAULT_MOBILE_PUSH_PREFS };
  try {
    const p = JSON.parse(raw) as Partial<MobilePushPrefs>;
    return {
      notifyCalls: p.notifyCalls !== false,
      notifyMessages: p.notifyMessages !== false,
      notifyMail: p.notifyMail !== false,
      notifyMeetings: p.notifyMeetings !== false,
      privacyHideContent: Boolean(p.privacyHideContent),
    };
  } catch {
    return { ...DEFAULT_MOBILE_PUSH_PREFS };
  }
}

export async function savePushPrefs(prefs: Partial<MobilePushPrefs>): Promise<MobilePushPrefs> {
  const current = await getPushPrefs();
  const next: MobilePushPrefs = {
    notifyCalls: prefs.notifyCalls ?? current.notifyCalls,
    notifyMessages: prefs.notifyMessages ?? current.notifyMessages,
    notifyMail: prefs.notifyMail ?? current.notifyMail,
    notifyMeetings: prefs.notifyMeetings ?? current.notifyMeetings,
    privacyHideContent: prefs.privacyHideContent ?? current.privacyHideContent,
  };
  await writeKey(K.pushPrefs, JSON.stringify(next));
  return next;
}

export async function getBackgroundServiceEnabled(): Promise<boolean> {
  const raw = await readKey(K.bgServiceEnabled);
  return raw !== "0";
}

export async function saveBackgroundServiceEnabled(enabled: boolean): Promise<boolean> {
  await writeKey(K.bgServiceEnabled, enabled ? "1" : "0");
  return enabled;
}

export async function getOrCreateMobileDeviceId(): Promise<string> {
  const existing = await readKey(K.deviceId);
  if (existing?.trim()) return existing.trim();
  const nextId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await writeKey(K.deviceId, nextId);
  return nextId;
}
