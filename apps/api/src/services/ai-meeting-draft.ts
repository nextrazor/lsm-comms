import {
  type AiMeetingDraftHistoryItem,
  type AiMeetingDraftRequestInput,
  type AiMeetingDraftResponseDTO,
  type AiMeetingDraftStateInput,
  type AttendeeAvailabilityDTO,
  type CalendarAvailabilityResponseDTO,
  getZonedParts,
  type MeetingRecurrenceRule,
  normalizeTimezone,
  type SuggestedTimeSlotDTO,
  zonedPartsToUtcDate,
} from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { getRuntimeAiConfig } from "./ai-config.js";
import { recordAiUsage } from "./ai-usage.js";
import type { UserTokenPayload } from "./auth.js";
import { getCalendarAvailability } from "./availability.js";
import { evaluateAttendeeStatusForRange, isWithinWorkingHours } from "./calendar-expansion.js";
import { invokeLlmCompletion } from "./llm-client.js";

export interface DirectoryEmployeeCandidate {
  id: string;
  displayName: string;
  email: string | null;
  tags: string[];
}
interface SearchRangeSpec {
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
const RU_MONTH_PAT =
  "январ[яь]|феврал[яь]|март[а]?|апрел[яь]|ма[яй]|июн[яь]|июл[яь]|август[а]?|сентябр[яь]|октябр[яь]|ноябр[яь]|декабр[яь]";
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
const rx = (p: string) => new RegExp(`${WB}(?:${p})${WE}`, "i");

const RU_WEEKDAYS = [
  { wordPat: "понедельник(?:а|у|ом)?", isoDow: 1, label: "понедельник", prefix: "(?:в\\s+)?" },
  { wordPat: "вторник(?:а|у|ом)?", isoDow: 2, label: "вторник", prefix: "(?:во?\\s+)?" },
  { wordPat: "сред(?:у|а|ы|ой)", isoDow: 3, label: "среду", prefix: "(?:в\\s+)?" },
  { wordPat: "четверг(?:а|у|ом)?", isoDow: 4, label: "четверг", prefix: "(?:в\\s+)?" },
  { wordPat: "пятниц(?:у|а|ы|ей)", isoDow: 5, label: "пятницу", prefix: "(?:в\\s+)?" },
  { wordPat: "суббот(?:у|а|ы|ой)", isoDow: 6, label: "субботу", prefix: "(?:в\\s+)?" },
  { wordPat: "воскресень(?:е|я|ю|ем)", isoDow: 7, label: "воскресенье", prefix: "(?:в\\s+)?" },
].map((w) => ({ ...w, regex: rx(`${w.prefix}${w.wordPat}`) }));

const TIME_WINDOWS: Array<[RegExp, number, number]> = [
  [rx("утром|в\\s+первой\\s+половине\\s+дня"), 540, 750],
  [rx("после\\s+обеда|во\\s+второй\\s+половине\\s+дня"), 780, 1080],
  [rx("днем"), 720, 960],
  [rx("вечером"), 960, 1200],
];
const TITLE_STRIP = [
  "(?:сегодня|завтра|послезавтра)",
  "через\\s+\\d+\\s*(?:дн(?:я|ей)|день|час(?:а|ов)?|мин(?:ут[уы]?)?)",
  "(?:в|во|после|со?)\\s+(?:понедельник|вторник|среду|среды|четверг|четверга|пятницу|пятницы|субботу|субботы|воскресенье|воскресенья)",
  "на\\s+(?:следующей|этой)\\s+неделе",
  "(?:с\\s+)?\\d{1,2}[:.]\\d{2}\\s*(?:до|[-–—])\\s*\\d{1,2}[:.]\\d{2}",
  "(?:в|после|до)\\s+\\d{1,2}(?:[:.]\\d{2})?(?:\\s*(?:утра|дня|вечера|ночи))?",
  "на\\s+(?:\\d+(?:[.,]\\d+)?\\s*(?:час(?:а|ов)?|ч|мин(?:ут[уы]?)?|м)|полчаса|полтора\\s+часа|час)",
  "(?:каждый\\s+день|ежедневно|по\\s+будням|каждую\\s+неделю|еженедельно|каждый\\s+месяц)",
  "(?:утром|днём|днем|вечером|в\\s+полдень)",
].map((p) => new RegExp(`${WB}${p}${WE}`, "gi"));

const pad2 = (n: number) => String(Math.floor(n)).padStart(2, "0");
const fmtYMD = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
const clampDur = (mins: number) =>
  !Number.isFinite(mins) || mins <= 0 ? 60 : Math.max(15, Math.min(480, Math.round(mins / 5) * 5));
const shiftDateStr = (dateStr: string, delta: number) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + delta));
  return fmtYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
};
const diffDays = (aStr: string, bStr: string) => {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(aStr);
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bStr);
  return a && b
    ? Math.round(
        (Date.UTC(+b[1]!, +b[2]! - 1, +b[3]!) - Date.UTC(+a[1]!, +a[2]! - 1, +a[3]!)) / 86_400_000,
      )
    : 0;
};
const getIsoDow = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
const fmtHumanRu = (dateStr: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  return m
    ? `${RU_DOW_SHORT[getIsoDow(+m[1]!, +m[2]!, +m[3]!)]}, ${+m[3]!} ${RU_MONTH_SHORT[+m[2]!] ?? ""}`.trim()
    : dateStr;
};
const fmtZDate = (d: Date, tz: string) => {
  const p = getZonedParts(d, tz);
  return fmtYMD(p.year, p.month, p.day);
};
const fmtZTime = (d: Date, tz: string) => {
  const p = getZonedParts(d, tz);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
};
const parseHM = (hm: string | null | undefined) => {
  const m = hm ? /^(\d{1,2}):(\d{2})$/.exec(hm.trim()) : null;
  if (!m) return null;
  const h = +m[1]!;
  const min = +m[2]!;
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null;
};
const parseDT = (dateStr: string, timeStr: string, tz: string) => {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!dm || !tm) return null;
  const d = zonedPartsToUtcDate(
    { year: +dm[1]!, month: +dm[2]!, day: +dm[3]!, hour: +tm[1]!, minute: +tm[2]!, second: 0 },
    tz,
  );
  return Number.isFinite(d.getTime()) ? d : null;
};
const dayWin = (dateStr: string, tz: string) => {
  const from = parseDT(dateStr, "00:00", tz);
  return from
    ? {
        from,
        to: parseDT(shiftDateStr(dateStr, 1), "00:00", tz) ?? new Date(from.getTime() + 86_400_000),
      }
    : null;
};
const multiDayWin = (fromStr: string, toStr: string, tz: string) => {
  const days = Math.max(0, Math.min(6, diffDays(fromStr, toStr)));
  const effTo = shiftDateStr(fromStr, days);
  const from = parseDT(fromStr, "00:00", tz);
  return from
    ? {
        from,
        to:
          parseDT(shiftDateStr(effTo, 1), "00:00", tz) ??
          new Date(from.getTime() + (days + 1) * 86_400_000),
        effectiveToDateStr: effTo,
      }
    : null;
};
const normTok = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]/gi, "");
function stemRuWord(word: string): string {
  const w = normTok(word);
  if (w.length <= 3) return w;
  const s = w.replace(/([ое]в|ин)(ым|ой|ей|ому|ему|ом|ем|а|у|е|ы)$/i, "$1");
  if (s !== w && s.length >= 4) return s;
  const stripped = w.replace(
    /(ием|ией|ому|ему|ой|ей|ем|ом|ам|ям|ах|ях|ую|юю|ий|ый|ая|яя|у|ю|а|я|е|и|ы)$/i,
    "",
  );
  return stripped.length >= 3 ? stripped : w.slice(0, Math.max(3, w.length - 1));
}

