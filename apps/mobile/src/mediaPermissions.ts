import { Linking } from "react-native";

export type MediaPermissionState = "granted" | "denied" | "blocked";

export interface MediaPermissionsResult {
  audio: MediaPermissionState;
  camera: MediaPermissionState;
  bluetooth: MediaPermissionState;
}

export interface RequestMediaPermissionsOptions {
  needAudio?: boolean;
  needCamera?: boolean;
}

export async function requestMeetingMediaPermissions(
  _opts?: RequestMediaPermissionsOptions,
): Promise<MediaPermissionsResult> {
  // iOS prompts via native WebRTC/LiveKit Info.plist permissions on track capture.
  return { audio: "granted", camera: "granted", bluetooth: "granted" };
}

export async function ensureMicrophonePermission(): Promise<MediaPermissionState> {
  return "granted";
}

export async function ensureBluetoothConnectPermission(): Promise<MediaPermissionState> {
  return "granted";
}

export async function openAppPermissionSettings(): Promise<void> {
  await Linking.openSettings().catch(() => {});
}
