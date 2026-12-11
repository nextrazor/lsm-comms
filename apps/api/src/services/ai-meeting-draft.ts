import { and, eq, inArray } from "drizzle-orm";
import {
  getZonedParts,
  normalizeTimezone,
  zonedPartsToUtcDate,
  type AiMeetingDraftHistoryItem,
  type AiMeetingDraftRequestInput,
  type AiMeetingDraftResponseDTO,
  type AiMeetingDraftStateInput,
  type AttendeeAvailabilityDTO,
  type AvailabilityBusyType,
  type CalendarAvailabilityResponseDTO,
  type MeetingRecurrenceRule,
  type SuggestedTimeSlotDTO,
  type WorkingHoursDTO,
} from "@lsm/shared";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { getRuntimeAiConfig, OAUTH_PROVIDER_PRESETS } from "./ai-config.js";
import { recordAiUsage } from "./ai-usage.js";
import type { UserTokenPayload } from "./auth.js";
import { getCalendarAvailability } from "./availability.js";
import { validateOutboundUrl } from "./url-guard.js";

export interface DirectoryEmployeeCandidate {
  id: string;
  displayName: string;
  email: string | null;
  tags: string[];
}

export interface SearchRangeSpec {
  fromDateStr: string;
  toDateStr: string;
  label?: string;
}

export interface ParsedDraftCore {
  title: string;
  description: string;
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  participantIds: string[];
  externalAttendeeEmails: string[];
  matchedTags: string[];
  unresolvedMentions: string[];
  recurrence: MeetingRecurrenceRule | null;
  allowExternalGuests: boolean;
  timeExplicit: boolean;
  wantsFreeSlotSearch: boolean;
  searchRange: SearchRangeSpec | null;
  preferredTimeFromMinutes: number | null;
  preferredTimeToMinutes: number | null;
  excludeCurrentSlot: boolean;
  removedParticipantIds: string[];
  removedExternalEmails: string[];
  addedParticipantIds: string[];
  addedExternalEmails: string[];
  reasoning: string;
}

const RU_MONTHS: Record<string, number> = {
  январ: 1,
  феврал: 2,
  март: 3,
  апрел: 4,
  ма: 5,
  июн: 6,
  июл: 7,
  август: 8,
  сентябр: 9,
  октябр: 10,
  ноябр: 11,
  декабр: 12,
};

const RU_MONTH_SHORT = [
  "",
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];

const RU_DOW_SHORT = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const WB = "(?<![а-яёa-z0-9])";
const WE = "(?![а-яёa-z0-9])";
const rx = (pattern: string) => new RegExp(`${WB}(?:${pattern})${WE}`, "i");

const RU_WEEKDAYS: Array<{
  regex: RegExp;
  wordPattern: string;
  isoDow: number;
  label: string;
}> = [
  {
    regex: rx("(?:в\\s+)?понедельник(?:а|у|ом)?"),
    wordPattern: "понедельник(?:а|у|ом)?",
    isoDow: 1,
    label: "понедельник",
  },
  {
    regex: rx("(?:во?\\s+)?вторник(?:а|у|ом)?"),
    wordPattern: "вторник(?:а|у|ом)?",
    isoDow: 2,
    label: "вторник",
  },
  {
    regex: rx("(?:в\\s+)?сред(?:у|а|ы|ой)"),
    wordPattern: "сред(?:у|а|ы|ой)",
    isoDow: 3,
    label: "среду",
  },
  {
    regex: rx("(?:в\\s+)?четверг(?:а|у|ом)?"),
    wordPattern: "четверг(?:а|у|ом)?",
    isoDow: 4,
    label: "четверг",
  },
  {
    regex: rx("(?:в\\s+)?пятниц(?:у|а|ы|ей)"),
    wordPattern: "пятниц(?:у|а|ы|ей)",
    isoDow: 5,
    label: "пятницу",
  },
  {
    regex: rx("(?:в\\s+)?суббот(?:у|а|ы|ой)"),
    wordPattern: "суббот(?:у|а|ы|ой)",
    isoDow: 6,
    label: "субботу",
  },
  {
    regex: rx("(?:в\\s+)?воскресень(?:е|я|ю|ем)"),
    wordPattern: "воскресень(?:е|я|ю|ем)",
    isoDow: 7,
    label: "воскресенье",
  },
];

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

function formatDateStrFromYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function shiftDateStr(dateStr: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return formatDateStrFromYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function diffDaysDateStr(fromDateStr: string, toDateStr: string): number {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDateStr);
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDateStr);
  if (!a || !b) return 0;
  const msA = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const msB = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((msB - msA) / 86_400_000);
}

function getIsoDow(year: number, month: number, day: number): number {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function formatHumanDateRu(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dow = getIsoDow(y, mo, d);
  return `${RU_DOW_SHORT[dow]}, ${d} ${RU_MONTH_SHORT[mo] ?? ""}`.trim();
}

function formatZonedDate(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return formatDateStrFromYMD(p.year, p.month, p.day);
}

function formatZonedTime(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

function parseHMToMinutes(hm: string | null | undefined): number | null {
  if (!hm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function parseDateTimeInTz(dateStr: string, timeStr: string, timeZone: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!dm || !tm) return null;
  const d = zonedPartsToUtcDate(
    {
      year: Number(dm[1]),
      month: Number(dm[2]),
      day: Number(dm[3]),
      hour: Number(tm[1]),
      minute: Number(tm[2]),
      second: 0,
    },
    timeZone,
  );
  return Number.isFinite(d.getTime()) ? d : null;
}

function getDayWindowInTz(dateStr: string, timeZone: string): { from: Date; to: Date } | null {
  const from = parseDateTimeInTz(dateStr, "00:00", timeZone);
  if (!from) return null;
  const nextDateStr = shiftDateStr(dateStr, 1);
  const to =
    parseDateTimeInTz(nextDateStr, "00:00", timeZone) ?? new Date(from.getTime() + 86_400_000);
  return { from, to };
}

function getMultiDayWindowInTz(
  fromDateStr: string,
  toDateStr: string,
  timeZone: string,
): { from: Date; to: Date; effectiveToDateStr: string } | null {
  const clampedDays = Math.max(0, Math.min(6, diffDaysDateStr(fromDateStr, toDateStr)));
  const effectiveToDateStr = shiftDateStr(fromDateStr, clampedDays);
  const from = parseDateTimeInTz(fromDateStr, "00:00", timeZone);
  if (!from) return null;
  const dayAfterEnd = shiftDateStr(effectiveToDateStr, 1);
  const to =
    parseDateTimeInTz(dayAfterEnd, "00:00", timeZone) ??
    new Date(from.getTime() + (clampedDays + 1) * 86_400_000);
  return { from, to, effectiveToDateStr };
}

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]/gi, "");
}

/**
 * Light Russian inflection stemmer for matching first/last names in oblique cases
 * (e.g. "Дмитрием Орловым" -> "дмитр орлов", "Еленой Волковой" -> "елен волков").
 */
function stemRuWord(word: string): string {
  const w = normalizeToken(word);
  if (w.length <= 3) return w;
  // Preserve "-ов/-ев/-ин" surname suffixes while stripping oblique endings ("Орловым" -> "орлов", "Волковой" -> "волков")
  const surnameStem = w.replace(/([ое]в|ин)(ым|ой|ей|ому|ему|ым|ом|ем|а|у|е|ы)$/i, "$1");
  if (surnameStem !== w && surnameStem.length >= 4) {
    return surnameStem;
  }
  const stripped = w.replace(
    /(ием|ией|ому|ему|ой|ей|ем|ом|ам|ям|ах|ях|ую|юю|ий|ый|ая|яя|у|ю|а|я|е|и|ы)$/i,
    "",
  );
  return stripped.length >= 3 ? stripped : w.slice(0, Math.max(3, w.length - 1));
}

function extractEmailsFromPrompt(prompt: string): string[] {
  const matches = prompt.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim().toLowerCase())));
}

export function matchEmployeesFromPrompt(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
): {
  participantIds: string[];
  externalAttendeeEmails: string[];
  matchedTags: string[];
  matchedFragments: string[];
} {
  const promptLower = prompt.toLowerCase().replace(/ё/g, "е");
  const promptWords = promptLower
    .split(/[^a-zа-я0-9@._-]+/i)
    .map((w) => w.trim())
    .filter(Boolean);
  const promptWordStems = new Set(promptWords.filter((w) => w.length >= 3).map(stemRuWord));
  const emailsInPrompt = extractEmailsFromPrompt(prompt);

  const participantIds = new Set<string>();
  const externalEmails = new Set<string>();
  const matchedTags = new Set<string>();
  const matchedFragments: string[] = [];

  const employeeByEmail = new Map<string, DirectoryEmployeeCandidate>();
  for (const emp of employees) {
    if (emp.email) employeeByEmail.set(emp.email.toLowerCase(), emp);
  }

  for (const email of emailsInPrompt) {
    const found = employeeByEmail.get(email);
    if (found) {
      if (found.id !== currentUserId) participantIds.add(found.id);
    } else {
      externalEmails.add(email);
    }
  }

  // Match department tags (e.g. "Backend", "DevOps", "Design")
  const allTags = new Set<string>();
  for (const emp of employees) {
    for (const tag of emp.tags) {
      if (tag.trim().length >= 2) allTags.add(tag.trim());
    }
  }
  for (const tag of allTags) {
    const normTag = normalizeToken(tag);
    if (normTag.length < 2) continue;
    const tagRegex = new RegExp(
      `(?:^|[^a-zа-я0-9])${normTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-zа-я0-9])`,
      "i",
    );
    if (tagRegex.test(promptLower)) {
      matchedTags.add(tag);
      for (const emp of employees) {
        if (
          emp.id !== currentUserId &&
          emp.tags.some((t) => t.toLowerCase() === tag.toLowerCase())
        ) {
          participantIds.add(emp.id);
        }
      }
    }
  }

  // Match employees by full name, last name, or unambiguous first name
  const firstNameCounts = new Map<string, number>();
  for (const emp of employees) {
    if (emp.id === currentUserId) continue;
    const parts = emp.displayName.trim().split(/\s+/).filter(Boolean);
    if (parts[0]) {
      const s = stemRuWord(parts[0]);
      firstNameCounts.set(s, (firstNameCounts.get(s) ?? 0) + 1);
    }
  }

  for (const emp of employees) {
    if (emp.id === currentUserId) continue;
    const parts = emp.displayName
      .trim()
      .split(/\s+/)
      .map((p) => p.replace(/[^a-zа-я0-9]/gi, ""))
      .filter((p) => p.length >= 3);
    if (parts.length === 0) continue;

    const stems = parts.map(stemRuWord);
    const matchedParts = stems.filter((s) => s.length >= 3 && promptWordStems.has(s));

    if (parts.length >= 2 && matchedParts.length >= 2) {
      participantIds.add(emp.id);
      matchedFragments.push(emp.displayName);
      continue;
    }

    // Last name match (usually unique and strong signal)
    if (parts.length >= 2) {
      const lastStem = stems[parts.length - 1]!;
      if (lastStem.length >= 4 && promptWordStems.has(lastStem)) {
        participantIds.add(emp.id);
        matchedFragments.push(parts[parts.length - 1]!);
        continue;
      }
    }

    // First name match when unambiguous
    const firstStem = stems[0]!;
    if (firstStem.length >= 3 && promptWordStems.has(firstStem)) {
      if ((firstNameCounts.get(firstStem) ?? 0) === 1) {
        participantIds.add(emp.id);
        matchedFragments.push(parts[0]!);
      }
    }
  }

  return {
    participantIds: Array.from(participantIds),
    externalAttendeeEmails: Array.from(externalEmails),
    matchedTags: Array.from(matchedTags),
    matchedFragments,
  };
}