export function matchEmployeesFromPrompt(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
) {
  const pLower = prompt.toLowerCase().replace(/ё/g, "е");
  const pStems = new Set(
    pLower
      .split(/[^a-zа-я0-9@._-]+/i)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)
      .map(stemRuWord),
  );
  const participantIds = new Set<string>();
  const externalEmails = new Set<string>();
  const matchedTags = new Set<string>();
  const matchedFragments: string[] = [];
  const empByEmail = new Map(
    employees.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]),
  );
  for (const em of new Set(
    (prompt.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi) ?? []).map((m) =>
      m.trim().toLowerCase(),
    ),
  )) {
    const f = empByEmail.get(em);
    if (f) {
      if (f.id !== currentUserId) participantIds.add(f.id);
    } else externalEmails.add(em);
  }
  const allTags = new Set<string>();
  employees.forEach((e) => {
    e.tags.forEach((t) => {
      if (t.trim().length >= 2) allTags.add(t.trim());
    });
  });
  for (const tag of allTags) {
    const nt = normTok(tag);
    if (
      nt.length >= 2 &&
      new RegExp(
        `(?:^|[^a-zа-я0-9])${nt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-zа-я0-9])`,
        "i",
      ).test(pLower)
    ) {
      matchedTags.add(tag);
      employees.forEach((e) => {
        if (e.id !== currentUserId && e.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
          participantIds.add(e.id);
      });
    }
  }
  const firstCounts = new Map<string, number>();
  employees.forEach((e) => {
    const p0 =
      e.id !== currentUserId ? e.displayName.trim().split(/\s+/).filter(Boolean)[0] : undefined;
    if (p0) {
      const s = stemRuWord(p0);
      firstCounts.set(s, (firstCounts.get(s) ?? 0) + 1);
    }
  });
  for (const emp of employees) {
    if (emp.id === currentUserId) continue;
    const parts = emp.displayName
      .trim()
      .split(/\s+/)
      .map((p) => p.replace(/[^a-zа-я0-9]/gi, ""))
      .filter((p) => p.length >= 3);
    if (parts.length === 0) continue;
    const stems = parts.map(stemRuWord);
    if (parts.length >= 2 && stems.filter((s) => s.length >= 3 && pStems.has(s)).length >= 2) {
      participantIds.add(emp.id);
      matchedFragments.push(emp.displayName);
    } else if (
      parts.length >= 2 &&
      stems[parts.length - 1]!.length >= 4 &&
      pStems.has(stems[parts.length - 1]!)
    ) {
      participantIds.add(emp.id);
      matchedFragments.push(parts[parts.length - 1]!);
    } else if (
      stems[0]!.length >= 3 &&
      pStems.has(stems[0]!) &&
      (firstCounts.get(stems[0]!) ?? 0) === 1
    ) {
      participantIds.add(emp.id);
      matchedFragments.push(parts[0]!);
    }
  }
  return {
    participantIds: Array.from(participantIds),
    externalAttendeeEmails: Array.from(externalEmails),
    matchedTags: Array.from(matchedTags),
    matchedFragments,
  };
}

function parseDeltas(
  prompt: string,
  employees: DirectoryEmployeeCandidate[],
  currentUserId: string,
) {
  const rmIds = new Set<string>();
  const rmEm = new Set<string>();
  const addIds = new Set<string>();
  const addEm = new Set<string>();
  const tags = new Set<string>();
  const add = (r: ReturnType<typeof matchEmployeesFromPrompt>) => {
    r.participantIds.forEach((i) => {
      addIds.add(i);
    });
    r.externalAttendeeEmails.forEach((e) => {
      addEm.add(e);
    });
    r.matchedTags.forEach((t) => {
      tags.add(t);
    });
  };
  const rm = (r: ReturnType<typeof matchEmployeesFromPrompt>) => {
    r.participantIds.forEach((i) => {
      rmIds.add(i);
    });
    r.externalAttendeeEmails.forEach((e) => {
      rmEm.add(e);
    });
  };
  let rem = prompt.replace(
    new RegExp(
      `${WB}замен(?:и|ите|ить)\\s+([^,.;!\\n]+?)\\s+на\\s+([^,.;!\\n]+?)(?=${WE}(?:\\s+(?:и\\s+(?:найд|подбер|перенес|сдела|добав|убер|удал)|в\\s+|на\\s+|после\\s+)|[,.;!\\n]|$))`,
      "gi",
    ),
    (_f, a: string, b: string) => {
      rm(matchEmployeesFromPrompt(a, employees, currentUserId));
      add(matchEmployeesFromPrompt(b, employees, currentUserId));
      return " ";
    },
  );
  rem = rem.replace(
    new RegExp(
      `${WB}(?:убер(?:и|ите|и-ка)|удал(?:и|ите)|исключ(?:и|ите)|без)\\s+([^,.;!\\n]+?)(?=(?:\\s+(?:и\\s+(?:добав|приглас|позов|найд|подбер|перенес|сдела|измен)|а\\s+добав|после\\s+|на\\s+следующ|в\\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))|[,.;!\\n]|$))`,
      "gi",
    ),
    (full, tgt: string) => {
      if (/^\s*(?:повтор|конфликт|гост)/i.test(tgt)) return full;
      rm(matchEmployeesFromPrompt(tgt, employees, currentUserId));
      return " ";
    },
  );
  const matched = matchEmployeesFromPrompt(rem, employees, currentUserId);
  matched.participantIds
    .filter((i) => !rmIds.has(i))
    .forEach((i) => {
      addIds.add(i);
    });
  matched.externalAttendeeEmails
    .filter((e) => !rmEm.has(e))
    .forEach((e) => {
      addEm.add(e);
    });
  matched.matchedTags.forEach((t) => {
    tags.add(t);
  });
  return {
    addedParticipantIds: Array.from(addIds),
    addedExternalEmails: Array.from(addEm),
    removedParticipantIds: Array.from(rmIds),
    removedExternalEmails: Array.from(rmEm),
    matchedTags: Array.from(tags),
  };
}

function parseExplicitDate(lower: string, nowYear: number, safe = false): string | null {
  const iso = rx("(20\\d{2})-(\\d{2})-(\\d{2})").exec(lower);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dot = rx("(\\d{1,2})\\.(\\d{1,2})(?:\\.(20\\d{2}))?").exec(lower);
  if (dot && +dot[2]! >= 1 && +dot[2]! <= 12 && +dot[1]! >= 1 && +dot[1]! <= 31)
    return fmtYMD(dot[3] ? +dot[3] : nowYear, +dot[2]!, +dot[1]!);
  const ru = rx(`(\\d{1,2})\\s+(${RU_MONTH_PAT})(?:\\s+(20\\d{2}))?`).exec(lower);
  const monthNum = ru
    ? Object.entries(RU_MONTHS).find(([p]) => ru[2]!.startsWith(p))?.[1]
    : undefined;
  if (ru && monthNum && +ru[1]! >= 1 && +ru[1]! <= 31) {
    const year = ru[3]
      ? +ru[3]
      : safe && (!Number.isFinite(nowYear) || nowYear < 2020)
        ? new Date().getUTCFullYear()
        : nowYear;
    return fmtYMD(year, monthNum, +ru[1]!);
  }
  return null;
}

