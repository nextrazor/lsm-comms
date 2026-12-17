import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarEventDTO,
  COMMON_TIMEZONES,
  type ExchangeNotifyMode,
  getMeetingJoinAvailability,
  ISO_WEEKDAY_SHORT_RU,
  type MeetingAccessPolicy,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  type RecurrenceEndType,
  type RecurrenceFrequency,
} from "@lsm/shared/client";

export type RecurrencePresetKey = RecurrenceFrequency | "biweekly";

export interface RecurrenceDraftState {
  preset: RecurrencePresetKey;
  interval: number;
  byWeekday: number[];
  endType: RecurrenceEndType;
  until: string;
  count: number;
}

export interface PreJoinMediaPrefs {
  initialAudio: boolean;
  initialVideo: boolean;
  cameraFacing?: "user" | "environment";
}

export const RECURRENCE_PRESET_OPTIONS: ReadonlyArray<{
  value: RecurrencePresetKey;
  label: string;
}> = [
  { value: "none", label: "Без повтора" },
  { value: "daily", label: "Ежедневно" },
  { value: "weekdays", label: "По будням" },
  { value: "weekly", label: "Еженедельно" },
  { value: "biweekly", label: "Раз в 2 нед." },
  { value: "monthly", label: "Ежемесячно" },
];

export const ACCESS_POLICY_OPTIONS: ReadonlyArray<{
  value: MeetingAccessPolicy;
  label: string;
}> = [
  { value: "organizer_only", label: ACCESS_POLICY_LABELS_RU.organizer_only },
  { value: "participants", label: ACCESS_POLICY_LABELS_RU.participants },
  { value: "all_employees", label: ACCESS_POLICY_LABELS_RU.all_employees },
  { value: "selected_users", label: ACCESS_POLICY_LABELS_RU.selected_users },
];

export const EXCHANGE_NOTIFY_OPTIONS: ReadonlyArray<{
  value: ExchangeNotifyMode;
  label: string;
}> = [
  { value: "auto", label: "Авто (только при изменениях)" },
  { value: "changed_only", label: "Только добавленным/удалённым" },
  { value: "all", label: "Уведомить всех участников" },
  { value: "none", label: "Не отправлять письма" },
];

export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 7] as const;

export function getWeekdayShortLabel(isoDow: number): string {
  return ISO_WEEKDAY_SHORT_RU[isoDow] ?? String(isoDow);
}

const pendingPreJoinPrefs = new Map<string, PreJoinMediaPrefs>();

export function setPendingPreJoinMediaPrefs(meetingId: string, prefs: PreJoinMediaPrefs): void {
  pendingPreJoinPrefs.set(meetingId, prefs);
}

export function consumePendingPreJoinMediaPrefs(meetingId: string): PreJoinMediaPrefs | null {
  const existing = pendingPreJoinPrefs.get(meetingId) ?? null;
  if (existing) pendingPreJoinPrefs.delete(meetingId);
  return existing;
}

export function resolveMeetingCardSchedule(item: MeetingSummary) {
  const availability = getMeetingJoinAvailability(item);
  const isEnded = availability.status === "ended";
  const isTooEarly = availability.status === "too_early";
  return {
    availability,
    isEnded,
    isTooEarly,
    statusText: isEnded ? "Завершена" : isTooEarly ? "Запланирована" : "Активна",
  };
}

export function getUpcomingEventView(ev: CalendarEventDTO, idx: number) {
  const status: string = ev.meeting?.status ?? ev.status ?? "active";
  const meetingId = ev.meetingId ?? ev.meeting?.id ?? null;
  const statusLabel =
    status === "ended" ? " · Завершена" : status === "cancelled" ? " · Отменена" : "";
  const raw = ev.effectiveDurationMinutes ?? ev.durationMinutes ?? ev.meeting?.durationMinutes;
  const diff = Date.parse(ev.endAt) - Date.parse(ev.startAt);
  const durationMin =
    typeof raw === "number" && Number.isFinite(raw) && raw > 0
      ? Math.round(raw)
      : Number.isFinite(diff) && diff > 0
        ? Math.max(1, Math.round(diff / 60_000))
        : 30;
  return {
    key: ev.occurrenceId || ev.eventId || `${meetingId ?? "cal"}-${idx}`,
    title: ev.effectiveTitle || ev.title || ev.meeting?.title || "Встреча",
    meetingId,
    durationMin,
    statusLabel,
    canJoin: Boolean(meetingId && status !== "ended" && status !== "cancelled"),
  };
}

