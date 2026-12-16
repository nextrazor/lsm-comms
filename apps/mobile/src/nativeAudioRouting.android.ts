import { AudioSession } from "@livekit/react-native";
import { NativeEventEmitter, NativeModules } from "react-native";
import {
  type AudioOutputDeviceInfo,
  type AudioRouteSnapshot,
  buildAudioDevicesFromIds,
  buildFallbackAudioDevices,
  buildMobileAudioSessionConfig,
  formatAudioRouteLongLabel,
  inferAudioOutputKind,
  resolveEffectiveAudioRoute,
} from "./audioRouting";
import { registerNativeCallTonePlayer, setMobileCallAudioActive } from "./callAudioState";
import type { MobileAudioOutputPreference } from "./storage";

interface RawNativeDevice {
  id?: unknown;
  kind?: unknown;
  label?: unknown;
  isActive?: unknown;
}

interface RawNativeSnapshot {
  activeId?: unknown;
  activeKind?: unknown;
  activeLabel?: unknown;
  devices?: unknown;
  hasBluetoothPermission?: unknown;
  hasRecordAudioPermission?: unknown;
  isMicrophoneMute?: unknown;
  audioMode?: unknown;
  sessionActive?: unknown;
}

interface NativeLsmAudioRoute {
  startCallAudioSession(preferredRoute: string): Promise<RawNativeSnapshot>;
  recoverCallAudioSession(
    preferredRoute: string,
    manualId: string | null,
  ): Promise<RawNativeSnapshot>;
  stopCallAudioSession(): Promise<boolean>;
  getAudioRouteState(): Promise<RawNativeSnapshot>;
  selectAudioDevice(deviceIdOrKind: string): Promise<RawNativeSnapshot>;
  ensureMicUnmuted(): Promise<RawNativeSnapshot>;
  playCallTone(toneType: string): void;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const nativeAudioRoute = NativeModules.LsmAudioRoute as NativeLsmAudioRoute | undefined;

let emitter: NativeEventEmitter | null = null;
let fallbackPref: MobileAudioOutputPreference = "auto";
let fallbackManualId: string | null = null;

function getEmitter(): NativeEventEmitter | null {
  if (!nativeAudioRoute) return null;
  if (!emitter) {
    emitter = new NativeEventEmitter(nativeAudioRoute);
  }
  return emitter;
}

function normalizeNativeSnapshot(raw: RawNativeSnapshot | null | undefined): AudioRouteSnapshot {
  const activeId = typeof raw?.activeId === "string" && raw.activeId ? raw.activeId : "speaker";
  const activeKind = inferAudioOutputKind(
    typeof raw?.activeKind === "string" && raw.activeKind ? raw.activeKind : activeId,
  );
  const activeLabel =
    typeof raw?.activeLabel === "string" && raw.activeLabel
      ? raw.activeLabel
      : formatAudioRouteLongLabel(activeKind);

  const rawDevices = Array.isArray(raw?.devices) ? (raw.devices as RawNativeDevice[]) : [];
  const devices: AudioOutputDeviceInfo[] = rawDevices
    .map((item): AudioOutputDeviceInfo | null => {
      const id = typeof item?.id === "string" && item.id ? item.id : null;
      if (!id) return null;
      const kind = inferAudioOutputKind(
        typeof item.kind === "string" && item.kind ? item.kind : id,
      );
      const label =
        typeof item.label === "string" && item.label.trim()
          ? item.label.trim()
          : formatAudioRouteLongLabel(kind);
      return {
        id,
        kind,
        label,
        isActive: item.isActive === true || id.toLowerCase() === activeId.toLowerCase(),
      };
    })
    .filter((d): d is AudioOutputDeviceInfo => d !== null);

  return {
    activeId,
    activeKind,
    activeLabel,
    devices: devices.length > 0 ? devices : buildFallbackAudioDevices(activeId),
    hasBluetoothPermission: raw?.hasBluetoothPermission !== false,
    hasRecordAudioPermission: raw?.hasRecordAudioPermission !== false,
    isMicrophoneMute: raw?.isMicrophoneMute === true,
    audioMode: typeof raw?.audioMode === "number" ? raw.audioMode : 0,
    sessionActive: raw?.sessionActive === true,
  };
}

async function readFallbackSnapshot(): Promise<AudioRouteSnapshot> {
  const outputs = await AudioSession.getAudioOutputs().catch(() => []);
  const effectiveOutputs = outputs.length > 0 ? outputs : ["speaker", "earpiece"];
  const activeId = resolveEffectiveAudioRoute({
    availableOutputs: effectiveOutputs,
    manualRoute: fallbackManualId,
    pref: fallbackPref,
  });
  const activeKind = inferAudioOutputKind(activeId);
  return {
    activeId,
    activeKind,
    activeLabel: formatAudioRouteLongLabel(activeId),
    devices: buildAudioDevicesFromIds(effectiveOutputs, activeId),
    hasBluetoothPermission: true,
    hasRecordAudioPermission: true,
    isMicrophoneMute: false,
    audioMode: 3,
    sessionActive: true,
  };
}

export async function startCallAudioRouting(
  pref: MobileAudioOutputPreference,
): Promise<AudioRouteSnapshot> {
  fallbackPref = pref;
  fallbackManualId = null;
  setMobileCallAudioActive(true);
  if (nativeAudioRoute) {
    const raw = await nativeAudioRoute.startCallAudioSession(pref);
    return normalizeNativeSnapshot(raw);
  }
  await AudioSession.configureAudio(buildMobileAudioSessionConfig(pref))
    .then(() => AudioSession.startAudioSession())
    .catch(() => {});
  return readFallbackSnapshot();
}

export async function recoverCallAudioRouting(
  pref: MobileAudioOutputPreference,
  manualDeviceId: string | null,
): Promise<AudioRouteSnapshot> {
  fallbackPref = pref;
  fallbackManualId = manualDeviceId;
  setMobileCallAudioActive(true);
  if (nativeAudioRoute) {
    const raw = await nativeAudioRoute.recoverCallAudioSession(pref, manualDeviceId);
    return normalizeNativeSnapshot(raw);
  }
  await AudioSession.configureAudio(buildMobileAudioSessionConfig(pref))
    .then(() => AudioSession.startAudioSession())
    .catch(() => {});
  const snap = await readFallbackSnapshot();
  if (manualDeviceId && snap.devices.some((d) => d.id === manualDeviceId)) {
    await AudioSession.selectAudioOutput(manualDeviceId).catch(() => {});
  }
  return snap;
}

export async function stopCallAudioRouting(): Promise<void> {
  setMobileCallAudioActive(false);
  fallbackManualId = null;
  if (nativeAudioRoute) {
    await nativeAudioRoute.stopCallAudioSession().catch(() => {});
    return;
  }
  await AudioSession.stopAudioSession().catch(() => {});
}

export async function getCallAudioRouteState(): Promise<AudioRouteSnapshot> {
  if (nativeAudioRoute) {
    const raw = await nativeAudioRoute.getAudioRouteState();
    return normalizeNativeSnapshot(raw);
  }
  return readFallbackSnapshot();
}

export async function selectCallAudioDevice(deviceId: string): Promise<AudioRouteSnapshot> {
  fallbackManualId = deviceId;
  if (nativeAudioRoute) {
    const raw = await nativeAudioRoute.selectAudioDevice(deviceId);
    return normalizeNativeSnapshot(raw);
  }
  await AudioSession.selectAudioOutput(deviceId).catch(() => {});
  return readFallbackSnapshot();
}

export async function ensureCallMicUnmuted(): Promise<void> {
  if (nativeAudioRoute) {
    await nativeAudioRoute.ensureMicUnmuted().catch(() => {});
  }
}

export function subscribeCallAudioRouteChanges(
  listener: (snapshot: AudioRouteSnapshot) => void,
): () => void {
  const em = getEmitter();
  if (!em) return () => {};
  const sub = em.addListener("lsmAudioRouteChanged", (raw: RawNativeSnapshot) => {
    listener(normalizeNativeSnapshot(raw));
  });
  return () => {
    sub.remove();
  };
}

function playNativeCallTone(profile: string): boolean {
  if (!nativeAudioRoute) return false;
  try {
    nativeAudioRoute.playCallTone(profile);
    return true;
  } catch {
    return false;
  }
}

registerNativeCallTonePlayer(playNativeCallTone);
