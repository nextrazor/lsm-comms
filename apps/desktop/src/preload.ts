import { isParsedAppLink, type LsmDesktopInfo, type ParsedAppLink } from "@lsm/shared/client";
import { contextBridge, ipcRenderer } from "electron";
import { onChannel, registerDialogBridges } from "./dialog-preload";

declare const __APP_VERSION__: string;
declare const __APP_BUILD__: number;

const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const isIncomingCallAction = (v: unknown): v is { callId: string; action: "accept" | "decline" } =>
  isRecord(v) && isNonEmptyStr(v.callId) && (v.action === "accept" || v.action === "decline");
const isReplyConversationPayload = (v: unknown): v is { conversationId: string; text: string } =>
  isRecord(v) && isNonEmptyStr(v.conversationId) && isNonEmptyStr(v.text);

contextBridge.exposeInMainWorld("lsmDesktop", {
  isDesktop: true as const,
  platform: process.platform,
  version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.1.0",
  buildNumber:
    typeof __APP_BUILD__ === "number" && Number.isInteger(__APP_BUILD__) && __APP_BUILD__ > 0
      ? __APP_BUILD__
      : 1,
  getInfo: (): Promise<LsmDesktopInfo> => ipcRenderer.invoke("desktop:get-info"),
  setUnreadCount: (count: number) =>
    ipcRenderer.send(
      "desktop:set-unread-count",
      Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0,
    ),
  notifyIncomingCall: (p: {
    callId: string;
    callerName: string;
    withVideo: boolean;
    callKind?: "direct_call" | "meeting";
    conversationTitle?: string;
  }) => ipcRenderer.send("desktop:notify-incoming-call", p),
  notifyMessage: (p: {
    title: string;
    body: string;
    conversationId: string;
    mediaUrl?: string | null;
    messageType?: string;
  }) => ipcRenderer.send("desktop:notify-message", p),
  notifyMail: (p: { title: string; body: string }) => ipcRenderer.send("desktop:notify-mail", p),
  notifyBreakoutAlert: (p: { title: string; body: string; urgent?: boolean }): Promise<boolean> =>
    !p || typeof p.body !== "string"
      ? Promise.resolve(false)
      : ipcRenderer.invoke("desktop:notify-alert", {
          title: p.title,
          body: p.body,
          urgency: p.urgent === true ? "critical" : "normal",
        }),
  notifyAlert: (p: {
    title: string;
    body: string;
    urgency?: "low" | "normal" | "critical";
    force?: boolean;
    category?: "calls" | "messages" | "mail" | "meetings" | "system";
    deepLink?: Record<string, unknown>;
  }): Promise<boolean> => ipcRenderer.invoke("desktop:notify-alert", p),
  getNotificationSettings: () => ipcRenderer.invoke("desktop:get-notification-settings"),
  updateNotificationSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke("desktop:update-notification-settings", patch),
  sendTestNotification: () => ipcRenderer.invoke("desktop:send-test-notification"),
  getOsPermissions: () => ipcRenderer.invoke("desktop:get-os-permissions"),
  requestOsMediaAccess: (kind: "microphone" | "camera") =>
    ipcRenderer.invoke("desktop:request-os-media-access", kind),
  openOsSettings: (section: "notifications" | "microphone" | "camera" | "screen") =>
    ipcRenderer.invoke("desktop:open-os-settings", section),
  resetOsScreenPermission: () => ipcRenderer.invoke("desktop:reset-os-screen-permission"),
  relaunchApp: () => ipcRenderer.invoke("desktop:relaunch-app"),
  openServerSettings: () => ipcRenderer.send("desktop:open-server-settings"),
  checkForUpdates: (opts?: { silent?: boolean }): Promise<unknown> =>
    ipcRenderer.invoke(
      "desktop:check-updates",
      opts ? { silent: Boolean(opts.silent) } : undefined,
    ),
  getUpdaterState: (): Promise<unknown> => ipcRenderer.invoke("desktop:updater-get-state"),
  downloadUpdate: (): Promise<unknown> => ipcRenderer.invoke("desktop:updater-download"),
  installUpdate: (): Promise<{ ok: boolean; deferred?: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:updater-install"),
  openUpdater: () => ipcRenderer.send("desktop:open-updater"),
  clearCacheAndReload: (): Promise<unknown> => ipcRenderer.invoke("desktop:clear-cache-and-reload"),
  setCallActive: (active: boolean) => ipcRenderer.send("desktop:set-call-active", Boolean(active)),
  setTheme: (theme: "dark" | "light") =>
    ipcRenderer.send("desktop:set-theme", theme === "light" ? "light" : "dark"),
  setScreenSharePreset: (id: string) => {
    if (isNonEmptyStr(id) && id.length <= 32)
      ipcRenderer.send("desktop:set-screen-share-preset", id);
  },
  dismissIncomingCall: () => ipcRenderer.send("desktop:dismiss-incoming-call"),
  onOpenConversation: (cb: (id: string) => void) =>
    onChannel("desktop:open-conversation", cb, isNonEmptyStr),
  onReplyConversation: (cb: (payload: { conversationId: string; text: string }) => void) =>
    onChannel("desktop:reply-conversation", cb, isReplyConversationPayload),
  onMarkConversationRead: (cb: (id: string) => void) =>
    onChannel("desktop:mark-conversation-read", cb, isNonEmptyStr),
  onOpenInviteCode: (cb: (code: string) => void) =>
    onChannel("desktop:open-invite-code", cb, isNonEmptyStr),
  onOpenAppLink: (cb: (link: ParsedAppLink) => void) =>
    onChannel("desktop:open-app-link", cb, isParsedAppLink),
  onOpenSection: (cb: (section: string) => void) =>
    onChannel("desktop:open-section", cb, isNonEmptyStr),
  onOpenNotification: (cb: (payload: Record<string, unknown>) => void) =>
    onChannel("desktop:open-notification", cb, isRecord),
  onIncomingCallAction: (cb: (payload: { callId: string; action: "accept" | "decline" }) => void) =>
    onChannel("desktop:incoming-call-action", cb, isIncomingCallAction),
  onSystemResumed: (cb: () => void) => onChannel("desktop:system-resumed", cb as () => void),
  onScreenSharePresetSelected: (cb: (id: string) => void) =>
    onChannel("desktop:screen-share-preset-selected", cb, isNonEmptyStr),
  onFormatAction: (cb: (action: string) => void) =>
    onChannel("desktop:format-action", cb, isNonEmptyStr),
  getGlobalMicHotkey: (): Promise<{ hotkey: string | null }> =>
    ipcRenderer.invoke("desktop:get-global-mic-hotkey"),
  setGlobalMicHotkey: (
    hotkey: string | null,
  ): Promise<{ ok: boolean; hotkey: string | null; registered: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:set-global-mic-hotkey", hotkey),
  onToggleMic: (cb: () => void) => onChannel("desktop:toggle-mic", cb as () => void),
  onUpdaterState: (cb: (state: Record<string, unknown>) => void) =>
    onChannel("desktop:updater-state", cb, (v): v is Record<string, unknown> =>
      Boolean(v && typeof v === "object" && "status" in v),
    ),
});

// Explicitly register local dialog bridge when mainWindow falls back to `connect.html?mode=error`.
registerDialogBridges();