export function parseMeetingSlugOrCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = segments.at(-1) ?? "";
      return decodeURIComponent(last).trim();
    }
  } catch {
    // Fall back to path parsing for partial links or raw slugs
  }
  const noQuery = (trimmed.split("?")[0] ?? "").split("#")[0] ?? "";
  const parts = noQuery.split("/").filter(Boolean);
  return (parts.at(-1) ?? trimmed).trim();
}

export function buildMeetingShareUrl(serverUrl: string, inviteSlug: string): string {
  const base = serverUrl.replace(/\/+$/, "");
  return `${base}/m/${encodeURIComponent(inviteSlug)}`;
}

export function formatRecordingDuration(durationSec: number | null | undefined): string {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 0) {
    return "0:00";
  }
  const total = Math.round(durationSec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function getMeetingParticipantCountLabel(meeting: MeetingSummary): string {
  const count =
    meeting.participants.length +
    meeting.externalAttendeeEmails.length +
    (meeting.optionalExternalAttendeeEmails?.length ?? 0);
  if (count === 0) return "Без приглашённых";
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} участник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} участника`;
  return `${count} участников`;
}

export function resolveTimezoneOptions(extraTz?: string | null): string[] {
  const list: string[] = [];
  const trimmed = extraTz?.trim();
  if (trimmed && !(COMMON_TIMEZONES as readonly string[]).includes(trimmed)) {
    list.push(trimmed);
  }
  for (const tz of COMMON_TIMEZONES) {
    list.push(tz);
  }
  return list;
}

function createDefaultRecurrenceState(): RecurrenceDraftState {
  return {
    preset: "none",
    interval: 1,
    byWeekday: [1],
    endType: "never",
    until: "",
    count: 10,
  };
}

export function parseRecurrenceState(
  rule: MeetingRecurrenceRule | null | undefined,
): RecurrenceDraftState {
  if (!rule || rule.frequency === "none") {
    return createDefaultRecurrenceState();
  }
  const interval = Math.max(1, Math.min(30, rule.interval || 1));
  const preset: RecurrencePresetKey =
    rule.frequency === "weekly" && interval === 2 ? "biweekly" : rule.frequency;
  const untilDate = rule.until ? rule.until.slice(0, 10) : "";
  return {
    preset,
    interval,
    byWeekday: rule.byWeekday && rule.byWeekday.length > 0 ? [...rule.byWeekday] : [1],
    endType: rule.endType ?? "never",
    until: untilDate,
    count: Math.max(1, Math.min(200, rule.count ?? 10)),
  };
}

export function buildRecurrenceRule(state: RecurrenceDraftState): MeetingRecurrenceRule | null {
  if (state.preset === "none") return null;
  const frequency: RecurrenceFrequency = state.preset === "biweekly" ? "weekly" : state.preset;
  const interval =
    state.preset === "biweekly"
      ? 2
      : state.preset === "weekdays"
        ? 1
        : Math.max(1, Math.min(30, state.interval || 1));
  const rule: MeetingRecurrenceRule = {
    frequency,
    interval,
    endType: state.endType,
  };
  if (frequency === "weekly" && state.byWeekday.length > 0) {
    rule.byWeekday = [...state.byWeekday].sort((a, b) => a - b);
  }
  if (state.endType === "until" && /^\d{4}-\d{2}-\d{2}$/.test(state.until.trim())) {
    rule.until = `${state.until.trim()}T23:59:59.000Z`;
  } else if (state.endType === "count") {
    rule.count = Math.max(1, Math.min(200, Math.round(state.count) || 1));
  }
  return rule;
}
