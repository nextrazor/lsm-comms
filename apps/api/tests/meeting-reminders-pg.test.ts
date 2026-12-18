import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { ensureMeetingReminderTables } from "../src/db/ensure-meeting-reminders.js";
import { ensureMessageFormattingAndQuoteColumns } from "../src/db/ensure-message-columns.js";
import { db, pool } from "../src/db/index.js";
import {
  callSessions,
  conversations,
  exchangeExternalEvents,
  userNotifications,
  users,
} from "../src/db/schema.js";
import { HttpError } from "../src/lib/http.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerMeetingRoutes } from "../src/routes/meetings.js";
import { registerNotificationRoutes } from "../src/routes/notifications.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";
import { pollDueMeetingReminders } from "../src/services/meeting-reminders.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds: string[] = [];
const createdConvIds: string[] = [];

after(async () => {
  try {
    if (!pgUnavailable) {
      if (createdConvIds.length > 0) {
        await db
          .delete(conversations)
          .where(inArray(conversations.id, createdConvIds))
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
    }
  } finally {
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

if (!pgUnavailable) {
  test("PostgreSQL + Fastify: meeting preferences, unseen highlights, and internal+Exchange reminder dispatch", async () => {
    await ensureMessageFormattingAndQuoteColumns();
    await ensureMeetingReminderTables();

    const suffix = randomUUID().slice(0, 8);
    const [organizer, invitee] = await db
      .insert(users)
      .values([
        {
          email: `org-${suffix}@example.test`,
          displayName: `Организатор ${suffix}`,
          role: "employee",
        },
        {
          email: `inv-${suffix}@example.test`,
          displayName: `Участник ${suffix}`,
          role: "employee",
        },
      ])
      .returning();
    assert.ok(organizer && invitee);
    createdUserIds.push(organizer.id, invitee.id);

    const orgToken = await signUserToken({
      id: organizer.id,
      role: organizer.role,
      displayName: organizer.displayName,
    });
    const invToken = await signUserToken({
      id: invitee.id,
      role: invitee.role,
      displayName: invitee.displayName,
    });

    const app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    });
    await registerNotificationRoutes(app);
    await registerMeetingRoutes(app);
    await app.ready();

    try {
      // 1. Default preferences are [15] min, remindersEnabled=true, notifyNewMeetings=true
      const prefGetRes = await app.inject({
        method: "GET",
        url: "/api/v1/notifications/meeting-preferences",
        headers: { authorization: `Bearer ${invToken}` },
      });
      assert.equal(prefGetRes.statusCode, 200);
      assert.deepEqual(prefGetRes.json().preferences, {
        remindersEnabled: true,
        reminderMinutes: [15],
        notifyNewMeetings: true,
      });

      // 2. Rejects >3 reminders
      const tooManyRes = await app.inject({
        method: "PATCH",
        url: "/api/v1/notifications/meeting-preferences",
        headers: { authorization: `Bearer ${invToken}` },
        payload: { reminderMinutes: [5, 10, 15, 30] },
      });
      assert.equal(tooManyRes.statusCode, 400);

      // 3. Accepts up to 3 custom reminders sorted desc
      const prefPatchRes = await app.inject({
        method: "PATCH",
        url: "/api/v1/notifications/meeting-preferences",
        headers: { authorization: `Bearer ${invToken}` },
        payload: { reminderMinutes: [5, 30, 15], remindersEnabled: true, notifyNewMeetings: true },
      });
      assert.equal(prefPatchRes.statusCode, 200);
      assert.deepEqual(prefPatchRes.json().preferences.reminderMinutes, [30, 15, 5]);

      // 4. Create internal scheduled meeting 15 min from now -> invitee gets notification + isNew=true
      const baseNowMs = Date.now();
      const meetingStartIso = new Date(baseNowMs + 15 * 60_000).toISOString();
      const createRes = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { authorization: `Bearer ${orgToken}` },
        payload: {
          title: `Планирование ${suffix}`,
          scheduledAt: meetingStartIso,
          durationMinutes: 45,
          timezone: "Europe/Moscow",
          participantIds: [invitee.id],
          syncToExchange: false,
        },
      });
      assert.equal(createRes.statusCode, 201);
      const createdMeeting = createRes.json().meeting as { id: string; conversationId: string };
      createdConvIds.push(createdMeeting.conversationId);

      // Invitee sees unseen count = 1 and meeting marked isNew=true
      const unseenBefore = await app.inject({
        method: "GET",
        url: "/api/v1/calendar/unseen",
        headers: { authorization: `Bearer ${invToken}` },
      });
      assert.equal(unseenBefore.statusCode, 200);
      assert.equal(unseenBefore.json().unseenCount, 1);
      assert.deepEqual(unseenBefore.json().meetingIds, [createdMeeting.id]);

      const listInvMeetings = await app.inject({
        method: "GET",
        url: "/api/v1/meetings",
        headers: { authorization: `Bearer ${invToken}` },
      });
      assert.equal(listInvMeetings.statusCode, 200);
      const invMtg = (
        listInvMeetings.json().meetings as Array<{ id: string; isNew?: boolean }>
      ).find((m) => m.id === createdMeeting.id);
      assert.equal(invMtg?.isNew, true);

      // Organizer does NOT see own created meeting as isNew
      const listOrgMeetings = await app.inject({
        method: "GET",
        url: "/api/v1/meetings",
        headers: { authorization: `Bearer ${orgToken}` },
      });
      const orgMtg = (
        listOrgMeetings.json().meetings as Array<{ id: string; isNew?: boolean }>
      ).find((m) => m.id === createdMeeting.id);
      assert.equal(orgMtg?.isNew, undefined);

      // Mark seen clears unseen count & isNew
      const markSeenRes = await app.inject({
        method: "POST",
        url: "/api/v1/calendar/seen",
        headers: { authorization: `Bearer ${invToken}` },
        payload: { meetingIds: [createdMeeting.id] },
      });
      assert.equal(markSeenRes.statusCode, 200);
      assert.equal(markSeenRes.json().unseenCount, 0);

      // 5. Insert an upcoming Exchange external event starting in 15 min + a cancelled one + an all-day one
      const extStart = new Date(baseNowMs + 15 * 60_000);
      const extEnd = new Date(baseNowMs + 45 * 60_000);
      await db.insert(exchangeExternalEvents).values([
        {
          userId: invitee.id,
          ewsItemId: `ews-due-${suffix}`,
          subject: `Почтовая встреча ${suffix}`,
          location: "Zoom",
          organizerName: "Коллега",
          organizerEmail: "colleague@corp.test",
          startAt: extStart,
          endAt: extEnd,
          isAllDay: false,
          isRecurring: false,
          isCancelled: false,
          myResponseType: "Accept",
        },
        {
          userId: invitee.id,
          ewsItemId: `ews-cancel-${suffix}`,
          subject: `Отменённая ${suffix}`,
          startAt: extStart,
          endAt: extEnd,
          isAllDay: false,
          isRecurring: false,
          isCancelled: true,
          myResponseType: "Accept",
        },
        {
          userId: invitee.id,
          ewsItemId: `ews-allday-${suffix}`,
          subject: `Весь день ${suffix}`,
          startAt: extStart,
          endAt: extEnd,
          isAllDay: true,
          isRecurring: false,
          isCancelled: false,
          myResponseType: "Accept",
        },
      ]);

      // Poll at baseNowMs -> should dispatch 15-min reminder for BOTH internal meeting (organizer + invitee) and Exchange event (invitee), skipping cancelled & all-day!
      const dispatchedFirst = await pollDueMeetingReminders(baseNowMs + 1_000);
      assert.ok(
        dispatchedFirst >= 3,
        `Expected at least 3 reminders dispatched, got ${dispatchedFirst}`,
      );

      const invReminderRows = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, invitee.id),
            eq(userNotifications.type, "meeting_reminder"),
          ),
        );
      const sources = invReminderRows.map((r) => (r.payload as { source?: string }).source).sort();
      assert.deepEqual(sources, ["exchange", "lsm"]);

      // Second poll immediately after must be idempotent (0 new reminders for invitee)
      await pollDueMeetingReminders(baseNowMs + 2_000);
      const invReminderRowsAfter = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, invitee.id),
            eq(userNotifications.type, "meeting_reminder"),
          ),
        );
      assert.equal(invReminderRowsAfter.length, 2);

      // Poll at T-5min -> fires invitee's second configured reminder (5 min) for both internal and Exchange!
      await pollDueMeetingReminders(baseNowMs + 10 * 60_000 + 1_000);
      const invReminderRowsAt5 = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, invitee.id),
            eq(userNotifications.type, "meeting_reminder"),
          ),
        );
      assert.equal(invReminderRowsAt5.length, 4);

      // Clean up created meeting row explicitly
      await db.delete(callSessions).where(eq(callSessions.id, createdMeeting.id));
    } finally {
      await app.close();
    }
  });

  test("PostgreSQL + Fastify: rescheduling meeting or recurring occurrence creates meeting_rescheduled notifications", async () => {
    await ensureMessageFormattingAndQuoteColumns();
    await ensureMeetingReminderTables();

    const suffix = randomUUID().slice(0, 8);
    const [organizer, participant, newcomer] = await db
      .insert(users)
      .values([
        {
          email: `res-org-${suffix}@example.test`,
          displayName: `Орг ${suffix}`,
          role: "employee",
        },
        {
          email: `res-part-${suffix}@example.test`,
          displayName: `Участник ${suffix}`,
          role: "employee",
        },
        {
          email: `res-new-${suffix}@example.test`,
          displayName: `Новый ${suffix}`,
          role: "employee",
        },
      ])
      .returning();
    assert.ok(organizer && participant && newcomer);
    createdUserIds.push(organizer.id, participant.id, newcomer.id);

    const orgToken = await signUserToken({
      id: organizer.id,
      role: organizer.role,
      displayName: organizer.displayName,
    });

    const app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    });
    await registerNotificationRoutes(app);
    await registerMeetingRoutes(app);
    await app.ready();

    try {
      const start1 = new Date(Date.now() + 2 * 3_600_000);
      const start2 = new Date(Date.now() + 5 * 3_600_000);
      const createRes = await app.inject({
        method: "POST",
        url: "/api/v1/meetings",
        headers: { authorization: `Bearer ${orgToken}` },
        payload: {
          title: `Релиз ${suffix}`,
          scheduledAt: start1.toISOString(),
          durationMinutes: 60,
          timezone: "Europe/Moscow",
          participantIds: [participant.id],
          recurrence: { frequency: "weekly", interval: 1, endType: "never" },
          syncToExchange: false,
        },
      });
      assert.equal(createRes.statusCode, 201);
      const created = createRes.json().meeting as { id: string; conversationId: string };
      createdConvIds.push(created.conversationId);

      // Title-only edit must NOT create meeting_rescheduled
      const titleOnlyRes = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${created.id}`,
        headers: { authorization: `Bearer ${orgToken}` },
        payload: { title: `Релиз обновлён ${suffix}` },
      });
      assert.equal(titleOnlyRes.statusCode, 200);
      const afterTitleOnly = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, participant.id),
            eq(userNotifications.type, "meeting_rescheduled"),
          ),
        );
      assert.equal(afterTitleOnly.length, 0);

      // Reschedule series + add newcomer at the same time:
      // participant gets meeting_rescheduled, newcomer gets meeting_invited (not meeting_rescheduled), organizer gets none.
      const patchRes = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${created.id}`,
        headers: { authorization: `Bearer ${orgToken}` },
        payload: {
          scheduledAt: start2.toISOString(),
          durationMinutes: 45,
          participantIds: [participant.id, newcomer.id],
        },
      });
      assert.equal(patchRes.statusCode, 200);

      const [partNotifs, newNotifs, orgNotifs] = await Promise.all([
        db
          .select()
          .from(userNotifications)
          .where(
            and(
              eq(userNotifications.userId, participant.id),
              eq(userNotifications.type, "meeting_rescheduled"),
            ),
          ),
        db.select().from(userNotifications).where(eq(userNotifications.userId, newcomer.id)),
        db
          .select()
          .from(userNotifications)
          .where(
            and(
              eq(userNotifications.userId, organizer.id),
              eq(userNotifications.type, "meeting_rescheduled"),
            ),
          ),
      ]);
      assert.equal(partNotifs.length, 1);
      const firstPartNotif = partNotifs[0];
      assert.ok(firstPartNotif);
      assert.equal(firstPartNotif.title, "Встреча перенесена");
      const firstPayload = firstPartNotif.payload as { meetingId?: string; startAt?: string };
      assert.equal(firstPayload.meetingId, created.id);
      assert.equal(firstPayload.startAt, start2.toISOString());
      assert.equal(newNotifs.filter((n) => n.type === "meeting_invited").length, 1);
      assert.equal(newNotifs.filter((n) => n.type === "meeting_rescheduled").length, 0);
      assert.equal(orgNotifs.length, 0);

      // Reschedule a single occurrence (twice: first away from start2, then back to start2)
      const occNewStart = new Date(start2.getTime() + 90 * 60_000);
      const occRes1 = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${created.id}/occurrences`,
        headers: { authorization: `Bearer ${orgToken}` },
        payload: {
          originalStartAt: start2.toISOString(),
          occurrenceIndex: 0,
          newStartAt: occNewStart.toISOString(),
          durationMinutes: 30,
        },
      });
      assert.equal(occRes1.statusCode, 200);

      const occRes2 = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${created.id}/occurrences`,
        headers: { authorization: `Bearer ${orgToken}` },
        payload: {
          originalStartAt: start2.toISOString(),
          occurrenceIndex: 0,
          newStartAt: start2.toISOString(),
          durationMinutes: 45,
        },
      });
      assert.equal(occRes2.statusCode, 200);

      const allPartResched = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, participant.id),
            eq(userNotifications.type, "meeting_rescheduled"),
          ),
        );
      assert.equal(allPartResched.length, 3);

      const newPartResched = await db
        .select()
        .from(userNotifications)
        .where(
          and(
            eq(userNotifications.userId, newcomer.id),
            eq(userNotifications.type, "meeting_rescheduled"),
          ),
        );
      assert.equal(newPartResched.length, 2);

      await db.delete(callSessions).where(eq(callSessions.id, created.id));
    } finally {
      await app.close();
    }
  });
}