function parseRangeAndTimes(lower: string, todayStr: string, todayDow: number, nowYear: number) {
  let searchRange: SearchRangeSpec | null = null;
  for (const wd of RU_WEEKDAYS)
    if (rx(`после\\s+${wd.wordPat}`).test(lower)) {
      const f = shiftDateStr(todayStr, ((wd.isoDow - todayDow + 7) % 7) + 1);
      searchRange = { fromDateStr: f, toDateStr: shiftDateStr(f, 6), label: `после ${wd.label}` };
      break;
    }
  if (!searchRange) {
    const afterEx = parseExplicitDate(lower.replace(/^.*?\bпосле\s+/i, ""), nowYear);
    if (
      rx(
        `после\\s+(?:20\\d{2}-\\d{2}-\\d{2}|\\d{1,2}\\.\\d{1,2}|\\d{1,2}\\s+${RU_MONTH_PAT})`,
      ).test(lower) &&
      afterEx
    ) {
      const f = shiftDateStr(afterEx, 1);
      searchRange = { fromDateStr: f, toDateStr: shiftDateStr(f, 6) };
    } else if (rx("после\\s+завтра").test(lower)) {
      const f = shiftDateStr(todayStr, 2);
      searchRange = { fromDateStr: f, toDateStr: shiftDateStr(f, 5) };
    }
  }
  if (!searchRange) {
    outer: for (const w1 of RU_WEEKDAYS)
      for (const w2 of RU_WEEKDAYS) {
        if (
          w1.isoDow !== w2.isoDow &&
          rx(
            `(?:(?:в|во|со?)\\s+)?${w1.wordPat}\\s*(?:или|по|[-–—])\\s*(?:(?:в|во)\\s+)?${w2.wordPat}`,
          ).test(lower)
        ) {
          const f = shiftDateStr(todayStr, (w1.isoDow - todayDow + 7) % 7 || 7);
          searchRange = {
            fromDateStr: f,
            toDateStr: shiftDateStr(f, Math.min(6, Math.max(1, (w2.isoDow - w1.isoDow + 7) % 7))),
          };
          break outer;
        }
      }
  }
  if (!searchRange)
    for (const wd of RU_WEEKDAYS)
      if (rx(`(?:начиная\\s+со?|со)\\s+${wd.wordPat}`).test(lower)) {
        const f = shiftDateStr(todayStr, (wd.isoDow - todayDow + 7) % 7);
        searchRange = { fromDateStr: f, toDateStr: shiftDateStr(f, 6) };
        break;
      }
  if (!searchRange) {
    const nn = rx("(?:в|на)\\s+ближайш(?:ие|их)\\s+(\\d{1,2})\\s*(?:дн(?:я|ей)|день)").exec(lower);
    if (nn)
      searchRange = {
        fromDateStr: todayStr,
        toDateStr: shiftDateStr(todayStr, Math.max(2, Math.min(7, +nn[1]! || 5)) - 1),
      };
    else if (rx("(?:в|на)\\s+ближайш(?:ие|их)\\s+дн(?:и|ей)").test(lower))
      searchRange = { fromDateStr: todayStr, toDateStr: shiftDateStr(todayStr, 5) };
  }
  if (
    !searchRange &&
    rx("на\\s+следующей\\s+неделе").test(lower) &&
    !RU_WEEKDAYS.some((w) => w.regex.test(lower))
  ) {
    const f = shiftDateStr(todayStr, (1 - todayDow + 7) % 7 || 7);
    searchRange = { fromDateStr: f, toDateStr: shiftDateStr(f, 6), label: "на следующей неделе" };
  }
  if (!searchRange && rx("на\\s+этой\\s+неделе").test(lower))
    searchRange = {
      fromDateStr: todayStr,
      toDateStr: shiftDateStr(todayStr, Math.min(6, Math.max(1, 7 - todayDow))),
      label: "на этой неделе",
    };

  const parseBound = (m: RegExpExecArray | null) => {
    if (!m) return null;
    let h = +m[1]!;
    const min = m[2] ? +m[2] : 0;
    if (h >= 1 && h <= 7 && !m[2]) h += 12;
    return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null;
  };
  let preferredTimeFromMinutes = parseBound(
    rx("(?:после|не\\s+раньше)\\s+(\\d{1,2})(?:[:.](\\d{2}))?").exec(lower),
  );
  let preferredTimeToMinutes = parseBound(
    rx("(?:до|не\\s+позже)\\s+(\\d{1,2})(?:[:.](\\d{2}))?").exec(lower),
  );
  if (preferredTimeFromMinutes === null && preferredTimeToMinutes === null) {
    const hit = TIME_WINDOWS.find(([r]) => r.test(lower));
    if (hit) [preferredTimeFromMinutes, preferredTimeToMinutes] = [hit[1], hit[2]];
  }
  return { searchRange, preferredTimeFromMinutes, preferredTimeToMinutes };
}

const pluralRu = (n: number) => {
  const a = Math.abs(n) % 100;
  const l = a % 10;
  return `${n} ${a >= 11 && a <= 19 ? "участников" : l === 1 ? "участник" : l >= 2 && l <= 4 ? "участника" : "участников"}`;
};
const sumNames = (names: string[]) =>
  names.length <= 3
    ? names.join(", ")
    : `${names.slice(0, 3).join(", ")} и ещё ${names.length - 3}`;

