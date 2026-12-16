import { AudioSession } from "@livekit/react-native";
import {
  type AudioRouteSnapshot,
  buildAudioDevicesFromIds,
  buildMobileAudioSessionConfig,
  formatAudioRouteLongLabel,
  inferAudioOutputKind,
  resolveEffectiveAudioRoute,
} from "./audioRouting";
import { setMobileCallAudioActive } from "./callAudioState";
import type { MobileAudioOutputPreference } from "./storage";

let currentPref: MobileAudioOutputPreference = "auto";
let currentManualId: string | null = null;

async function readIosSnapshot(): Promise<AudioRouteSnapshot> {
  const outputs = await AudioSession.getAudioOutputs().catch(() => ["default", "force_speaker"]);
  const activeId = resolveEffectiveAudioRoute({
    availableOutputs: outputs,
    manualRoute: currentManualId,
    pref: currentPref,
  });
  const activeKind = inferAudioOutputKind(activeId);
  return {
    activeId,
    activeKind,
    activeLabel: formatAudioRouteLongLabel(activeId),
    devices: buildAudioDevicesFromIds(outputs, activeId),
    hasBluetoothPermission: true,
    hasRecordAudioPermission: true,
    isMicrophoneMute: false,
    audioMode: 0,
    sessionActive: true,
  };
}

export async function startCallAudioRouting(
  pref: MobileAudioOutputPreference,
): Promise<AudioRouteSnapshot> {
  currentPref = pref;
  currentManualId = null;
  setMobileCallAudioActive(true);
  await AudioSession.configureAudio(buildMobileAudioSessionConfig(pref))
    .then(() => AudioSession.startAudioSession())
    .catch(() => {});
  const snap = await readIosSnapshot();
  if (snap.devices.some((d) => d.id === snap.activeId)) {
    await AudioSession.selectAudioOutput(snap.activeId).catch(() => {});
  }
  return snap;
}

export async function recoverCallAudioRouting(
  pref: MobileAudioOutputPreference,
  manualDeviceId: string | null,
): Promise<AudioRouteSnapshot> {
  currentPref = pref;
  currentManualId = manualDeviceId;
  setMobileCallAudioActive(true);
  await AudioSession.configureAudio(buildMobileAudioSessionConfig(pref))
    .then(() => AudioSession.startAudioSession())
    .catch(() => {});
  const snap = await readIosSnapshot();
  if (snap.devices.some((d) => d.id === snap.activeId)) {
    await AudioSession.selectAudioOutput(snap.activeId).catch(() => {});
  }
  return snap;
}

export async function stopCallAudioRouting(): Promise<void> {
  setMobileCallAudioActive(false);
  currentManualId = null;
  await AudioSession.stopAudioSession().catch(() => {});
}

export async function getCallAudioRouteState(): Promise<AudioRouteSnapshot> {
  return readIosSnapshot();
}

export async function selectCallAudioDevice(deviceId: string): Promise<AudioRouteSnapshot> {
  currentManualId = deviceId;
  await AudioSession.selectAudioOutput(deviceId).catch(() => {});
  return readIosSnapshot();
}

export async function ensureCallMicUnmuted(): Promise<void> {
  // Handled by iOS AVAudioSession natively.
}

export function subscribeCallAudioRouteChanges(
  _listener: (snapshot: AudioRouteSnapshot) => void,
): () => void {
  return () => {};
}
