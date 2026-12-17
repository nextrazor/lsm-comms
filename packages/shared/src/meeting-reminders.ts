import { z } from "zod";

export const DEFAULT_MEETING_REMINDER_MINUTES = [15] as const;
export const MAX_MEETING_REMINDERS = 3;
export const MIN_MEETING_REMINDER_MINUTES = 1;
export const MAX_MEETING_REMINDER_MINUTES = 10_080;
export const MEETING_REMINDER_PRESET_MINUTES = [5, 10, 15, 30, 60, 120, 1440] as const;
export const MEETING_REMINDER_GRACE_WINDOW_MS = 5 * 60_000;

export interface MeetingNotificationPreferencesDTO {
  remindersEnabled: boolean;
  reminderMinutes: number[];
  notifyNewMeetings: boolean;
}

export type UpdateMeetingNotificationPreferencesInput = Partial<MeetingNotificationPreferencesDTO>;

export interface MarkMeetingsSeenInput {
  meetingIds?: string[];
  externalEventIds?: string[];
  all?: boolean;
}

export const DEFAULT_MEETING_NOTIFICATION_PREFERENCES: MeetingNotificationPreferencesDTO = {
  remindersEnabled: true,
  reminderMinutes: [...DEFAULT_MEETING_REMINDER_MINUTES],
  notifyNewMeetings: true,
};

export function normalizeMeetingReminderMinutes(raw: readonly unknown[]): number[] {
  const unique = new Set<number>();
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isFinite(item)) continue;
    const rounded = Math.round(item);
    if (rounded < MIN_MEETING_REMINDER_MINUTES || rounded > MAX_MEETING_REMINDER_MINUTES) continue;
    unique.add(rounded);
  }
  return Array.from(unique)
    .sort((a, b) => b - a)
    .slice(0, MAX_MEETING_REMINDERS);
}

export function formatReminderOffsetRu(minutes: number): string {
  const safe = Math.max(1, Math.round(minutes));
  if (safe < 60) return `${safe} мин`;
  if (safe % 1440 === 0) {
    const days = safe / 1440;
    return `${days} дн`;
  }
  if (safe > 1440) {
    const days = Math.floor(safe / 1440);
    const remHours = Math.floor((safe % 1440) / 60);
    return remHours > 0 ? `${days} дн ${remHours} ч` : `${days} дн`;
  }
  const hours = Math.floor(safe / 60);
  const remMin = safe % 60;
  return remMin > 0 ? `${hours} ч ${remMin} мин` : `${hours} ч`;
}

export function formatMeetingReminderTitleRu(minutesBefore: number): string {
  return `Встреча через ${formatReminderOffsetRu(Math.max(1, Math.round(minutesBefore)))}`;
}

export function isMeetingReminderDue(opts: {
  startMs: number;
  nowMs: number;
  offsetMinutes: number;
  graceWindowMs?: number;
}): boolean {
  const { startMs, nowMs, offsetMinutes } = opts;
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs) || !Number.isFinite(offsetMinutes)) {
    return false;
  }
  if (offsetMinutes < MIN_MEETING_REMINDER_MINUTES || startMs <= nowMs) return false;
  const offsetMs = offsetMinutes * 60_000;
  const triggerMs = startMs - offsetMs;
  const graceMs = Math.min(opts.graceWindowMs ?? MEETING_REMINDER_GRACE_WINDOW_MS, offsetMs);
  return nowMs >= triggerMs && nowMs - triggerMs <= graceMs;
}

export function makeUnseenMeetingKey(source: "lsm" | "exchange", id: string): string {
  return `${source}:${id}`;
}

export const meetingReminderMinutesSchema = z
  .array(
    z.coerce
      .number()
      .int()
      .min(MIN_MEETING_REMINDER_MINUTES, "Минимум 1 минута до встречи")
      .max(MAX_MEETING_REMINDER_MINUTES, "Максимум 7 дней (10080 минут) до встречи"),
  )
  .max(MAX_MEETING_REMINDERS, `Можно настроить не более ${MAX_MEETING_REMINDERS} напоминаний`)
  .transform((vals) => normalizeMeetingReminderMinutes(vals));

export const updateMeetingNotificationPreferencesSchema = z
  .object({
    remindersEnabled: z.boolean().optional(),
    reminderMinutes: meetingReminderMinutesSchema.optional(),
    notifyNewMeetings: z.boolean().optional(),
  })
  .strict();

export const markMeetingsSeenSchema = z
  .object({
    meetingIds: z.array(z.string().uuid()).max(200).optional(),
    externalEventIds: z.array(z.string().trim().min(1).max(512)).max(200).optional(),
    all: z.boolean().optional(),
  })
  .strict();
