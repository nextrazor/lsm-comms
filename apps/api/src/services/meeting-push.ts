import { sendPushToUsers } from "./web-push.js";

export async function sendMeetingReminderPush(params: {
  userIds: string[];
  title: string;
  body: string;
  tag: string;
  meetingId?: string;
  externalEventId?: string;
  startAt?: string;
}): Promise<void> {
  if (params.userIds.length === 0) return;
  const search = new URLSearchParams({ openSection: "calendar" });
  if (params.meetingId) search.set("meetingId", params.meetingId);
  if (params.externalEventId) search.set("externalEventId", params.externalEventId);
  await sendPushToUsers(
    params.userIds,
    {
      type: "meeting_reminder",
      title: params.title,
      body: params.body,
      tag: params.tag,
      url: `/?${search.toString()}`,
      renotify: true,
      ...(params.meetingId ? { meetingId: params.meetingId } : {}),
      ...(params.externalEventId ? { externalEventId: params.externalEventId } : {}),
      ...(params.startAt ? { startAt: params.startAt } : {}),
      timestamp: new Date().toISOString(),
    },
    { category: "meetings", ttl: 1800, urgency: "high" },
  );
}

export async function sendNewMeetingPush(params: {
  userIds: string[];
  title: string;
  body: string;
  tag: string;
  meetingId?: string;
  externalEventId?: string;
  startAt?: string | null;
}): Promise<void> {
  if (params.userIds.length === 0) return;
  const search = new URLSearchParams({ openSection: "calendar" });
  if (params.meetingId) search.set("meetingId", params.meetingId);
  if (params.externalEventId) search.set("externalEventId", params.externalEventId);
  await sendPushToUsers(
    params.userIds,
    {
      type: "meeting_created",
      title: params.title,
      body: params.body,
      tag: params.tag,
      url: `/?${search.toString()}`,
      renotify: true,
      ...(params.meetingId ? { meetingId: params.meetingId } : {}),
      ...(params.externalEventId ? { externalEventId: params.externalEventId } : {}),
      ...(params.startAt ? { startAt: params.startAt } : {}),
      timestamp: new Date().toISOString(),
    },
    { category: "meetings", ttl: 3600, urgency: "normal" },
  );
}

export async function sendMeetingRescheduledPush(params: {
  userIds: string[];
  title: string;
  body: string;
  tag: string;
  meetingId?: string;
  externalEventId?: string;
  startAt?: string | null;
}): Promise<void> {
  if (params.userIds.length === 0) return;
  const search = new URLSearchParams({ openSection: "calendar" });
  if (params.meetingId) search.set("meetingId", params.meetingId);
  if (params.externalEventId) search.set("externalEventId", params.externalEventId);
  if (params.startAt) search.set("startAt", params.startAt);
  await sendPushToUsers(
    params.userIds,
    {
      type: "meeting_rescheduled",
      title: params.title,
      body: params.body,
      tag: params.tag,
      url: `/?${search.toString()}`,
      renotify: true,
      ...(params.meetingId ? { meetingId: params.meetingId } : {}),
      ...(params.externalEventId ? { externalEventId: params.externalEventId } : {}),
      ...(params.startAt ? { startAt: params.startAt } : {}),
      timestamp: new Date().toISOString(),
    },
    { category: "meetings", ttl: 3600, urgency: "normal" },
  );
}
