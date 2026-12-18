import { SCHEDULED_MEETING_EARLY_JOIN_MS } from "./meeting-schedule.js";
import type { MeetingArtifactSummaryDTO } from "./meetings-list-types.js";
import {
  expandMeetingOccurrences,
  getZonedParts,
  normalizeTimezone,
  zonedPartsToUtcDate,
} from "./recurrence.js";
import type { MeetingSummary } from "./types.js";

const OVERRUN_GRACE_MS = 60 * 60_000;
const RECURRING_LOOKAHEAD_DAYS = 400;

export const EMPTY_MEETING_ARTIFACT_SUMMARY: MeetingArtifactSummaryDTO = {
  recordingCount: 0,
  hasTranscript: false,
  transcriptCount: 0,
  whiteboardCount: 0,
  chatMessageCount: 0,
  hasArtifacts: false,
};

export interface MeetingListEntry {
  meeting: MeetingSummary;
  effectiveTitle: string;
  effectiveStartAt: string | null;
  effectiveEndAt: string | null;
  effectiveDurationMinutes: number;
  isLiveNow: boolean;
  isOpenForJoin: boolean;
  minutesUntilStart: number | null;
}

export interface OrganizedMeetingsList {
  activeNow: MeetingListEntry[];
  plannedToday: MeetingListEntry[];
  upcoming: MeetingListEntry[];
  recurringPool: MeetingListEntry[];
  recentPast: MeetingListEntry[];
  totalVisibleCount: number;
}

export interface OrganizeMeetingsListOptions {
  nowMs?: number;
  timezone?: string | null;
  searchQuery?: string;
}

function getFallbackTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function hasMeetingArtifacts(
  meeting: Pick<MeetingSummary, "artifactSummary" | "activeRecordingId" | "activeAgentSession">,
): boolean {
  if (meeting.artifactSummary) return meeting.artifactSummary.hasArtifacts;
  return Boolean(meeting.activeRecordingId || meeting.activeAgentSession);
}

export function isRecurringMeeting(meeting: Pick<MeetingSummary, "recurrence">): boolean {
  return Boolean(meeting.recurrence && meeting.recurrence.frequency !== "none");
}

export function isOneOnOneColleagueMeeting(
  meeting: Pick<
    MeetingSummary,
    | "callKind"
    | "isOneOnOne"
    | "recurrence"
    | "participants"
    | "createdById"
    | "externalAttendeeEmails"
    | "optionalExternalAttendeeEmails"
  >,
): boolean {
  if (typeof meeting.isOneOnOne === "boolean") return meeting.isOneOnOne;
  if (meeting.callKind === "direct_call") return true;
  if (isRecurringMeeting(meeting)) return false;
  if (
    (meeting.externalAttendeeEmails?.length ?? 0) > 0 ||
    (meeting.optionalExternalAttendeeEmails?.length ?? 0) > 0
  ) {
    return false;
  }
  const uniqueIds = new Set<string>();
  for (const p of meeting.participants ?? []) uniqueIds.add(p.userId);
  if (meeting.createdById) uniqueIds.add(meeting.createdById);
  return uniqueIds.size === 2;
}

export function isEmptyEndedInstantMeeting(
  meeting: Pick<
    MeetingSummary,
    | "callKind"
    | "scheduledAt"
    | "status"
    | "artifactSummary"
    | "activeRecordingId"
    | "activeAgentSession"
  >,
): boolean {
  if (meeting.callKind === "direct_call") return false;
  return !meeting.scheduledAt && meeting.status === "ended" && !hasMeetingArtifacts(meeting);
}

export function shouldShowInMeetingsList(
  meeting: Pick<
    MeetingSummary,
    | "callKind"
    | "isOneOnOne"
    | "scheduledAt"
    | "status"
    | "recurrence"
    | "participants"
    | "createdById"
    | "externalAttendeeEmails"
    | "optionalExternalAttendeeEmails"
    | "artifactSummary"
    | "activeRecordingId"
    | "activeAgentSession"
  >,
): boolean {
  if (isEmptyEndedInstantMeeting(meeting)) return false;
  if (meeting.callKind === "direct_call") return hasMeetingArtifacts(meeting);
  if (
    isOneOnOneColleagueMeeting(meeting) &&
    meeting.status === "ended" &&
    !hasMeetingArtifacts(meeting)
  ) {
    return false;
  }
  return true;
}

function getZonedDayBoundsMs(
  nowMs: number,
  tz: string,
): { todayStartMs: number; todayEndMs: number } {
  const parts = getZonedParts(new Date(nowMs), tz);
  const start = zonedPartsToUtcDate(
    { year: parts.year, month: parts.month, day: parts.day, hour: 0, minute: 0, second: 0 },
    tz,
  );
  const nextDayUtc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const end = zonedPartsToUtcDate(
    {
      year: nextDayUtc.getUTCFullYear(),
      month: nextDayUtc.getUTCMonth() + 1,
      day: nextDayUtc.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    },
    tz,
  );
  return { todayStartMs: start.getTime(), todayEndMs: end.getTime() };
}