/**
 * Separates removal/replacement clauses ("убери Ивана", "без Дмитрия", "замени Дмитрия на Елену")
 * from addition mentions so refinement prompts never accidentally add removed people.
 */
function parseRefinementParticipantDeltas(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
): {
  addedParticipantIds: string[];
  addedExternalEmails: string[];
  removedParticipantIds: string[];
  removedExternalEmails: string[];
  matchedTags: string[];
} {
  const removedIds = new Set<string>();
  const removedEmails = new Set<string>();
  const addedIds = new Set<string>();
  const addedEmails = new Set<string>();
  const matchedTags = new Set<string>();

  let remainder = prompt;

  // Handle "замени X на Y"
  const replaceRegex = new RegExp(
    `${WB}замен(?:и|ите|ить)\\s+([^,.;!\\n]+?)\\s+на\\s+([^,.;!\\n]+?)(?=${WE}(?:\\s+(?:и\\s+(?:найд|подбер|перенес|сдела|добав|убер|удал)|в\\s+|на\\s+|после\\s+)|[,.;!\\n]|$))`,
    "gi",
  );
  remainder = remainder.replace(replaceRegex, (_full, fromPart: string, toPart: string) => {
    const rm = matchEmployeesFromPrompt(fromPart, employees, currentUserId);
    for (const id of rm.participantIds) removedIds.add(id);
    for (const em of rm.externalAttendeeEmails) removedEmails.add(em);

    const ad = matchEmployeesFromPrompt(toPart, employees, currentUserId);
    for (const id of ad.participantIds) addedIds.add(id);
    for (const em of ad.externalAttendeeEmails) addedEmails.add(em);
    for (const t of ad.matchedTags) matchedTags.add(t);
    return " ";
  });

  // Handle "убери/удали/исключи/без X"
  const removeRegex = new RegExp(
    `${WB}(?:убер(?:и|ите|и-ка)|удал(?:и|ите)|исключ(?:и|ите)|без)\\s+([^,.;!\\n]+?)(?=(?:\\s+(?:и\\s+(?:добав|приглас|позов|найд|подбер|перенес|сдела|измен)|а\\s+добав|после\\s+|на\\s+следующ|в\\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))|[,.;!\\n]|$))`,
    "gi",
  );
  remainder = remainder.replace(removeRegex, (_full, targetPart: string) => {
    // Avoid matching "без повторения" / "без конфликтов"
    if (/^\s*(?:повтор|конфликт|гост)/i.test(targetPart)) {
      return _full;
    }
    const rm = matchEmployeesFromPrompt(targetPart, employees, currentUserId);
    for (const id of rm.participantIds) removedIds.add(id);
    for (const em of rm.externalAttendeeEmails) removedEmails.add(em);
    return " ";
  });

  // Match additions from remaining prompt text
  const added = matchEmployeesFromPrompt(remainder, employees, currentUserId);
  for (const id of added.participantIds) {
    if (!removedIds.has(id)) addedIds.add(id);
  }
  for (const em of added.externalAttendeeEmails) {
    if (!removedEmails.has(em)) addedEmails.add(em);
  }
  for (const t of added.matchedTags) {
    matchedTags.add(t);
  }

  return {
    addedParticipantIds: Array.from(addedIds),
    addedExternalEmails: Array.from(addedEmails),
    removedParticipantIds: Array.from(removedIds),
    removedExternalEmails: Array.from(removedEmails),
    matchedTags: Array.from(matchedTags),
  };
}

function clampDurationMinutes(mins: number): number {
  if (!Number.isFinite(mins) || mins <= 0) return 60;
  return Math.max(15, Math.min(480, Math.round(mins / 5) * 5));
}

function defaultNextHalfHour(now: Date, timeZone: string): { dateStr: string; timeStr: string } {
  const p = getZonedParts(now, timeZone);
  let hour = p.hour;
  let minute = p.minute < 30 ? 30 : 0;
  if (p.minute >= 30) hour += 1;
  let dateStr = formatDateStrFromYMD(p.year, p.month, p.day);
  if (hour >= 24) {
    hour = 10;
    minute = 0;
    dateStr = shiftDateStr(dateStr, 1);
  }
  return { dateStr, timeStr: `${pad2(hour)}:${pad2(minute)}` };
}

function parseSearchRangeAndTimeConstraints(
  lower: string,
  todayStr: string,
  todayIsoDow: number,
  nowYear: number,
): {
  searchRange: SearchRangeSpec | null;
  preferredTimeFromMinutes: number | null;
  preferredTimeToMinutes: number | null;
} {
  let searchRange: SearchRangeSpec | null = null;
  let preferredTimeFromMinutes: number | null = null;
  let preferredTimeToMinutes: number | null = null;

  // 1. "после <дня недели>" (e.g. "после среды" -> starts Thursday for 7 days)
  for (const wd of RU_WEEKDAYS) {
    const afterWdRegex = rx(`после\\s+${wd.wordPattern}`);
    if (afterWdRegex.test(lower)) {
      const deltaToWd = (wd.isoDow - todayIsoDow + 7) % 7;
      const fromDateStr = shiftDateStr(todayStr, deltaToWd + 1);
      const toDateStr = shiftDateStr(fromDateStr, 6);
      searchRange = { fromDateStr, toDateStr, label: `после ${wd.label}` };
      break;
    }
  }

  // 2. "после <даты>" (e.g. "после 15 декабря", "после 2026-12-15", "после завтра")
  if (!searchRange) {
    const afterIso = rx("после\\s+(20\\d{2})-(\\d{2})-(\\d{2})").exec(lower);
    const afterRuMonth = rx(
      "после\\s+(\\d{1,2})\\s+(январ[яь]|феврал[яь]|март[а]?|апрел[яь]|ма[яй]|июн[яь]|июл[яь]|август[а]?|сентябр[яь]|октябр[яь]|ноябр[яь]|декабр[яь])(?:\\s+(20\\d{2}))?",
    ).exec(lower);
    const afterDot = rx("после\\s+(\\d{1,2})\\.(\\d{1,2})(?:\\.(20\\d{2}))?").exec(lower);

    if (afterIso) {
      const base = `${afterIso[1]}-${afterIso[2]}-${afterIso[3]}`;
      const fromDateStr = shiftDateStr(base, 1);
      searchRange = { fromDateStr, toDateStr: shiftDateStr(fromDateStr, 6) };
    } else if (afterRuMonth) {
      const day = Number(afterRuMonth[1]);
      const monthWord = afterRuMonth[2]!;
      const monthNum = Object.entries(RU_MONTHS).find(([prefix]) =>
        monthWord.startsWith(prefix),
      )?.[1];
      const year = afterRuMonth[3] ? Number(afterRuMonth[3]) : nowYear;
      if (monthNum && day >= 1 && day <= 31) {
        const base = formatDateStrFromYMD(year, monthNum, day);
        const fromDateStr = shiftDateStr(base, 1);
        searchRange = { fromDateStr, toDateStr: shiftDateStr(fromDateStr, 6) };
      }
    } else if (afterDot) {
      const day = Number(afterDot[1]);
      const month = Number(afterDot[2]);
      const year = afterDot[3] ? Number(afterDot[3]) : nowYear;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const base = formatDateStrFromYMD(year, month, day);
        const fromDateStr = shiftDateStr(base, 1);
        searchRange = { fromDateStr, toDateStr: shiftDateStr(fromDateStr, 6) };
      }
    } else if (rx("после\\s+завтра").test(lower)) {
      const fromDateStr = shiftDateStr(todayStr, 2);
      searchRange = { fromDateStr, toDateStr: shiftDateStr(fromDateStr, 5) };
    }
  }

  // 3. "в <wd1> или <wd2>" / "с <wd1> по <wd2>"
  if (!searchRange) {
    for (const wd1 of RU_WEEKDAYS) {
      for (const wd2 of RU_WEEKDAYS) {
        if (wd1.isoDow === wd2.isoDow) continue;
        const pairRegex = rx(
          `(?:(?:в|во|со?)\\s+)?${wd1.wordPattern}\\s*(?:или|по|[-–—])\\s*(?:(?:в|во)\\s+)?${wd2.wordPattern}`,
        );
        if (pairRegex.test(lower)) {
          let delta1 = (wd1.isoDow - todayIsoDow + 7) % 7;
          if (delta1 === 0) delta1 = 7;
          const span = (wd2.isoDow - wd1.isoDow + 7) % 7;
          const fromDateStr = shiftDateStr(todayStr, delta1);
          const toDateStr = shiftDateStr(fromDateStr, Math.min(6, Math.max(1, span)));
          searchRange = { fromDateStr, toDateStr };
          break;
        }
      }
      if (searchRange) break;
    }
  }

  // 4. "начиная с <wd>" / "со <wd>" / "с <wd>" (when looking for a slot)
  if (!searchRange) {
    for (const wd of RU_WEEKDAYS) {
      const fromWdRegex = rx(`(?:начиная\\s+со?|со)\\s+${wd.wordPattern}`);
      if (fromWdRegex.test(lower)) {
        const deltaToWd = (wd.isoDow - todayIsoDow + 7) % 7;
        const fromDateStr = shiftDateStr(todayStr, deltaToWd);
        searchRange = { fromDateStr, toDateStr: shiftDateStr(fromDateStr, 6) };
        break;
      }
    }
  }

  // 5. "в ближайшие N дней" / "в ближайшие дни"
  if (!searchRange) {
    const nextNDays = rx("(?:в|на)\\s+ближайш(?:ие|их)\\s+(\\d{1,2})\\s*(?:дн(?:я|ей)|день)").exec(
      lower,
    );
    if (nextNDays) {
      const n = Math.max(2, Math.min(7, Number(nextNDays[1]) || 5));
      searchRange = { fromDateStr: todayStr, toDateStr: shiftDateStr(todayStr, n - 1) };
    } else if (rx("(?:в|на)\\s+ближайш(?:ие|их)\\s+дн(?:и|ей)").test(lower)) {
      searchRange = { fromDateStr: todayStr, toDateStr: shiftDateStr(todayStr, 5) };
    }
  }

  // 6. "на следующей неделе" (without naming a single explicit weekday)
  if (!searchRange && rx("на\\s+следующей\\s+неделе").test(lower)) {
    const hasSpecificWeekday = RU_WEEKDAYS.some((wd) => wd.regex.test(lower));
    if (!hasSpecificWeekday) {
      const deltaToNextMon = (1 - todayIsoDow + 7) % 7 || 7;
      const fromDateStr = shiftDateStr(todayStr, deltaToNextMon);
      searchRange = {
        fromDateStr,
        toDateStr: shiftDateStr(fromDateStr, 6),
        label: "на следующей неделе",
      };
    }
  }

  // 7. "на этой неделе"
  if (!searchRange && rx("на\\s+этой\\s+неделе").test(lower)) {
    const daysLeftInWeek = Math.max(1, 7 - todayIsoDow);
    searchRange = {
      fromDateStr: todayStr,
      toDateStr: shiftDateStr(todayStr, Math.min(6, daysLeftInWeek)),
      label: "на этой неделе",
    };
  }

  // Time-of-day window constraints
  const afterTimeMatch = rx("(?:после|не\\s+раньше)\\s+(\\d{1,2})(?:[:.](\\d{2}))?").exec(lower);
  if (afterTimeMatch) {
    let h = Number(afterTimeMatch[1]);
    const m = afterTimeMatch[2] ? Number(afterTimeMatch[2]) : 0;
    if (h >= 1 && h <= 7 && !afterTimeMatch[2]) h += 12;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      preferredTimeFromMinutes = h * 60 + m;
    }
  }

  const beforeTimeMatch = rx("(?:до|не\\s+позже)\\s+(\\d{1,2})(?:[:.](\\d{2}))?").exec(lower);
  if (beforeTimeMatch) {
    let h = Number(beforeTimeMatch[1]);
    const m = beforeTimeMatch[2] ? Number(beforeTimeMatch[2]) : 0;
    if (h >= 1 && h <= 7 && !beforeTimeMatch[2]) h += 12;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      preferredTimeToMinutes = h * 60 + m;
    }
  }

  if (preferredTimeFromMinutes === null && preferredTimeToMinutes === null) {
    if (rx("утром|в\\s+первой\\s+половине\\s+дня").test(lower)) {
      preferredTimeFromMinutes = 9 * 60;
      preferredTimeToMinutes = 12 * 60 + 30;
    } else if (rx("после\\s+обеда|во\\s+второй\\s+половине\\s+дня").test(lower)) {
      preferredTimeFromMinutes = 13 * 60;
      preferredTimeToMinutes = 18 * 60;
    } else if (rx("днем").test(lower)) {
      preferredTimeFromMinutes = 12 * 60;
      preferredTimeToMinutes = 16 * 60;
    } else if (rx("вечером").test(lower)) {
      preferredTimeFromMinutes = 16 * 60;
      preferredTimeToMinutes = 20 * 60;
    }
  }

  return { searchRange, preferredTimeFromMinutes, preferredTimeToMinutes };
}

