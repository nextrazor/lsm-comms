import type { LsmDesktopInfo, ParsedAppLink, TextFormatAction } from "@lsm/shared/client";

export type { LsmDesktopInfo };

export interface DesktopNotificationSettingsSnapshot {
  deviceId: string;
  notifyCalls: boolean;
  notifyMessages: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
  privacyHideContent: boolean;
  focusOnIncomingCall: boolean;
  minimizeToTray: boolean;
  openAtLogin: boolean;
}

export type DesktopMediaAccessStatus =
  | "granted"
  | "denied"
  | "restricted"
  | "not-determined"
  | "unknown";

interface DesktopResetScreenPermissionResult {
  ok: boolean;
  resetServices: string[];
  status: DesktopMediaAccessStatus;
  openedSettings: boolean;
  requiresRestart: boolean;
  error?: string;
}

export interface DesktopOsPermissionsSnapshot {
  platform: string;
  notificationsSupported: boolean;
  microphone: DesktopMediaAccessStatus;
  camera: DesktopMediaAccessStatus;
  screen: DesktopMediaAccessStatus;
  openAtLogin: boolean;
  minimizeToTray: boolean;
}

export interface DesktopUpdaterReleaseSnapshot {
  id: string;
  platform: string;
  channel: string;
  version: string;
  versionCode: number;
  minSupportedVersion: string | null;
  mandatory: boolean;
  releaseNotes: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  createdAt: string;
}

export interface DesktopUpdaterStateSnapshot {
  status:
    | "idle"
    | "checking"
    | "up-to-date"
    | "available"
    | "downloading"
    | "verifying"
    | "downloaded"
    | "installing"
    | "error";
  platform?: string;
  currentVersion: string;
  currentBuild?: number;
  serverUrl?: string;
  release: DesktopUpdaterReleaseSnapshot | null;
  mandatory: boolean;
  downloadedBytes?: number;
  totalBytes?: number;
  percent: number;
  sha256Verified?: boolean;
  deferredInstall?: boolean;
  errorMessage: string | null;
  lastCheckedAt?: string | null;
}

export interface LsmDesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  buildNumber?: number;
  getInfo: () => Promise<LsmDesktopInfo>;
  setUnreadCount: (count: number) => void;
  notifyIncomingCall: (payload: {
    callId: string;
    callerName: string;
    withVideo: boolean;
    callKind?: "direct_call" | "meeting";
    conversationTitle?: string;
  }) => void;
  notifyMessage: (payload: {
    title: string;
    body: string;
    conversationId: string;
    mediaUrl?: string | null;
    messageType?: string;
  }) => void;
  notifyMail?: (payload: { title: string; body: string }) => void;
  notifyBreakoutAlert?: (payload: {
    title: string;
    body: string;
    urgent?: boolean;
  }) => Promise<boolean>;
  notifyAlert?: (payload: {
    title: string;
    body: string;
    urgency?: "low" | "normal" | "critical";
    force?: boolean;
    category?: "calls" | "messages" | "mail" | "meetings" | "system";
    deepLink?: Record<string, unknown>;
  }) => Promise<boolean>;
  getNotificationSettings?: () => Promise<DesktopNotificationSettingsSnapshot>;
  updateNotificationSettings?: (
    patch: Partial<Omit<DesktopNotificationSettingsSnapshot, "deviceId">>,
  ) => Promise<DesktopNotificationSettingsSnapshot>;
  sendTestNotification?: () => Promise<{ ok: boolean; supported: boolean; error?: string }>;
  getOsPermissions?: () => Promise<DesktopOsPermissionsSnapshot>;
  requestOsMediaAccess?: (
    kind: "microphone" | "camera",
  ) => Promise<{ granted: boolean; status: DesktopMediaAccessStatus }>;
  openOsSettings?: (
    section: "notifications" | "microphone" | "camera" | "screen",
  ) => Promise<boolean>;
  resetOsScreenPermission?: () => Promise<DesktopResetScreenPermissionResult>;
  relaunchApp?: () => Promise<boolean>;
  openServerSettings: () => void;
  checkForUpdates?: (opts?: { silent?: boolean }) => Promise<unknown>;
  getUpdaterState?: () => Promise<unknown>;
  downloadUpdate?: () => Promise<unknown>;
  installUpdate?: () => Promise<{ ok: boolean; deferred?: boolean; error?: string }>;
  onUpdaterState?: (cb: (state: unknown) => void) => () => void;
  openUpdater?: () => void;
  clearCacheAndReload?: () => Promise<unknown>;
  setCallActive?: (active: boolean) => void;
  setTheme?: (theme: "dark" | "light") => void;
  setScreenSharePreset?: (presetId: string) => void;
  dismissIncomingCall?: () => void;
  onOpenConversation?: (cb: (conversationId: string) => void) => () => void;
  onReplyConversation?: (
    cb: (payload: { conversationId: string; text: string }) => void,
  ) => () => void;
  onMarkConversationRead?: (cb: (conversationId: string) => void) => () => void;
  onOpenInviteCode?: (cb: (code: string) => void) => () => void;
  onOpenAppLink?: (cb: (link: ParsedAppLink) => void) => () => void;
  onOpenSection?: (cb: (section: string) => void) => () => void;
  onOpenNotification?: (cb: (payload: Record<string, unknown>) => void) => () => void;
  onIncomingCallAction?: (
    cb: (payload: { callId: string; action: "accept" | "decline" }) => void,
  ) => () => void;
  onSystemResumed?: (cb: () => void) => () => void;
  onScreenSharePresetSelected?: (cb: (presetId: string) => void) => () => void;
  onFormatAction?: (cb: (action: TextFormatAction) => void) => () => void;
  getGlobalMicHotkey?: () => Promise<{ hotkey: string | null }>;
  setGlobalMicHotkey?: (
    hotkey: string | null,
  ) => Promise<{ ok: boolean; hotkey: string | null; registered: boolean; error?: string }>;
  onToggleMic?: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    lsmDesktop?: LsmDesktopBridge;
  }
}
export const getDesktopBridge = (): LsmDesktopBridge | undefined =>
  typeof window === "undefined" ? undefined : window.lsmDesktop;