function extractTitleAndAgenda(prompt: string) {
  let explicitTitle = /[«"]([^»"]{3,90})[»"]/.exec(prompt)?.[1]?.trim() ?? "";
  let hasExplicitTitle = Boolean(explicitTitle);
  if (!explicitTitle) {
    const r =
      /(?:переименуй(?:те)?\s+(?:в\s+)?|назов(?:и|ите)\s+|название\s*[:—-]\s*|тема\s*[:—-]\s*)([^,!?;.\n]{3,90})/i.exec(
        prompt,
      );
    if (r?.[1]) {
      explicitTitle = r[1].trim();
      hasExplicitTitle = true;
    }
  }
  const cleaned = prompt
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, " ")
    .replace(
      /^(?:пожалуйста[,\s]+)?(?:плюшкин[,\s]+)?(?:запланируй(?:те)?|создай(?:те)?|назначь(?:те)?|поставь(?:те)?|сделай(?:те)?|организуй(?:те)?|подбери(?:те)?|найди(?:те)?)\s+(?:мне\s+)?(?:новую\s+)?(?:встречу|созвон|звонок|митинг|синк|слот|время)?\s*/i,
      "",
    )
    .trim();
  const ag =
    /(?:повестк[ауеи]\s*[:—-]?\s*|описани[еяю]\s*[:—-]?\s*|обсуд(?:им|ить)\s+|чтобы\s+)(.+)$/i.exec(
      prompt,
    );
  let description = ag?.[1]?.trim()
    ? ag[1].trim().charAt(0).toUpperCase() + ag[1].trim().slice(1)
    : "";
  const hasExplicitDescription = Boolean(description);
  if (!explicitTitle) {
    const d = /\s[—–-]\s+([^!?\n]{3,90}?)(?=\.\s|[!?\n]|$)/.exec(cleaned);
    if (d?.[1]) {
      explicitTitle = d[1].trim();
      hasExplicitTitle = true;
    }
  }
  if (!explicitTitle) {
    const t =
      /(?:по\s+теме|на\s+тему|про|по)\s+([^,!?;]+?)(?=\s+(?:с\s+|на\s+\d|в\s+\d|завтра|сегодня|послезавтра|в\s+(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))|[,!?;]|\.\s|$)/i.exec(
        prompt,
      );
    if (
      t?.[1] &&
      t[1].trim().length >= 3 &&
      !/^(?:будням|понедельникам|вторникам|средам|четвергам|пятницам)/i.test(t[1].trim())
    ) {
      explicitTitle = t[1].trim();
      hasExplicitTitle = true;
    }
  }
  if (!explicitTitle) {
    let s = cleaned;
    TITLE_STRIP.forEach((p) => {
      s = s.replace(p, " ");
    });
    explicitTitle = s
      .replace(/\s+/g, " ")
      .replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "")
      .trim()
      .slice(0, 80);
  }
  let title = explicitTitle.replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g, "").trim();
  title =
    title.length < 3 ? "Рабочая встреча" : `${title.charAt(0).toUpperCase()}${title.slice(1)}`;
  if (title.length > 120) title = `${title.slice(0, 117).trim()}...`;
  if (!description && prompt.trim().length > title.length + 12) description = prompt.trim();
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
  const np = getZonedParts(referenceNow, tz);
  const todayStr = fmtYMD(np.year, np.month, np.day);
  const todayDow = getIsoDow(np.year, np.month, np.day);
  const lower = prompt.toLowerCase().replace(/ё/g, "е");
  const isRef = Boolean(currentDraft);
  const { searchRange, preferredTimeFromMinutes, preferredTimeToMinutes } = parseRangeAndTimes(
    lower,
    todayStr,
    todayDow,
    np.year,
  );
  const excludeCurrentSlot =
    isRef &&
    rx(
      "друг(?:ой|ое|ую|ие)\\s+(?:слот|врем|вариант|окн)[а-я]*|следующ(?:ий|ее)\\s+(?:слот|окн)[а-я]*|не\\s+подходит|предлож(?:и|ите)\\s+еще",
    ).test(lower);

  let dateStr = currentDraft?.dateStr ?? todayStr;
  let dateExplicit = false;
  if (searchRange) {
    dateStr = searchRange.fromDateStr;
    dateExplicit = true;
  } else {
    const ex = parseExplicitDate(lower, np.year, true);
    const inDays = rx("через\\s+(\\d{1,2})\\s*(?:дн(?:я|ей)|день)").exec(lower);
    if (ex) {
      dateStr = ex;
      dateExplicit = true;
    } else if (rx("послезавтра").test(lower)) {
      dateStr = shiftDateStr(todayStr, 2);
      dateExplicit = true;
    } else if (rx("завтра").test(lower)) {
      dateStr = shiftDateStr(todayStr, 1);
      dateExplicit = true;
    } else if (rx("сегодня").test(lower)) {
      dateStr = todayStr;
      dateExplicit = true;
    } else if (inDays) {
      dateStr = shiftDateStr(todayStr, +inDays[1]!);
      dateExplicit = true;
    } else {
      const nw = rx("на\\s+следующей\\s+неделе").test(lower);
      for (const wd of RU_WEEKDAYS)
        if (wd.regex.test(lower)) {
          let delta = (wd.isoDow - todayDow + 7) % 7 || 7;
          if (nw && delta < 7 && wd.isoDow >= todayDow) delta += 7;
          dateStr = shiftDateStr(todayStr, delta);
          dateExplicit = true;
          break;
        }
      if (!dateExplicit && nw) {
        dateStr = shiftDateStr(todayStr, (1 - todayDow + 7) % 7 || 7);
        dateExplicit = true;
      }
    }
  }

  let timeStr = "";
  let timeExplicit = false;
  let durationMinutes = currentDraft?.durationMinutes ?? 60;
  let durExplicit = false;
  const rangeM = rx(
    "(?:с\\s+)?(\\d{1,2})[:.](\\d{2})\\s*(?:до|[-–—])\\s*(\\d{1,2})[:.](\\d{2})",
  ).exec(lower);
  const inHrs = rx("через\\s+(?:(\\d{1,2})\\s*час(?:а|ов)?|час)").exec(lower);
  const inHalf = rx("через\\s+полчаса").exec(lower);
  const exHM = rx("(?:в|на|к)\\s+(\\d{1,2})[:.\\s](\\d{2})").exec(lower);
  const bareHM = !rx("(?:после|до|не\\s+раньше|не\\s+позже)\\s+[01]?\\d:[0-5]\\d").test(lower)
    ? rx("([01]?\\d|2[0-3]):([0-5]\\d)").exec(lower)
    : null;
  const hrOnly = rx("(?:в|на|к)\\s+(\\d{1,2})(?:\\s*(утра|дня|вечера|ночи|час(?:а|ов)?))?").exec(
    lower,
  );

  if (rangeM && +rangeM[1]! <= 23 && +rangeM[2]! <= 59 && +rangeM[3]! <= 23 && +rangeM[4]! <= 59) {
    timeStr = `${pad2(+rangeM[1]!)}:${pad2(+rangeM[2]!)}`;
    timeExplicit = true;
    const diff = +rangeM[3]! * 60 + +rangeM[4]! - (+rangeM[1]! * 60 + +rangeM[2]!);
    if (diff >= 15 && diff <= 480) {
      durationMinutes = clampDur(diff);
      durExplicit = true;
    }
  } else if (inHalf || inHrs) {
    const t = new Date(
      referenceNow.getTime() +
        (inHalf ? 1_800_000 : Math.max(1, inHrs?.[1] ? +inHrs[1] : 1) * 3_600_000),
    );
    dateStr = fmtZDate(t, tz);
    timeStr = fmtZTime(t, tz);
    timeExplicit = true;
  } else if (exHM || bareHM) {
    const m = exHM ?? bareHM!;
    if (+m[1]! <= 23 && +m[2]! <= 59) {
      timeStr = `${pad2(+m[1]!)}:${pad2(+m[2]!)}`;
      timeExplicit = true;
    }
  } else if (
    hrOnly &&
    !/^на\s+\d+\s*(?:час|ч|мин|м)/i.test(hrOnly[0] ?? "") &&
    !rx(`на\\s+${hrOnly[1]}\\s*(?:мин|м|час|ч)`).test(lower)
  ) {
    let h = +hrOnly[1]!;
    const mer = hrOnly[2]?.toLowerCase() ?? "";
    if (h >= 1 && h <= 23) {
      if ((mer === "вечера" || mer === "дня" || (!mer && h <= 7)) && h < 12) h += 12;
      timeStr = `${pad2(h)}:00`;
      timeExplicit = true;
    }
  } else if (rx("в\\s+полдень").test(lower)) {
    timeStr = "12:00";
    timeExplicit = true;
  } else if (preferredTimeFromMinutes !== null)
    timeStr = `${pad2(Math.floor(preferredTimeFromMinutes / 60))}:${pad2(preferredTimeFromMinutes % 60)}`;

  if (!timeStr) {
    if (isRef && currentDraft?.timeStr && !searchRange && !excludeCurrentSlot) {
      timeStr = currentDraft.timeStr;
      if (!dateExplicit) timeExplicit = true;
    } else if (dateExplicit && dateStr !== todayStr) timeStr = "10:00";
    else {
      let h = np.minute >= 30 ? np.hour + 1 : np.hour;
      let d = todayStr;
      if (h >= 24) {
        h = 10;
        d = shiftDateStr(d, 1);
      }
      dateStr = d;
      timeStr = `${pad2(h)}:${pad2(np.minute < 30 && h === np.hour ? 30 : 0)}`;
    }
  }
  if (!durExplicit) {
    const minM = rx("(?:на\\s+|до\\s+)?(\\d{1,3})\\s*(?:минут[уы]?|мин|м)").exec(lower);
    const hrM = rx("(?:на\\s+|до\\s+)?(\\d+(?:[.,]\\d+)?)\\s*(?:час(?:а|ов)?|ч)").exec(lower);
    if (rx("полтора\\s+часа").test(lower)) {
      durationMinutes = 90;
      durExplicit = true;
    } else if (rx("полчаса").test(lower)) {
      durationMinutes = 30;
      durExplicit = true;
    } else if (minM) {
      durationMinutes = clampDur(+minM[1]!);
      durExplicit = true;
    } else if (hrM) {
      durationMinutes = clampDur(+hrM[1]!.replace(",", ".") * 60);
      durExplicit = true;
    } else if (rx("(?:на|до)\\s+час").test(lower)) {
      durationMinutes = 60;
      durExplicit = true;
    }
  }

  let recurrence: MeetingRecurrenceRule | null = currentDraft?.recurrence ?? null;
  const dp = dateStr.split("-").map(Number);
  const dow = getIsoDow(dp[0]!, dp[1]!, dp[2]!);
  if (
    rx("убер(?:и|ите)\\s+повтор[а-я]*|без\\s+повтор[а-я]*|не\\s+повторя[тьй]|однократн[а-я]*").test(
      lower,
    )
  )
    recurrence = null;
  else if (rx("по\\s+будням|каждый\\s+рабочий\\s+день").test(lower))
    recurrence = {
      frequency: "weekdays",
      interval: 1,
      byWeekday: [1, 2, 3, 4, 5],
      endType: "never",
    };
  else if (rx("каждый\\s+день|ежедневно").test(lower))
    recurrence = { frequency: "daily", interval: 1, endType: "never" };
  else if (rx("раз\\s+в\\s+(?:две|2)\\s+недели|каждые\\s+(?:две|2)\\s+недели").test(lower))
    recurrence = { frequency: "weekly", interval: 2, byWeekday: [dow], endType: "never" };
  else if (
    rx(
      "каждую\\s+неделю|еженедельн[а-я]*|каждый\\s+(?:понедельник|вторник|четверг)|каждую\\s+(?:среду|пятницу|субботу)|каждое\\s+воскресенье",
    ).test(lower)
  )
    recurrence = { frequency: "weekly", interval: 1, byWeekday: [dow], endType: "never" };
  else if (rx("каждый\\s+месяц|ежемесячн[а-я]*").test(lower))
    recurrence = { frequency: "monthly", interval: 1, endType: "never" };

  let participantIds: string[];
  let externalAttendeeEmails: string[];
  let matchedTags: string[];
  let removedParticipantIds: string[] = [];
  let removedExternalEmails: string[] = [];
  let addedParticipantIds: string[];
  let addedExternalEmails: string[];
  if (isRef) {
    const d = parseDeltas(prompt, employees, currentUserId);
    removedParticipantIds = d.removedParticipantIds;
    removedExternalEmails = d.removedExternalEmails;
    addedParticipantIds = d.addedParticipantIds;
    addedExternalEmails = d.addedExternalEmails;
    const rmI = new Set(removedParticipantIds);
    const rmE = new Set(removedExternalEmails.map((e) => e.toLowerCase()));
    participantIds = Array.from(
      new Set([
        ...(currentDraft?.participantIds ?? []).filter((id) => !rmI.has(id)),
        ...addedParticipantIds,
      ]),
    );
    externalAttendeeEmails = Array.from(
      new Set([
        ...(currentDraft?.externalAttendeeEmails ?? []).filter((e) => !rmE.has(e.toLowerCase())),
        ...addedExternalEmails,
      ]),
    );
    matchedTags = Array.from(new Set([...(currentDraft?.matchedTags ?? []), ...d.matchedTags]));
  } else {
    const m = matchEmployeesFromPrompt(prompt, employees, currentUserId);
    participantIds = m.participantIds;
    externalAttendeeEmails = m.externalAttendeeEmails;
    matchedTags = m.matchedTags;
    addedParticipantIds = m.participantIds;
    addedExternalEmails = m.externalAttendeeEmails;
  }

  const allowExternalGuests =
    externalAttendeeEmails.length > 0 ||
    rx("внешн(?:ий|ие|их)|гост(?:ь|и|ей)|клиент(?:а|ом|ами)?").test(lower) ||
    Boolean(currentDraft?.allowExternalGuests);
  const explicitSlot =
    Boolean(searchRange) ||
    excludeCurrentSlot ||
    rx(
      "свободн(?:ое|ый|ые|ую)\\s+(?:окн|слот|врем)[а-я]*|когда\\s+все\\s+свободн[а-я]*|где\\s+у\\s+всех\\s+(?:есть\\s+)?(?:слот|окн|врем)[а-я]*|найд(?:и|ите)\\s+(?:где|когда|слот|окн|врем)[а-я]*|подбер(?:и|ите)\\s+(?:врем|слот|окн)[а-я]*|без\\s+конфликт[а-я]*|есть\\s+слот",
    ).test(lower);
  const wantsFreeSlotSearch =
    explicitSlot || !timeExplicit || (isRef && (addedParticipantIds.length > 0 || durExplicit));
  if (explicitSlot && !rangeM && !exHM && !bareHM) timeExplicit = false;

  const ex = extractTitleAndAgenda(prompt);
  const title =
    isRef && currentDraft
      ? ex.hasExplicitTitle && ex.title.length >= 3
        ? ex.title
        : currentDraft.title?.trim() || "Рабочая встреча"
      : ex.title;
  const description =
    isRef && currentDraft
      ? ex.hasExplicitDescription
        ? ex.description
        : (currentDraft.description ?? "")
      : ex.description;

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
    reasoning: isRef
      ? "Черновик обновлён по вашей правке."
      : "Черновик сформирован по тексту запроса.",
  };
}

