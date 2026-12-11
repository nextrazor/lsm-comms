import { and, eq, inArray } from "drizzle-orm";
import {
  getZonedParts,
  normalizeTimezone,
  zonedPartsToUtcDate,
  type AiMeetingDraftRequestInput,
  type AiMeetingDraftResponseDTO,
  type CalendarAvailabilityResponseDTO,
  type MeetingRecurrenceRule,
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

interface ParsedDraftCore {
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

const WB = "(?<![а-яёa-z0-9])";
const WE = "(?![а-яёa-z0-9])";
const rx = (pattern: string) => new RegExp(`${WB}(?:${pattern})${WE}`, "i");

const RU_WEEKDAYS: Array<{ regex: RegExp; isoDow: number; label: string }> = [
  { regex: rx("(?:в\\s+)?понедельник(?:а|у|ом)?"), isoDow: 1, label: "понедельник" },
  { regex: rx("(?:во?\\s+)?вторник(?:а|у|ом)?"), isoDow: 2, label: "вторник" },
  { regex: rx("(?:в\\s+)?сред(?:у|а|ы|ой)"), isoDow: 3, label: "среду" },
  { regex: rx("(?:в\\s+)?четверг(?:а|у|ом)?"), isoDow: 4, label: "четверг" },
  { regex: rx("(?:в\\s+)?пятниц(?:у|а|ы|ей)"), isoDow: 5, label: "пятницу" },
  { regex: rx("(?:в\\s+)?суббот(?:у|а|ы|ой)"), isoDow: 6, label: "субботу" },
  { regex: rx("(?:в\\s+)?воскресень(?:е|я|ю|ем)"), isoDow: 7, label: "воскресенье" },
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

function getIsoDow(year: number, month: number, day: number): number {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function formatZonedDate(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return formatDateStrFromYMD(p.year, p.month, p.day);
}

function formatZonedTime(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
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
  const to = parseDateTimeInTz(nextDateStr, "00:00", timeZone) ?? new Date(from.getTime() + 86_400_000);
  return { from, to };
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
    const tagRegex = new RegExp(`(?:^|[^a-zа-я0-9])${normTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-zа-я0-9])`, "i");
    if (tagRegex.test(promptLower)) {
      matchedTags.add(tag);
      for (const emp of employees) {
        if (emp.id !== currentUserId && emp.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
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

    // First name match when unambiguous or preceded by "с <Имя>"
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

function extractTitleAndAgenda(prompt: string): { title: string; description: string } {
  // Check explicit quoted title first: «...» or "..."
  const quoted = /[«"]([^»"]{3,90})[»"]/.exec(prompt);
  let explicitTitle = quoted?.[1]?.trim() ?? "";

  // Check explicit topic separator: "— ...", ": ...", "тема ...", "по ...", "обсудить ..."
  let cleaned = prompt
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, " ")
    .replace(
      /^(?:пожалуйста[,\s]+)?(?:плюшкин[,\s]+)?(?:запланируй(?:те)?|создай(?:те)?|назначь(?:те)?|поставь(?:те)?|сделай(?:те)?|организуй(?:те)?|подбери(?:те)?|найди(?:те)?)\s+(?:мне\s+)?(?:новую\s+)?(?:встречу|созвон|звонок|митинг|синк|слот|время)?\s*/i,
      "",
    )
    .trim();

  // Extract agenda after dash/colon or "обсудим/повестка"
  let description = "";
  const agendaMatch = /(?:повестк[ауеи]\s*[:—-]?\s*|обсуд(?:им|ить)\s+|чтобы\s+)(.+)$/i.exec(prompt);
  if (agendaMatch?.[1]) {
    description = agendaMatch[1].trim();
    if (description.length > 0) {
      description = description.charAt(0).toUpperCase() + description.slice(1);
    }
  }

  if (!explicitTitle) {
    const topicMatch =
      /(?:по\s+теме|на\s+тему|про|по)\s+([^,!?;]+?)(?=\s+(?:с\s+|на\s+\d|в\s+\d|завтра|сегодня|послезавтра|в\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))|[,!?;]|\.\s|$)/i.exec(
        prompt,
      );
    if (topicMatch?.[1] && topicMatch[1].trim().length >= 3) {
      explicitTitle = topicMatch[1].trim();
    }
  }

  if (!explicitTitle) {
    const dashMatch = /\s[—–-]\s+([^.!?\n]{3,90})/.exec(cleaned);
    if (dashMatch?.[1]) {
      explicitTitle = dashMatch[1].trim();
    }
  }

  if (!explicitTitle) {
    // Strip date/time/duration/recurrence tokens to leave meaningful subject
    const stripped = cleaned
      .replace(new RegExp(`${WB}(?:сегодня|завтра|послезавтра)${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}через\\s+\\d+\\s*(?:дн(?:я|ей)|день|час(?:а|ов)?|мин(?:ут[уы]?)?)${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}(?:в|во)\\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}на\\s+следующей\\s+неделе${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}(?:с\\s+)?\\d{1,2}[:.]\\d{2}\\s*(?:до|[-–—])\\s*\\d{1,2}[:.]\\d{2}${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}в\\s+\\d{1,2}(?:[:.]\\d{2})?(?:\\s*(?:утра|дня|вечера|ночи))?${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}на\\s+(?:\\d+(?:[.,]\\d+)?\\s*(?:час(?:а|ов)?|ч|мин(?:ут[уы]?)?|м)|полчаса|полтора\\s+часа|час)${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}(?:каждый\\s+день|ежедневно|по\\s+будням|каждую\\s+неделю|еженедельно|каждый\\s+месяц)${WE}`, "gi"), " ")
      .replace(new RegExp(`${WB}(?:утром|днём|днем|вечером|в\\s+полдень)${WE}`, "gi"), " ")
      .replace(/\s+/g, " ")
      .replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "")
      .trim();

    explicitTitle = stripped.slice(0, 80);
  }

  let title = explicitTitle
    .replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "")
    .trim();

  if (title.length < 3) {
    title = "Рабочая встреча";
  } else {
    title = title.charAt(0).toUpperCase() + title.slice(1);
    if (title.length > 120) title = `${title.slice(0, 117).trim()}...`;
  }

  if (!description && prompt.trim().length > title.length + 12) {
    description = prompt.trim();
  }

  return { title, description: description.slice(0, 2000) };
}

export function parseMeetingPromptHeuristic(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
  timezone: string,
  referenceNow: Date,
): ParsedDraftCore {
  const tz = normalizeTimezone(timezone);
  const nowParts = getZonedParts(referenceNow, tz);
  const todayStr = formatDateStrFromYMD(nowParts.year, nowParts.month, nowParts.day);
  const todayIsoDow = getIsoDow(nowParts.year, nowParts.month, nowParts.day);
  const lower = prompt.toLowerCase().replace(/ё/g, "е");

  // 1. Date parsing
  let dateStr = todayStr;
  let dateExplicit = false;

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
    const monthNum = Object.entries(RU_MONTHS).find(([prefix]) => monthWord.startsWith(prefix))?.[1];
    const year = ruMonthMatch[3] ? Number(ruMonthMatch[3]) : nowParts.year;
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
        const deltaToNextMon = ((1 - todayIsoDow + 7) % 7) || 7;
        dateStr = shiftDateStr(todayStr, deltaToNextMon);
        dateExplicit = true;
      }
    }
  }

  // 2. Time & range parsing
  let timeStr = "";
  let timeExplicit = false;
  let durationMinutes = 60;
  let durationExplicit = false;

  const rangeMatch = rx(
    "(?:с\\s+)?(\\d{1,2})[:.](\\d{2})\\s*(?:до|[-–—])\\s*(\\d{1,2})[:.](\\d{2})",
  ).exec(lower);
  const inHoursMatch = rx("через\\s+(?:(\\d{1,2})\\s*час(?:а|ов)?|час)").exec(lower);
  const inHalfHourMatch = rx("через\\s+полчаса").exec(lower);
  const explicitTimeHM = rx("(?:в|на|к)\\s+(\\d{1,2})[:.\\s](\\d{2})").exec(lower);
  const bareTimeHM = rx("([01]?\\d|2[0-3]):([0-5]\\d)").exec(lower);
  const explicitHourOnly = rx("в\\s+(\\d{1,2})(?:\\s*(утра|дня|вечера|ночи|час(?:а|ов)?))?").exec(
    lower,
  );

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
  } else if (rx("в\\s+полдень").test(lower)) {
    timeStr = "12:00";
    timeExplicit = true;
  } else if (rx("утром").test(lower)) {
    timeStr = "10:00";
  } else if (rx("днем|после\\s+обеда").test(lower)) {
    timeStr = "14:00";
  } else if (rx("вечером").test(lower)) {
    timeStr = "17:00";
  }

  if (!timeStr) {
    if (dateExplicit && dateStr !== todayStr) {
      timeStr = "10:00";
    } else {
      const nextSlot = defaultNextHalfHour(referenceNow, tz);
      dateStr = nextSlot.dateStr;
      timeStr = nextSlot.timeStr;
    }
  }

  // 3. Duration parsing
  if (!durationExplicit) {
    const minMatch = rx("(?:на\\s+)?(\\d{1,3})\\s*(?:минут[уы]?|мин|м)").exec(lower);
    const hourFloatMatch = rx("(?:на\\s+)?(\\d+(?:[.,]\\d+)?)\\s*(?:час(?:а|ов)?|ч)").exec(lower);
    if (rx("полтора\\s+часа").test(lower)) {
      durationMinutes = 90;
    } else if (rx("полчаса").test(lower)) {
      durationMinutes = 30;
    } else if (minMatch) {
      durationMinutes = clampDurationMinutes(Number(minMatch[1]));
    } else if (hourFloatMatch) {
      const val = Number(hourFloatMatch[1]!.replace(",", "."));
      durationMinutes = clampDurationMinutes(val * 60);
    } else if (rx("на\\s+час").test(lower)) {
      durationMinutes = 60;
    }
  }

  // 4. Recurrence parsing
  let recurrence: MeetingRecurrenceRule | null = null;
  if (rx("по\\s+будням|каждый\\s+рабочий\\s+день").test(lower)) {
    recurrence = { frequency: "weekdays", interval: 1, byWeekday: [1, 2, 3, 4, 5], endType: "never" };
  } else if (rx("каждый\\s+день|ежедневно").test(lower)) {
    recurrence = { frequency: "daily", interval: 1, endType: "never" };
  } else if (rx("раз\\s+в\\s+(?:две|2)\\s+недели|каждые\\s+(?:две|2)\\s+недели").test(lower)) {
    const dtParts = dateStr.split("-").map(Number);
    const dow = getIsoDow(dtParts[0]!, dtParts[1]!, dtParts[2]!);
    recurrence = { frequency: "weekly", interval: 2, byWeekday: [dow], endType: "never" };
  } else if (
    rx(
      "каждую\\s+неделю|еженедельно|каждый\\s+(?:понедельник|вторник|четверг)|каждую\\s+(?:среду|пятницу|субботу)|каждое\\s+воскресенье",
    ).test(lower)
  ) {
    const dtParts = dateStr.split("-").map(Number);
    const dow = getIsoDow(dtParts[0]!, dtParts[1]!, dtParts[2]!);
    recurrence = { frequency: "weekly", interval: 1, byWeekday: [dow], endType: "never" };
  } else if (rx("каждый\\s+месяц|ежемесячно").test(lower)) {
    recurrence = { frequency: "monthly", interval: 1, endType: "never" };
  }

  // 5. Participants & tags
  const matched = matchEmployeesFromPrompt(prompt, employees, currentUserId);
  const allowExternalGuests =
    matched.externalAttendeeEmails.length > 0 ||
    rx("внешн(?:ий|ие|их)|гост(?:ь|и|ей)|клиент(?:а|ом|ами)?").test(lower);

  const wantsFreeSlotSearch =
    !timeExplicit ||
    rx(
      "свободн(?:ое|ый|ые)\\s+(?:окн|слот|врем)[а-я]*|когда\\s+все\\s+свободн[а-я]*|подбер(?:и|ите)\\s+(?:врем|слот)[а-я]*|без\\s+конфликт[а-я]*",
    ).test(lower);

  // 6. Title & description
  const { title, description } = extractTitleAndAgenda(prompt);

  return {
    title,
    description,
    dateStr,
    timeStr,
    durationMinutes,
    participantIds: matched.participantIds,
    externalAttendeeEmails: matched.externalAttendeeEmails,
    matchedTags: matched.matchedTags,
    unresolvedMentions: [],
    recurrence,
    allowExternalGuests,
    timeExplicit,
    wantsFreeSlotSearch,
    reasoning: "Черновик сформирован по тексту запроса.",
  };
}

