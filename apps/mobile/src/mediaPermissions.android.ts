import { Linking, type Permission, PermissionsAndroid, Platform } from "react-native";
import type {
  MediaPermissionState,
  MediaPermissionsResult,
  RequestMediaPermissionsOptions,
} from "./mediaPermissions";

export type { MediaPermissionState, MediaPermissionsResult, RequestMediaPermissionsOptions };

function mapAndroidResult(status: string | undefined): MediaPermissionState {
  if (status === PermissionsAndroid.RESULTS.GRANTED) return "granted";
  if (status === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return "blocked";
  return "denied";
}

function needsBluetoothConnectPermission(): boolean {
  return typeof Platform.Version === "number" && Platform.Version >= 31;
}

async function checkSinglePermission(perm: Permission): Promise<boolean> {
  try {
    return await PermissionsAndroid.check(perm);
  } catch {
    return false;
  }
}

async function checkMeetingMediaPermissions(): Promise<MediaPermissionsResult> {
  const [hasAudio, hasCamera, hasBluetooth] = await Promise.all([
    checkSinglePermission(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO),
    checkSinglePermission(PermissionsAndroid.PERMISSIONS.CAMERA),
    needsBluetoothConnectPermission()
      ? checkSinglePermission(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
      : Promise.resolve(true),
  ]);
  return {
    audio: hasAudio ? "granted" : "denied",
    camera: hasCamera ? "granted" : "denied",
    bluetooth: hasBluetooth ? "granted" : "denied",
  };
}

export async function requestMeetingMediaPermissions(
  opts?: RequestMediaPermissionsOptions,
): Promise<MediaPermissionsResult> {
  const needAudio = opts?.needAudio !== false;
  const needCamera = opts?.needCamera !== false;
  const current = await checkMeetingMediaPermissions();

  const toRequest: Permission[] = [];
  if (needAudio && current.audio !== "granted") {
    toRequest.push(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  }
  if (needCamera && current.camera !== "granted") {
    toRequest.push(PermissionsAndroid.PERMISSIONS.CAMERA);
  }
  if (needsBluetoothConnectPermission() && current.bluetooth !== "granted") {
    toRequest.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
  }

  if (toRequest.length === 0) {
    return current;
  }

  try {
    const res = await PermissionsAndroid.requestMultiple(toRequest);
    return {
      audio:
        current.audio === "granted"
          ? "granted"
          : needAudio
            ? mapAndroidResult(res[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO])
            : current.audio,
      camera:
        current.camera === "granted"
          ? "granted"
          : needCamera
            ? mapAndroidResult(res[PermissionsAndroid.PERMISSIONS.CAMERA])
            : current.camera,
      bluetooth:
        current.bluetooth === "granted"
          ? "granted"
          : needsBluetoothConnectPermission()
            ? mapAndroidResult(res[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT])
            : "granted",
    };
  } catch {
    return checkMeetingMediaPermissions();
  }
}

export async function ensureMicrophonePermission(): Promise<MediaPermissionState> {
  if (await checkSinglePermission(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) {
    return "granted";
  }
  try {
    const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    return mapAndroidResult(status);
  } catch {
    return (await checkSinglePermission(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO))
      ? "granted"
      : "denied";
  }
}

export async function ensureBluetoothConnectPermission(): Promise<MediaPermissionState> {
  if (!needsBluetoothConnectPermission()) return "granted";
  if (await checkSinglePermission(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)) {
    return "granted";
  }
  try {
    const status = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    );
    return mapAndroidResult(status);
  } catch {
    return (await checkSinglePermission(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT))
      ? "granted"
      : "denied";
  }
}

export async function openAppPermissionSettings(): Promise<void> {
  await Linking.openSettings().catch(() => {});
}