function matchesSearch(meeting: MeetingSummary, normQuery: string): boolean {
  if (!normQuery) return true;
  if (meeting.title.toLowerCase().includes(normQuery)) return true;
  if (meeting.inviteSlug.toLowerCase().includes(normQuery)) return true;
  if (meeting.organizerName?.toLowerCase().includes(normQuery)) return true;
  if (meeting.description?.toLowerCase().includes(normQuery)) return true;
  if (
    meeting.occurrenceOverrides?.some((ov) => ov.overrideTitle?.toLowerCase().includes(normQuery))
  ) {
    return true;
  }
  return meeting.participants.some((p) => p.displayName.toLowerCase().includes(normQuery));
}

function buildScheduledEntry(
  meeting: MeetingSummary,
  startIso: string,
  endIso: string,
  durationMinutes: number,
  nowMs: number,
  overrideTitle?: string | null,
): MeetingListEntry {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  const isActiveLiveMedia = Boolean(meeting.activeRecordingId || meeting.activeAgentSession);
  const isLiveNow =
    meeting.status !== "ended" &&
    (isActiveLiveMedia ||
      (Number.isFinite(startMs) && Number.isFinite(endMs) && nowMs >= startMs && nowMs <= endMs));
  const isOpenForJoin =
    meeting.status !== "ended" &&
    (isLiveNow ||
      (Number.isFinite(startMs) &&
        Number.isFinite(endMs) &&
        nowMs >= startMs - SCHEDULED_MEETING_EARLY_JOIN_MS &&
        nowMs <= endMs + OVERRUN_GRACE_MS));
  const minutesUntilStart = Number.isFinite(startMs)
    ? Math.round((startMs - nowMs) / 60_000)
    : null;
  return {
    meeting,
    effectiveTitle: overrideTitle?.trim() || meeting.title,
    effectiveStartAt: startIso,
    effectiveEndAt: endIso,
    effectiveDurationMinutes: Math.max(5, durationMinutes || meeting.durationMinutes || 60),
    isLiveNow,
    isOpenForJoin,
    minutesUntilStart,
  };
}

function buildPlainEntry(meeting: MeetingSummary, nowMs: number): MeetingListEntry {
  const startIso = meeting.scheduledAt ?? meeting.createdAt;
  const dur = Math.max(5, meeting.durationMinutes || 60);
  const startMs = Date.parse(startIso);
  const endIso = Number.isFinite(startMs) ? new Date(startMs + dur * 60_000).toISOString() : null;
  const isLiveNow =
    meeting.status !== "ended" &&
    (!meeting.scheduledAt || Boolean(meeting.activeRecordingId || meeting.activeAgentSession));
  return {
    meeting,
    effectiveTitle: meeting.title,
    effectiveStartAt: Number.isFinite(startMs) ? startIso : null,
    effectiveEndAt: endIso,
    effectiveDurationMinutes: dur,
    isLiveNow,
    isOpenForJoin: meeting.status !== "ended",
    minutesUntilStart: Number.isFinite(startMs) ? Math.round((startMs - nowMs) / 60_000) : null,
  };
}

