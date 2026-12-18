import assert from "node:assert/strict";
import test from "node:test";
import {
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  makeUnseenMeetingKey,
  type UserNotificationItem,
} from "@lsm/shared/client";
import { isNewMeetingHighlighted } from "../src/components/calendar/calendarHelpers";
import { findCalendarNotificationTargetMatch } from "../src/hooks/useUnseenMeetingsHighlight";
import {
  type CalendarNotifTarget,
  handleWorkspaceUserNotification,
} from "../src/hooks/workspaceNotificationHandler";

test("isNewMeetingHighlighted checks both server isNew flag and first-view session keys", () => {
  const keys = new Set<string>([makeUnseenMeetingKey("exchange", "ews-1")]);
  assert.equal(isNewMeetingHighlighted("lsm", "m-1", true, new Set()), true);
  assert.equal(isNewMeetingHighlighted("lsm", "m-1", false, new Set()), false);
  assert.equal(isNewMeetingHighlighted("exchange", "ews-1", false, keys), true);
  assert.equal(isNewMeetingHighlighted("exchange", "ews-2", false, keys), false);
});

test("findCalendarNotificationTargetMatch resolves Exchange and internal LSM targets", () => {
  const ext: ExchangeExternalEventDTO = {
    id: "ext-uuid-1",
    ewsItemId: "ews-item-1",
    subject: "Встреча из почты",
    bodyPreview: null,
    location: null,
    organizerName: "Олег",
    organizerEmail: "oleg@corp.local",
    startAt: "2026-06-15T12:00:00.000Z",
    endAt: "2026-06-15T12:30:00.000Z",
    isAllDay: false,
    isRecurring: false,
    isCancelled: false,
    myResponseType: "NoResponseReceived",
    attendees: [],
  };
  const ev1 = {
    meetingId: "mtg-1",
    occurrenceId: "occ-1",
    startAt: "2026-06-15T09:00:00.000Z",
  } as CalendarEventDTO;
  const ev2 = {
    meetingId: "mtg-1",
    occurrenceId: "occ-2",
    startAt: "2026-06-22T11:00:00.000Z",
  } as CalendarEventDTO;

  assert.equal(
    findCalendarNotificationTargetMatch({ externalEventId: "ext-uuid-1" }, [ev1, ev2], [ext])
      .externalEvent?.id,
    "ext-uuid-1",
  );
  assert.equal(
    findCalendarNotificationTargetMatch({ ewsItemId: "ews-item-1" }, [ev1, ev2], [ext])
      .externalEvent?.ewsItemId,
    "ews-item-1",
  );
  assert.equal(
    findCalendarNotificationTargetMatch({ meetingId: "mtg-1" }, [ev1, ev2], [ext]).event
      ?.occurrenceId,
    "occ-1",
  );
  assert.equal(
    findCalendarNotificationTargetMatch(
      { meetingId: "mtg-1", startAt: "2026-06-22T11:00:00.000Z" },
      [ev1, ev2],
      [ext],
    ).event?.occurrenceId,
    "occ-2",
  );
});

test("handleWorkspaceUserNotification builds join action for internal reminder and calendar action for Exchange invite", () => {
  const toasts: Array<{
    title: string;
    tone?: string;
    actionLabel?: string;
    runAction?: () => void;
  }> = [];
  const joined: string[] = [];
  const openedCalendar: CalendarNotifTarget[] = [];
  const notificationsRef = { current: [] as UserNotificationItem[] };

  const baseCtx = {
    notificationsRef,
    setNotifications: (next: unknown) => {
      if (Array.isArray(next)) notificationsRef.current = next;
    },
    setUnreadNotificationsCount: () => {},
    soundEnabledRef: { current: false },
    shownMissedCallToastIdsRef: { current: new Set<string>() },
    deletedMeetingToastIdsRef: { current: new Set<string>() },
    pushToast: (t: {
      title?: string;
      tone?: string;
      action?: { label: string; onClick: () => void };
    }) => {
      toasts.push({
        title: t.title ?? "",
        tone: t.tone,
        actionLabel: t.action?.label,
        runAction: t.action?.onClick,
      });
      return "toast-1";
    },
    onJoinMeetingById: async (id: string) => {
      joined.push(id);
    },
    onOpenNotificationConversation: () => {},
    onCallBackNotification: async () => {},
    onOpenCalendarFromNotification: (target: CalendarNotifTarget) => {
      openedCalendar.push(target);
    },
  };

  handleWorkspaceUserNotification(baseCtx, {
    id: "n-rem-1",
    userId: "u-1",
    type: "meeting_reminder",
    title: "Встреча через 15 мин",
    body: "«Синк» • начало в 11:00",
    payload: { source: "lsm", meetingId: "m-42", startAt: "2026-06-15T08:00:00.000Z" },
    readAt: null,
    createdAt: "2026-06-15T07:45:00.000Z",
  });

  assert.equal(toasts[0]?.tone, "warning");
  assert.equal(toasts[0]?.actionLabel, "Войти во встречу");
  toasts[0]?.runAction?.();
  assert.deepEqual(joined, ["m-42"]);

  handleWorkspaceUserNotification(baseCtx, {
    id: "n-ext-1",
    userId: "u-1",
    type: "meeting_invited",
    title: "Новая встреча (почта)",
    body: "«Встреча с клиентом» • Ольга",
    payload: {
      source: "exchange",
      externalEventId: "ext-9",
      ewsItemId: "ews-9",
      scheduledAt: "2026-06-16T09:00:00.000Z",
    },
    readAt: null,
    createdAt: "2026-06-15T08:00:00.000Z",
  });

  assert.equal(toasts[1]?.actionLabel, "В календарь");
  toasts[1]?.runAction?.();
  assert.deepEqual(openedCalendar, [
    { externalEventId: "ext-9", ewsItemId: "ews-9", startAt: "2026-06-16T09:00:00.000Z" },
  ]);

  handleWorkspaceUserNotification(baseCtx, {
    id: "n-resched-1",
    userId: "u-1",
    type: "meeting_rescheduled",
    title: "Встреча перенесена",
    body: "«Синк» • 17.06, 14:00 (30 мин) • Иван",
    payload: {
      source: "lsm",
      meetingId: "m-42",
      startAt: "2026-06-17T11:00:00.000Z",
    },
    readAt: null,
    createdAt: "2026-06-15T09:00:00.000Z",
  });

  assert.equal(toasts[2]?.tone, "warning");
  assert.equal(toasts[2]?.actionLabel, "В календарь");
  toasts[2]?.runAction?.();
  assert.deepEqual(openedCalendar[1], {
    meetingId: "m-42",
    externalEventId: undefined,
    ewsItemId: undefined,
    startAt: "2026-06-17T11:00:00.000Z",
  });
});
