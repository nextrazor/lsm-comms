import {
  type BrowserWindow,
  Notification,
  type NotificationConstructorOptions,
  type PowerSaveBlocker,
} from "electron";
import type { DesktopNotificationSettings } from "./config";

export interface TrackedNotificationLike {
  on(event: string, listener: (...args: unknown[]) => void): this;
  show(): void;
  close(): void;
}

export interface DesktopNotificationDeps {
  getMainWindow: () => BrowserWindow | null;
  isMainHiddenOrUnfocused: () => boolean;
  focusMainWindow: (opts?: { steal?: boolean }) => void;
  sendMain: (channel: string, ...args: unknown[]) => void;
  getSettings: () => DesktopNotificationSettings;
  resolveIconPath: () => string | null;
  onIncomingTooltipChange: (tooltip: string | null) => void;
  openUpdaterWindow: () => void;
  platform?: NodeJS.Platform;
  NotificationCtor?: {
    isSupported(): boolean;
    new (options: NotificationConstructorOptions): TrackedNotificationLike;
  };
  powerSaveBlocker?: Pick<PowerSaveBlocker, "start" | "isStarted" | "stop">;
  appDock?: { bounce(type?: "critical" | "informational"): number } | undefined;
}

export function createDesktopNotificationController(deps: DesktopNotificationDeps) {
  const platform = deps.platform ?? process.platform;
  const NotifCtor =
    deps.NotificationCtor ??
    (Notification as unknown as NonNullable<DesktopNotificationDeps["NotificationCtor"]>);
  const activeNotifications = new Set<TrackedNotificationLike>();
  const incomingCallNotifications = new Set<TrackedNotificationLike>();
  let ringingPowerSaveId: number | null = null;

  function stopRingingPowerSave(): void {
    if (ringingPowerSaveId === null || !deps.powerSaveBlocker) return;
    try {
      if (deps.powerSaveBlocker.isStarted(ringingPowerSaveId)) {
        deps.powerSaveBlocker.stop(ringingPowerSaveId);
      }
    } catch {
      /* ignore */
    }
    ringingPowerSaveId = null;
  }

  function clearFlashAndFocusMain(): void {
    deps.getMainWindow()?.flashFrame(false);
    deps.focusMainWindow({ steal: true });
  }

  function showTrackedNotification(
    options: NotificationConstructorOptions,
    handlers?: {
      isIncomingCall?: boolean;
      onClick?: () => void;
      onAction?: (actionIndex: number) => void;
      onReply?: (replyText: string) => void;
    },
  ): TrackedNotificationLike | null {
    if (!NotifCtor?.isSupported?.()) return null;
    const icon = platform !== "darwin" ? deps.resolveIconPath() : null;
    const notif = new NotifCtor({
      ...options,
      ...(icon && !options.icon ? { icon } : {}),
    });
    activeNotifications.add(notif);
    if (handlers?.isIncomingCall) incomingCallNotifications.add(notif);
    const cleanup = () => {
      activeNotifications.delete(notif);
      incomingCallNotifications.delete(notif);
    };
    notif.on("click", () => {
      cleanup();
      handlers?.onClick?.();
    });
    notif.on("action", (_e, idx) => {
      cleanup();
      handlers?.onAction?.(typeof idx === "number" ? idx : 0);
    });
    notif.on("reply", (_e, reply) => {
      cleanup();
      if (typeof reply === "string") handlers?.onReply?.(reply);
    });
    notif.on("close", cleanup);
    notif.on("failed", (_e, err) => {
      cleanup();
      console.warn("[desktop-notif] Notification failed:", err);
    });
    notif.show();
    return notif;
  }

  function notifyIncomingCall(payload: unknown): void {
    if (!payload || typeof payload !== "object") return;
    const settings = deps.getSettings();
    if (!settings.notifyCalls) return;

    const p = payload as {
      callId?: unknown;
      callerName?: unknown;
      withVideo?: unknown;
      callKind?: unknown;
      conversationTitle?: unknown;
    };
    const callId = typeof p.callId === "string" ? p.callId : "";
    const callerName = typeof p.callerName === "string" ? p.callerName : "Коллега";
    const isMeeting = p.callKind === "meeting";
    const convTitle = typeof p.conversationTitle === "string" ? p.conversationTitle.trim() : "";

    deps.onIncomingTooltipChange(
      settings.privacyHideContent
        ? "LSM.Comms — Входящий звонок"
        : isMeeting && convTitle
          ? `LSM.Comms — Приглашение в созвон: ${convTitle}`
          : `LSM.Comms — Входящий звонок: ${callerName}`,
    );

    if (
      deps.powerSaveBlocker &&
      (ringingPowerSaveId === null || !deps.powerSaveBlocker.isStarted(ringingPowerSaveId))
    ) {
      try {
        ringingPowerSaveId = deps.powerSaveBlocker.start("prevent-display-sleep");
      } catch {
        /* ignore */
      }
    }

    const hidden = deps.isMainHiddenOrUnfocused();
    if (hidden) {
      const title = settings.privacyHideContent
        ? "Входящий звонок"
        : isMeeting
          ? "Приглашение в созвон"
          : `Входящий ${p.withVideo ? "видеозвонок" : "аудиозвонок"}`;
      const body = settings.privacyHideContent
        ? "Откройте LSM.Comms, чтобы ответить"
        : isMeeting && convTitle
          ? `${callerName} приглашает вас в созвон «${convTitle}»`
          : `${callerName} приглашает вас в звонок LSM.Comms`;

      showTrackedNotification(
        {
          title,
          body,
          urgency: "critical",
          silent: true,
          timeoutType: "never",
          ...(platform === "darwin"
            ? {
                actions: [
                  { type: "button", text: "Принять" },
                  { type: "button", text: "Отклонить" },
                ],
              }
            : {}),
        },
        {
          isIncomingCall: true,
          onClick: () => {
            clearFlashAndFocusMain();
            if (callId) deps.sendMain("desktop:open-notification", { callId });
          },
          onAction: (idx) => {
            const action = idx === 1 ? "decline" : "accept";
            if (action === "accept") clearFlashAndFocusMain();
            if (callId) {
              deps.sendMain("desktop:incoming-call-action", { callId, action });
            }
          },
        },
      );

      if (settings.focusOnIncomingCall) {
        deps.focusMainWindow({ steal: true });
      } else {
        deps.getMainWindow()?.flashFrame(true);
        if (platform === "darwin") deps.appDock?.bounce("critical");
      }
    }
  }

  function dismissIncomingCallIndicators(): void {
    deps.onIncomingTooltipChange(null);
    deps.getMainWindow()?.flashFrame(false);
    stopRingingPowerSave();
    for (const notif of Array.from(incomingCallNotifications)) {
      incomingCallNotifications.delete(notif);
      activeNotifications.delete(notif);
      try {
        notif.close();
      } catch {
        /* ignore */
      }
    }
  }

  function notifyMessage(payload: unknown): void {
    const settings = deps.getSettings();
    if (!settings.notifyMessages || !payload || typeof payload !== "object") return;
    if (!deps.isMainHiddenOrUnfocused()) return;
    const p = payload as {
      title?: unknown;
      body?: unknown;
      conversationId?: unknown;
      mediaUrl?: unknown;
      messageType?: unknown;
    };
    const convId = typeof p.conversationId === "string" ? p.conversationId : "";
    const allowInlineActions =
      platform === "darwin" && !settings.privacyHideContent && Boolean(convId);
    showTrackedNotification(
      {
        title: settings.privacyHideContent
          ? "LSM.Comms"
          : typeof p.title === "string"
            ? p.title
            : "Новое сообщение",
        body: settings.privacyHideContent
          ? "Новое сообщение"
          : typeof p.body === "string"
            ? p.body
            : "",
        ...(allowInlineActions
          ? {
              hasReply: true,
              replyPlaceholder: "Ответить...",
              actions: [{ type: "button" as const, text: "Прочитано" }],
            }
          : {}),
      },
      {
        onClick: () => {
          clearFlashAndFocusMain();
          if (convId) deps.sendMain("desktop:open-conversation", convId);
        },
        onReply: (replyText) => {
          const trimmed = replyText.trim();
          if (convId && trimmed) {
            deps.sendMain("desktop:reply-conversation", {
              conversationId: convId,
              text: trimmed,
            });
          }
        },
        onAction: () => {
          if (convId) deps.sendMain("desktop:mark-conversation-read", convId);
        },
      },
    );
  }

  function notifyMail(payload: unknown): void {
    const settings = deps.getSettings();
    if (!settings.notifyMail || !payload || typeof payload !== "object") return;
    if (!deps.isMainHiddenOrUnfocused()) return;
    const p = payload as { title?: unknown; body?: unknown };
    showTrackedNotification(
      {
        title: settings.privacyHideContent
          ? "Новая почта"
          : typeof p.title === "string" && p.title.trim()
            ? p.title
            : "Новая почта",
        body: settings.privacyHideContent
          ? "Новое письмо в LSM.Comms"
          : typeof p.body === "string"
            ? p.body
            : "Проверьте входящие письма",
      },
      {
        onClick: () => {
          clearFlashAndFocusMain();
          deps.sendMain("desktop:open-section", "mail");
        },
      },
    );
  }

  function showAlertNotification(payload: unknown): boolean {
    if (!payload || typeof payload !== "object") return false;
    const settings = deps.getSettings();
    const p = payload as {
      title?: unknown;
      body?: unknown;
      urgency?: unknown;
      force?: unknown;
      category?: unknown;
      deepLink?: unknown;
    };
    if (p.category === "calls" && !settings.notifyCalls) return false;
    if (p.category === "messages" && !settings.notifyMessages) return false;
    if (p.category === "mail" && !settings.notifyMail) return false;
    if (p.category === "meetings" && !settings.notifyMeetings) return false;

    if (typeof p.title !== "string") return false;
    const rawTitle = p.title.trim();
    const rawBody = typeof p.body === "string" ? p.body.trim() : "";
    if (!rawTitle) return false;

    const shouldMask =
      settings.privacyHideContent &&
      (p.category === "calls" ||
        p.category === "messages" ||
        p.category === "mail" ||
        p.category === "meetings");
    const title = shouldMask
      ? p.category === "meetings"
        ? "Уведомление о встрече"
        : "LSM.Comms"
      : rawTitle;
    const body = shouldMask
      ? p.category === "meetings"
        ? "Откройте LSM.Comms, чтобы посмотреть детали"
        : "Новое уведомление"
      : rawBody;
    const urgency = p.urgency === "critical" ? "critical" : p.urgency === "low" ? "low" : "normal";
    const shouldTrigger = p.force === true || deps.isMainHiddenOrUnfocused();
    if (urgency === "critical" && shouldTrigger) {
      deps.getMainWindow()?.flashFrame(true);
      if (platform === "darwin") deps.appDock?.bounce("informational");
    }
    if (!NotifCtor?.isSupported?.() || !shouldTrigger) return false;
    return Boolean(
      showTrackedNotification(
        { title, body, urgency, silent: false },
        {
          onClick: () => {
            clearFlashAndFocusMain();
            if (p.deepLink && typeof p.deepLink === "object") {
              deps.sendMain("desktop:open-notification", p.deepLink);
            }
          },
        },
      ),
    );
  }

  function notifyUpdateAvailable(version: string, releaseNotes: string, mandatory: boolean): void {
    showTrackedNotification(
      {
        title: `${mandatory ? "Обязательное обновление" : "Доступно обновление"} LSM.Comms v${version}`,
        body: releaseNotes
          ? releaseNotes.slice(0, 140)
          : "Нажмите, чтобы скачать и установить обновление.",
      },
      {
        onClick: () => {
          clearFlashAndFocusMain();
          deps.openUpdaterWindow();
        },
      },
    );
  }

  function sendTestNotification(): { ok: boolean; supported: boolean; error?: string } {
    if (!NotifCtor?.isSupported?.()) {
      return {
        ok: false,
        supported: false,
        error: "Системные уведомления не поддерживаются в текущей среде ОС.",
      };
    }
    const notif = showTrackedNotification(
      {
        title: "LSM.Comms • Проверка уведомлений",
        body: "Системные уведомления Desktop работают корректно.",
        silent: false,
      },
      { onClick: clearFlashAndFocusMain },
    );
    return notif
      ? { ok: true, supported: true }
      : { ok: false, supported: false, error: "Не удалось создать системное уведомление." };
  }

  function dispose(): void {
    dismissIncomingCallIndicators();
    activeNotifications.clear();
  }

  return {
    notifyIncomingCall,
    dismissIncomingCallIndicators,
    notifyMessage,
    notifyMail,
    showAlertNotification,
    notifyUpdateAvailable,
    sendTestNotification,
    dispose,
  };
}
