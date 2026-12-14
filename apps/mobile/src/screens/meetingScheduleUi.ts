import {
  type CalendarEventDTO,
  getMeetingJoinAvailability,
  type MeetingSummary,
} from "@lsm/shared/client";
import { Alert } from "react-native";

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

export function parseDateTimeIso(dateStr: string, timeStr: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [
    Number(dm[1]),
    Number(dm[2]),
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
  ];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const dt = new Date(y, mo - 1, d, h, mi, 0, 0);
  return Number.isFinite(dt.getTime()) &&
    dt.getFullYear() === y &&
    dt.getMonth() === mo - 1 &&
    dt.getDate() === d
    ? dt.toISOString()
    : null;
}

export function tryJoinMeetingWithScheduleCheck(
  meeting: MeetingSummary | null | undefined,
  onAllowed: () => void,
): void {
  const avail = meeting ? getMeetingJoinAvailability(meeting) : null;
  if (avail?.status === "too_early") {
    Alert.alert("Встреча ещё не началась", avail.message);
    return;
  }
  onAllowed();
}