function sanitizeRecurrence(raw: unknown): MeetingRecurrenceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (
    r.frequency !== "daily" &&
    r.frequency !== "weekdays" &&
    r.frequency !== "weekly" &&
    r.frequency !== "monthly"
  )
    return null;
  const byWeekday = Array.isArray(r.byWeekday)
    ? r.byWeekday.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    : undefined;
  return {
    frequency: r.frequency,
    interval:
      typeof r.interval === "number" && Number.isFinite(r.interval)
        ? Math.max(1, Math.min(30, Math.round(r.interval)))
        : 1,
    ...(byWeekday?.length ? { byWeekday } : {}),
    endType: "never",
  };
}

async function callLlmForDraft(p: {
  prompt: string;
  employees: DirectoryEmployeeCandidate[];
  currentUserId: string;
  timezone: string;
  referenceNow: Date;
  currentDraft?: AiMeetingDraftStateInput | null;
  history?: AiMeetingDraftHistoryItem[];
}) {
  const cfg = await getRuntimeAiConfig();
  if (cfg.llmProvider === "local_heuristic") return null;
  const tz = normalizeTimezone(p.timezone);
  const np = getZonedParts(p.referenceNow, tz);
  const todayStr = fmtYMD(np.year, np.month, np.day);
  const upcoming = Array.from({ length: 14 }, (_, i) => {
    const d = shiftDateStr(todayStr, i).split("-").map(Number);
    return `${RU_DOW_SHORT[getIsoDow(d[0]!, d[1]!, d[2]!)]} ${shiftDateStr(todayStr, i)}`;
  }).join(", ");
  const nameById = new Map(p.employees.map((e) => [e.id, e.displayName]));
  const dir = p.employees
    .filter((e) => e.id !== p.currentUserId)
    .slice(0, 120)
    .map(
      (e) =>
        `${e.id} | ${e.displayName}${e.email ? ` | ${e.email}` : ""}${e.tags.length ? ` | tags: ${e.tags.join(",")}` : ""}`,
    )
    .join("\n");
  const systemPrompt = [
    "Ты — ассистент планирования встреч в корпоративной системе LSM.Comms. Верни СТРОГО один JSON-объект черновика.",
    `Текущее время (${tz}): ${todayStr} ${pad2(np.hour)}:${pad2(np.minute)}. Ближайшие 14 дней: ${upcoming}.`,
    "Каталог (id | Имя | email | tags):",
    dir || "(пуст)",
    p.currentDraft
      ? `\nТЕКУЩИЙ ЧЕРНОВИК:\n${JSON.stringify({
          title: p.currentDraft.title ?? "",
          description: p.currentDraft.description ?? "",
          dateStr: p.currentDraft.dateStr ?? "",
          timeStr: p.currentDraft.timeStr ?? "",
          durationMinutes: p.currentDraft.durationMinutes ?? 60,
          participants: (p.currentDraft.participantIds ?? []).map((id) => ({
            id,
            name: nameById.get(id) ?? id,
          })),
          externalAttendeeEmails: p.currentDraft.externalAttendeeEmails ?? [],
          recurrence: p.currentDraft.recurrence ?? null,
          allowExternalGuests: p.currentDraft.allowExternalGuests ?? false,
        })}`
      : "",
    p.history?.length
      ? `\nИстория:\n${p.history
          .slice(-6)
          .map((h) => `${h.role === "user" ? "Пользователь" : "Ассистент"}: ${h.text}`)
          .join("\n")}`
      : "",
    "\nПравила: сохраняй неизменённые поля; добавь -> объедини, убери -> removeParticipantIds; id только из каталога; диапазон -> searchDateFrom/To (+6д), timeExplicit:false, wantsFreeSlotSearch:true; другой слот -> excludeCurrentSlot:true.",
    'JSON: { "title": string, "description": string, "dateStr": "YYYY-MM-DD", "timeStr": "HH:MM", "durationMinutes": number, "participantIds": string[], "removeParticipantIds": string[], "externalAttendeeEmails": string[], "removeExternalAttendeeEmails": string[], "matchedTags": string[], "unresolvedMentions": string[], "recurrence": null | {"frequency":"daily"|"weekdays"|"weekly"|"monthly","interval":number,"byWeekday"?:number[],"endType":"never"}, "allowExternalGuests": boolean, "timeExplicit": boolean, "wantsFreeSlotSearch": boolean, "searchDateFrom": string|null, "searchDateTo": string|null, "preferredTimeFrom": string|null, "preferredTimeTo": string|null, "excludeCurrentSlot": boolean, "reasoning": string }',
  ]
    .filter(Boolean)
    .join("\n");

  const t0 = Date.now();
  const res = await invokeLlmCompletion({
    cfg,
    systemPrompt,
    userPrompt: p.prompt,
    maxTokens: 900,
    temperature: 0.1,
    jsonMode: true,
    preferFastModel: true,
  });
  if (!res.ok) return null;
  const fenced =
    /```(?:json)?\s*([\s\S]*?)```/i.exec(res.content.trim())?.[1]?.trim() ?? res.content.trim();
  const s = fenced.indexOf("{");
  const e = fenced.lastIndexOf("}");
  if (s === -1 || e <= s) return null;
  let parsed: Record<string, unknown>;
  try {
    const o = JSON.parse(fenced.slice(s, e + 1));
    if (!o || typeof o !== "object") return null;
    parsed = o as Record<string, unknown>;
  } catch {
    return null;
  }
  if (res.inputTokens > 0 || res.outputTokens > 0) {
    void recordAiUsage({
      serviceType: "llm",
      operation: "other",
      provider: res.provider,
      model: res.model,
      status: "ok",
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      cachedTokens: 0,
      totalTokens: res.inputTokens + res.outputTokens,
      audioDurationMs: 0,
      charactersCount: 0,
      costMicroUsd: 0,
      costSource: "estimated",
      latencyMs: Date.now() - t0,
    }).catch(() => {});
  }
  return { parsed, provider: res.provider, model: res.model };
}

