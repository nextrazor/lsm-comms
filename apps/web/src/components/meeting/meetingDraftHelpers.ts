import type {
  CalendarAvailabilityResponseDTO,
  MeetingRecurrenceRule,
  RecurrenceEndType,
} from "@lsm/shared/client";
import { formatZonedDateStr, getIsoDowFromDateStr } from "../../lib/dateTime";
import type {
  MeetingAdvancedAccordionState,
  UiRecurrencePreset,
} from "./MeetingAdvancedSettingsSection";

export type MeetingModalExpandedState = MeetingAdvancedAccordionState & {
  tz: boolean;
  dept: boolean;
  email: boolean;
};

export const DEFAULT_MEETING_MODAL_EXP: MeetingModalExpandedState = {
  tz: false,
  dept: false,
  email: false,
  adv: false,
  rec: false,
  sec: false,
  recSet: false,
  spec: false,
};

export interface InitialRecurrenceUiState {
  preset: UiRecurrencePreset;
  interval: number;
  byWeekday: number[];
  endType: RecurrenceEndType;
  untilDate: string;
  count: number;
}

/** Normalizes recurrence rules from either an existing meeting or AI draft for MeetingModal form state. */
export function resolveInitialRecurrenceState(
  rec: MeetingRecurrenceRule | null | undefined,
  dateStr: string,
  tz: string,
  fallbackUntilDate = "",
): InitialRecurrenceUiState {
  if (!rec || rec.frequency === "none") {
    return {
      preset: "none",
      interval: 1,
      byWeekday: [getIsoDowFromDateStr(dateStr)],
      endType: "never",
      untilDate: fallbackUntilDate,
      count: 10,
    };
  }
  const preset: UiRecurrencePreset =
    rec.frequency === "weekly" && (rec.interval ?? 1) === 2
      ? "biweekly"
      : (rec.frequency as UiRecurrencePreset);
  const interval = rec.frequency === "weekly" && (rec.interval ?? 1) === 2 ? 2 : rec.interval || 1;
  return {
    preset,
    interval,
    byWeekday: rec.byWeekday?.length ? rec.byWeekday : [getIsoDowFromDateStr(dateStr)],
    endType: rec.endType ?? "never",
    untilDate: rec.until ? formatZonedDateStr(new Date(rec.until), tz) : fallbackUntilDate,
    count: rec.count ?? 10,
  };
}

/** Resolves desktop/mobile badge text & tone classes for the Scheduling Assistant modal tab. */
export function resolveAssistantTabBadgeMeta(
  summary: CalendarAvailabilityResponseDTO["proposedSummary"],
): {
  desktopText: string;
  mobileText: string;
  toneClass: string;
} | null {
  if (!summary) return null;
  if (summary.conflictCount > 0) {
    return {
      desktopText: `Занято: ${summary.conflictCount}`,
      mobileText: `!${summary.conflictCount}`,
      toneClass: "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  if (summary.tentativeCount > 0) {
    return {
      desktopText: `Под вопросом: ${summary.tentativeCount}`,
      mobileText: `?${summary.tentativeCount}`,
      toneClass: "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  if (summary.freeCount >= summary.totalCount) {
    return {
      desktopText: "Свободно",
      mobileText: "✓",
      toneClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  const ratio = `${summary.freeCount}/${summary.totalCount}`;
  return {
    desktopText: `Свободно ${ratio}`,
    mobileText: ratio,
    toneClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  };
}
