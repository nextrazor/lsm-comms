import {
  type AttendeeAvailabilityDTO,
  getZonedParts,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared";
import { evaluateAttendeeStatusForRange, isWithinWorkingHours } from "./calendar-expansion.js";

/** Extends availability query end timestamp when proposed slot or positive duration crosses midnight. */
export function resolveAvailabilityQueryEndMs(
  fromMs: number,
  clampedToMs: number,
  proposedEndMs: number | null,
  durationMinutes = 0,
): number {
  const extraEndMs = durationMinutes > 0 ? Math.min(durationMinutes, 1440) * 60_000 : 0;
  return Math.min(
    fromMs + 7 * 86_400_000,
    Math.max(clampedToMs + extraEndMs, proposedEndMs ?? clampedToMs),
  );
}

/** Computes ranked candidate meeting slots within `[fromMs, lastStartMs)` extending through `toMs`. */
export function computeSuggestedSlots(params: {
  attendees: AttendeeAvailabilityDTO[];
  fromMs: number;
  toMs: number;
  lastStartMs?: number;
  durationMinutes: number;
  slotStepMinutes: number;
  timezone: string;
  proposedStartMs: number | null;
  nowMs?: number;
}): SuggestedTimeSlotDTO[] {
  const {
    attendees,
    fromMs,
    toMs,
    lastStartMs = toMs,
    durationMinutes,
    slotStepMinutes,
    timezone,
    proposedStartMs,
    nowMs = Date.now(),
  } = params;
  if (attendees.length === 0) return [];
  const durationMs = durationMinutes * 60_000;
  const stepMs = slotStepMinutes * 60_000;
  const workingHoursList = attendees.map((a) => a.workingHours);
  const candidates: SuggestedTimeSlotDTO[] = [];

  const allowAllHours = durationMinutes >= 720 || toMs - fromMs - durationMs < 7 * 3_600_000;
  const proposedHour =
    proposedStartMs !== null ? getZonedParts(new Date(proposedStartMs), timezone).hour : null;
  const allowEveningProposed = proposedHour !== null && proposedHour >= 18;
  const allowEarlyProposed = proposedHour !== null && proposedHour < 8;

  for (
    let startMs = Math.ceil(fromMs / stepMs) * stepMs;
    startMs < lastStartMs && startMs + durationMs <= toMs;
    startMs += stepMs
  ) {
    const endMs = startMs + durationMs;
    const withinWh = isWithinWorkingHours(startMs, endMs, workingHoursList, timezone);
    const sp = getZonedParts(new Date(startMs), timezone);
    if (
      !withinWh &&
      !allowAllHours &&
      !(allowEveningProposed && sp.hour >= 18) &&
      !(allowEarlyProposed && sp.hour < 8) &&
      (sp.hour < 7 || sp.hour >= 22)
    ) {
      continue;
    }

    const conflictAttendees: SuggestedTimeSlotDTO["conflictAttendees"] = [];
    let hard = 0;
    let soft = 0;
    let noData = 0;
    for (const att of attendees) {
      const status = evaluateAttendeeStatusForRange(att, startMs, endMs);
      if (status === "busy" || status === "oof" || status === "tentative") {
        if (status === "tentative") soft++;
        else hard++;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: status });
      } else if (status === "no_data") noData++;
    }

    const allFree = hard === 0 && soft === 0;
    let score =
      (allFree ? 1000 : 0) -
      hard * 300 -
      soft * 120 -
      noData * 20 +
      (withinWh ? 250 : 0) +
      (sp.minute === 0 ? 12 : sp.minute === 30 ? 6 : 0);
    if (startMs < nowMs - 5 * 60_000) score -= 400;
    if (proposedStartMs !== null)
      score += Math.max(0, 40 - (Math.abs(startMs - proposedStartMs) / 3_600_000) * 6);
    else if (sp.hour >= 10 && sp.hour <= 16) score += 15;

    candidates.push({
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      availableCount: attendees.length - hard - soft - noData,
      totalCount: attendees.length,
      conflictAttendees,
      allFree,
      withinWorkingHours: withinWh,
      score: Math.round(score),
    });
  }

  candidates.sort((a, b) =>
    b.score !== a.score ? b.score - a.score : Date.parse(a.startAt) - Date.parse(b.startAt),
  );
  const maxSlots = durationMinutes >= 720 ? 18 : 12;
  return candidates.slice(0, maxSlots).sort((a, b) => {
    if (a.allFree !== b.allFree) return a.allFree ? -1 : 1;
    if (a.withinWorkingHours !== b.withinWorkingHours) return a.withinWorkingHours ? -1 : 1;
    if (a.conflictAttendees.length !== b.conflictAttendees.length)
      return a.conflictAttendees.length - b.conflictAttendees.length;
    return Date.parse(a.startAt) - Date.parse(b.startAt);
  });
}
