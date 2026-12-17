import type {
  MeetingOccurrenceOverrideDTO,
  MeetingRecurrenceRule,
  MeetingRsvpStatus,
} from "@lsm/shared";

interface IcsMeetingParticipant {
  displayName: string;
  email: string | null;
  role: "organizer" | "moderator" | "participant";
  rsvpStatus: MeetingRsvpStatus;
  isOptional?: boolean;
}

export interface IcsMeetingInput {
  id: string;
  title: string;
  description: string | null;
  inviteSlug: string;
  scheduledAt: Date | string | null;
  createdAt: Date | string;
  durationMinutes: number;
  recurrence: MeetingRecurrenceRule | null;
  overrides?: MeetingOccurrenceOverrideDTO[];
  participants: IcsMeetingParticipant[];
  externalAttendeeEmails?: string[];
  optionalExternalAttendeeEmails?: string[];
}

const ICS_WEEKDAYS: Record<number, string> = {
  1: "MO",
  2: "TU",
  3: "WE",
  4: "TH",
  5: "FR",
  6: "SA",
  7: "SU",
};
const PARTSTAT: Record<MeetingRsvpStatus, string> = {
  accepted: "ACCEPTED",
  declined: "DECLINED",
  tentative: "TENTATIVE",
  pending: "NEEDS-ACTION",
};

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n|\r/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function escapeIcsParam(value: string): string {
  return value
    .replace(/["\r\n]/g, "")
    .replace(/[;:]/g, " ")
    .trim();
}

function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= 75) return line;
  const chunks: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const cb = Buffer.byteLength(ch, "utf8");
    if (bytes + cb > 75 && cur.length > 0) {
      chunks.push(cur);
      cur = ` ${ch}`;
      bytes = 1 + cb;
    } else {
      cur += ch;
      bytes += cb;
    }
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks.join("\r\n");
}

export function buildRruleString(rule: MeetingRecurrenceRule | null | undefined): string | null {
  if (!rule || rule.frequency === "none") return null;
  const parts: string[] = [];
  const interval = Math.max(1, Math.min(52, rule.interval || 1));
  if (rule.frequency === "weekdays") {
    parts.push("FREQ=WEEKLY", "BYDAY=MO,TU,WE,TH,FR");
  } else {
    const freqMap = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY" } as const;
    parts.push(`FREQ=${freqMap[rule.frequency]}`);
    if (interval > 1) parts.push(`INTERVAL=${interval}`);
    if (rule.frequency === "weekly" && rule.byWeekday?.length) {
      const days = Array.from(new Set(rule.byWeekday))
        .sort((a, b) => a - b)
        .map((d) => ICS_WEEKDAYS[d])
        .filter(Boolean);
      if (days.length > 0) parts.push(`BYDAY=${days.join(",")}`);
    }
  }
  if (rule.endType === "count" && rule.count)
    parts.push(`COUNT=${Math.max(1, Math.min(365, rule.count))}`);
  else if (rule.endType === "until" && rule.until) {
    const until = new Date(rule.until);
    if (Number.isFinite(until.getTime())) parts.push(`UNTIL=${formatIcsUtc(until)}`);
  }
  return parts.join(";");
}

