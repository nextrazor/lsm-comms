import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MEETING_NOTIFICATION_PREFERENCES,
  formatMeetingReminderTitleRu,
  formatReminderOffsetRu,
  isMeetingReminderDue,
  MAX_MEETING_REMINDERS,
  makeUnseenMeetingKey,
  markMeetingsSeenSchema,
  normalizeMeetingReminderMinutes,
  updateMeetingNotificationPreferencesSchema,
} from "../src/meeting-reminders.js";

test("normalizeMeetingReminderMinutes deduplicates, sorts descending, filters invalid, and caps at 3", () => {
  assert.deepEqual(normalizeMeetingReminderMinutes([5, 15, 60, 15, 1440]), [1440, 60, 15]);
  assert.equal(normalizeMeetingReminderMinutes([1, 2, 3, 4]).length, MAX_MEETING_REMINDERS);
  assert.deepEqual(normalizeMeetingReminderMinutes([0, -10, 999999, Number.NaN, 15]), [15]);
  assert.deepEqual(DEFAULT_MEETING_NOTIFICATION_PREFERENCES.reminderMinutes, [15]);
});

test("formatReminderOffsetRu and formatMeetingReminderTitleRu format minutes, hours, and days", () => {
  assert.equal(formatReminderOffsetRu(5), "5 мин");
  assert.equal(formatReminderOffsetRu(15), "15 мин");
  assert.equal(formatReminderOffsetRu(60), "1 ч");
  assert.equal(formatReminderOffsetRu(90), "1 ч 30 мин");
  assert.equal(formatReminderOffsetRu(1440), "1 дн");
  assert.equal(formatReminderOffsetRu(1560), "1 дн 2 ч");
  assert.equal(formatMeetingReminderTitleRu(15), "Встреча через 15 мин");
  assert.equal(formatMeetingReminderTitleRu(60), "Встреча через 1 ч");
});

test("isMeetingReminderDue fires inside grace window and skips too-early, past, or stale meetings", () => {
  const startMs = Date.parse("2026-06-15T14:00:00.000Z");

  // 16 min before start -> not due yet for 15-min reminder
  assert.equal(
    isMeetingReminderDue({ startMs, nowMs: startMs - 16 * 60_000, offsetMinutes: 15 }),
    false,
  );
  // Exact 15 min before start -> due
  assert.equal(
    isMeetingReminderDue({ startMs, nowMs: startMs - 15 * 60_000, offsetMinutes: 15 }),
    true,
  );
  // 2 min after trigger (13 min before start) -> still due within 5-min grace window
  assert.equal(
    isMeetingReminderDue({ startMs, nowMs: startMs - 13 * 60_000, offsetMinutes: 15 }),
    true,
  );
  // 7 min after trigger (8 min before start) -> past 5-min grace window (avoids stale spam on newly created meeting)
  assert.equal(
    isMeetingReminderDue({ startMs, nowMs: startMs - 8 * 60_000, offsetMinutes: 15 }),
    false,
  );
  // Already started -> never due
  assert.equal(isMeetingReminderDue({ startMs, nowMs: startMs, offsetMinutes: 15 }), false);
  assert.equal(
    isMeetingReminderDue({ startMs, nowMs: startMs + 60_000, offsetMinutes: 15 }),
    false,
  );
  // Short 2-min offset never has grace window larger than offset
  assert.equal(isMeetingReminderDue({ startMs, nowMs: startMs - 60_000, offsetMinutes: 2 }), true);
});

test("meeting notification Zod schemas validate up to 3 reminders and seen payloads", () => {
  const ok = updateMeetingNotificationPreferencesSchema.parse({
    remindersEnabled: true,
    reminderMinutes: [5, 30, 15],
    notifyNewMeetings: false,
  });
  assert.deepEqual(ok, {
    remindersEnabled: true,
    reminderMinutes: [30, 15, 5],
    notifyNewMeetings: false,
  });

  assert.equal(
    updateMeetingNotificationPreferencesSchema.safeParse({
      reminderMinutes: [5, 10, 15, 30],
    }).success,
    false,
  );
  assert.equal(
    updateMeetingNotificationPreferencesSchema.safeParse({
      reminderMinutes: [0],
    }).success,
    false,
  );
  assert.equal(
    updateMeetingNotificationPreferencesSchema.safeParse({
      reminderMinutes: [20_000],
    }).success,
    false,
  );

  const seen = markMeetingsSeenSchema.parse({
    meetingIds: ["11111111-1111-4111-8111-111111111111"],
    externalEventIds: ["ews-item-123"],
  });
  assert.equal(seen.meetingIds?.length, 1);
  assert.equal(seen.externalEventIds?.[0], "ews-item-123");
  assert.equal(markMeetingsSeenSchema.safeParse({ meetingIds: ["not-a-uuid"] }).success, false);
  assert.equal(makeUnseenMeetingKey("exchange", "ews-1"), "exchange:ews-1");
});
