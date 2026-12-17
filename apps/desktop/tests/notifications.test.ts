import assert from "node:assert/strict";
import Module from "node:module";
import test, { after, before } from "node:test";
import type * as ConfigMod from "../src/config.js";
import type * as NotificationsMod from "../src/notifications.js";

type ModuleLoader = (request: string, parent: unknown, isMain: boolean) => unknown;
const modInternal = Module as unknown as { _load: ModuleLoader };
const origLoad = modInternal._load;

modInternal._load = function mockedElectronLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === "electron") {
    return {
      app: { getPath: () => "/tmp/lsm-desktop-test" },
      Notification: class {
        static isSupported() {
          return true;
        }
        on() {
          return this;
        }
        show() {}
        close() {}
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

let configMod!: typeof ConfigMod;
let notificationsMod!: typeof NotificationsMod;

before(async () => {
  configMod = await import("../src/config.js");
  notificationsMod = await import("../src/notifications.js");
});

after(() => {
  modInternal._load = origLoad;
});

const baseConfig: ConfigMod.DesktopConfig = {
  serverUrl: "https://comms.example.test",
  minimizeToTray: true,
  windowBounds: { width: 1280, height: 800 },
  theme: "dark",
  globalMicHotkey: null,
};

test("desktop config allows screen-wake-lock and resolves notification defaults", () => {
  assert.equal(configMod.ALLOWED_PERMISSIONS.has("screen-wake-lock"), true);
  assert.equal(configMod.ALLOWED_PERMISSIONS.has("notifications"), true);

  const defaults = configMod.resolveDesktopNotificationSettings(null);
  assert.equal(defaults.notifyCalls, true);
  assert.equal(defaults.notifyMessages, true);
  assert.equal(defaults.notifyMail, true);
  assert.equal(defaults.privacyHideContent, false);
  assert.equal(defaults.focusOnIncomingCall, true);
  assert.equal(defaults.deviceId, "desktop");

  const custom = configMod.resolveDesktopNotificationSettings({
    ...baseConfig,
    deviceId: "custom-dev-123",
    notifyCalls: true,
    notifyMessages: false,
    privacyHideContent: true,
  });
  assert.equal(custom.deviceId, "custom-dev-123");
  assert.equal(custom.notifyMessages, false);
  assert.equal(custom.privacyHideContent, true);
});

test("createDesktopNotificationController handles call actions, privacy masking, and powerSaveBlocker", () => {
  const created: Array<{
    options: Record<string, unknown>;
    handlers: Map<string, (...args: unknown[]) => void>;
    closed: boolean;
  }> = [];
  const mainCalls: string[] = [];
  const focusCalls: Array<{ steal?: boolean } | undefined> = [];
  let hidden = true;
  let blockerActive = false;
  let tooltip: string | null = null;

  class FakeNotification {
    handlers = new Map<string, (...args: unknown[]) => void>();
    rec: (typeof created)[number];
    static isSupported() {
      return true;
    }
    constructor(options: Record<string, unknown>) {
      this.rec = { options, handlers: this.handlers, closed: false };
      created.push(this.rec);
    }
    on(ev: string, fn: (...args: unknown[]) => void) {
      this.handlers.set(ev, fn);
      return this;
    }
    show() {}
    close() {
      this.rec.closed = true;
    }
  }

  let settings = configMod.resolveDesktopNotificationSettings({
    ...baseConfig,
    privacyHideContent: true,
    notifyMail: false,
  });

  const ctrl = notificationsMod.createDesktopNotificationController({
    platform: "darwin",
    getMainWindow: () =>
      ({
        isMinimized: () => false,
        flashFrame: () => {},
      }) as never,
    isMainHiddenOrUnfocused: () => hidden,
    focusMainWindow: (opts) => focusCalls.push(opts),
    sendMain: (ch, ...args) => mainCalls.push(`${ch}:${JSON.stringify(args)}`),
    getSettings: () => settings,
    resolveIconPath: () => "/tmp/icon.png",
    onIncomingTooltipChange: (t) => {
      tooltip = t;
    },
    openUpdaterWindow: () => {},
    NotificationCtor: FakeNotification as never,
    powerSaveBlocker: {
      start: () => {
        blockerActive = true;
        return 7;
      },
      isStarted: () => blockerActive,
      stop: () => {
        const was = blockerActive;
        blockerActive = false;
        return was;
      },
    },
    appDock: { bounce: () => 1 },
  });

  ctrl.notifyIncomingCall({ callId: "call-1", callerName: "Алиса", withVideo: true });
  assert.equal(tooltip, "LSM.Comms — Входящий звонок");
  assert.equal(blockerActive, true);
  assert.equal(created.length, 1);
  assert.equal(created[0]?.options.title, "Входящий звонок");
  assert.equal(Array.isArray(created[0]?.options.actions), true);

  created[0]?.handlers.get("action")?.({}, 0);
  assert.ok(mainCalls.some((c) => c.includes('"action":"accept"')));

  ctrl.notifyIncomingCall({ callId: "call-2", callerName: "Боб", withVideo: false });
  assert.equal(blockerActive, true);
  ctrl.dismissIncomingCallIndicators();
  assert.equal(tooltip, null);
  assert.equal(blockerActive, false);
  assert.equal(created[1]?.closed, true);

  ctrl.notifyMail({ count: 2, latestFrom: "hr@corp", latestSubject: "Salary" });
  assert.equal(created.length, 2);

  settings = { ...settings, notifyMail: true, privacyHideContent: true };
  ctrl.notifyMail({ count: 1, latestFrom: "hr@corp", latestSubject: "Secret" });
  assert.equal(created.length, 3);
  assert.equal(created[2]?.options.title, "Новая почта");

  const testRes = ctrl.sendTestNotification();
  assert.equal(testRes.ok, true);

  // Message notification with privacy OFF on macOS exposes inline reply + mark-read
  settings = { ...settings, notifyMessages: true, privacyHideContent: false };
  ctrl.notifyMessage({
    title: "Алиса",
    body: "Стикер",
    conversationId: "conv-42",
    mediaUrl: "/stickers/ok.png",
    messageType: "sticker",
  });
  const msgNotif = created.at(-1);
  assert.equal(msgNotif?.options.hasReply, true);
  assert.equal(Array.isArray(msgNotif?.options.actions), true);
  msgNotif?.handlers.get("reply")?.({}, "  Тяжко  ");
  assert.ok(
    mainCalls.some(
      (c) =>
        c.startsWith("desktop:reply-conversation:") &&
        c.includes('"conversationId":"conv-42"') &&
        c.includes('"text":"Тяжко"'),
    ),
  );
  msgNotif?.handlers.get("action")?.({}, 0);
  assert.ok(mainCalls.some((c) => c === 'desktop:mark-conversation-read:["conv-42"]'));

  // With privacyHideContent ON, inline reply and actions are omitted
  settings = { ...settings, privacyHideContent: true };
  ctrl.notifyMessage({ title: "Алиса", body: "Секрет", conversationId: "conv-99" });
  const maskedMsgNotif = created.at(-1);
  assert.equal(maskedMsgNotif?.options.title, "LSM.Comms");
  assert.equal(maskedMsgNotif?.options.hasReply, undefined);

  // Meetings alert category respects notifyMeetings and privacyHideContent
  settings = { ...settings, notifyMeetings: false, privacyHideContent: false };
  assert.equal(
    ctrl.showAlertNotification({
      title: "Встреча через 15 мин",
      body: "«Планирование»",
      category: "meetings",
    }),
    false,
  );
  settings = { ...settings, notifyMeetings: true, privacyHideContent: true };
  assert.equal(
    ctrl.showAlertNotification({
      title: "Встреча через 15 мин",
      body: "«Секретная встреча»",
      category: "meetings",
      deepLink: { openSection: "calendar", externalEventId: "ext-1" },
    }),
    true,
  );
  const maskedMeetingNotif = created.at(-1);
  assert.equal(maskedMeetingNotif?.options.title, "Уведомление о встрече");
  maskedMeetingNotif?.handlers.get("click")?.();
  assert.ok(mainCalls.some((c) => c.includes('"openSection":"calendar"')));

  hidden = false;
  assert.equal(
    ctrl.showAlertNotification({ title: "Ping", body: "Check", category: "messages" }),
    false,
  );
  ctrl.dispose();
});