function pluralParticipantsRu(n: number): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return `${n} участников`;
  if (last === 1) return `${n} участник`;
  if (last >= 2 && last <= 4) return `${n} участника`;
  return `${n} участников`;
}

function summarizeNameList(names: string[], maxShown = 3): string {
  if (names.length <= maxShown) return names.join(", ");
  return `${names.slice(0, maxShown).join(", ")} и ещё ${names.length - maxShown}`;
}

function extractTitleAndAgenda(prompt: string): {
  title: string;
  description: string;
  hasExplicitTitle: boolean;
  hasExplicitDescription: boolean;
} {
  // Check explicit quoted title first: «...» or "..."
  const quoted = /[«"]([^»"]{3,90})[»"]/.exec(prompt);
  let explicitTitle = quoted?.[1]?.trim() ?? "";
  let hasExplicitTitle = Boolean(explicitTitle);

  // Explicit rename command: "переименуй в ...", "назови ...", "название: ...", "тема: ..."
  if (!explicitTitle) {
    const renameMatch =
      /(?:переименуй(?:те)?\s+(?:в\s+)?|назов(?:и|ите)\s+|название\s*[:—-]\s*|тема\s*[:—-]\s*)([^,!?;.\n]{3,90})/i.exec(
        prompt,
      );
    if (renameMatch?.[1]) {
      explicitTitle = renameMatch[1].trim();
      hasExplicitTitle = true;
    }
  }

  // Check explicit topic separator: "— ...", ": ...", "тема ...", "по ...", "обсудить ..."
  const cleaned = prompt
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, " ")
    .replace(
      /^(?:пожалуйста[,\s]+)?(?:плюшкин[,\s]+)?(?:запланируй(?:те)?|создай(?:те)?|назначь(?:те)?|поставь(?:те)?|сделай(?:те)?|организуй(?:те)?|подбери(?:те)?|найди(?:те)?)\s+(?:мне\s+)?(?:новую\s+)?(?:встречу|созвон|звонок|митинг|синк|слот|время)?\s*/i,
      "",
    )
    .trim();

  // Extract agenda after dash/colon or "обсудим/повестка"
  let description = "";
  let hasExplicitDescription = false;
  const agendaMatch =
    /(?:повестк[ауеи]\s*[:—-]?\s*|описани[еяю]\s*[:—-]?\s*|обсуд(?:им|ить)\s+|чтобы\s+)(.+)$/i.exec(
      prompt,
    );
  if (agendaMatch?.[1]) {
    description = agendaMatch[1].trim();
    if (description.length > 0) {
      description = description.charAt(0).toUpperCase() + description.slice(1);
      hasExplicitDescription = true;
    }
  }

  if (!explicitTitle) {
    const dashMatch = /\s[—–-]\s+([^!?\n]{3,90}?)(?=\.\s|[!?\n]|$)/.exec(cleaned);
    if (dashMatch?.[1]) {
      explicitTitle = dashMatch[1].trim();
      hasExplicitTitle = true;
    }
  }

  if (!explicitTitle) {
    const topicMatch =
      /(?:по\s+теме|на\s+тему|про|по)\s+([^,!?;]+?)(?=\s+(?:с\s+|на\s+\d|в\s+\d|завтра|сегодня|послезавтра|в\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))|[,!?;]|\.\s|$)/i.exec(
        prompt,
      );
    if (
      topicMatch?.[1] &&
      topicMatch[1].trim().length >= 3 &&
      !/^(?:будням|понедельникам|вторникам|средам|четвергам|пятницам)/i.test(topicMatch[1].trim())
    ) {
      explicitTitle = topicMatch[1].trim();
      hasExplicitTitle = true;
    }
  }

  if (!explicitTitle) {
    // Strip date/time/duration/recurrence tokens to leave meaningful subject
    const stripped = cleaned
      .replace(new RegExp(`${WB}(?:сегодня|завтра|послезавтра)${WE}`, "gi"), " ")
      .replace(
        new RegExp(`${WB}через\\s+\\d+\\s*(?:дн(?:я|ей)|день|час(?:а|ов)?|мин(?:ут[уы]?)?)${WE}`, "gi"),
        " ",
      )
      .replace(
        new RegExp(
          `${WB}(?:в|во|после|со?)\\s+(?:понедельник|вторник|среду|среды|четверг|четверга|пятницу|пятницы|субботу|субботы|воскресенье|воскресенья)${WE}`,
          "gi",
        ),
        " ",
      )
      .replace(new RegExp(`${WB}на\\s+(?:следующей|этой)\\s+неделе${WE}`, "gi"), " ")
      .replace(
        new RegExp(
          `${WB}(?:с\\s+)?\\d{1,2}[:.]\\d{2}\\s*(?:до|[-–—])\\s*\\d{1,2}[:.]\\d{2}${WE}`,
          "gi",
        ),
        " ",
      )
      .replace(
        new RegExp(
          `${WB}(?:в|после|до)\\s+\\d{1,2}(?:[:.]\\d{2})?(?:\\s*(?:утра|дня|вечера|ночи))?${WE}`,
          "gi",
        ),
        " ",
      )
      .replace(
        new RegExp(
          `${WB}на\\s+(?:\\d+(?:[.,]\\d+)?\\s*(?:час(?:а|ов)?|ч|мин(?:ут[уы]?)?|м)|полчаса|полтора\\s+часа|час)${WE}`,
          "gi",
        ),
        " ",
      )
      .replace(
        new RegExp(
          `${WB}(?:каждый\\s+день|ежедневно|по\\s+будням|каждую\\s+неделю|еженедельно|каждый\\s+месяц)${WE}`,
          "gi",
        ),
        " ",
      )
      .replace(new RegExp(`${WB}(?:утром|днём|днем|вечером|в\\s+полдень)${WE}`, "gi"), " ")
      .replace(/\s+/g, " ")
      .replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "")
      .trim();

    explicitTitle = stripped.slice(0, 80);
  }

  let title = explicitTitle.replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "").trim();

  if (title.length < 3) {
    title = "Рабочая встреча";
  } else {
    title = title.charAt(0).toUpperCase() + title.slice(1);
    if (title.length > 120) title = `${title.slice(0, 117).trim()}...`;
  }

  if (!description && prompt.trim().length > title.length + 12) {
    description = prompt.trim();
  }

  return {
    title,
    description: description.slice(0, 2000),
    hasExplicitTitle,
    hasExplicitDescription,
  };
}

