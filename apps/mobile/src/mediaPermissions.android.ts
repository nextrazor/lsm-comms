import { PermissionsAndroid, Platform } from "react-native";

export async function requestMeetingMediaPermissions(): Promise<void> {
  const permissions = [
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ];
  if (typeof Platform.Version === "number" && Platform.Version >= 31) {
    permissions.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
  }
  await PermissionsAndroid.requestMultiple(permissions).catch(() => {});
}
