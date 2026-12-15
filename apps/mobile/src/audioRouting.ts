import type { MobileAudioOutputPreference } from "./storage";
import type { IoniconName } from "./ui";

export type AndroidAudioOutputKind = "bluetooth" | "headset" | "speaker" | "earpiece";

export const AUDIO_RECOVERY_RETRY_DELAYS_MS = [350, 1200, 2600] as const;

/**
 * Always keeps Bluetooth and wired headsets ahead of built-in speaker/earpiece so
 * Android AudioSwitch automatically detects and routes calls to connected headphones.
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
      // AudioSwitch maintains Bluetooth SCO microphone & headset audio routing.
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
    const exact = availableOutputs.find((o) => o.toLowerCase() === candidate);
    if (exact) return exact;
  }
  if (availableOutputs.length > 0) {
    if (pref === "earpiece" && availableOutputs.includes("default")) return "default";
    if (pref !== "earpiece" && availableOutputs.includes("force_speaker")) return "force_speaker";
    return availableOutputs[0] ?? (pref === "earpiece" ? "earpiece" : "speaker");
  }
  return pref === "earpiece" ? "earpiece" : "speaker";
}

export function formatAudioRouteShortLabel(deviceId: string): string {
  const lower = deviceId.toLowerCase();
  if (lower.includes("bluetooth")) return "BT";
  if (lower.includes("headset") || lower.includes("wired")) return "Наушн.";
  if (lower === "earpiece" || lower === "default") return "Телефон";
  return "Динамик";
}

export function formatAudioRouteIcon(deviceId: string): IoniconName {
  const lower = deviceId.toLowerCase();
  if (lower.includes("bluetooth")) return "bluetooth";
  if (lower.includes("headset") || lower.includes("wired")) return "headset-outline";
  if (lower === "earpiece" || lower === "default") return "ear-outline";
  return "volume-high-outline";
}

export function isHeadsetRoute(deviceId: string): boolean {
  const lower = deviceId.toLowerCase();
  return lower.includes("bluetooth") || lower.includes("headset") || lower.includes("wired");
}
