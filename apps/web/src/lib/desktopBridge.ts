import type { LsmDesktopInfo, TextFormatAction } from "@lsm/shared/client";

export type { LsmDesktopInfo };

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
  notifyMessage: (payload: { title: string; body: string; conversationId: string }) => void;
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
  }) => Promise<boolean>;
  openServerSettings: () => void;
  checkForUpdates?: (opts?: { silent?: boolean }) => Promise<unknown>;
  getUpdaterState?: () => Promise<unknown>;
  onUpdaterState?: (cb: (state: unknown) => void) => () => void;
  openUpdater?: () => void;
  clearCacheAndReload?: () => Promise<unknown>;
  setCallActive?: (active: boolean) => void;
  setTheme?: (theme: "dark" | "light") => void;
  setScreenSharePreset?: (presetId: string) => void;
  dismissIncomingCall?: () => void;
  onOpenConversation?: (cb: (conversationId: string) => void) => () => void;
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
