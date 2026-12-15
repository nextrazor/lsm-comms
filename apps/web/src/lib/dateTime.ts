export {
  COMMON_TIMEZONES,
  DURATION_PRESETS,
  formatCallDuration,
  formatDurationRu,
  formatTimeHM,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getDayWindowInTimezone,
  getIsoDowFromDateStr,
  getLocalTimezone as getBrowserTimezone,
  parseDateInTimezone,
  shiftDateStr,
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
