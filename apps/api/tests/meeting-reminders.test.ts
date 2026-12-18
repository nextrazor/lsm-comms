import assert from "node:assert/strict";
import test from "node:test";
import type { PushNotificationPayloadDTO } from "@lsm/shared";
import { clearSocketPresenceState, setSocketPresenceState } from "../src/realtime/client-focus.js";
import { findRescheduledExchangeEvents } from "../src/services/exchange-calendar-sync.js";
import {
  deduplicateNewExchangeMeetingsForNotice,
  hasMeetingOtherAttendees,
} from "../src/services/meeting-invite-notify.js";
import {
  applyPrivacyMask,
  isCategoryEnabledForDevice,
} from "../src/services/notification-privacy.js";
import {
  publishToDeviceStreams,
  registerDeviceStream,
  updateDeviceStreamPreferences,
} from "../src/services/realtime-stream.js";

test("notification privacy masks meeting_reminder and meeting_created payloads", () => {
  const reminder: PushNotificationPayloadDTO = {
    type: "meeting_reminder",
    title: "Встреча через 15 мин",
    body: "«Секретный совет директоров» • начало в 15:00",
    tag: "rem-1",
    url: "/?openSection=calendar",
    meetingId: "m-1",
    timestamp: "2026-06-15T14:45:00.000Z",
  };
  const created: PushNotificationPayloadDTO = {
    type: "meeting_created",
    title: "Новая встреча (почта)",
    body: "«Обсуждение бюджета» • Иванов И.",
    tag: "new-1",
    url: "/?openSection=calendar",
    externalEventId: "ext-1",
    timestamp: "2026-06-15T10:00:00.000Z",
  };

  assert.equal(applyPrivacyMask(reminder, false).body, reminder.body);
  const maskedRem = applyPrivacyMask(reminder, true);
  assert.equal(maskedRem.title, "Напоминание о встрече");
  assert.equal(maskedRem.body, "Скоро начнётся встреча в LSM.Comms");

  const maskedNew = applyPrivacyMask(created, true);
  assert.equal(maskedNew.title, "Новая встреча");
  assert.equal(maskedNew.body, "Вам назначена новая встреча в LSM.Comms");

  const rescheduled: PushNotificationPayloadDTO = {
    type: "meeting_rescheduled",
    title: "Встреча перенесена",
    body: "«Совет директоров» • 16.06, 15:00",
    tag: "resched-1",
    url: "/?openSection=calendar&meetingId=m-1",
    meetingId: "m-1",
    timestamp: "2026-06-15T11:00:00.000Z",
  };
  const maskedResched = applyPrivacyMask(rescheduled, true);
  assert.equal(maskedResched.title, "Встреча перенесена");
  assert.equal(maskedResched.body, "Изменилось расписание встречи в LSM.Comms");
});

test("isCategoryEnabledForDevice respects notifyMeetings flag with default true", () => {
  assert.equal(
    isCategoryEnabledForDevice(
      { notifyMessages: false, notifyCalls: false, notifyMail: false, notifyMeetings: true },
      "meetings",
    ),
    true,
  );
  assert.equal(
    isCategoryEnabledForDevice(
      { notifyMessages: true, notifyCalls: true, notifyMail: true, notifyMeetings: false },
      "meetings",
    ),
    false,
  );
  assert.equal(
    isCategoryEnabledForDevice(
      { notifyMessages: false, notifyCalls: false, notifyMail: false },
      "meetings",
    ),
    true,
  );
});

test("deduplicateNewExchangeMeetingsForNotice collapses recurring series to earliest occurrence", () => {
  const items = deduplicateNewExchangeMeetingsForNotice([
    {
      ewsItemId: "rec-2",
      subject: "Ежедневный стендап",
      startAt: "2026-06-17T09:00:00.000Z",
      endAt: "2026-06-17T09:30:00.000Z",
      location: null,
      organizerName: "Анна",
      organizerEmail: "anna@corp.local",
      isRecurring: true,
    },
    {
      ewsItemId: "rec-1",
      subject: "Ежедневный стендап",
      startAt: "2026-06-16T09:00:00.000Z",
      endAt: "2026-06-16T09:30:00.000Z",
      location: null,
      organizerName: "Анна",
      organizerEmail: "anna@corp.local",
      isRecurring: true,
    },
    {
      ewsItemId: "single-1",
      subject: "Демо релиза",
      startAt: "2026-06-16T15:00:00.000Z",
      endAt: "2026-06-16T16:00:00.000Z",
      location: "Переговорка 2",
      organizerName: "Борис",
      organizerEmail: "boris@corp.local",
      isRecurring: false,
    },
  ]);

  assert.equal(items.length, 2);
  assert.equal(items[0]?.ewsItemId, "rec-1");
  assert.equal(items[1]?.ewsItemId, "single-1");
});