export function parseMeetingPromptHeuristic(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
  timezone: string,
  referenceNow: Date,
  currentDraft?: AiMeetingDraftStateInput | null,
): ParsedDraftCore {
  const tz = normalizeTimezone(timezone);
  const nowParts = getZonedParts(referenceNow, tz);
  const todayStr = formatDateStrFromYMD(nowParts.year, nowParts.month, nowParts.day);
  const todayIsoDow = getIsoDow(nowParts.year, nowParts.month, nowParts.day);
  const lower = prompt.toLowerCase().replace(/ё/g, "е");
  const isRefinement = Boolean(currentDraft);

  // 0. Multi-day range & time-of-day window constraints
  const { searchRange, preferredTimeFromMinutes, preferredTimeToMinutes } =
    parseSearchRangeAndTimeConstraints(lower, todayStr, todayIsoDow, nowParts.year);

  const excludeCurrentSlot =
    isRefinement &&
    rx(
      "друг(?:ой|ое|ую|ие)\\s+(?:слот|врем|вариант|окн)[а-я]*|следующ(?:ий|ее)\\s+(?:слот|окн)[а-я]*|не\\s+подходит|предлож(?:и|ите)\\s+еще",
    ).test(lower);

  // 1. Date parsing
  let dateStr = currentDraft?.dateStr ?? todayStr;
  let dateExplicit = false;

  if (searchRange) {
    dateStr = searchRange.fromDateStr;
    dateExplicit = true;
  } else {
    const isoDateMatch = rx("(20\\d{2})-(\\d{2})-(\\d{2})").exec(lower);
    const dotDateMatch = rx("(\\d{1,2})\\.(\\d{1,2})(?:\\.(20\\d{2}))?").exec(lower);
    const ruMonthMatch = rx(
      "(\\d{1,2})\\s+(январ[яь]|феврал[яь]|март[а]?|апрел[яь]|ма[яй]|июн[яь]|июл[яь]|август[а]?|сентябр[яь]|октябр[яь]|ноябр[яь]|декабр[яь])(?:\\s+(20\\d{2}))?",
    ).exec(lower);

    if (isoDateMatch) {
      dateStr = `${isoDateMatch[1]}-${isoDateMatch[2]}-${isoDateMatch[3]}`;
      dateExplicit = true;
    } else if (dotDateMatch) {
      const day = Number(dotDateMatch[1]);
      const month = Number(dotDateMatch[2]);
      const year = dotDateMatch[3] ? Number(dotDateMatch[3]) : nowParts.year;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        dateStr = formatDateStrFromYMD(year, month, day);
        dateExplicit = true;
      }
    } else if (ruMonthMatch) {
      const day = Number(ruMonthMatch[1]);
      const monthWord = ruMonthMatch[2]!;
      const monthNum = Object.entries(RU_MONTHS).find(([prefix]) =>
        monthWord.startsWith(prefix),
      )?.[1];
      const year = ruMonthMatch[3] ? Number(ruMonthMatch[3]) : nowYearSafe(nowParts.year);
      if (monthNum && day >= 1 && day <= 31) {
        dateStr = formatDateStrFromYMD(year, monthNum, day);
        dateExplicit = true;
      }
    } else if (rx("послезавтра").test(lower)) {
      dateStr = shiftDateStr(todayStr, 2);
      dateExplicit = true;
    } else if (rx("завтра").test(lower)) {
      dateStr = shiftDateStr(todayStr, 1);
      dateExplicit = true;
    } else if (rx("сегодня").test(lower)) {
      dateStr = todayStr;
      dateExplicit = true;
    } else {
      const inDaysMatch = rx("через\\s+(\\d{1,2})\\s*(?:дн(?:я|ей)|день)").exec(lower);
      if (inDaysMatch) {
        dateStr = shiftDateStr(todayStr, Number(inDaysMatch[1]));
        dateExplicit = true;
      } else {
        const nextWeekFlag = rx("на\\s+следующей\\s+неделе").test(lower);
        for (const wd of RU_WEEKDAYS) {
          if (wd.regex.test(lower)) {
            let delta = (wd.isoDow - todayIsoDow + 7) % 7;
            if (delta === 0) delta = 7;
            if (nextWeekFlag && delta < 7 && wd.isoDow >= todayIsoDow) {
              delta += 7;
            }
            dateStr = shiftDateStr(todayStr, delta);
            dateExplicit = true;
            break;
          }
        }
        if (!dateExplicit && nextWeekFlag) {
          const deltaToNextMon = (1 - todayIsoDow + 7) % 7 || 7;
          dateStr = shiftDateStr(todayStr, deltaToNextMon);
          dateExplicit = true;
        }
      }
    }
  }

  // 2. Time & range parsing
  let timeStr = "";
  let timeExplicit = false;
  let durationMinutes = currentDraft?.durationMinutes ?? 60;
  let durationExplicit = false;

  const rangeMatch = rx(
    "(?:с\\s+)?(\\d{1,2})[:.](\\d{2})\\s*(?:до|[-–—])\\s*(\\d{1,2})[:.](\\d{2})",
  ).exec(lower);
  const inHoursMatch = rx("через\\s+(?:(\\d{1,2})\\s*час(?:а|ов)?|час)").exec(lower);
  const inHalfHourMatch = rx("через\\s+полчаса").exec(lower);
  const explicitTimeHM = rx("(?:в|на|к)\\s+(\\d{1,2})[:.\\s](\\d{2})").exec(lower);
  const bareTimeHM =
    !rx("(?:после|до|не\\s+раньше|не\\s+позже)\\s+[01]?\\d:[0-5]\\d").test(lower)
      ? rx("([01]?\\d|2[0-3]):([0-5]\\d)").exec(lower)
      : null;
  const explicitHourOnly = rx(
    "(?:в|на|к)\\s+(\\d{1,2})(?:\\s*(утра|дня|вечера|ночи|час(?:а|ов)?))?",
  ).exec(lower);

  if (rangeMatch) {
    const sh = Number(rangeMatch[1]);
    const sm = Number(rangeMatch[2]);
    const eh = Number(rangeMatch[3]);
    const em = Number(rangeMatch[4]);
    if (sh <= 23 && sm <= 59 && eh <= 23 && em <= 59) {
      timeStr = `${pad2(sh)}:${pad2(sm)}`;
      timeExplicit = true;
      const diff = eh * 60 + em - (sh * 60 + sm);
      if (diff >= 15 && diff <= 480) {
        durationMinutes = clampDurationMinutes(diff);
        durationExplicit = true;
      }
    }
  } else if (inHalfHourMatch) {
    const target = new Date(referenceNow.getTime() + 30 * 60_000);
    dateStr = formatZonedDate(target, tz);
    timeStr = formatZonedTime(target, tz);
    timeExplicit = true;
  } else if (inHoursMatch) {
    const hrs = inHoursMatch[1] ? Number(inHoursMatch[1]) : 1;
    const target = new Date(referenceNow.getTime() + Math.max(1, hrs) * 3_600_000);
    dateStr = formatZonedDate(target, tz);
    timeStr = formatZonedTime(target, tz);
    timeExplicit = true;
  } else if (explicitTimeHM) {
    const h = Number(explicitTimeHM[1]);
    const m = Number(explicitTimeHM[2]);
    if (h <= 23 && m <= 59) {
      timeStr = `${pad2(h)}:${pad2(m)}`;
      timeExplicit = true;
    }
  } else if (bareTimeHM) {
    const h = Number(bareTimeHM[1]);
    const m = Number(bareTimeHM[2]);
    if (h <= 23 && m <= 59) {
      timeStr = `${pad2(h)}:${pad2(m)}`;
      timeExplicit = true;
    }
  } else if (explicitHourOnly) {
    // Make sure we don't misparse "на 30 минут" or "на 2 часа" as time of day
    const matchedStr = explicitHourOnly[0] ?? "";
    const isDurationLike =
      /^на\s+\d+\s*(?:час|ч|мин|м)/i.test(matchedStr) ||
      rx(`на\\s+${explicitHourOnly[1]}\\s*(?:мин|м|час|ч)`).test(lower);
    if (!isDurationLike) {
      let h = Number(explicitHourOnly[1]);
      const meridiem = explicitHourOnly[2]?.toLowerCase() ?? "";
      if (h >= 1 && h <= 23) {
        if ((meridiem === "вечера" || meridiem === "дня") && h < 12) {
          h += 12;
        } else if (!meridiem && h >= 1 && h <= 7) {
          // In corporate scheduling "в 3" almost always means 15:00
          h += 12;
        }
        timeStr = `${pad2(h)}:00`;
        timeExplicit = true;
      }
    }
  } else if (rx("в\\s+полдень").test(lower)) {
    timeStr = "12:00";
    timeExplicit = true;
  } else if (preferredTimeFromMinutes !== null) {
    timeStr = `${pad2(Math.floor(preferredTimeFromMinutes / 60))}:${pad2(preferredTimeFromMinutes % 60)}`;
  }

  if (!timeStr) {
    if (isRefinement && currentDraft?.timeStr && !searchRange && !excludeCurrentSlot) {
      timeStr = currentDraft.timeStr;
      // Preserve existing slot unless user explicitly asked to search for a free slot
      if (!dateExplicit) {
        timeExplicit = true;
      }
    } else if (dateExplicit && dateStr !== todayStr) {
      timeStr = "10:00";
    } else {
      const nextSlot = defaultNextHalfHour(referenceNow, tz);
      dateStr = nextSlot.dateStr;
      timeStr = nextSlot.timeStr;
    }
  }

  // 3. Duration parsing
  if (!durationExplicit) {
    const minMatch = rx("(?:на\\s+|до\\s+)?(\\d{1,3})\\s*(?:минут[уы]?|мин|м)").exec(lower);
    const hourFloatMatch = rx("(?:на\\s+|до\\s+)?(\\d+(?:[.,]\\d+)?)\\s*(?:час(?:а|ов)?|ч)").exec(
      lower,
    );
    if (rx("полтора\\s+часа").test(lower)) {
      durationMinutes = 90;
      durationExplicit = true;
    } else if (rx("полчаса").test(lower)) {
      durationMinutes = 30;
      durationExplicit = true;
    } else if (minMatch) {
      durationMinutes = clampDurationMinutes(Number(minMatch[1]));
      durationExplicit = true;
    } else if (hourFloatMatch) {
      const val = Number(hourFloatMatch[1]!.replace(",", "."));
      durationMinutes = clampDurationMinutes(val * 60);
      durationExplicit = true;
    } else if (rx("(?:на|до)\\s+час").test(lower)) {
      durationMinutes = 60;
      durationExplicit = true;
    }
  }

  // 4. Recurrence parsing
  let recurrence: MeetingRecurrenceRule | null = currentDraft?.recurrence ?? null;
  if (rx("убер(?:и|ите)\\s+повтор[а-я]*|без\\s+повтор[а-я]*|не\\s+повторя[тьй]|однократн[а-я]*").test(lower)) {
    recurrence = null;
  } else if (rx("по\\s+будням|каждый\\s+рабочий\\s+день").test(lower)) {
    recurrence = {
      frequency: "weekdays",
      interval: 1,
      byWeekday: [1, 2, 3, 4, 5],
      endType: "never",
    };
  } else if (rx("каждый\\s+день|ежедневно").test(lower)) {
    recurrence = { frequency: "daily", interval: 1, endType: "never" };
  } else if (rx("раз\\s+в\\s+(?:две|2)\\s+недели|каждые\\s+(?:две|2)\\s+недели").test(lower)) {
    const dtParts = dateStr.split("-").map(Number);
    const dow = getIsoDow(dtParts[0]!, dtParts[1]!, dtParts[2]!);
    recurrence = { frequency: "weekly", interval: 2, byWeekday: [dow], endType: "never" };
  } else if (
    rx(
      "каждую\\s+неделю|еженедельн[а-я]*|каждый\\s+(?:понедельник|вторник|четверг)|каждую\\s+(?:среду|пятницу|субботу)|каждое\\s+воскресенье",
    ).test(lower)
  ) {
    const dtParts = dateStr.split("-").map(Number);
    const dow = getIsoDow(dtParts[0]!, dtParts[1]!, dtParts[2]!);
    recurrence = { frequency: "weekly", interval: 1, byWeekday: [dow], endType: "never" };
  } else if (rx("каждый\\s+месяц|ежемесячн[а-я]*").test(lower)) {
    recurrence = { frequency: "monthly", interval: 1, endType: "never" };
  }

  // 5. Participants & tags (additive/subtractive when refining existing draft)
  let participantIds: string[] = [];
  let externalAttendeeEmails: string[] = [];
  let matchedTags: string[] = [];
  let removedParticipantIds: string[] = [];
  let removedExternalEmails: string[] = [];
  let addedParticipantIds: string[] = [];
  let addedExternalEmails: string[] = [];

  if (isRefinement) {
    const deltas = parseRefinementParticipantDeltas(prompt, employees, currentUserId);
    removedParticipantIds = deltas.removedParticipantIds;
    removedExternalEmails = deltas.removedExternalEmails;
    addedParticipantIds = deltas.addedParticipantIds;
    addedExternalEmails = deltas.addedExternalEmails;

    const removedIdSet = new Set(removedParticipantIds);
    const removedEmailSet = new Set(removedExternalEmails.map((e) => e.toLowerCase()));

    participantIds = Array.from(
      new Set([
        ...(currentDraft?.participantIds ?? []).filter((id) => !removedIdSet.has(id)),
        ...addedParticipantIds,
      ]),
    );
    externalAttendeeEmails = Array.from(
      new Set([
        ...(currentDraft?.externalAttendeeEmails ?? []).filter(
          (e) => !removedEmailSet.has(e.toLowerCase()),
        ),
        ...addedExternalEmails,
      ]),
    );
    matchedTags = Array.from(new Set([...(currentDraft?.matchedTags ?? []), ...deltas.matchedTags]));
  } else {
    const matched = matchEmployeesFromPrompt(prompt, employees, currentUserId);
    participantIds = matched.participantIds;
    externalAttendeeEmails = matched.externalAttendeeEmails;
    matchedTags = matched.matchedTags;
    addedParticipantIds = matched.participantIds;
    addedExternalEmails = matched.externalAttendeeEmails;
  }

  const allowExternalGuests =
    externalAttendeeEmails.length > 0 ||
    rx("внешн(?:ий|ие|их)|гост(?:ь|и|ей)|клиент(?:а|ом|ами)?").test(lower) ||
    Boolean(currentDraft?.allowExternalGuests);

  const explicitSlotSearchIntent =
    Boolean(searchRange) ||
    excludeCurrentSlot ||
    rx(
      "свободн(?:ое|ый|ые|ую)\\s+(?:окн|слот|врем)[а-я]*|когда\\s+все\\s+свободн[а-я]*|где\\s+у\\s+всех\\s+(?:есть\\s+)?(?:слот|окн|врем)[а-я]*|найд(?:и|ите)\\s+(?:где|когда|слот|окн|врем)[а-я]*|подбер(?:и|ите)\\s+(?:врем|слот|окн)[а-я]*|без\\s+конфликт[а-я]*|есть\\s+слот",
    ).test(lower);

  const wantsFreeSlotSearch =
    explicitSlotSearchIntent ||
    !timeExplicit ||
    (isRefinement && (addedParticipantIds.length > 0 || durationExplicit));

  // If user explicitly asks to search a slot ("найди где у всех есть слот после среды"), time is NOT pinned
  if (explicitSlotSearchIntent && !rangeMatch && !explicitTimeHM && !bareTimeHM) {
    timeExplicit = false;
  }

  // 6. Title & description (preserve existing draft title/description on refinements unless explicitly changed)
  const extracted = extractTitleAndAgenda(prompt);
  let title = extracted.title;
  let description = extracted.description;

  if (isRefinement && currentDraft) {
    title =
      extracted.hasExplicitTitle && extracted.title.length >= 3
        ? extracted.title
        : (currentDraft.title?.trim() || "Рабочая встреча");

    if (extracted.hasExplicitDescription) {
      description = extracted.description;
    } else {
      description = currentDraft.description ?? "";
    }
  }

  return {
    title,
    description,
    dateStr,
    timeStr,
    durationMinutes,
    participantIds,
    externalAttendeeEmails,
    matchedTags,
    unresolvedMentions: [],
    recurrence,
    allowExternalGuests,
    timeExplicit,
    wantsFreeSlotSearch,
    searchRange,
    preferredTimeFromMinutes,
    preferredTimeToMinutes,
    excludeCurrentSlot,
    removedParticipantIds,
    removedExternalEmails,
    addedParticipantIds,
    addedExternalEmails,
    reasoning: isRefinement
      ? "Черновик обновлён по вашей правке."
      : "Черновик сформирован по тексту запроса.",
  };
}

