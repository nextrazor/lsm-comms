import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { PushNotificationPayloadDTO } from "@lsm/shared";
import {
  clearAllClientFocusState,
  clearSocketPresenceState,
  getFocusedDeviceTokensForUser,
  getFocusedPushEndpointsForUser,
  hasActiveDesktopSocket,
  setSocketPresenceState,
} from "../src/realtime/client-focus.js";
import {
  applyPrivacyMask,
  isCategoryEnabledForDevice,
} from "../src/services/notification-privacy.js";
import {
  publishToDeviceStreams,
  registerDeviceStream,
  stopDeviceStreamTimers,
  updateDeviceStreamPreferences,
} from "../src/services/realtime-stream.js";

afterEach(() => {
  clearAllClientFocusState();
  stopDeviceStreamTimers();
});

test("notification privacy mask redacts call/message/mail content when enabled", () => {
  const baseMsg: PushNotificationPayloadDTO = {
    type: "message",
    title: "Секретный чат",
    body: "Конфиденциальный текст сообщения",
    tag: "msg-1",
    url: "/?openChat=conv-1",
    conversationId: "conv-1",
    timestamp: "2026-06-15T10:00:00.000Z",
  };
  assert.deepEqual(applyPrivacyMask(baseMsg, false), baseMsg);
  const maskedMsg = applyPrivacyMask(baseMsg, true);
  assert.equal(maskedMsg.title, "LSM.Comms");
  assert.equal(maskedMsg.body, "Новое сообщение");

  const callPayload: PushNotificationPayloadDTO = {
    type: "incoming_call",
    title: "Видеозвонок от Алиса",
    body: "Ответьте",
    tag: "call-1",
    url: "/?openCall=call-1",
    callerName: "Алиса",
    callId: "call-1",
    timestamp: "2026-06-15T10:00:00.000Z",
  };
  const maskedCall = applyPrivacyMask(callPayload, true);
  assert.equal(maskedCall.title, "Входящий звонок");
  assert.equal("callerName" in maskedCall, false);

  const mailPayload: PushNotificationPayloadDTO = {
    type: "mail",
    title: "Отчёт Q4",
    body: "Алиса: во вложении",
    tag: "mail-1",
    url: "/?openSection=mail",
    timestamp: "2026-06-15T10:00:00.000Z",
  };
  assert.equal(applyPrivacyMask(mailPayload, true).title, "Новая почта");

  assert.equal(
    isCategoryEnabledForDevice(
      { notifyMessages: false, notifyCalls: true, notifyMail: true },
      "messages",
    ),
    false,
  );
  assert.equal(
    isCategoryEnabledForDevice(
      { notifyMessages: false, notifyCalls: false, notifyMail: false },
      "test",
    ),
    true,
  );
});

test("client-focus tracks focused web endpoints, mobile deviceTokens, and desktop sockets", () => {
  setSocketPresenceState("sock-web", "user-1", {
    focused: true,
    pushEndpoint: "https://push.example/web-1",
    clientType: "web",
  });
  setSocketPresenceState("sock-mob", "user-1", {
    focused: true,
    deviceToken: "android-tok-1",
    clientType: "mobile",
  });
  setSocketPresenceState("sock-desk", "user-1", {
    focused: false,
    deviceToken: "desktop-darwin-1",
    clientType: "desktop",
  });

  assert.deepEqual([...getFocusedPushEndpointsForUser("user-1")], ["https://push.example/web-1"]);
  assert.deepEqual([...getFocusedDeviceTokensForUser("user-1")], ["android-tok-1"]);
  assert.equal(hasActiveDesktopSocket("user-1"), true);

  clearSocketPresenceState("sock-desk");
  assert.equal(hasActiveDesktopSocket("user-1"), false);
});

test("realtime-stream suppresses focused devices on messages, applies privacy mask, and bypasses suppression on call_ended", () => {
  const chunks: string[] = [];
  const unreg = registerDeviceStream({
    id: "stream-1",
    userId: "user-1",
    deviceToken: "android-tok-1",
    prefs: { notifyMessages: true, notifyCalls: true, notifyMail: true, privacyHideContent: true },
    write: (c) => chunks.push(c),
    close: () => {},
  });

  setSocketPresenceState("sock-mob", "user-1", {
    focused: true,
    deviceToken: "android-tok-1",
    clientType: "mobile",
  });

  const suppressed = publishToDeviceStreams(
    ["user-1"],
    {
      type: "message",
      title: "Алиса",
      body: "Привет",
      tag: "m1",
      url: "/?openChat=1",
      timestamp: "2026-06-15T10:00:00.000Z",
    },
    "messages",
  );
  assert.equal(suppressed.delivered, 0);

  setSocketPresenceState("sock-mob", "user-1", {
    focused: false,
    deviceToken: "android-tok-1",
    clientType: "mobile",
  });
  updateDeviceStreamPreferences("user-1", "android-tok-1", { privacyHideContent: true });

  const delivered = publishToDeviceStreams(
    ["user-1"],
    {
      type: "incoming_call",
      title: "Звонок от Алиса",
      body: "Детали",
      tag: "call-42",
      url: "/?openCall=call-42",
      callId: "call-42",
      callerName: "Алиса",
      timestamp: "2026-06-15T10:01:00.000Z",
    },
    "calls",
  );
  assert.equal(delivered.delivered, 1);
  assert.match(chunks[0] ?? "", /"title":"Входящий звонок"/);

  updateDeviceStreamPreferences("user-1", "android-tok-1", { notifyCalls: false });
  const endRes = publishToDeviceStreams(
    ["user-1"],
    {
      type: "call_ended",
      title: "Завершён",
      body: "",
      tag: "call-42",
      url: "/",
      callId: "call-42",
      timestamp: "2026-06-15T10:02:00.000Z",
    },
    "calls",
  );
  assert.equal(endRes.delivered, 1);
  unreg();
});