test("realtime-stream suppresses focused devices for meetings category and respects notifyMeetings", () => {
  const chunks: string[] = [];
  const unreg = registerDeviceStream({
    id: "stream-mtg-1",
    userId: "user-mtg",
    deviceToken: "android-mtg-tok",
    prefs: {
      notifyMessages: true,
      notifyCalls: true,
      notifyMail: true,
      notifyMeetings: true,
      privacyHideContent: true,
    },
    write: (c) => chunks.push(c),
    close: () => {},
  });

  const payload: PushNotificationPayloadDTO = {
    type: "meeting_reminder",
    title: "Встреча через 15 мин",
    body: "«Планирование» • начало в 11:00",
    tag: "mtg-1",
    url: "/?openSection=calendar&meetingId=m-1",
    meetingId: "m-1",
    timestamp: "2026-06-15T10:45:00.000Z",
  };

  setSocketPresenceState("sock-mtg-mob", "user-mtg", {
    focused: true,
    deviceToken: "android-mtg-tok",
    clientType: "mobile",
  });
  assert.equal(publishToDeviceStreams(["user-mtg"], payload, "meetings").delivered, 0);

  setSocketPresenceState("sock-mtg-mob", "user-mtg", {
    focused: false,
    deviceToken: "android-mtg-tok",
    clientType: "mobile",
  });
  const res = publishToDeviceStreams(["user-mtg"], payload, "meetings");
  assert.equal(res.delivered, 1);
  assert.match(chunks[0] ?? "", /"title":"Напоминание о встрече"/);

  updateDeviceStreamPreferences("user-mtg", "android-mtg-tok", { notifyMeetings: false });
  assert.equal(publishToDeviceStreams(["user-mtg"], payload, "meetings").delivered, 0);

  clearSocketPresenceState("sock-mtg-mob");
  unreg();
});

test("findRescheduledExchangeEvents detects shifted upcoming external meetings and filters out unchanged/self/declined/past", () => {
  const nowMs = Date.parse("2026-06-15T10:00:00.000Z");
  const existingById = new Map([
    [
      "ews-moved",
      {
        startAt: new Date("2026-06-16T10:00:00.000Z"),
        endAt: new Date("2026-06-16T11:00:00.000Z"),
        isCancelled: false,
      },
    ],
    [
      "ews-same",
      {
        startAt: new Date("2026-06-16T12:00:00.000Z"),
        endAt: new Date("2026-06-16T12:30:00.000Z"),
        isCancelled: false,
      },
    ],
    [
      "ews-self",
      {
        startAt: new Date("2026-06-16T14:00:00.000Z"),
        endAt: new Date("2026-06-16T15:00:00.000Z"),
        isCancelled: false,
      },
    ],
    [
      "ews-declined",
      {
        startAt: new Date("2026-06-16T16:00:00.000Z"),
        endAt: new Date("2026-06-16T17:00:00.000Z"),
        isCancelled: false,
      },
    ],
    [
      "ews-past",
      {
        startAt: new Date("2026-06-14T10:00:00.000Z"),
        endAt: new Date("2026-06-14T11:00:00.000Z"),
        isCancelled: false,
      },
    ],
  ]);

  const baseEv = {
    ewsChangeKey: "ck-1",
    bodyPreview: null,
    bodyText: null,
    bodyHtml: null,
    location: "Комната 1",
    organizerName: "Олег",
    organizerEmail: "oleg@corp.local",
    isAllDay: false,
    isRecurring: false,
    isCancelled: false,
    myResponseType: "Accept",
    attendees: [],
    detailsHydrated: true,
  };

  const shifted = findRescheduledExchangeEvents({
    existingById,
    nextEvents: [
      {
        ...baseEv,
        ewsItemId: "ews-moved",
        subject: "Синк команды",
        startAt: "2026-06-16T11:00:00.000Z",
        endAt: "2026-06-16T12:00:00.000Z",
      },
      {
        ...baseEv,
        ewsItemId: "ews-same",
        subject: "Без переноса",
        startAt: "2026-06-16T12:00:00.000Z",
        endAt: "2026-06-16T12:30:00.000Z",
      },
      {
        ...baseEv,
        ewsItemId: "ews-self",
        subject: "Моя встреча",
        organizerEmail: "me@corp.local",
        startAt: "2026-06-16T15:00:00.000Z",
        endAt: "2026-06-16T16:00:00.000Z",
      },
      {
        ...baseEv,
        ewsItemId: "ews-declined",
        subject: "Отклонённая",
        myResponseType: "Decline",
        startAt: "2026-06-16T17:00:00.000Z",
        endAt: "2026-06-16T18:00:00.000Z",
      },
      {
        ...baseEv,
        ewsItemId: "ews-past",
        subject: "Прошлая",
        startAt: "2026-06-14T11:00:00.000Z",
        endAt: "2026-06-14T12:00:00.000Z",
      },
    ],
    insertedIdByEwsId: new Map([["ews-moved", "ext-uuid-moved"]]),
    selfEmail: "me@corp.local",
    nowMs,
  });

  assert.equal(shifted.length, 1);
  assert.equal(shifted[0]?.id, "ext-uuid-moved");
  assert.equal(shifted[0]?.ewsItemId, "ews-moved");
  assert.equal(shifted[0]?.previousStartAt, "2026-06-16T10:00:00.000Z");
  assert.equal(shifted[0]?.startAt, "2026-06-16T11:00:00.000Z");
});

test("hasMeetingOtherAttendees counts external and optional external attendees", () => {
  assert.equal(
    hasMeetingOtherAttendees(
      { externalAttendeeEmails: [], optionalExternalAttendeeEmails: [] },
      ["org-1"],
      "org-1",
    ),
    false,
  );
  assert.equal(
    hasMeetingOtherAttendees(
      { externalAttendeeEmails: ["guest@ext.test"], optionalExternalAttendeeEmails: [] },
      ["org-1"],
      "org-1",
    ),
    true,
  );
  assert.equal(
    hasMeetingOtherAttendees(
      { externalAttendeeEmails: [], optionalExternalAttendeeEmails: ["opt@ext.test"] },
      ["org-1"],
      "org-1",
    ),
    true,
  );
  assert.equal(
    hasMeetingOtherAttendees(
      { externalAttendeeEmails: [], optionalExternalAttendeeEmails: [] },
      ["org-1", "user-2"],
      "org-1",
    ),
    true,
  );
});
