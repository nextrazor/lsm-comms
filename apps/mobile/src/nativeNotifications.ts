export interface NativeNotificationCapabilities {
  canUseFullScreenIntent: boolean;
  isIgnoringBatteryOptimizations: boolean;
  realtimeServiceRunning: boolean;
  statusChannelEnabled: boolean;
  sdkInt: number;
}

export function isNativeRealtimeServiceAvailable(): boolean {
  return false;
}

export function startNativeRealtimeService(
  _serverUrl: string,
  _authToken: string,
  _deviceToken: string,
): void {
  // Android-only foreground SSE service
}

export function stopNativeRealtimeService(): void {
  // Android-only foreground SSE service
}

export function setNativeAppForeground(_foreground: boolean): void {
  // Android-only foreground tracking
}

export function cancelNativeCallNotification(_callId: string): void {
  // Android-only call notification cancellation
}

export function cancelNativeConversationNotification(_conversationId: string): void {
  // Android-only conversation notification cancellation
}

export async function getNativeNotificationCapabilities(): Promise<NativeNotificationCapabilities> {
  return {
    canUseFullScreenIntent: true,
    isIgnoringBatteryOptimizations: true,
    realtimeServiceRunning: false,
    statusChannelEnabled: true,
    sdkInt: 0,
  };
}

export function openFullScreenIntentSettings(): void {
  // Android-only system settings deep link
}

export function requestIgnoreBatteryOptimizations(): void {
  // Android-only system settings deep link
}

export function openNativeNotificationSettings(): void {
  // Android-only system settings deep link
}

export function openNativeStatusChannelSettings(): void {
  // Android-only system settings deep link for background status channel
}

export async function requestAndroidNotificationPermission(): Promise<boolean> {
  return true;
}
