import { COMMON_TIMEZONES } from "@lsm/shared/client";

export {
  clampMeetingDuration,
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  computeNonWorkingBands,
  computeRescheduledSeriesStartIso,
  DURATION_PRESETS,
  formatCallDuration,
  formatClockMinutesHM,
  formatDurationRu,
  formatLocalEquivalentTimeRange,
  formatTimeHM,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getDayWindowInTimezone,
  getIsoDowFromDateStr,
  getLocalTimezone as getBrowserTimezone,
  getZonedDayOffset,
  getZonedTimelineMinuteMs,
  getZonedTimelineMinutesFromTimestamp,
  MEETING_DURATION_OPTIONS,
  parseDateInTimezone,
  shiftDateStr,
  splitIntervalIntoDaySegments,
  toLocalDateKey,
  toLocalTimeInput,
} from "@lsm/shared/client";

/** Returns `base` if provided or the next half-hour boundary from now. */
export function getNextHalfHour(base?: Date | null): Date {
  if (base) return new Date(base.getTime());
  const d = new Date();
  d.setSeconds(0, 0);
  if (d.getMinutes() < 30) d.setMinutes(30);
  else d.setHours(d.getHours() + 1, 0);
  return d;
}

/** Returns common timezone options with `currentTz` guaranteed to be present first if non-standard. */
export function resolveTimezoneOptions(currentTz: string): string[] {
  return (COMMON_TIMEZONES as readonly string[]).includes(currentTz)
    ? [...COMMON_TIMEZONES]
    : [currentTz, ...COMMON_TIMEZONES];
}