function nowYearSafe(y: number): number {
  return Number.isFinite(y) && y >= 2020 ? y : new Date().getUTCFullYear();
}

interface LlmRawDraftJson {
  title?: unknown;
  description?: unknown;
  dateStr?: unknown;
  timeStr?: unknown;
  durationMinutes?: unknown;
  participantIds?: unknown;
  removeParticipantIds?: unknown;
  externalAttendeeEmails?: unknown;
  removeExternalAttendeeEmails?: unknown;
  matchedTags?: unknown;
  unresolvedMentions?: unknown;
  recurrence?: unknown;
  allowExternalGuests?: unknown;
  timeExplicit?: unknown;
  wantsFreeSlotSearch?: unknown;
  searchDateFrom?: unknown;
  searchDateTo?: unknown;
  preferredTimeFrom?: unknown;
  preferredTimeTo?: unknown;
  excludeCurrentSlot?: unknown;
  reasoning?: unknown;
}

function extractJsonObject(raw: string): LlmRawDraftJson | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    return parsed && typeof parsed === "object" ? (parsed as LlmRawDraftJson) : null;
  } catch {
    return null;
  }
}

async function callConfiguredLlmForDraft(params: {
  prompt: string;
  employees: DirectoryEmployeeCandidate[];
  currentUserId: string;
  timezone: string;
  referenceNow: Date;
  currentDraft?: AiMeetingDraftStateInput | null;
  history?: AiMeetingDraftHistoryItem[];
}): Promise<{
  parsed: LlmRawDraftJson;
  provider: string;
  model: string;
} | null> {
  const cfg = await getRuntimeAiConfig();
  if (cfg.llmProvider === "local_heuristic") {
    return null;
  }

  const tz = normalizeTimezone(params.timezone);
  const nowParts = getZonedParts(params.referenceNow, tz);
  const todayStr = formatDateStrFromYMD(nowParts.year, nowParts.month, nowParts.day);
  const nowHM = `${pad2(nowParts.hour)}:${pad2(nowParts.minute)}`;

  const upcomingCalendar = Array.from({ length: 14 }, (_, idx) => {
    const dStr = shiftDateStr(todayStr, idx);
    const parts = dStr.split("-").map(Number);
    const dow = getIsoDow(parts[0]!, parts[1]!, parts[2]!);
    return `${RU_DOW_SHORT[dow]} ${dStr}`;
  }).join(", ");

  const employeeNameById = new Map(params.employees.map((e) => [e.id, e.displayName]));

  const directoryLines = params.employees
    .filter((e) => e.id !== params.currentUserId)
    .slice(0, 120)
    .map(
      (e) =>
        `${e.id} | ${e.displayName}${e.email ? ` | ${e.email}` : ""}${e.tags.length ? ` | tags: ${e.tags.join(",")}` : ""}`,
    )
    .join("\n");

  const currentDraftBlock = params.currentDraft
    ? [
        "",
        "ТЕКУЩИЙ ЧЕРНОВИК ВСТРЕЧИ (пользователь просит внести ПРАВКУ — сохраняй все поля, которые пользователь НЕ просил менять!):",
        JSON.stringify(
          {
            title: params.currentDraft.title ?? "",
            description: params.currentDraft.description ?? "",
            dateStr: params.currentDraft.dateStr ?? "",
            timeStr: params.currentDraft.timeStr ?? "",
            durationMinutes: params.currentDraft.durationMinutes ?? 60,
            participants: (params.currentDraft.participantIds ?? []).map((id) => ({
              id,
              name: employeeNameById.get(id) ?? id,
            })),
            externalAttendeeEmails: params.currentDraft.externalAttendeeEmails ?? [],
            recurrence: params.currentDraft.recurrence ?? null,
            allowExternalGuests: params.currentDraft.allowExternalGuests ?? false,
          },
          null,
          2,
        ),
      ].join("\n")
    : "";

  const historyBlock =
    params.history && params.history.length > 0
      ? [
          "",
          "Краткая история диалога:",
          ...params.history
            .slice(-6)
            .map((h) => `${h.role === "user" ? "Пользователь" : "Ассистент"}: ${h.text}`),
        ].join("\n")
      : "";

  const systemPrompt = [
    "Ты — ассистент планирования встреч в корпоративной системе LSM.Comms.",
    "Твоя задача: по запросу или правке пользователя вернуть СТРОГО один JSON-объект обновлённого черновика встречи (без markdown-обёртки и пояснений вне JSON).",
    `Текущее время пользователя (${tz}): ${todayStr} ${nowHM}.`,
    `Ближайшие 14 дней: ${upcomingCalendar}.`,
    "Каталог сотрудников компании (формат: id | Имя | email | tags):",
    directoryLines || "(каталог пуст)",
    currentDraftBlock,
    historyBlock,
    "",
    "Правила:",
    "1. Если передан ТЕКУЩИЙ ЧЕРНОВИК, относись к запросу как к ПРАВКЕ: сохраняй title, description, durationMinutes, recurrence, participantIds, externalAttendeeEmails, которые пользователь не просил менять.",
    "2. При «добавь ещё X» — ОБЪЕДИНИ старых participantIds с новыми id. При «убери/удали/без X» — исключи их из participantIds и укажи в removeParticipantIds.",
    "3. Сопоставляй имена/фамилии (включая русские падежи) и теги отделов с реальными id из каталога. Выдуманные id запрещены.",
    "4. Если назван человек, которого нет в каталоге и нет email, добавь его имя в unresolvedMentions.",
    "5. Если пользователь просит найти свободный слот в диапазоне дат (например «после среды», «на следующей неделе», «в четверг или пятницу»), укажи searchDateFrom и searchDateTo (YYYY-MM-DD, максимум +6 дней), timeExplicit: false, wantsFreeSlotSearch: true.",
    "6. Если пользователь уточняет время суток («утром», «после обеда», «после 14:00», «до 16:00»), укажи preferredTimeFrom / preferredTimeTo в формате HH:MM.",
    "7. Если пользователь просит «другой слот» / «другое время», поставь excludeCurrentSlot: true и wantsFreeSlotSearch: true.",
    "8. Формат JSON:",
    '{ "title": string (3..120), "description": string, "dateStr": "YYYY-MM-DD", "timeStr": "HH:MM", "durationMinutes": number (15..480), "participantIds": string[], "removeParticipantIds": string[], "externalAttendeeEmails": string[], "removeExternalAttendeeEmails": string[], "matchedTags": string[], "unresolvedMentions": string[], "recurrence": null | {"frequency":"daily"|"weekdays"|"weekly"|"monthly","interval":number,"byWeekday"?:number[],"endType":"never"}, "allowExternalGuests": boolean, "timeExplicit": boolean, "wantsFreeSlotSearch": boolean, "searchDateFrom": "YYYY-MM-DD" | null, "searchDateTo": "YYYY-MM-DD" | null, "preferredTimeFrom": "HH:MM" | null, "preferredTimeTo": "HH:MM" | null, "excludeCurrentSlot": boolean, "reasoning": string (1 короткое предложение на русском) }',
  ].join("\n");

  const startedAt = Date.now();
  const effectiveProvider = cfg.llmProvider;
  const preferredModel = cfg.llmFastModel.trim() || cfg.llmModel.trim();

  const validateUrl = async (rawUrl: string): Promise<boolean> => {
    const check = await validateOutboundUrl(rawUrl, {
      requireHttps: false,
      allowPrivateNetwork: true,
    });
    return check.ok;
  };

  let content = "";
  let usedModel = preferredModel;
  let inputTokens = 0;
  let outputTokens = 0;

  try {
    if (effectiveProvider === "anthropic") {
      const key = cfg.llmApiKey;
      if (!key) return null;
      const base = (cfg.llmBaseUrl || "https://api.anthropic.com/v1").replace(/\/+$/, "");
      if (!(await validateUrl(base))) return null;
      usedModel = preferredModel || "claude-sonnet-4-20250514";
      const res = await fetch(`${base}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: usedModel,
          max_tokens: 900,
          temperature: 0.1,
          system: systemPrompt,
          messages: [{ role: "user", content: params.prompt }],
        }),
        signal: AbortSignal.timeout(18_000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      content = json.content?.map((c) => c.text ?? "").join("\n") ?? "";
      inputTokens = json.usage?.input_tokens ?? 0;
      outputTokens = json.usage?.output_tokens ?? 0;
    } else if (effectiveProvider === "gemini") {
      const key = cfg.llmApiKey;
      if (!key) return null;
      const base = (
        cfg.llmBaseUrl || "https://generativelanguage.googleapis.com/v1beta"
      ).replace(/\/+$/, "");
      if (!(await validateUrl(base))) return null;
      usedModel = preferredModel || "gemini-2.5-flash";
      const res = await fetch(
        `${base}/models/${encodeURIComponent(usedModel)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: params.prompt }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 900,
              responseMimeType: "application/json",
            },
          }),
          signal: AbortSignal.timeout(18_000),
        },
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      content = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "";
      inputTokens = json.usageMetadata?.promptTokenCount ?? 0;
      outputTokens = json.usageMetadata?.candidatesTokenCount ?? 0;
    } else {
      let baseUrl = cfg.llmBaseUrl;
      let token = cfg.llmApiKey;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...cfg.llmCustomHeaders,
      };
      if (effectiveProvider === "openrouter") {
        baseUrl = cfg.llmBaseUrl || "https://openrouter.ai/api/v1";
        if (cfg.openRouterSiteUrl) headers["HTTP-Referer"] = cfg.openRouterSiteUrl;
        if (cfg.openRouterAppName) headers["X-Title"] = cfg.openRouterAppName;
      } else if (effectiveProvider === "modelproxy") {
        const rawMpUrl = cfg.modelProxyUrl.trim();
        baseUrl =
          !rawMpUrl || rawMpUrl === "http://localhost:8090/v1"
            ? "https://api.modelproxy.org/v1"
            : rawMpUrl;
        token = cfg.modelProxyApiKey ?? cfg.llmApiKey;
        if (!token) return null;
      } else if (effectiveProvider === "oauth_subscription") {
        const preset = OAUTH_PROVIDER_PRESETS.find((p) => p.id === cfg.oauthPreset);
        baseUrl = cfg.oauthApiBaseUrl || preset?.apiBaseUrl || cfg.llmBaseUrl;
        token = cfg.oauthAccessToken;
        if (!token) return null;
      }

      if (token) headers.authorization = `Bearer ${token}`;
      const normalizedBase = baseUrl.replace(/\/+$/, "");
      if (!(await validateUrl(normalizedBase))) return null;
      usedModel =
        preferredModel || (effectiveProvider === "modelproxy" ? "gpt-5.6-luna" : "gpt-4o-mini");

      const protocol =
        effectiveProvider === "oauth_subscription" ? cfg.oauthApiProtocol : "openai";

      if (protocol === "anthropic") {
        const anthropicHeaders: Record<string, string> = {
          ...headers,
          "anthropic-version": "2023-06-01",
        };
        if (token && !anthropicHeaders["x-api-key"]) anthropicHeaders["x-api-key"] = token;
        const res = await fetch(`${normalizedBase}/messages`, {
          method: "POST",
          headers: anthropicHeaders,
          body: JSON.stringify({
            model: usedModel,
            max_tokens: 900,
            temperature: 0.1,
            system: systemPrompt,
            messages: [{ role: "user", content: params.prompt }],
          }),
          signal: AbortSignal.timeout(18_000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          content?: Array<{ text?: string }>;
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        content = json.content?.map((c) => c.text ?? "").join("\n") ?? "";
        inputTokens = json.usage?.input_tokens ?? 0;
        outputTokens = json.usage?.output_tokens ?? 0;
      } else if (protocol === "gemini") {
        const res = await fetch(
          `${normalizedBase}/models/${encodeURIComponent(usedModel)}:generateContent`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: params.prompt }] }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 900 },
            }),
            signal: AbortSignal.timeout(18_000),
          },
        );
        if (!res.ok) return null;
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        content = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n") ?? "";
      } else {
        const res = await fetch(`${normalizedBase}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: usedModel,
            temperature: 0.1,
            max_tokens: 900,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: params.prompt },
            ],
          }),
          signal: AbortSignal.timeout(18_000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        content = json.choices?.[0]?.message?.content ?? "";
        inputTokens = json.usage?.prompt_tokens ?? 0;
        outputTokens = json.usage?.completion_tokens ?? 0;
      }
    }

    const parsed = extractJsonObject(content);
    if (!parsed) return null;

    if (inputTokens > 0 || outputTokens > 0) {
      await recordAiUsage({
        serviceType: "llm",
        operation: "other",
        provider: effectiveProvider,
        model: usedModel,
        status: "ok",
        inputTokens,
        outputTokens,
        cachedTokens: 0,
        totalTokens: inputTokens + outputTokens,
        audioDurationMs: 0,
        charactersCount: 0,
        costMicroUsd: 0,
        costSource: "estimated",
        latencyMs: Date.now() - startedAt,
      }).catch(() => {});
    }

    return {
      parsed,
      provider: effectiveProvider,
      model: usedModel,
    };
  } catch {
    return null;
  }
}

function sanitizeRecurrenceCandidate(raw: unknown): MeetingRecurrenceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const freq = r.frequency;
  if (freq !== "daily" && freq !== "weekdays" && freq !== "weekly" && freq !== "monthly") {
    return null;
  }
  const interval =
    typeof r.interval === "number" && Number.isFinite(r.interval)
      ? Math.max(1, Math.min(30, Math.round(r.interval)))
      : 1;
  const byWeekday = Array.isArray(r.byWeekday)
    ? r.byWeekday.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    : undefined;
  return {
    frequency: freq,
    interval,
    ...(byWeekday && byWeekday.length > 0 ? { byWeekday } : {}),
    endType: "never",
  };
}

// --- Multi-day slot scanning helpers (operates directly on fetched Free/Busy blocks) ---

const BUSY_SEVERITY: Record<AvailabilityBusyType, number> = {
  free: 0,
  working_elsewhere: 1,
  no_data: 2,
  tentative: 3,
  busy: 4,
  oof: 5,
};

function evaluateAttendeeStatusForInterval(
  att: AttendeeAvailabilityDTO,
  startMs: number,
  endMs: number,
): AvailabilityBusyType {
  let worst: AvailabilityBusyType = "free";
  for (const b of att.blocks) {
    const bs = Date.parse(b.startAt);
    const be = Date.parse(b.endAt);
    if (!Number.isFinite(bs) || !Number.isFinite(be)) continue;
    if (startMs < be && endMs > bs) {
      if (BUSY_SEVERITY[b.busyType] > BUSY_SEVERITY[worst]) {
        worst = b.busyType;
      }
    }
  }
  if (
    worst === "free" &&
    att.isExternalMailbox &&
    (!att.sourceFlags.exchangeEws || Boolean(att.ewsError))
  ) {
    return "no_data";
  }
  return worst;
}

function isSlotWithinWorkingHours(
  startMs: number,
  endMs: number,
  workingHoursList: WorkingHoursDTO[],
  timezone: string,
): boolean {
  const sp = getZonedParts(new Date(startMs), timezone);
  const ep = getZonedParts(new Date(endMs - 1000), timezone);
  if (sp.year !== ep.year || sp.month !== ep.month || sp.day !== ep.day) return false;
  const startMin = sp.hour * 60 + sp.minute;
  const endMin = ep.hour * 60 + ep.minute + 1;
  const isoDow = getIsoDow(sp.year, sp.month, sp.day);
  for (const wh of workingHoursList) {
    if (!wh.daysOfWeek.includes(isoDow)) return false;
    if (startMin < wh.startMinutes || endMin > wh.endMinutes) return false;
  }
  return true;
}

export function scanCandidateSlotsInAvailability(params: {
  attendees: AttendeeAvailabilityDTO[];
  fromMs: number;
  toMs: number;
  durationMinutes: number;
  timezone: string;
  nowMs: number;
  preferredTimeFromMinutes?: number | null;
  preferredTimeToMinutes?: number | null;
  excludeStartMs?: number | null;
  maxSlots?: number;
  maxPerDay?: number;
}): SuggestedTimeSlotDTO[] {
  const {
    attendees,
    fromMs,
    toMs,
    durationMinutes,
    timezone,
    nowMs,
    preferredTimeFromMinutes = null,
    preferredTimeToMinutes = null,
    excludeStartMs = null,
    maxSlots = 10,
    maxPerDay = 3,
  } = params;
  if (attendees.length === 0) return [];

  const durationMs = durationMinutes * 60_000;
  const stepMs = 30 * 60_000;
  const workingHoursList = attendees.map((a) => a.workingHours);
  const alignedStartMs = Math.ceil(fromMs / stepMs) * stepMs;

  const allCandidates: SuggestedTimeSlotDTO[] = [];

  for (let startMs = alignedStartMs; startMs + durationMs <= toMs; startMs += stepMs) {
    const endMs = startMs + durationMs;
    if (startMs < nowMs - 60_000) continue;
    if (excludeStartMs !== null && Math.abs(startMs - excludeStartMs) < 60_000) continue;

    const sp = getZonedParts(new Date(startMs), timezone);
    const ep = getZonedParts(new Date(endMs - 1000), timezone);
    if (sp.year !== ep.year || sp.month !== ep.month || sp.day !== ep.day) continue;

    const startMin = sp.hour * 60 + sp.minute;
    const endMin = ep.hour * 60 + ep.minute + 1;

    if (preferredTimeFromMinutes !== null && startMin < preferredTimeFromMinutes) continue;
    if (preferredTimeToMinutes !== null && endMin > preferredTimeToMinutes) continue;

    const withinWh = isSlotWithinWorkingHours(startMs, endMs, workingHoursList, timezone);
    if (!withinWh && (sp.hour < 8 || sp.hour >= 21)) continue;

    const conflictAttendees: SuggestedTimeSlotDTO["conflictAttendees"] = [];
    let hardConflicts = 0;
    let softConflicts = 0;
    let noDataCount = 0;

    for (const att of attendees) {
      const status = evaluateAttendeeStatusForInterval(att, startMs, endMs);
      if (status === "busy" || status === "oof") {
        hardConflicts += 1;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: status });
      } else if (status === "tentative") {
        softConflicts += 1;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: status });
      } else if (status === "no_data") {
        noDataCount += 1;
      }
    }

    const availableCount = attendees.length - hardConflicts - softConflicts;
    const allFree = hardConflicts === 0 && softConflicts === 0;

    let score = 0;
    if (allFree) score += 1000;
    score -= hardConflicts * 300;
    score -= softConflicts * 120;
    score -= noDataCount * 20;
    if (withinWh) score += 250;
    if (sp.minute === 0) score += 12;
    else if (sp.minute === 30) score += 6;
    if (sp.hour >= 10 && sp.hour <= 16) score += 15;

    allCandidates.push({
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      availableCount,
      totalCount: attendees.length,
      conflictAttendees,
      allFree,
      withinWorkingHours: withinWh,
      score: Math.round(score),
    });
  }

  // Prefer all-free + working-hours chronologically first, then best-scoring fallback
  allCandidates.sort((a, b) => {
    if (a.allFree !== b.allFree) return a.allFree ? -1 : 1;
    if (a.withinWorkingHours !== b.withinWorkingHours) return a.withinWorkingHours ? -1 : 1;
    if (a.conflictAttendees.length !== b.conflictAttendees.length) {
      return a.conflictAttendees.length - b.conflictAttendees.length;
    }
    const ta = Date.parse(a.startAt);
    const tb = Date.parse(b.startAt);
    if (a.allFree && b.allFree) {
      // Earliest free slot first (preferring round hours on tie within same day)
      const da = formatZonedDate(new Date(ta), timezone);
      const db = formatZonedDate(new Date(tb), timezone);
      if (da !== db) return ta - tb;
      // Within same day, prefer chronological order
      return ta - tb;
    }
    if (b.score !== a.score) return b.score - a.score;
    return ta - tb;
  });

  // Diversify across days (up to maxPerDay per calendar day) so multi-day picker shows multiple days
  const result: SuggestedTimeSlotDTO[] = [];
  const countByDay = new Map<string, number>();

  for (const slot of allCandidates) {
    if (result.length >= maxSlots) break;
    const dayKey = formatZonedDate(new Date(slot.startAt), timezone);
    const dayCount = countByDay.get(dayKey) ?? 0;
    if (dayCount >= maxPerDay) continue;
    // Skip slots that overlap too closely (within 30 min) on the same day if we already have plenty
    const tooClose = result.some((r) => {
      const rDay = formatZonedDate(new Date(r.startAt), timezone);
      return rDay === dayKey && Math.abs(Date.parse(r.startAt) - Date.parse(slot.startAt)) < 60 * 60_000;
    });
    if (tooClose && allCandidates.length > maxSlots * 2) continue;
    result.push(slot);
    countByDay.set(dayKey, dayCount + 1);
  }

  // Fill remaining slots if spacing skipped too many
  if (result.length < Math.min(maxSlots, allCandidates.length)) {
    const pickedStarts = new Set(result.map((r) => r.startAt));
    for (const slot of allCandidates) {
      if (result.length >= maxSlots) break;
      if (pickedStarts.has(slot.startAt)) continue;
      result.push(slot);
      pickedStarts.add(slot.startAt);
    }
  }

  return result;
}

function buildDayAvailabilityFromRange(
  rangeAvail: CalendarAvailabilityResponseDTO,
  dayDateStr: string,
  proposedStart: Date,
  durationMinutes: number,
  timezone: string,
): CalendarAvailabilityResponseDTO {
  const dayWin = getDayWindowInTz(dayDateStr, timezone);
  const startMs = proposedStart.getTime();
  const endMs = startMs + durationMinutes * 60_000;
  const fromMs = dayWin?.from.getTime() ?? Date.parse(rangeAvail.from);
  const toMs = dayWin?.to.getTime() ?? Date.parse(rangeAvail.to);

  let freeCount = 0;
  let conflictCount = 0;
  let tentativeCount = 0;
  let noDataCount = 0;

  const attendees: AttendeeAvailabilityDTO[] = rangeAvail.attendees.map((att) => {
    const dayBlocks = att.blocks.filter((b) => {
      const bs = Date.parse(b.startAt);
      const be = Date.parse(b.endAt);
      return bs < toMs && be > fromMs;
    });
    const status = evaluateAttendeeStatusForInterval(att, startMs, endMs);
    if (status === "free" || status === "working_elsewhere") freeCount += 1;
    else if (status === "busy" || status === "oof") conflictCount += 1;
    else if (status === "tentative") tentativeCount += 1;
    else noDataCount += 1;

    return {
      ...att,
      blocks: dayBlocks,
      selectedSlotStatus: status,
    };
  });

  const daySuggested = scanCandidateSlotsInAvailability({
    attendees,
    fromMs,
    toMs,
    durationMinutes,
    timezone,
    nowMs: Date.now(),
    maxSlots: 8,
    maxPerDay: 8,
  });

  return {
    ...rangeAvail,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    attendees,
    suggestedSlots: daySuggested,
    proposedSummary: {
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      allFree: conflictCount === 0 && tentativeCount === 0,
      freeCount,
      conflictCount,
      tentativeCount,
      noDataCount,
      totalCount: attendees.length,
    },
  };
}

export async function generateAiMeetingDraft(
  auth: UserTokenPayload,
  input: AiMeetingDraftRequestInput,
): Promise<AiMeetingDraftResponseDTO> {
  const startedAt = Date.now();
  const timezone = normalizeTimezone(input.timezone);
  const referenceNow = input.referenceNowIso ? new Date(input.referenceNowIso) : new Date();
  const safeNow = Number.isFinite(referenceNow.getTime()) ? referenceNow : new Date();
  const currentDraft = input.currentDraft ?? null;

  const employeeRows = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      email: users.email,
      tags: users.tags,
    })
    .from(users)
    .where(and(inArray(users.role, ["admin", "employee"]), eq(users.isBlocked, false)));

  const employees: DirectoryEmployeeCandidate[] = employeeRows.map((row) => ({
    id: row.id,
    displayName: row.displayName,
    email: row.email ?? null,
    tags: Array.isArray(row.tags) ? row.tags : [],
  }));
  const employeeNameById = new Map(employees.map((e) => [e.id, e.displayName]));
  const validEmployeeIds = new Set(employees.filter((e) => e.id !== auth.sub).map((e) => e.id));

  // Always run heuristic as baseline & safety net
  const heuristic = parseMeetingPromptHeuristic(
    input.prompt,
    employees,
    auth.sub,
    timezone,
    safeNow,
    currentDraft,
  );

  let core: ParsedDraftCore = heuristic;
  let provider = "local_heuristic";
  let model = "builtin-russian-scheduler-v2";

  const llmResult = await callConfiguredLlmForDraft({
    prompt: input.prompt,
    employees,
    currentUserId: auth.sub,
    timezone,
    referenceNow: safeNow,
    currentDraft,
    history: input.history,
  });

  if (llmResult) {
    const raw = llmResult.parsed;
    const validDate =
      typeof raw.dateStr === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateStr.trim())
        ? raw.dateStr.trim()
        : heuristic.dateStr;
    const validTime =
      typeof raw.timeStr === "string" && /^\d{2}:\d{2}$/.test(raw.timeStr.trim())
        ? raw.timeStr.trim()
        : heuristic.timeStr;

    const llmRemovedIds = new Set(
      Array.isArray(raw.removeParticipantIds)
        ? raw.removeParticipantIds.filter((id): id is string => typeof id === "string")
        : [],
    );
    for (const id of heuristic.removedParticipantIds) llmRemovedIds.add(id);

    const llmRemovedEmails = new Set(
      Array.isArray(raw.removeExternalAttendeeEmails)
        ? raw.removeExternalAttendeeEmails
            .filter((e): e is string => typeof e === "string")
            .map((e) => e.trim().toLowerCase())
        : [],
    );
    for (const em of heuristic.removedExternalEmails) llmRemovedEmails.add(em.toLowerCase());

    const llmParticipants = Array.isArray(raw.participantIds)
      ? raw.participantIds.filter(
          (id): id is string =>
            typeof id === "string" && validEmployeeIds.has(id) && !llmRemovedIds.has(id),
        )
      : [];

    // Preserve existing participants (minus removed) + LLM participants + heuristic explicitly added
    const preservedIds = (currentDraft?.participantIds ?? []).filter(
      (id) => validEmployeeIds.has(id) && !llmRemovedIds.has(id),
    );
    const mergedParticipantIds = Array.from(
      new Set([
        ...preservedIds,
        ...llmParticipants,
        ...heuristic.addedParticipantIds.filter((id) => !llmRemovedIds.has(id)),
      ]),
    );

    const llmEmails = Array.isArray(raw.externalAttendeeEmails)
      ? raw.externalAttendeeEmails
          .filter(
            (e): e is string =>
              typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()),
          )
          .map((e) => e.trim().toLowerCase())
          .filter((e) => !llmRemovedEmails.has(e))
      : [];
    const preservedEmails = (currentDraft?.externalAttendeeEmails ?? [])
      .map((e) => e.trim().toLowerCase())
      .filter((e) => !llmRemovedEmails.has(e));
    const mergedEmails = Array.from(
      new Set([
        ...preservedEmails,
        ...llmEmails,
        ...heuristic.addedExternalEmails.filter((e) => !llmRemovedEmails.has(e.toLowerCase())),
      ]),
    );

    const unresolvedMentions = Array.isArray(raw.unresolvedMentions)
      ? raw.unresolvedMentions
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, 8)
      : [];
    const matchedTags = Array.isArray(raw.matchedTags)
      ? raw.matchedTags.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : heuristic.matchedTags;

    let searchRange: SearchRangeSpec | null = heuristic.searchRange;
    if (
      typeof raw.searchDateFrom === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw.searchDateFrom.trim())
    ) {
      const fromD = raw.searchDateFrom.trim();
      const toD =
        typeof raw.searchDateTo === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.searchDateTo.trim())
          ? raw.searchDateTo.trim()
          : shiftDateStr(fromD, 6);
      searchRange = { fromDateStr: fromD, toDateStr: toD };
    }

    const llmPrefFrom =
      typeof raw.preferredTimeFrom === "string" ? parseHMToMinutes(raw.preferredTimeFrom) : null;
    const llmPrefTo =
      typeof raw.preferredTimeTo === "string" ? parseHMToMinutes(raw.preferredTimeTo) : null;

    const recurrenceValue =
      raw.recurrence === null
        ? null
        : (sanitizeRecurrenceCandidate(raw.recurrence) ?? heuristic.recurrence);

    core = {
      title:
        typeof raw.title === "string" && raw.title.trim().length >= 2
          ? raw.title.trim().slice(0, 120)
          : heuristic.title,
      description:
        typeof raw.description === "string"
          ? raw.description.trim().slice(0, 2000)
          : heuristic.description,
      dateStr: searchRange ? searchRange.fromDateStr : validDate,
      timeStr: validTime,
      durationMinutes:
        typeof raw.durationMinutes === "number"
          ? clampDurationMinutes(raw.durationMinutes)
          : heuristic.durationMinutes,
      participantIds: mergedParticipantIds,
      externalAttendeeEmails: mergedEmails,
      matchedTags: Array.from(new Set([...matchedTags, ...heuristic.matchedTags])),
      unresolvedMentions,
      recurrence: recurrenceValue,
      allowExternalGuests:
        typeof raw.allowExternalGuests === "boolean"
          ? raw.allowExternalGuests || mergedEmails.length > 0
          : heuristic.allowExternalGuests || mergedEmails.length > 0,
      timeExplicit: searchRange
        ? false
        : typeof raw.timeExplicit === "boolean"
          ? raw.timeExplicit
          : heuristic.timeExplicit,
      wantsFreeSlotSearch:
        Boolean(searchRange) ||
        (typeof raw.wantsFreeSlotSearch === "boolean"
          ? raw.wantsFreeSlotSearch
          : heuristic.wantsFreeSlotSearch),
      searchRange,
      preferredTimeFromMinutes: llmPrefFrom ?? heuristic.preferredTimeFromMinutes,
      preferredTimeToMinutes: llmPrefTo ?? heuristic.preferredTimeToMinutes,
      excludeCurrentSlot:
        typeof raw.excludeCurrentSlot === "boolean"
          ? raw.excludeCurrentSlot || heuristic.excludeCurrentSlot
          : heuristic.excludeCurrentSlot,
      removedParticipantIds: Array.from(llmRemovedIds),
      removedExternalEmails: Array.from(llmRemovedEmails),
      addedParticipantIds: heuristic.addedParticipantIds,
      addedExternalEmails: heuristic.addedExternalEmails,
      reasoning:
        typeof raw.reasoning === "string" && raw.reasoning.trim().length > 0
          ? raw.reasoning.trim().slice(0, 280)
          : heuristic.reasoning,
    };
    provider = llmResult.provider;
    model = llmResult.model;
  }

  // Check real availability (multi-day range OR single day with smart multi-day fallback)
  let chosenDateStr = core.dateStr;
  let chosenTimeStr = core.timeStr;
  let proposedStart =
    parseDateTimeInTz(chosenDateStr, chosenTimeStr, timezone) ??
    new Date(safeNow.getTime() + 30 * 60_000);
  let availability: CalendarAvailabilityResponseDTO | null = null;
  let candidateSlots: SuggestedTimeSlotDTO[] = [];
  let searchedDateRange: { fromDateStr: string; toDateStr: string } | null = null;
  let slotAdjustedForConflict = false;
  let reasoning = core.reasoning;

  const currentSlotStartMs =
    core.excludeCurrentSlot && currentDraft?.dateStr && currentDraft?.timeStr
      ? (parseDateTimeInTz(currentDraft.dateStr, currentDraft.timeStr, timezone)?.getTime() ?? null)
      : null;

  try {
    if (core.searchRange) {
      const rangeWin = getMultiDayWindowInTz(
        core.searchRange.fromDateStr,
        core.searchRange.toDateStr,
        timezone,
      );
      if (rangeWin) {
        searchedDateRange = {
          fromDateStr: core.searchRange.fromDateStr,
          toDateStr: rangeWin.effectiveToDateStr,
        };
        const rangeAvail = await getCalendarAvailability(auth, {
          from: rangeWin.from.toISOString(),
          to: rangeWin.to.toISOString(),
          userIds: core.participantIds,
          emails: core.externalAttendeeEmails,
          includeOrganizer: true,
          durationMinutes: core.durationMinutes,
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: null,
          forceRefresh: false,
        });

        candidateSlots = scanCandidateSlotsInAvailability({
          attendees: rangeAvail.attendees,
          fromMs: rangeWin.from.getTime(),
          toMs: rangeWin.to.getTime(),
          durationMinutes: core.durationMinutes,
          timezone,
          nowMs: safeNow.getTime(),
          preferredTimeFromMinutes: core.preferredTimeFromMinutes,
          preferredTimeToMinutes: core.preferredTimeToMinutes,
          excludeStartMs: currentSlotStartMs,
          maxSlots: 9,
          maxPerDay: 3,
        });

        // If strict time-of-day filter found nothing, relax it so user still gets best options
        if (
          candidateSlots.length === 0 &&
          (core.preferredTimeFromMinutes !== null || core.preferredTimeToMinutes !== null)
        ) {
          candidateSlots = scanCandidateSlotsInAvailability({
            attendees: rangeAvail.attendees,
            fromMs: rangeWin.from.getTime(),
            toMs: rangeWin.to.getTime(),
            durationMinutes: core.durationMinutes,
            timezone,
            nowMs: safeNow.getTime(),
            excludeStartMs: currentSlotStartMs,
            maxSlots: 9,
            maxPerDay: 3,
          });
        }

        const bestSlot = candidateSlots[0] ?? null;
        if (bestSlot) {
          const slotDate = new Date(bestSlot.startAt);
          chosenDateStr = formatZonedDate(slotDate, timezone);
          chosenTimeStr = formatZonedTime(slotDate, timezone);
          proposedStart = slotDate;
          availability = buildDayAvailabilityFromRange(
            rangeAvail,
            chosenDateStr,
            proposedStart,
            core.durationMinutes,
            timezone,
          );
          const humanDate = formatHumanDateRu(chosenDateStr);
          const endHM = formatZonedTime(new Date(bestSlot.endAt), timezone);
          if (bestSlot.allFree) {
            reasoning =
              bestSlot.totalCount <= 1
                ? `Подобрано свободное окно: ${humanDate}, ${chosenTimeStr}–${endHM}.`
                : `Подобрано свободное окно: ${humanDate}, ${chosenTimeStr}–${endHM} — свободны все (${pluralParticipantsRu(bestSlot.totalCount)}).`;
          } else {
            reasoning = `Полностью свободных окон в диапазоне не нашлось. Лучший вариант: ${humanDate}, ${chosenTimeStr}–${endHM} (${bestSlot.availableCount}/${bestSlot.totalCount} свободны).`;
          }
        } else {
          availability = buildDayAvailabilityFromRange(
            rangeAvail,
            chosenDateStr,
            proposedStart,
            core.durationMinutes,
            timezone,
          );
          reasoning = `В диапазоне ${formatHumanDateRu(searchedDateRange.fromDateStr)} – ${formatHumanDateRu(searchedDateRange.toDateStr)} подходящих окон не найдено.`;
        }
      }
    } else {
      const dayWindow = getDayWindowInTz(chosenDateStr, timezone);
      if (dayWindow) {
        const dayAvail = await getCalendarAvailability(auth, {
          from: dayWindow.from.toISOString(),
          to: dayWindow.to.toISOString(),
          userIds: core.participantIds,
          emails: core.externalAttendeeEmails,
          includeOrganizer: true,
          durationMinutes: core.durationMinutes,
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: proposedStart.toISOString(),
          forceRefresh: false,
        });
        availability = dayAvail;

        const dayCandidates = scanCandidateSlotsInAvailability({
          attendees: dayAvail.attendees,
          fromMs: dayWindow.from.getTime(),
          toMs: dayWindow.to.getTime(),
          durationMinutes: core.durationMinutes,
          timezone,
          nowMs: safeNow.getTime(),
          preferredTimeFromMinutes: core.preferredTimeFromMinutes,
          preferredTimeToMinutes: core.preferredTimeToMinutes,
          excludeStartMs: currentSlotStartMs,
          maxSlots: 8,
          maxPerDay: 8,
        });
        candidateSlots = dayCandidates.length > 0 ? dayCandidates : dayAvail.suggestedSlots.slice(0, 8);

        const summary = dayAvail.proposedSummary;
        const bestFreeSlot =
          dayCandidates.find((s) => s.allFree && s.withinWorkingHours) ??
          dayCandidates.find((s) => s.allFree) ??
          dayAvail.suggestedSlots.find(
            (s) =>
              s.allFree &&
              s.withinWorkingHours &&
              Date.parse(s.startAt) >= safeNow.getTime() - 60_000 &&
              (currentSlotStartMs === null || Math.abs(Date.parse(s.startAt) - currentSlotStartMs) >= 60_000),
          ) ??
          null;

        const hasConflict = Boolean(
          summary && (summary.conflictCount > 0 || summary.tentativeCount > 0),
        );
        const shouldAutoPick =
          input.preferFreeSlot &&
          (core.excludeCurrentSlot ||
            !core.timeExplicit ||
            (core.wantsFreeSlotSearch && hasConflict));

        if (shouldAutoPick && bestFreeSlot) {
          const slotDate = new Date(bestFreeSlot.startAt);
          const nextDateStr = formatZonedDate(slotDate, timezone);
          const nextTimeStr = formatZonedTime(slotDate, timezone);
          if (nextDateStr !== chosenDateStr || nextTimeStr !== chosenTimeStr) {
            const prevTimeStr = chosenTimeStr;
            chosenDateStr = nextDateStr;
            chosenTimeStr = nextTimeStr;
            proposedStart = slotDate;
            slotAdjustedForConflict = hasConflict;
            availability = buildDayAvailabilityFromRange(
              dayAvail,
              chosenDateStr,
              proposedStart,
              core.durationMinutes,
              timezone,
            );
            const endHM = formatZonedTime(new Date(bestFreeSlot.endAt), timezone);
            reasoning = hasConflict
              ? `В ${prevTimeStr} есть конфликт — подобрано свободное окно ${chosenTimeStr}–${endHM} (${core.durationMinutes} мин).`
              : `Подобрано свободное окно ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr}–${endHM} — все участники свободны.`;
          } else {
            reasoning = `Слот ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех участников.`;
          }
        } else if (shouldAutoPick && !bestFreeSlot && core.wantsFreeSlotSearch) {
          // Automatic multi-day fallback if target day is completely packed
          const nextDayStr = shiftDateStr(chosenDateStr, 1);
          const fallbackWin = getMultiDayWindowInTz(
            nextDayStr,
            shiftDateStr(nextDayStr, 5),
            timezone,
          );
          if (fallbackWin) {
            const fbAvail = await getCalendarAvailability(auth, {
              from: fallbackWin.from.toISOString(),
              to: fallbackWin.to.toISOString(),
              userIds: core.participantIds,
              emails: core.externalAttendeeEmails,
              includeOrganizer: true,
              durationMinutes: core.durationMinutes,
              slotStepMinutes: 30,
              timezone,
              proposedStartAt: null,
              forceRefresh: false,
            });
            const fbSlots = scanCandidateSlotsInAvailability({
              attendees: fbAvail.attendees,
              fromMs: fallbackWin.from.getTime(),
              toMs: fallbackWin.to.getTime(),
              durationMinutes: core.durationMinutes,
              timezone,
              nowMs: safeNow.getTime(),
              preferredTimeFromMinutes: core.preferredTimeFromMinutes,
              preferredTimeToMinutes: core.preferredTimeToMinutes,
              excludeStartMs: currentSlotStartMs,
              maxSlots: 8,
              maxPerDay: 3,
            });
            const fbBest = fbSlots.find((s) => s.allFree) ?? null;
            if (fbBest) {
              const prevHuman = formatHumanDateRu(chosenDateStr);
              const slotDate = new Date(fbBest.startAt);
              chosenDateStr = formatZonedDate(slotDate, timezone);
              chosenTimeStr = formatZonedTime(slotDate, timezone);
              proposedStart = slotDate;
              slotAdjustedForConflict = true;
              searchedDateRange = {
                fromDateStr: nextDayStr,
                toDateStr: fallbackWin.effectiveToDateStr,
              };
              candidateSlots = fbSlots;
              availability = buildDayAvailabilityFromRange(
                fbAvail,
                chosenDateStr,
                proposedStart,
                core.durationMinutes,
                timezone,
              );
              const endHM = formatZonedTime(new Date(fbBest.endAt), timezone);
              reasoning = `На ${prevHuman} общих окон нет — найдено ближайшее свободное окно: ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr}–${endHM}.`;
            }
          }
        } else if (summary) {
          if (summary.conflictCount > 0) {
            const altHint = bestFreeSlot
              ? ` Ближайшее свободное окно: ${formatZonedTime(new Date(bestFreeSlot.startAt), timezone)}.`
              : "";
            reasoning = `В ${chosenTimeStr} заняты ${summary.conflictCount} из ${summary.totalCount} участников.${altHint}`;
          } else {
            reasoning =
              summary.totalCount <= 1
                ? `Слот ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен.`
                : `Слот ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех (${pluralParticipantsRu(summary.totalCount)}).`;
          }
        }
      }
    }
  } catch {
    availability = null;
  }

  // Build concise human-readable list of applied changes for refinements
  const changesSummary: string[] = [];
  if (currentDraft) {
    const prevIds = new Set(currentDraft.participantIds ?? []);
    const nextIds = new Set(core.participantIds);
    const addedNames = core.participantIds
      .filter((id) => !prevIds.has(id))
      .map((id) => employeeNameById.get(id) ?? id);
    const removedNames = Array.from(prevIds)
      .filter((id) => !nextIds.has(id))
      .map((id) => employeeNameById.get(id) ?? id);
    const prevEmails = new Set((currentDraft.externalAttendeeEmails ?? []).map((e) => e.toLowerCase()));
    const addedExt = core.externalAttendeeEmails.filter((e) => !prevEmails.has(e.toLowerCase()));
    const removedExt = Array.from(prevEmails).filter(
      (e) => !core.externalAttendeeEmails.some((ne) => ne.toLowerCase() === e),
    );

    if (addedNames.length > 0 || addedExt.length > 0) {
      changesSummary.push(`Добавлены: ${summarizeNameList([...addedNames, ...addedExt])}`);
    }
    if (removedNames.length > 0 || removedExt.length > 0) {
      changesSummary.push(`Убраны: ${summarizeNameList([...removedNames, ...removedExt])}`);
    }
    if (currentDraft.title && currentDraft.title !== core.title) {
      changesSummary.push(`Название: «${core.title}»`);
    }
    if (currentDraft.durationMinutes && currentDraft.durationMinutes !== core.durationMinutes) {
      changesSummary.push(`Длительность: ${core.durationMinutes} мин`);
    }
    if (
      (currentDraft.dateStr && currentDraft.dateStr !== chosenDateStr) ||
      (currentDraft.timeStr && currentDraft.timeStr !== chosenTimeStr)
    ) {
      changesSummary.push(`Время: ${formatHumanDateRu(chosenDateStr)}, ${chosenTimeStr}`);
    }
    if (JSON.stringify(currentDraft.recurrence ?? null) !== JSON.stringify(core.recurrence ?? null)) {
      changesSummary.push(core.recurrence ? "Обновлено повторение" : "Повторение отключено");
    }
  }

  return {
    draft: {
      title: core.title,
      description: core.description,
      dateStr: chosenDateStr,
      timeStr: chosenTimeStr,
      startAt: proposedStart.toISOString(),
      durationMinutes: core.durationMinutes,
      timezone,
      participantIds: core.participantIds,
      externalAttendeeEmails: core.externalAttendeeEmails,
      matchedTags: core.matchedTags,
      recurrence: core.recurrence,
      allowExternalGuests: core.allowExternalGuests,
    },
    unresolvedMentions: core.unresolvedMentions,
    slotAdjustedForConflict,
    timeExplicit: core.timeExplicit,
    reasoning,
    ...(changesSummary.length > 0 ? { changesSummary } : {}),
    searchedDateRange,
    candidateSlots,
    provider,
    model,
    latencyMs: Date.now() - startedAt,
    availability,
  };
}
