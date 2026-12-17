import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { mobileApi } from "./api";
import {
  isNativeRealtimeServiceAvailable,
  requestAndroidNotificationPermission,
  startNativeRealtimeService,
  stopNativeRealtimeService,
} from "./nativeNotifications";
import {
  getBackgroundServiceEnabled,
  getOrCreateMobileDeviceId,
  getPushPrefs,
  type MobilePushPrefs,
  saveBackgroundServiceEnabled,
  savePushPrefs,
} from "./storage";
import type { DeviceTokenDTO } from "./types";

export interface MobilePushRegistrationResult {
  permissionStatus: "granted" | "denied" | "undetermined";
  mode: "realtime" | "realtime+fcm";
  realtimeToken: string;
  fcmToken: string | null;
  device: DeviceTokenDTO | null;
  registeredTokens: string[];
}

export function isOsNotificationPermissionGranted(
  p: Notifications.NotificationPermissionsStatus,
): boolean {
  return Boolean(
    p.granted ||
      p.status === "granted" ||
      p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
  );
}

export async function getMobileRealtimeToken(): Promise<string> {
  const devId = await getOrCreateMobileDeviceId();
  const prefix = Platform.OS === "ios" ? "ios" : "android";
  return `${prefix}-${devId}`;
}

export async function registerMobileDeviceForNotifications(opts: {
  serverUrl: string;
  token: string;
  requestPermission: boolean;
}): Promise<MobilePushRegistrationResult> {
  const { serverUrl, token, requestPermission } = opts;

  let perms = await Notifications.getPermissionsAsync();
  let granted = isOsNotificationPermissionGranted(perms);

  if (!granted && requestPermission) {
    if (Platform.OS === "android") {
      await requestAndroidNotificationPermission();
    }
    perms = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
    granted = isOsNotificationPermissionGranted(perms);
  }

  const permissionStatus: "granted" | "denied" | "undetermined" = granted
    ? "granted"
    : perms.status === "denied"
      ? "denied"
      : "undetermined";

  const [prefs, realtimeToken, bgServiceEnabled] = await Promise.all([
    getPushPrefs(),
    getMobileRealtimeToken(),
    getBackgroundServiceEnabled(),
  ]);
  const appVersion = Constants.expoConfig?.version ?? undefined;
  const deviceLabel =
    Constants.deviceName?.trim() || (Platform.OS === "ios" ? "iPhone / iPad" : "Android");

  const realtimePlatform = Platform.OS === "ios" ? "ios_realtime" : "android_realtime";
  let registeredDevice: DeviceTokenDTO | null = null;
  const registeredTokens: string[] = [realtimeToken];

  try {
    const res = await mobileApi.registerDeviceTokenWithResult(serverUrl, token, {
      platform: realtimePlatform,
      token: realtimeToken,
      deviceLabel,
      appVersion,
      notifyCalls: prefs.notifyCalls,
      notifyMessages: prefs.notifyMessages,
      notifyMail: prefs.notifyMail,
      notifyMeetings: prefs.notifyMeetings,
      privacyHideContent: prefs.privacyHideContent,
    });
    registeredDevice = res.device;
  } catch {
    /* non-fatal against older servers */
  }

  if (Platform.OS === "android" && isNativeRealtimeServiceAvailable()) {
    if (bgServiceEnabled) {
      startNativeRealtimeService(serverUrl, token, realtimeToken);
    } else {
      stopNativeRealtimeService();
    }
  }

  // Optional native FCM/APNs push token (silently ignored when Firebase / google-services.json is absent).
  let fcmToken: string | null = null;
  if (granted && Platform.OS !== "web") {
    try {
      const nativeRes = await Notifications.getDevicePushTokenAsync();
      if (typeof nativeRes?.data === "string" && nativeRes.data.trim().length >= 16) {
        fcmToken = nativeRes.data.trim();
        await mobileApi.registerDeviceToken(serverUrl, token, {
          platform: Platform.OS === "ios" ? "ios_apns" : "android_fcm",
          token: fcmToken,
          deviceLabel: `${deviceLabel} (Push)`,
          appVersion,
          notifyCalls: prefs.notifyCalls,
          notifyMessages: prefs.notifyMessages,
          notifyMail: prefs.notifyMail,
          notifyMeetings: prefs.notifyMeetings,
          privacyHideContent: prefs.privacyHideContent,
        });
        registeredTokens.push(fcmToken);
      }
    } catch {
      /* Self-hosted SSE / realtime channel remains active without Firebase */
      fcmToken = null;
    }
  }

  return {
    permissionStatus,
    mode: fcmToken ? "realtime+fcm" : "realtime",
    realtimeToken,
    fcmToken,
    device: registeredDevice,
    registeredTokens,
  };
}

export async function syncMobileDevicePrefsOnServer(
  serverUrl: string,
  token: string,
  devices: DeviceTokenDTO[],
  currentTokens: Set<string>,
  patch: Partial<MobilePushPrefs>,
): Promise<MobilePushPrefs> {
  const saved = await savePushPrefs(patch);
  const matching = devices.filter((d) => currentTokens.has(d.token));
  await Promise.allSettled(
    matching.map((d) =>
      mobileApi.updateDeviceToken(serverUrl, token, d.id, {
        notifyCalls: saved.notifyCalls,
        notifyMessages: saved.notifyMessages,
        notifyMail: saved.notifyMail,
        notifyMeetings: saved.notifyMeetings,
        privacyHideContent: saved.privacyHideContent,
      }),
    ),
  );
  return saved;
}

export async function setAndroidBackgroundServiceEnabled(opts: {
  enabled: boolean;
  serverUrl: string;
  token: string;
}): Promise<boolean> {
  const saved = await saveBackgroundServiceEnabled(opts.enabled);
  if (Platform.OS !== "android" || !isNativeRealtimeServiceAvailable()) return saved;
  if (saved) {
    const realtimeToken = await getMobileRealtimeToken();
    startNativeRealtimeService(opts.serverUrl, opts.token, realtimeToken);
  } else {
    stopNativeRealtimeService();
  }
  return saved;
}

export async function unregisterMobileDeviceNotifications(
  serverUrl: string,
  token: string | null,
  tokens: string[],
): Promise<void> {
  stopNativeRealtimeService();
  if (!token) return;
  const uniq = Array.from(new Set(tokens.filter(Boolean)));
  await Promise.allSettled(
    uniq.map((dt) => mobileApi.deleteDeviceToken(serverUrl, token, { token: dt })),
  );
}