interface LlmRawDraftJson {
  title?: unknown;
  description?: unknown;
  dateStr?: unknown;
  timeStr?: unknown;
  durationMinutes?: unknown;
  participantIds?: unknown;
  externalAttendeeEmails?: unknown;
  matchedTags?: unknown;
  unresolvedMentions?: unknown;
  recurrence?: unknown;
  allowExternalGuests?: unknown;
  timeExplicit?: unknown;
  wantsFreeSlotSearch?: unknown;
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
  const dayNames = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

  const upcomingCalendar = Array.from({ length: 14 }, (_, idx) => {
    const dStr = shiftDateStr(todayStr, idx);
    const parts = dStr.split("-").map(Number);
    const dow = getIsoDow(parts[0]!, parts[1]!, parts[2]!);
    return `${dayNames[dow]} ${dStr}`;
  }).join(", ");

  const directoryLines = params.employees
    .filter((e) => e.id !== params.currentUserId)
    .slice(0, 120)
    .map(
      (e) =>
        `${e.id} | ${e.displayName}${e.email ? ` | ${e.email}` : ""}${e.tags.length ? ` | tags: ${e.tags.join(",")}` : ""}`,
    )
    .join("\n");

  const systemPrompt = [
    "Ты — ассистент планирования встреч в корпоративной системе LSM.Comms.",
    "Твоя задача: по текстовому или надиктованному запросу пользователя вернуть СТРОГО один JSON-объект черновика встречи (без markdown-обёртки и пояснений вне JSON).",
    `Текущее время пользователя (${tz}): ${todayStr} ${nowHM}.`,
    `Ближайшие 14 дней: ${upcomingCalendar}.`,
    "Каталог сотрудников компании (формат: id | Имя | email | tags):",
    directoryLines || "(каталог пуст)",
    "",
    "Правила:",
    "1. Сопоставляй имена/фамилии (включая русские падежи) и названия отделов/тегов с реальными id из каталога выше. Выдуманные id запрещены.",
    "2. Если назван человек, которого нет в каталоге и нет email, добавь его имя в unresolvedMentions.",
    "3. Внешние email (не из каталога) добавляй в externalAttendeeEmails.",
    "4. Если время не названо явно, поставь timeExplicit: false и wantsFreeSlotSearch: true.",
    "5. Формат JSON:",
    '{ "title": string (3..120), "description": string (краткая повестка), "dateStr": "YYYY-MM-DD", "timeStr": "HH:MM", "durationMinutes": number (15..480), "participantIds": string[], "externalAttendeeEmails": string[], "matchedTags": string[], "unresolvedMentions": string[], "recurrence": null | {"frequency":"daily"|"weekdays"|"weekly"|"monthly","interval":number,"byWeekday"?:number[],"endType":"never"}, "allowExternalGuests": boolean, "timeExplicit": boolean, "wantsFreeSlotSearch": boolean, "reasoning": string (1 короткое предложение на русском) }',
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
          max_tokens: 700,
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
              maxOutputTokens: 700,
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
            max_tokens: 700,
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
              generationConfig: { temperature: 0.1, maxOutputTokens: 700 },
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
            max_tokens: 700,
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
    ? r.byWeekday
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    : undefined;
  return {
    frequency: freq,
    interval,
    ...(byWeekday && byWeekday.length > 0 ? { byWeekday } : {}),
    endType: "never",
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
  const validEmployeeIds = new Set(employees.filter((e) => e.id !== auth.sub).map((e) => e.id));

  // Always run heuristic as baseline & safety net
  const heuristic = parseMeetingPromptHeuristic(
    input.prompt,
    employees,
    auth.sub,
    timezone,
    safeNow,
  );

  let core: ParsedDraftCore = heuristic;
  let provider = "local_heuristic";
  let model = "builtin-russian-scheduler-v1";

  const llmResult = await callConfiguredLlmForDraft({
    prompt: input.prompt,
    employees,
    currentUserId: auth.sub,
    timezone,
    referenceNow: safeNow,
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
    const llmParticipants = Array.isArray(raw.participantIds)
      ? raw.participantIds.filter((id): id is string => typeof id === "string" && validEmployeeIds.has(id))
      : [];
    const mergedParticipantIds = Array.from(
      new Set([...llmParticipants, ...heuristic.participantIds]),
    );
    const llmEmails = Array.isArray(raw.externalAttendeeEmails)
      ? raw.externalAttendeeEmails
          .filter((e): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()))
          .map((e) => e.trim().toLowerCase())
      : [];
    const mergedEmails = Array.from(new Set([...llmEmails, ...heuristic.externalAttendeeEmails]));
    const unresolvedMentions = Array.isArray(raw.unresolvedMentions)
      ? raw.unresolvedMentions
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, 8)
      : [];
    const matchedTags = Array.isArray(raw.matchedTags)
      ? raw.matchedTags.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : heuristic.matchedTags;

    core = {
      title:
        typeof raw.title === "string" && raw.title.trim().length >= 2
          ? raw.title.trim().slice(0, 120)
          : heuristic.title,
      description:
        typeof raw.description === "string"
          ? raw.description.trim().slice(0, 2000)
          : heuristic.description,
      dateStr: validDate,
      timeStr: validTime,
      durationMinutes:
        typeof raw.durationMinutes === "number"
          ? clampDurationMinutes(raw.durationMinutes)
          : heuristic.durationMinutes,
      participantIds: mergedParticipantIds,
      externalAttendeeEmails: mergedEmails,
      matchedTags: Array.from(new Set([...matchedTags, ...heuristic.matchedTags])),
      unresolvedMentions,
      recurrence: sanitizeRecurrenceCandidate(raw.recurrence) ?? heuristic.recurrence,
      allowExternalGuests:
        typeof raw.allowExternalGuests === "boolean"
          ? raw.allowExternalGuests || mergedEmails.length > 0
          : heuristic.allowExternalGuests || mergedEmails.length > 0,
      timeExplicit:
        typeof raw.timeExplicit === "boolean" ? raw.timeExplicit : heuristic.timeExplicit,
      wantsFreeSlotSearch:
        typeof raw.wantsFreeSlotSearch === "boolean"
          ? raw.wantsFreeSlotSearch
          : heuristic.wantsFreeSlotSearch,
      reasoning:
        typeof raw.reasoning === "string" && raw.reasoning.trim().length > 0
          ? raw.reasoning.trim().slice(0, 280)
          : heuristic.reasoning,
    };
    provider = llmResult.provider;
    model = llmResult.model;
  }

  // Check real availability & optionally adjust to best conflict-free slot
  let chosenDateStr = core.dateStr;
  let chosenTimeStr = core.timeStr;
  let proposedStart =
    parseDateTimeInTz(chosenDateStr, chosenTimeStr, timezone) ??
    new Date(safeNow.getTime() + 30 * 60_000);
  let availability: CalendarAvailabilityResponseDTO | null = null;
  let slotAdjustedForConflict = false;
  let reasoning = core.reasoning;

  const dayWindow = getDayWindowInTz(chosenDateStr, timezone);
  if (dayWindow) {
    try {
      availability = await getCalendarAvailability(auth, {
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

      const summary = availability.proposedSummary;
      const bestFreeSlot =
        availability.suggestedSlots.find((s) => {
          const ms = Date.parse(s.startAt);
          return s.allFree && s.withinWorkingHours && ms >= safeNow.getTime() - 60_000;
        }) ??
        availability.suggestedSlots.find((s) => s.allFree && s.withinWorkingHours) ??
        availability.suggestedSlots.find((s) => s.allFree);

      const hasConflict = Boolean(summary && (summary.conflictCount > 0 || summary.tentativeCount > 0));
      const shouldAutoPick =
        input.preferFreeSlot &&
        bestFreeSlot &&
        (!core.timeExplicit || (core.wantsFreeSlotSearch && hasConflict));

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
          // Refresh proposedSummary for the newly picked slot
          availability = await getCalendarAvailability(auth, {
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
          reasoning = hasConflict
            ? `В ${prevTimeStr} есть конфликт — подобрано ближайшее свободное окно ${chosenTimeStr} (${core.durationMinutes} мин).`
            : `Подобрано свободное окно ${chosenTimeStr} (${core.durationMinutes} мин): все участники свободны.`;
        } else {
          reasoning = `Слот ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех участников.`;
        }
      } else if (summary) {
        if (summary.conflictCount > 0) {
          const altHint = bestFreeSlot
            ? ` Ближайшее свободное окно: ${formatZonedTime(new Date(bestFreeSlot.startAt), timezone)}.`
            : "";
          reasoning = `В ${chosenTimeStr} заняты ${summary.conflictCount} из ${summary.totalCount} участников.${altHint}`;
        } else {
          reasoning = `Слот ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех ${summary.totalCount} участников.`;
        }
      }
    } catch {
      // Availability check failure should not break draft generation
      availability = null;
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
    provider,
    model,
    latencyMs: Date.now() - startedAt,
    availability,
  };
}
