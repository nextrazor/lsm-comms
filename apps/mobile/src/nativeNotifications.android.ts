import { NativeModules, PermissionsAndroid, Platform } from "react-native";

export interface NativeNotificationCapabilities {
  canUseFullScreenIntent: boolean;
  isIgnoringBatteryOptimizations: boolean;
  realtimeServiceRunning: boolean;
  statusChannelEnabled: boolean;
  sdkInt: number;
}

interface LsmNotificationNativeBridge {
  startRealtimeService?: (serverUrl: string, authToken: string, deviceToken: string) => void;
  stopRealtimeService?: () => void;
  setAppForeground?: (foreground: boolean) => void;
  cancelCallNotification?: (callId: string) => void;
  cancelConversationNotification?: (conversationId: string) => void;
  getCapabilities?: () => Promise<Partial<NativeNotificationCapabilities>>;
  openFullScreenIntentSettings?: () => void;
  requestIgnoreBatteryOptimizations?: () => void;
  openNotificationSettings?: () => void;
  openStatusChannelSettings?: () => void;
}

function getNativeBridge(): LsmNotificationNativeBridge | undefined {
  return NativeModules?.LsmNotification as LsmNotificationNativeBridge | undefined;
}

export function isNativeRealtimeServiceAvailable(): boolean {
  return typeof getNativeBridge()?.startRealtimeService === "function";
}

export function startNativeRealtimeService(
  serverUrl: string,
  authToken: string,
  deviceToken: string,
): void {
  try {
    getNativeBridge()?.startRealtimeService?.(serverUrl, authToken, deviceToken);
  } catch {
    /* ignore without native module */
  }
}

export function stopNativeRealtimeService(): void {
  try {
    getNativeBridge()?.stopRealtimeService?.();
  } catch {
    /* ignore */
  }
}

export function setNativeAppForeground(foreground: boolean): void {
  try {
    getNativeBridge()?.setAppForeground?.(foreground);
  } catch {
    /* ignore */
  }
}

export function cancelNativeCallNotification(callId: string): void {
  if (!callId) return;
  try {
    getNativeBridge()?.cancelCallNotification?.(callId);
  } catch {
    /* ignore */
  }
}

export function cancelNativeConversationNotification(conversationId: string): void {
  if (!conversationId) return;
  try {
    getNativeBridge()?.cancelConversationNotification?.(conversationId);
  } catch {
    /* ignore */
  }
}

export async function getNativeNotificationCapabilities(): Promise<NativeNotificationCapabilities> {
  try {
    const res = await getNativeBridge()?.getCapabilities?.();
    if (res) {
      return {
        canUseFullScreenIntent: res.canUseFullScreenIntent !== false,
        isIgnoringBatteryOptimizations: Boolean(res.isIgnoringBatteryOptimizations),
        realtimeServiceRunning: Boolean(res.realtimeServiceRunning),
        statusChannelEnabled: res.statusChannelEnabled !== false,
        sdkInt: typeof res.sdkInt === "number" ? res.sdkInt : 0,
      };
    }
  } catch {
    /* ignore */
  }
  return {
    canUseFullScreenIntent: true,
    isIgnoringBatteryOptimizations: false,
    realtimeServiceRunning: false,
    statusChannelEnabled: true,
    sdkInt: typeof Platform.Version === "number" ? Platform.Version : 0,
  };
}

export function openFullScreenIntentSettings(): void {
  try {
    getNativeBridge()?.openFullScreenIntentSettings?.();
  } catch {
    /* ignore */
  }
}

export function requestIgnoreBatteryOptimizations(): void {
  try {
    getNativeBridge()?.requestIgnoreBatteryOptimizations?.();
  } catch {
    /* ignore */
  }
}

export function openNativeNotificationSettings(): void {
  try {
    getNativeBridge()?.openNotificationSettings?.();
  } catch {
    /* ignore */
  }
}

export function openNativeStatusChannelSettings(): void {
  try {
    getNativeBridge()?.openStatusChannelSettings?.();
  } catch {
    /* ignore */
  }
}

export async function requestAndroidNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  if (typeof Platform.Version === "number" && Platform.Version < 33) return true;
  try {
    const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    return res === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}
