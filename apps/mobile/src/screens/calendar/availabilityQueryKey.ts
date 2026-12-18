export interface AvailabilityQueryKeyInput {
  serverUrl: string;
  token: string;
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  userIds: readonly string[];
  emails?: readonly string[];
  timezone?: string;
  excludeMeetingId?: string | null;
  excludeOccurrenceStartAt?: string | null;
}

/**
 * Produces a deterministic primitive key for calendar availability fetches so
 * re-renders passing fresh `query` object literals with identical parameters
 * never trigger redundant requests or UI flicker.
 */
export function buildAvailabilityQueryKey(
  query: AvailabilityQueryKeyInput | null | undefined,
  timezone: string,
): string | null {
  if (!query?.token || !query.dateStr || !query.timeStr) return null;
  const durationMinutes = Math.max(5, Math.min(1440, Math.round(query.durationMinutes || 60)));
  const normalizedUserIds = Array.from(
    new Set(query.userIds.map((id) => id.trim()).filter(Boolean)),
  ).sort();
  const normalizedEmails = Array.from(
    new Set((query.emails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean)),
  ).sort();
  return JSON.stringify([
    query.serverUrl,
    query.token,
    query.dateStr,
    query.timeStr,
    durationMinutes,
    timezone,
    normalizedUserIds,
    normalizedEmails,
    query.excludeMeetingId ?? null,
    query.excludeOccurrenceStartAt ?? null,
  ]);
}