function getPastSortKeyMs(meeting: MeetingSummary): number {
  const candidates = [meeting.endedAt, meeting.scheduledAt, meeting.createdAt];
  for (const iso of candidates) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

export function getPrimaryVisibleMeeting(organized: OrganizedMeetingsList): MeetingSummary | null {
  return (
    organized.activeNow[0]?.meeting ??
    organized.plannedToday[0]?.meeting ??
    organized.upcoming[0]?.meeting ??
    organized.recurringPool[0]?.meeting ??
    organized.recentPast[0]?.meeting ??
    null
  );
}

export function organizeMeetingsList(
  meetings: readonly MeetingSummary[],
  opts: OrganizeMeetingsListOptions = {},
): OrganizedMeetingsList {
  const nowMs = opts.nowMs ?? Date.now();
  const tz = normalizeTimezone(opts.timezone ?? getFallbackTimezone());
  const normQuery = opts.searchQuery?.trim().toLowerCase() ?? "";
  const { todayStartMs, todayEndMs } = getZonedDayBoundsMs(nowMs, tz);

  const activeNow: MeetingListEntry[] = [];
  const plannedToday: MeetingListEntry[] = [];
  const upcoming: MeetingListEntry[] = [];
  const recurringPool: MeetingListEntry[] = [];
  const recentPast: MeetingListEntry[] = [];
  const visibleIds = new Set<string>();

  for (const meeting of meetings) {
    if (!shouldShowInMeetingsList(meeting)) continue;
    if (!matchesSearch(meeting, normQuery)) continue;
    visibleIds.add(meeting.id);

    const dur = Math.max(5, meeting.durationMinutes || 60);
    const recurring = isRecurringMeeting(meeting);
    const isActiveMedia = Boolean(meeting.activeRecordingId || meeting.activeAgentSession);

    if (recurring && meeting.scheduledAt && meeting.status !== "ended") {
      const baseStartMs = Date.parse(meeting.scheduledAt);
      if (!Number.isFinite(baseStartMs)) {
        recentPast.push(buildPlainEntry(meeting, nowMs));
        continue;
      }

      const todayOccs = expandMeetingOccurrences({
        meetingId: meeting.id,
        scheduledAt: meeting.scheduledAt,
        createdAt: meeting.createdAt,
        durationMinutes: dur,
        timezone: meeting.timezone || tz,
        recurrence: meeting.recurrence,
        overrides: meeting.occurrenceOverrides,
        rangeStart: new Date(todayStartMs - 12 * 60 * 60_000),
        rangeEnd: new Date(todayEndMs),
        maxOccurrences: 16,
      });

      const activeTodayOcc =
        todayOccs.find((occ) => {
          const sMs = Date.parse(occ.startAt);
          const eMs = Date.parse(occ.endAt);
          if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return false;
          const startsToday = sMs >= todayStartMs && sMs < todayEndMs;
          const overlapsNow = sMs <= nowMs && eMs + OVERRUN_GRACE_MS >= nowMs;
          return (startsToday && eMs + OVERRUN_GRACE_MS >= nowMs) || overlapsNow;
        }) ??
        (isActiveMedia
          ? [...todayOccs].reverse().find((occ) => {
              const sMs = Date.parse(occ.startAt);
              return Number.isFinite(sMs) && sMs <= nowMs;
            })
          : undefined);

      const lookaheadOccs = expandMeetingOccurrences({
        meetingId: meeting.id,
        scheduledAt: meeting.scheduledAt,
        createdAt: meeting.createdAt,
        durationMinutes: dur,
        timezone: meeting.timezone || tz,
        recurrence: meeting.recurrence,
        overrides: meeting.occurrenceOverrides,
        rangeStart: new Date(nowMs - dur * 60_000 - OVERRUN_GRACE_MS),
        rangeEnd: new Date(nowMs + RECURRING_LOOKAHEAD_DAYS * 86_400_000),
        maxOccurrences: 12,
      });

      const nextOcc =
        activeTodayOcc ??
        lookaheadOccs.find((occ) => {
          const eMs = Date.parse(occ.endAt);
          return Number.isFinite(eMs) && eMs + OVERRUN_GRACE_MS >= nowMs;
        }) ??
        null;

      if (activeTodayOcc) {
        const entry = buildScheduledEntry(
          meeting,
          activeTodayOcc.startAt,
          activeTodayOcc.endAt,
          activeTodayOcc.overrideDurationMinutes ?? dur,
          nowMs,
          activeTodayOcc.overrideTitle,
        );
        recurringPool.push(entry);
        plannedToday.push(entry);
      } else if (nextOcc) {
        const entry = buildScheduledEntry(
          meeting,
          nextOcc.startAt,
          nextOcc.endAt,
          nextOcc.overrideDurationMinutes ?? dur,
          nowMs,
          nextOcc.overrideTitle,
        );
        recurringPool.push(entry);
        upcoming.push(entry);
      } else if (baseStartMs > nowMs + RECURRING_LOOKAHEAD_DAYS * 86_400_000) {
        // Far-future recurring series starting beyond the 400-day lookahead window.
        const endIso = new Date(baseStartMs + dur * 60_000).toISOString();
        const entry = buildScheduledEntry(meeting, meeting.scheduledAt, endIso, dur, nowMs);
        recurringPool.push(entry);
        upcoming.push(entry);
      } else if (isActiveMedia) {
        // Live recording/agent session on an otherwise exhausted recurring series.
        plannedToday.push(buildPlainEntry(meeting, nowMs));
      } else {
        // Exhausted recurring series belongs in recentPast, not active recurringPool.
        recentPast.push(buildPlainEntry(meeting, nowMs));
      }
      continue;
    }

    if (meeting.callKind === "direct_call") {
      if (meeting.status === "ended") recentPast.push(buildPlainEntry(meeting, nowMs));
      else activeNow.push(buildPlainEntry(meeting, nowMs));
      continue;
    }

    if (!meeting.scheduledAt) {
      if (meeting.status !== "ended") activeNow.push(buildPlainEntry(meeting, nowMs));
      else recentPast.push(buildPlainEntry(meeting, nowMs));
      continue;
    }

    if (meeting.status === "ended") {
      recentPast.push(buildPlainEntry(meeting, nowMs));
      continue;
    }

    const startMs = Date.parse(meeting.scheduledAt);
    if (!Number.isFinite(startMs)) {
      recentPast.push(buildPlainEntry(meeting, nowMs));
      continue;
    }

    const endMs = startMs + dur * 60_000;
    const endIso = new Date(endMs).toISOString();
    const entry = buildScheduledEntry(meeting, meeting.scheduledAt, endIso, dur, nowMs);

    if (isActiveMedia && startMs <= nowMs) {
      plannedToday.push(entry);
    } else if (nowMs > endMs + OVERRUN_GRACE_MS) {
      // Stale un-ended past scheduled meeting: treat as past (and hide empty 1-1 without artifacts).
      if (!(isOneOnOneColleagueMeeting(meeting) && !hasMeetingArtifacts(meeting))) {
        recentPast.push(entry);
      } else {
        visibleIds.delete(meeting.id);
      }
    } else if (
      (startMs >= todayStartMs && startMs < todayEndMs) ||
      (startMs < todayStartMs && endMs + OVERRUN_GRACE_MS >= nowMs)
    ) {
      plannedToday.push(entry);
    } else if (startMs >= todayEndMs) {
      upcoming.push(entry);
    } else {
      recentPast.push(entry);
    }
  }

  activeNow.sort((a, b) => Date.parse(b.meeting.createdAt) - Date.parse(a.meeting.createdAt));

  plannedToday.sort((a, b) => {
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    const aMs = a.effectiveStartAt ? Date.parse(a.effectiveStartAt) : 0;
    const bMs = b.effectiveStartAt ? Date.parse(b.effectiveStartAt) : 0;
    return aMs - bMs;
  });

  upcoming.sort((a, b) => {
    const aMs = a.effectiveStartAt ? Date.parse(a.effectiveStartAt) : Number.POSITIVE_INFINITY;
    const bMs = b.effectiveStartAt ? Date.parse(b.effectiveStartAt) : Number.POSITIVE_INFINITY;
    return aMs - bMs;
  });

  recurringPool.sort((a, b) => {
    const aMs = a.effectiveStartAt ? Date.parse(a.effectiveStartAt) : Number.POSITIVE_INFINITY;
    const bMs = b.effectiveStartAt ? Date.parse(b.effectiveStartAt) : Number.POSITIVE_INFINITY;
    if (aMs !== bMs) return aMs - bMs;
    return a.effectiveTitle.localeCompare(b.effectiveTitle, "ru");
  });

  recentPast.sort((a, b) => getPastSortKeyMs(b.meeting) - getPastSortKeyMs(a.meeting));

  return {
    activeNow,
    plannedToday,
    upcoming,
    recurringPool,
    recentPast,
    totalVisibleCount: visibleIds.size,
  };
}

export function formatMeetingTimeHM(
  iso: string | null | undefined,
  timezone?: string | null,
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const tz = normalizeTimezone(timezone ?? getFallbackTimezone());
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: tz,
    }).format(d);
  } catch {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatMeetingRelativeDay(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
  timezone?: string | null,
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const tz = normalizeTimezone(timezone ?? getFallbackTimezone());
  const target = getZonedParts(d, tz);
  const now = getZonedParts(new Date(nowMs), tz);
  const dayDiff = Math.round(
    (Date.UTC(target.year, target.month - 1, target.day) -
      Date.UTC(now.year, now.month - 1, now.day)) /
      86_400_000,
  );
  if (dayDiff === 0) return "Сегодня";
  if (dayDiff === 1) return "Завтра";
  if (dayDiff === -1) return "Вчера";
  try {
    const sameYear = target.year === now.year;
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: tz,
    })
      .format(d)
      .replace(/\.$/, "");
  } catch {
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
  }
}

export function formatMeetingCountdownLabel(
  entry: Pick<MeetingListEntry, "isLiveNow" | "isOpenForJoin" | "minutesUntilStart">,
): string | null {
  if (entry.isLiveNow) return "Идёт";
  const mins = entry.minutesUntilStart;
  if (mins === null) return null;
  if (mins <= 0) return null;
  if (mins < 60) return `Через ${mins} мин`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs <= 6) return rem >= 10 ? `Через ${hrs} ч ${rem} м` : `Через ${hrs} ч`;
  return null;
}

export function formatCallDurationShort(durationSec: number | null | undefined): string {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 0) {
    return "";
  }
  const sec = Math.round(durationSec);
  if (sec < 60) return `${sec} сек`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} мин`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs} ч ${remMin} мин` : `${hrs} ч`;
}
