import { PermissionsAndroid } from "react-native";

export async function requestMeetingMediaPermissions(): Promise<void> {
  await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  ]).catch(() => {});
}