export function scanCandidateSlotsInAvailability(p: {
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
  } = p;
  if (attendees.length === 0) return [];
  const durMs = durationMinutes * 60_000;
  const stepMs = 30 * 60_000;
  const whList = attendees.map((a) => a.workingHours);
  const all: SuggestedTimeSlotDTO[] = [];
  for (
    let startMs = Math.ceil(fromMs / stepMs) * stepMs;
    startMs + durMs <= toMs;
    startMs += stepMs
  ) {
    const endMs = startMs + durMs;
    if (
      startMs < nowMs - 60_000 ||
      (excludeStartMs !== null && Math.abs(startMs - excludeStartMs) < 60_000)
    )
      continue;
    const sp = getZonedParts(new Date(startMs), timezone);
    const ep = getZonedParts(new Date(endMs - 1000), timezone);
    if (sp.year !== ep.year || sp.month !== ep.month || sp.day !== ep.day) continue;
    const sMin = sp.hour * 60 + sp.minute;
    const eMin = ep.hour * 60 + ep.minute + 1;
    if (
      (preferredTimeFromMinutes !== null && sMin < preferredTimeFromMinutes) ||
      (preferredTimeToMinutes !== null && eMin > preferredTimeToMinutes)
    )
      continue;
    const withinWh = isWithinWorkingHours(startMs, endMs, whList, timezone);
    if (!withinWh && (sp.hour < 8 || sp.hour >= 21)) continue;
    const conflictAttendees: SuggestedTimeSlotDTO["conflictAttendees"] = [];
    let hard = 0;
    let soft = 0;
    let noData = 0;
    for (const att of attendees) {
      const st = evaluateAttendeeStatusForRange(att, startMs, endMs);
      if (st === "busy" || st === "oof") {
        hard++;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: st });
      } else if (st === "tentative") {
        soft++;
        conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: st });
      } else if (st === "no_data") noData++;
    }
    const allFree = hard === 0 && soft === 0;
    const score = Math.round(
      (allFree ? 1000 : 0) -
        hard * 300 -
        soft * 120 -
        noData * 20 +
        (withinWh ? 250 : 0) +
        (sp.minute === 0 ? 12 : sp.minute === 30 ? 6 : 0) +
        (sp.hour >= 10 && sp.hour <= 16 ? 15 : 0),
    );
    all.push({
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      availableCount: attendees.length - hard - soft,
      totalCount: attendees.length,
      conflictAttendees,
      allFree,
      withinWorkingHours: withinWh,
      score,
    });
  }
  all.sort((a, b) =>
    a.allFree !== b.allFree
      ? a.allFree
        ? -1
        : 1
      : a.withinWorkingHours !== b.withinWorkingHours
        ? a.withinWorkingHours
          ? -1
          : 1
        : a.conflictAttendees.length !== b.conflictAttendees.length
          ? a.conflictAttendees.length - b.conflictAttendees.length
          : a.allFree
            ? Date.parse(a.startAt) - Date.parse(b.startAt)
            : b.score !== a.score
              ? b.score - a.score
              : Date.parse(a.startAt) - Date.parse(b.startAt),
  );

  const res: SuggestedTimeSlotDTO[] = [];
  const byDay = new Map<string, number>();
  for (const s of all) {
    if (res.length >= maxSlots) break;
    const dk = fmtZDate(new Date(s.startAt), timezone);
    const dc = byDay.get(dk) ?? 0;
    if (
      dc >= maxPerDay ||
      (all.length > maxSlots * 2 &&
        res.some(
          (r) =>
            fmtZDate(new Date(r.startAt), timezone) === dk &&
            Math.abs(Date.parse(r.startAt) - Date.parse(s.startAt)) < 3_600_000,
        ))
    )
      continue;
    res.push(s);
    byDay.set(dk, dc + 1);
  }
  const picked = new Set(res.map((r) => r.startAt));
  for (const s of all) {
    if (res.length >= maxSlots) break;
    if (!picked.has(s.startAt)) {
      res.push(s);
      picked.add(s.startAt);
    }
  }
  return res;
}

