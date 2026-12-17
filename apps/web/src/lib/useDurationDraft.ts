import { computeDurationFromStartEnd } from "./dateTime";

function parseClockMinutes(clockStr: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(clockStr.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 ? hh * 60 + mm : null;
}

/** Computes updated meeting duration from editable End Time (`commitEqual` treats `end === start` as 24h). */
export function resolveEndTimeChange(
  startTimeStr: string,
  endTimeStr: string,
  commitEqual: boolean,
  opts?: { dateStr?: string; timeZone?: string },
): number | null {
  const startMin = parseClockMinutes(startTimeStr);
  const endMin = parseClockMinutes(endTimeStr);
  if (startMin === null || endMin === null) return null;
  if (endMin === startMin && !commitEqual) return null;
  return computeDurationFromStartEnd(startTimeStr, endTimeStr, opts);
}
