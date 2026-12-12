import type { TextFormatAction } from "@lsm/shared/client";

export interface LsmDesktopInfo {
  version: string;
  platform: string;
  serverUrl: string;
}

export interface LsmDesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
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
  }) => void;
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
  checkForUpdates?: () => Promise<unknown>;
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
}

export type DesktopBridge = LsmDesktopBridge;

declare global {
  interface Window {
    lsmDesktop?: LsmDesktopBridge;
  }
}

export function getDesktopBridge(): LsmDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return window.lsmDesktop;
}