function buildDayAvail(
  rangeAvail: CalendarAvailabilityResponseDTO,
  dayStr: string,
  start: Date,
  durMin: number,
  tz: string,
): CalendarAvailabilityResponseDTO {
  const dw = dayWin(dayStr, tz);
  const startMs = start.getTime();
  const endMs = startMs + durMin * 60_000;
  const fromMs = dw?.from.getTime() ?? Date.parse(rangeAvail.from);
  const toMs = dw?.to.getTime() ?? Date.parse(rangeAvail.to);
  let freeCount = 0;
  let conflictCount = 0;
  let tentativeCount = 0;
  let noDataCount = 0;
  const attendees = rangeAvail.attendees.map((att) => {
    const st = evaluateAttendeeStatusForRange(att, startMs, endMs);
    if (st === "free" || st === "working_elsewhere") freeCount++;
    else if (st === "busy" || st === "oof") conflictCount++;
    else if (st === "tentative") tentativeCount++;
    else noDataCount++;
    return {
      ...att,
      blocks: att.blocks.filter(
        (b) => Date.parse(b.startAt) < toMs && Date.parse(b.endAt) > fromMs,
      ),
      selectedSlotStatus: st,
    };
  });
  return {
    ...rangeAvail,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    attendees,
    suggestedSlots: scanCandidateSlotsInAvailability({
      attendees,
      fromMs,
      toMs,
      durationMinutes: durMin,
      timezone: tz,
      nowMs: Date.now(),
      maxSlots: 8,
      maxPerDay: 8,
    }),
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
  const tz = normalizeTimezone(input.timezone);
  const refDate = input.referenceNowIso ? new Date(input.referenceNowIso) : new Date();
  const safeNow = Number.isFinite(refDate.getTime()) ? refDate : new Date();
  const cur = input.currentDraft ?? null;
  const empRows = await db
    .select({ id: users.id, displayName: users.displayName, email: users.email, tags: users.tags })
    .from(users)
    .where(and(inArray(users.role, ["admin", "employee"]), eq(users.isBlocked, false)));
  const employees: DirectoryEmployeeCandidate[] = empRows.map((r) => ({
    id: r.id,
    displayName: r.displayName,
    email: r.email ?? null,
    tags: Array.isArray(r.tags) ? r.tags : [],
  }));
  const nameById = new Map(employees.map((e) => [e.id, e.displayName]));
  const validIds = new Set(employees.filter((e) => e.id !== auth.sub).map((e) => e.id));

  const heuristic = parseMeetingPromptHeuristic(
    input.prompt,
    employees,
    auth.sub,
    tz,
    safeNow,
    cur,
  );
  let core: ParsedDraftCore = heuristic;
  let provider = "local_heuristic";
  let model = "builtin-russian-scheduler-v2";
  const llm = await callLlmForDraft({
    prompt: input.prompt,
    employees,
    currentUserId: auth.sub,
    timezone: tz,
    referenceNow: safeNow,
    currentDraft: cur,
    history: input.history,
  });
  if (llm) {
    const raw = llm.parsed;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const strArr = (v: unknown) =>
      Array.isArray(v)
        ? v
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .map((x) => x.trim())
        : [];
    const rmIds = new Set([
      ...strArr(raw.removeParticipantIds),
      ...heuristic.removedParticipantIds,
    ]);
    const rmEm = new Set([
      ...strArr(raw.removeExternalAttendeeEmails).map((e) => e.toLowerCase()),
      ...heuristic.removedExternalEmails.map((e) => e.toLowerCase()),
    ]);
    const mergedIds = Array.from(
      new Set([
        ...(cur?.participantIds ?? []).filter((id) => validIds.has(id) && !rmIds.has(id)),
        ...strArr(raw.participantIds).filter((id) => validIds.has(id) && !rmIds.has(id)),
        ...heuristic.addedParticipantIds.filter((id) => !rmIds.has(id)),
      ]),
    );
    const mergedEmails = Array.from(
      new Set([
        ...(cur?.externalAttendeeEmails ?? [])
          .map((e) => e.trim().toLowerCase())
          .filter((e) => !rmEm.has(e)),
        ...strArr(raw.externalAttendeeEmails)
          .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
          .map((e) => e.toLowerCase())
          .filter((e) => !rmEm.has(e)),
        ...heuristic.addedExternalEmails.filter((e) => !rmEm.has(e.toLowerCase())),
      ]),
    );
    const searchRange = /^\d{4}-\d{2}-\d{2}$/.test(str(raw.searchDateFrom))
      ? {
          fromDateStr: str(raw.searchDateFrom),
          toDateStr: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.searchDateTo))
            ? str(raw.searchDateTo)
            : shiftDateStr(str(raw.searchDateFrom), 6),
        }
      : heuristic.searchRange;
    core = {
      title: str(raw.title).length >= 2 ? str(raw.title).slice(0, 120) : heuristic.title,
      description:
        typeof raw.description === "string"
          ? raw.description.trim().slice(0, 2000)
          : heuristic.description,
      dateStr: searchRange
        ? searchRange.fromDateStr
        : /^\d{4}-\d{2}-\d{2}$/.test(str(raw.dateStr))
          ? str(raw.dateStr)
          : heuristic.dateStr,
      timeStr: /^\d{2}:\d{2}$/.test(str(raw.timeStr)) ? str(raw.timeStr) : heuristic.timeStr,
      durationMinutes:
        typeof raw.durationMinutes === "number"
          ? clampDur(raw.durationMinutes)
          : heuristic.durationMinutes,
      participantIds: mergedIds,
      externalAttendeeEmails: mergedEmails,
      matchedTags: Array.from(
        new Set([
          ...(Array.isArray(raw.matchedTags) ? strArr(raw.matchedTags) : heuristic.matchedTags),
          ...heuristic.matchedTags,
        ]),
      ),
      unresolvedMentions: strArr(raw.unresolvedMentions).slice(0, 8),
      recurrence:
        raw.recurrence === null
          ? null
          : (sanitizeRecurrence(raw.recurrence) ?? heuristic.recurrence),
      allowExternalGuests:
        (typeof raw.allowExternalGuests === "boolean"
          ? raw.allowExternalGuests
          : heuristic.allowExternalGuests) || mergedEmails.length > 0,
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
      preferredTimeFromMinutes:
        (typeof raw.preferredTimeFrom === "string" ? parseHM(raw.preferredTimeFrom) : null) ??
        heuristic.preferredTimeFromMinutes,
      preferredTimeToMinutes:
        (typeof raw.preferredTimeTo === "string" ? parseHM(raw.preferredTimeTo) : null) ??
        heuristic.preferredTimeToMinutes,
      excludeCurrentSlot:
        typeof raw.excludeCurrentSlot === "boolean"
          ? raw.excludeCurrentSlot || heuristic.excludeCurrentSlot
          : heuristic.excludeCurrentSlot,
      removedParticipantIds: Array.from(rmIds),
      removedExternalEmails: Array.from(rmEm),
      addedParticipantIds: heuristic.addedParticipantIds,
      addedExternalEmails: heuristic.addedExternalEmails,
      reasoning: str(raw.reasoning) ? str(raw.reasoning).slice(0, 280) : heuristic.reasoning,
    };
    provider = llm.provider;
    model = llm.model;
  }

  let chosenDateStr = core.dateStr;
  let chosenTimeStr = core.timeStr;
  let proposedStart =
    parseDT(chosenDateStr, chosenTimeStr, tz) ?? new Date(safeNow.getTime() + 1_800_000);
  let availability: CalendarAvailabilityResponseDTO | null = null;
  let candidateSlots: SuggestedTimeSlotDTO[] = [];
  let searchedDateRange: { fromDateStr: string; toDateStr: string } | null = null;
  let slotAdjustedForConflict = false;
  let reasoning = core.reasoning;
  const excludeStartMs =
    core.excludeCurrentSlot && cur?.dateStr && cur?.timeStr
      ? (parseDT(cur.dateStr, cur.timeStr, tz)?.getTime() ?? null)
      : null;
  const queryAvail = (from: Date, to: Date, proposedStartAt: string | null) =>
    getCalendarAvailability(auth, {
      from: from.toISOString(),
      to: to.toISOString(),
      userIds: core.participantIds,
      emails: core.externalAttendeeEmails,
      includeOrganizer: true,
      durationMinutes: core.durationMinutes,
      slotStepMinutes: 30,
      timezone: tz,
      proposedStartAt,
      forceRefresh: false,
    });

  const scanSlots = (
    a: CalendarAvailabilityResponseDTO["attendees"],
    fromMs: number,
    toMs: number,
    maxSlots: number,
    maxPerDay: number,
    usePref = true,
  ) =>
    scanCandidateSlotsInAvailability({
      attendees: a,
      fromMs,
      toMs,
      durationMinutes: core.durationMinutes,
      timezone: tz,
      nowMs: safeNow.getTime(),
      excludeStartMs,
      maxSlots,
      maxPerDay,
      ...(usePref
        ? {
            preferredTimeFromMinutes: core.preferredTimeFromMinutes,
            preferredTimeToMinutes: core.preferredTimeToMinutes,
          }
        : {}),
    });

  try {
    if (core.searchRange) {
      const rw = multiDayWin(core.searchRange.fromDateStr, core.searchRange.toDateStr, tz);
      if (rw) {
        searchedDateRange = {
          fromDateStr: core.searchRange.fromDateStr,
          toDateStr: rw.effectiveToDateStr,
        };
        const ra = await queryAvail(rw.from, rw.to, null);
        const fMs = rw.from.getTime();
        const tMs = rw.to.getTime();
        candidateSlots = scanSlots(ra.attendees, fMs, tMs, 9, 3);
        if (
          candidateSlots.length === 0 &&
          (core.preferredTimeFromMinutes !== null || core.preferredTimeToMinutes !== null)
        )
          candidateSlots = scanSlots(ra.attendees, fMs, tMs, 9, 3, false);
        const best = candidateSlots[0] ?? null;
        if (best) {
          const sd = new Date(best.startAt);
          chosenDateStr = fmtZDate(sd, tz);
          chosenTimeStr = fmtZTime(sd, tz);
          proposedStart = sd;
          const hd = fmtHumanRu(chosenDateStr);
          const endHM = fmtZTime(new Date(best.endAt), tz);
          reasoning = best.allFree
            ? best.totalCount <= 1
              ? `Подобрано свободное окно: ${hd}, ${chosenTimeStr}–${endHM}.`
              : `Подобрано свободное окно: ${hd}, ${chosenTimeStr}–${endHM} — свободны все (${pluralRu(best.totalCount)}).`
            : `Полностью свободных окон в диапазоне не нашлось. Лучший вариант: ${hd}, ${chosenTimeStr}–${endHM} (${best.availableCount}/${best.totalCount} свободны).`;
        } else
          reasoning = `В диапазоне ${fmtHumanRu(searchedDateRange.fromDateStr)} – ${fmtHumanRu(searchedDateRange.toDateStr)} подходящих окон не найдено.`;
        availability = buildDayAvail(ra, chosenDateStr, proposedStart, core.durationMinutes, tz);
      }
    } else {
      const dw = dayWin(chosenDateStr, tz);
      if (dw) {
        const da = await queryAvail(dw.from, dw.to, proposedStart.toISOString());
        availability = da;
        const dayCands = scanSlots(da.attendees, dw.from.getTime(), dw.to.getTime(), 8, 8);
        candidateSlots = dayCands.length > 0 ? dayCands : da.suggestedSlots.slice(0, 8);
        const sum = da.proposedSummary;
        const hasConflict = Boolean(sum && (sum.conflictCount > 0 || sum.tentativeCount > 0));
        const bestFree =
          dayCands.find((s) => s.allFree && s.withinWorkingHours) ??
          dayCands.find((s) => s.allFree) ??
          da.suggestedSlots.find(
            (s) =>
              s.allFree &&
              s.withinWorkingHours &&
              Date.parse(s.startAt) >= safeNow.getTime() - 60_000 &&
              (excludeStartMs === null ||
                Math.abs(Date.parse(s.startAt) - excludeStartMs) >= 60_000),
          ) ??
          null;
        const autoPick =
          input.preferFreeSlot &&
          (core.excludeCurrentSlot ||
            !core.timeExplicit ||
            (core.wantsFreeSlotSearch && hasConflict));
        if (autoPick && bestFree) {
          const sd = new Date(bestFree.startAt);
          const nd = fmtZDate(sd, tz);
          const nt = fmtZTime(sd, tz);
          if (nd !== chosenDateStr || nt !== chosenTimeStr) {
            const prev = chosenTimeStr;
            chosenDateStr = nd;
            chosenTimeStr = nt;
            proposedStart = sd;
            slotAdjustedForConflict = hasConflict;
            availability = buildDayAvail(
              da,
              chosenDateStr,
              proposedStart,
              core.durationMinutes,
              tz,
            );
            const endHM = fmtZTime(new Date(bestFree.endAt), tz);
            reasoning = hasConflict
              ? `В ${prev} есть конфликт — подобрано свободное окно ${chosenTimeStr}–${endHM} (${core.durationMinutes} мин).`
              : `Подобрано свободное окно ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr}–${endHM} — все участники свободны.`;
          } else
            reasoning = `Слот ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех участников.`;
        } else if (autoPick && !bestFree && core.wantsFreeSlotSearch) {
          const nextD = shiftDateStr(chosenDateStr, 1);
          const fbWin = multiDayWin(nextD, shiftDateStr(nextD, 5), tz);
          if (fbWin) {
            const fbA = await queryAvail(fbWin.from, fbWin.to, null);
            const fbSlots = scanSlots(
              fbA.attendees,
              fbWin.from.getTime(),
              fbWin.to.getTime(),
              8,
              3,
            );
            const fbBest = fbSlots.find((s) => s.allFree) ?? null;
            if (fbBest) {
              const prevH = fmtHumanRu(chosenDateStr);
              const sd = new Date(fbBest.startAt);
              chosenDateStr = fmtZDate(sd, tz);
              chosenTimeStr = fmtZTime(sd, tz);
              proposedStart = sd;
              slotAdjustedForConflict = true;
              searchedDateRange = { fromDateStr: nextD, toDateStr: fbWin.effectiveToDateStr };
              candidateSlots = fbSlots;
              availability = buildDayAvail(
                fbA,
                chosenDateStr,
                proposedStart,
                core.durationMinutes,
                tz,
              );
              reasoning = `На ${prevH} общих окон нет — найдено ближайшее свободное окно: ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr}–${fmtZTime(new Date(fbBest.endAt), tz)}.`;
            }
          }
        } else if (sum) {
          reasoning =
            sum.conflictCount > 0
              ? `В ${chosenTimeStr} заняты ${sum.conflictCount} из ${sum.totalCount} участников.${bestFree ? ` Ближайшее свободное окно: ${fmtZTime(new Date(bestFree.startAt), tz)}.` : ""}`
              : sum.totalCount <= 1
                ? `Слот ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен.`
                : `Слот ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr} (${core.durationMinutes} мин) свободен у всех (${pluralRu(sum.totalCount)}).`;
        }
      }
    }
  } catch {
    availability = null;
  }

  const changesSummary: string[] = [];
  if (cur) {
    const prevIds = new Set(cur.participantIds ?? []);
    const nextIds = new Set(core.participantIds);
    const prevEm = new Set((cur.externalAttendeeEmails ?? []).map((e) => e.toLowerCase()));
    const added = [
      ...core.participantIds.filter((i) => !prevIds.has(i)).map((i) => nameById.get(i) ?? i),
      ...core.externalAttendeeEmails.filter((e) => !prevEm.has(e.toLowerCase())),
    ];
    const removed = [
      ...Array.from(prevIds)
        .filter((i) => !nextIds.has(i))
        .map((i) => nameById.get(i) ?? i),
      ...Array.from(prevEm).filter(
        (e) => !core.externalAttendeeEmails.some((ne) => ne.toLowerCase() === e),
      ),
    ];
    if (added.length) changesSummary.push(`Добавлены: ${sumNames(added)}`);
    if (removed.length) changesSummary.push(`Убраны: ${sumNames(removed)}`);
    if (cur.title && cur.title !== core.title) changesSummary.push(`Название: «${core.title}»`);
    if (cur.durationMinutes && cur.durationMinutes !== core.durationMinutes)
      changesSummary.push(`Длительность: ${core.durationMinutes} мин`);
    if (
      (cur.dateStr && cur.dateStr !== chosenDateStr) ||
      (cur.timeStr && cur.timeStr !== chosenTimeStr)
    )
      changesSummary.push(`Время: ${fmtHumanRu(chosenDateStr)}, ${chosenTimeStr}`);
    if (JSON.stringify(cur.recurrence ?? null) !== JSON.stringify(core.recurrence ?? null))
      changesSummary.push(core.recurrence ? "Обновлено повторение" : "Повторение отключено");
  }

  return {
    draft: {
      title: core.title,
      description: core.description,
      dateStr: chosenDateStr,
      timeStr: chosenTimeStr,
      startAt: proposedStart.toISOString(),
      durationMinutes: core.durationMinutes,
      timezone: tz,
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