function appendVEvent(
  lines: string[],
  meeting: IcsMeetingInput,
  joinUrl: string,
  organizer: IcsMeetingParticipant | undefined,
  opts: {
    start: Date;
    end: Date;
    title: string;
    description: string | null;
    rrule?: string | null;
    exdates?: Date[];
    recurrenceId?: Date;
  },
): void {
  const descParts: string[] = [];
  if (opts.description?.trim()) descParts.push(opts.description.trim());
  descParts.push(
    `Ссылка для подключения в LSM.Comms: ${joinUrl}`,
    `Код комнаты: ${meeting.inviteSlug}`,
  );

  lines.push("BEGIN:VEVENT", `UID:lsm-meeting-${meeting.id}@lsm.comms`);
  if (opts.recurrenceId) lines.push(`RECURRENCE-ID:${formatIcsUtc(opts.recurrenceId)}`);
  lines.push(
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(opts.start)}`,
    `DTEND:${formatIcsUtc(opts.end)}`,
    `SUMMARY:${escapeIcsText(opts.title)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join("\n\n"))}`,
    `LOCATION:${escapeIcsText(joinUrl)}`,
    `URL:${joinUrl}`,
    "STATUS:CONFIRMED",
  );
  if (opts.rrule) lines.push(`RRULE:${opts.rrule}`);
  for (const ex of opts.exdates ?? []) lines.push(`EXDATE:${formatIcsUtc(ex)}`);
  if (organizer?.email)
    lines.push(`ORGANIZER;CN="${escapeIcsParam(organizer.displayName)}":mailto:${organizer.email}`);

  const seen = new Set<string>(organizer?.email ? [organizer.email.toLowerCase()] : []);
  for (const p of meeting.participants) {
    if (!p.email || p.role === "organizer") continue;
    const lower = p.email.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const attendeeRole = p.isOptional ? "OPT-PARTICIPANT" : "REQ-PARTICIPANT";
    lines.push(
      `ATTENDEE;CN="${escapeIcsParam(p.displayName)}";ROLE=${attendeeRole};PARTSTAT=${PARTSTAT[p.rsvpStatus] ?? "NEEDS-ACTION"}:mailto:${p.email}`,
    );
  }
  for (const extEmail of meeting.externalAttendeeEmails ?? []) {
    const clean = extEmail.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    lines.push(
      `ATTENDEE;CN="${escapeIcsParam(clean)}";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${clean}`,
    );
  }
  for (const extEmail of meeting.optionalExternalAttendeeEmails ?? []) {
    const clean = extEmail.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    lines.push(
      `ATTENDEE;CN="${escapeIcsParam(clean)}";ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:${clean}`,
    );
  }
  lines.push("END:VEVENT");
}

function buildVEventLines(meeting: IcsMeetingInput, webBaseUrl: string): string[] {
  const start = new Date(meeting.scheduledAt ?? meeting.createdAt);
  const end = new Date(start.getTime() + Math.max(5, meeting.durationMinutes || 60) * 60_000);
  const joinUrl = `${webBaseUrl.replace(/\/$/, "")}/m/${meeting.inviteSlug}`;
  const organizer = meeting.participants.find((p) => p.role === "organizer" && p.email);
  const overrides = meeting.overrides ?? [];
  const exdates = overrides
    .filter((ov) => ov.isCancelled)
    .map((ov) => new Date(ov.originalStartAt))
    .filter((d) => Number.isFinite(d.getTime()));

  const lines: string[] = [];
  appendVEvent(lines, meeting, joinUrl, organizer, {
    start,
    end,
    title: meeting.title,
    description: meeting.description,
    rrule: meeting.scheduledAt ? buildRruleString(meeting.recurrence) : null,
    exdates,
  });

  for (const ov of overrides) {
    if (ov.isCancelled) continue;
    const orig = new Date(ov.originalStartAt);
    if (!Number.isFinite(orig.getTime())) continue;
    const effStart = ov.overrideStartAt ? new Date(ov.overrideStartAt) : orig;
    const effEnd = new Date(
      effStart.getTime() +
        Math.max(5, ov.overrideDurationMinutes ?? meeting.durationMinutes ?? 60) * 60_000,
    );
    appendVEvent(lines, meeting, joinUrl, organizer, {
      start: effStart,
      end: effEnd,
      title: ov.overrideTitle?.trim() || meeting.title,
      description: ov.overrideDescription !== null ? ov.overrideDescription : meeting.description,
      recurrenceId: orig,
    });
  }
  return lines;
}

export function generateMeetingIcs(
  meeting: IcsMeetingInput,
  webBaseUrl: string,
  method: "PUBLISH" | "REQUEST" | "CANCEL" = "PUBLISH",
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LSM.Comms//Calendar//RU",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    ...buildVEventLines(meeting, webBaseUrl),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

export function generateCalendarFeedIcs(
  meetings: IcsMeetingInput[],
  webBaseUrl: string,
  calendarName = "LSM.Comms — Встречи",
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LSM.Comms//Calendar//RU",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
    ...meetings.flatMap((m) => buildVEventLines(m, webBaseUrl)),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
