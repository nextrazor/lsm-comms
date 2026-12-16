import type { MobileAudioOutputPreference } from "./storage";
import type { IoniconName } from "./ui";

export type AndroidAudioOutputKind = "bluetooth" | "headset" | "speaker" | "earpiece";
export type AudioOutputKind = AndroidAudioOutputKind | "default" | "force_speaker";

export interface AudioOutputDeviceInfo {
  id: string;
  kind: AudioOutputKind;
  label: string;
  isActive: boolean;
}

export interface AudioRouteSnapshot {
  activeId: string;
  activeKind: AudioOutputKind;
  activeLabel: string;
  devices: AudioOutputDeviceInfo[];
  hasBluetoothPermission: boolean;
  hasRecordAudioPermission: boolean;
  isMicrophoneMute: boolean;
  audioMode: number;
  sessionActive: boolean;
}

export const AUDIO_RECOVERY_RETRY_DELAYS_MS = [350, 1200, 2600] as const;

/**
 * Always keeps Bluetooth and wired headsets ahead of built-in speaker/earpiece so
 * Android audio routing automatically detects and routes calls to connected headphones.
 */
export function buildAndroidPreferredOutputList(
  pref: MobileAudioOutputPreference,
): AndroidAudioOutputKind[] {
  if (pref === "earpiece") {
    return ["bluetooth", "headset", "earpiece", "speaker"];
  }
  return ["bluetooth", "headset", "speaker", "earpiece"];
}

export function buildMobileAudioSessionConfig(pref: MobileAudioOutputPreference) {
  return {
    android: {
      preferredOutputList: buildAndroidPreferredOutputList(pref),
      // Keep communication mode even when noise suppression is "off" so Android
      // maintains Bluetooth SCO microphone & headset audio routing.
      audioTypeOptions: {
        manageAudioFocus: true,
        audioMode: "inCommunication" as const,
        audioFocusMode: "gain" as const,
        audioStreamType: "voiceCall" as const,
        audioAttributesUsageType: "voiceCommunication" as const,
        audioAttributesContentType: "speech" as const,
      },
    },
    ios: {
      defaultOutput: (pref === "earpiece" ? "earpiece" : "speaker") as "earpiece" | "speaker",
    },
  };
}

export function inferAudioOutputKind(deviceIdOrKind: string): AudioOutputKind {
  const lower = deviceIdOrKind.trim().toLowerCase();
  if (lower === "default") return "default";
  if (lower === "force_speaker") return "force_speaker";
  if (lower.includes("bluetooth") || lower.endsWith(":bluetooth")) return "bluetooth";
  if (lower.includes("headset") || lower.includes("wired") || lower.includes("usb")) {
    return "headset";
  }
  if (lower.includes("earpiece")) return "earpiece";
  return "speaker";
}

export function resolveEffectiveAudioRoute(params: {
  availableOutputs: readonly string[];
  manualRoute: string | null;
  pref: MobileAudioOutputPreference;
}): string {
  const { availableOutputs, manualRoute, pref } = params;
  if (manualRoute && availableOutputs.includes(manualRoute)) {
    return manualRoute;
  }
  const preferredOrder: readonly string[] = buildAndroidPreferredOutputList(pref);
  for (const candidate of preferredOrder) {
    const exact = availableOutputs.find(
      (o) => o.toLowerCase() === candidate || inferAudioOutputKind(o) === candidate,
    );
    if (exact) return exact;
  }
  if (availableOutputs.length > 0) {
    if (pref === "earpiece" && availableOutputs.includes("default")) return "default";
    if (pref !== "earpiece" && availableOutputs.includes("force_speaker")) return "force_speaker";
    return availableOutputs[0] ?? (pref === "earpiece" ? "earpiece" : "speaker");
  }
  return pref === "earpiece" ? "earpiece" : "speaker";
}

export function formatAudioRouteShortLabel(deviceIdOrKind: string): string {
  const kind = inferAudioOutputKind(deviceIdOrKind);
  if (kind === "bluetooth") return "BT";
  if (kind === "headset") return "Наушн.";
  if (kind === "earpiece" || kind === "default") return "Телефон";
  return "Динамик";
}

export function formatAudioRouteLongLabel(deviceIdOrKind: string): string {
  const kind = inferAudioOutputKind(deviceIdOrKind);
  if (kind === "bluetooth") return "Bluetooth-гарнитура";
  if (kind === "headset") return "Проводная гарнитура";
  if (kind === "earpiece" || kind === "default") return "Телефон (ушной динамик)";
  if (kind === "speaker" || kind === "force_speaker") return "Громкая связь (динамик)";
  return deviceIdOrKind;
}

export function formatAudioRouteIcon(deviceIdOrKind: string): IoniconName {
  const kind = inferAudioOutputKind(deviceIdOrKind);
  if (kind === "bluetooth") return "bluetooth";
  if (kind === "headset") return "headset-outline";
  if (kind === "earpiece" || kind === "default") return "ear-outline";
  return "volume-high-outline";
}

export function isHeadsetRoute(deviceIdOrKind: string): boolean {
  const kind = inferAudioOutputKind(deviceIdOrKind);
  return kind === "bluetooth" || kind === "headset";
}

export function buildAudioDevicesFromIds(
  deviceIds: readonly string[],
  activeId: string,
): AudioOutputDeviceInfo[] {
  const seen = new Set<string>();
  const out: AudioOutputDeviceInfo[] = [];
  for (const rawId of deviceIds) {
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const kind = inferAudioOutputKind(id);
    out.push({
      id,
      kind,
      label: formatAudioRouteLongLabel(id),
      isActive: id.toLowerCase() === activeId.toLowerCase(),
    });
  }
  return out;
}

export function buildFallbackAudioDevices(activeId: string): AudioOutputDeviceInfo[] {
  return buildAudioDevicesFromIds(["speaker", "earpiece"], activeId);
}
