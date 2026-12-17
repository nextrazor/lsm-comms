import type {
  AttendeeAvailabilityDTO,
  AvailabilityBlockDTO,
  AvailabilityBusyType,
  CalendarAvailabilityResponseDTO,
  SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Server,
  Sparkles,
} from "lucide-react";
import { useMemo } from "react";
import {
  formatClockMinutesHM,
  formatZonedDateStr,
  formatZonedHM,
  getZonedTimelineMinuteMs,
  getZonedTimelineMinutesFromTimestamp,
} from "../lib/dateTime";

export const SA_HATCH_BG_STYLE = {
  backgroundImage:
    "repeating-linear-gradient(135deg, rgba(128,128,128,0.18) 0px, rgba(128,128,128,0.18) 4px, transparent 4px, transparent 8px)",
};

export const minutesToHM = (total: number) => {
  const c = Math.max(0, Math.min(24 * 60, Math.round(total)));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};

export const formatTimelineClock = (total: number) => {
  const f = formatClockMinutesHM(total);
  return f.dayOffset > 0 ? `${f.timeStr} (+${f.dayOffset} д.)` : f.timeStr;
};

export const parseTimeToMinutes = (s: string) => {
  const m = /^(\d{2}):(\d{2})/.exec(s);
  return m ? Math.max(0, Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]))) : 540;
};

export const BUSY_META: Record<
  AvailabilityBusyType,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    blockClass: string;
    legendSwatchClass: string;
    striped?: boolean;
  }
> = {
  free: {
    label: "Свободен",
    shortLabel: "Свободно",
    badgeClass: "border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
    blockClass:
      "bg-emerald-100 border-emerald-400 text-emerald-950 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-200",
    legendSwatchClass: "bg-tint border border-line-strong",
  },
  busy: {
    label: "Занято",
    shortLabel: "Занято",
    badgeClass: "border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-300",
    blockClass:
      "bg-rose-600 border-rose-500 text-white dark:bg-rose-500/85 dark:border-rose-400/75",
    legendSwatchClass:
      "bg-rose-600 border border-rose-500 dark:bg-rose-500/85 dark:border-rose-400/75",
  },
  tentative: {
    label: "Под вопросом",
    shortLabel: "Под вопросом",
    badgeClass: "border-amber-500/40 bg-amber-500/18 text-amber-800 dark:text-amber-300",
    blockClass:
      "bg-amber-100 border-amber-400 border-dashed text-amber-950 dark:bg-amber-500/28 dark:border-amber-400/85 dark:text-amber-100",
    legendSwatchClass: "bg-amber-500/35 border border-dashed border-amber-400",
  },
  oof: {
    label: "Нет на месте (OOF)",
    shortLabel: "Нет на месте",
    badgeClass: "border-purple-500/40 bg-purple-500/15 text-purple-800 dark:text-purple-300",
    blockClass: "bg-purple-600/80 border-purple-400/75 text-white",
    legendSwatchClass: "bg-purple-600/80 border border-purple-400/75",
  },
  working_elsewhere: {
    label: "Работает удалённо",
    shortLabel: "Удалённо",
    badgeClass: "border-cyan-500/35 bg-cyan-500/15 text-cyan-800 dark:text-cyan-300",
    blockClass:
      "bg-cyan-100 border-cyan-400 border-dashed text-cyan-950 dark:bg-cyan-500/20 dark:border-cyan-400/65 dark:text-cyan-100",
    legendSwatchClass: "bg-cyan-500/45 border border-dashed border-cyan-300",
  },
  no_data: {
    label: "Нет данных",
    shortLabel: "Нет данных",
    badgeClass: "border-slate-500/30 bg-slate-500/15 text-slate-700 dark:text-slate-300",
    blockClass:
      "bg-slate-200/85 border-slate-400 text-slate-900 dark:bg-slate-600/35 dark:border-slate-400/45 dark:text-slate-200",
    legendSwatchClass: "bg-slate-400/60 border border-slate-500/60 dark:border-slate-200/80",
    striped: true,
  },
};

export function computeAvailabilityBlockGeom(params: {
  block: AvailabilityBlockDTO;
  dateStr: string;
  timezone: string;
  startMin: number;
  endMin: number;
  totalViewMin: number;
}): { leftPct: number; widthPct: number } | null {
  const { block, dateStr, timezone, startMin, endMin, totalViewMin } = params;
  const bStartMin = getZonedTimelineMinutesFromTimestamp(
    Date.parse(block.startAt),
    dateStr,
    timezone,
  );
  const bEndMin = Math.max(
    bStartMin + 1,
    getZonedTimelineMinutesFromTimestamp(Date.parse(block.endAt), dateStr, timezone),
  );
  const bs = Math.max(startMin, bStartMin);
  const be = Math.min(endMin, bEndMin);
  return be <= bs
    ? null
    : {
        leftPct: ((bs - startMin) / totalViewMin) * 100,
        widthPct: Math.max(0.8, ((be - bs) / totalViewMin) * 100),
      };
}

export function withUniqueBlockKeys(
  blocks: readonly AvailabilityBlockDTO[],
): Array<{ key: string; block: AvailabilityBlockDTO }> {
  const counts = new Map<string, number>();
  return blocks.map((block) => {
    const base = `${block.source}:${block.meetingId ?? ""}:${block.startAt}:${block.endAt}:${block.busyType}:${block.subject ?? ""}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: seen === 1 ? base : `${base}#${seen}`, block };
  });
}

export function getSelectedSlotSummaryClasses(
  conflictCount: number,
  tentativeCount: number,
): { boxClass: string; detailClass: string } {
  if (conflictCount > 0) {
    return {
      boxClass:
        "border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-500/45 dark:bg-rose-950/60 dark:text-rose-50",
      detailClass: "text-rose-900 dark:text-rose-100/95",
    };
  }
  if (tentativeCount > 0) {
    return {
      boxClass:
        "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-50",
      detailClass: "text-amber-900 dark:text-amber-100/95",
    };
  }
  return {
    boxClass:
      "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/35 dark:bg-emerald-950/45 dark:text-emerald-50",
    detailClass: "text-emerald-900 dark:text-emerald-100/90",
  };
}

/** Computes per-slot team availability rollups across `[startMin, slotCount * slotStep)`. */
export function computeAvailabilitySummarySlots(params: {
  dayWindow: { from: Date; isoWeekday: number } | null;
  slotCount: number;
  startMin: number;
  slotStep: number;
  attendees: readonly AttendeeAvailabilityDTO[];
  dateStr: string;
  timezone: string;
}) {
  const { dayWindow, slotCount, startMin, slotStep, attendees, dateStr, timezone } = params;
  if (!dayWindow) return [];
  const baseMs = dayWindow.from.getTime();
  const prio: Record<AvailabilityBusyType, number> = {
    oof: 5,
    busy: 4,
    tentative: 3,
    no_data: 2,
    working_elsewhere: 1,
    free: 0,
  };
  return Array.from({ length: slotCount }, (_, i) => {
    const minuteOfDay = startMin + i * slotStep;
    const dayOffset = Math.floor(minuteOfDay / 1440);
    const localMin = minuteOfDay % 1440;
    const slotIsoWeekday = ((dayWindow.isoWeekday - 1 + dayOffset) % 7) + 1;
    const ss = getZonedTimelineMinuteMs(dateStr, minuteOfDay, timezone, baseMs);
    const se = getZonedTimelineMinuteMs(dateStr, minuteOfDay + slotStep, timezone, baseMs);
    let freeCount = 0;
    let anyWorking = attendees.length === 0;
    let worst = "free" as AvailabilityBusyType;
    for (const att of attendees) {
      const isWd = att.workingHours.daysOfWeek.includes(slotIsoWeekday);
      if (
        isWd &&
        localMin >= att.workingHours.startMinutes &&
        localMin + slotStep <= att.workingHours.endMinutes
      ) {
        anyWorking = true;
      }
      let aw = "free" as AvailabilityBusyType;
      for (const b of att.blocks)
        if (Date.parse(b.startAt) < se && Date.parse(b.endAt) > ss && prio[b.busyType] > prio[aw])
          aw = b.busyType;
      if (aw === "free" || aw === "working_elsewhere") freeCount += 1;
      if (prio[aw] > prio[worst] && aw !== "working_elsewhere") worst = aw;
    }
    return {
      slotIdx: i,
      minuteOfDay,
      freeCount,
      totalCount: attendees.length,
      worst: worst as AvailabilityBusyType,
      allNonWorking: !anyWorking,
    };
  });
}

/** Computes clamped pixel X center for the scheduling selection pill inside visible bounds. */
export function computeSelectionPillLeftPx(
  leftPct: number,
  widthPct: number,
  timelineWidthPx: number,
): number {
  const startPx = (leftPct / 100) * timelineWidthPx;
  const widthPx = (widthPct / 100) * timelineWidthPx;
  const desired = widthPx > 168 ? startPx + 84 : startPx + widthPx / 2;
  return Math.max(84, Math.min(Math.max(84, timelineWidthPx - 84), desired));
}

/** Returns daytime `08:00–20:00` slots unless extended/overnight schedule is active. */
export function filterDayWindowSlots(
  slots: readonly SuggestedTimeSlotDTO[],
  timezone: string,
  useExtended: boolean,
): SuggestedTimeSlotDTO[] {
  if (useExtended) return [...slots];
  const inDayWindow = slots.filter((s) => {
    const m = parseTimeToMinutes(formatZonedHM(s.startAt, timezone));
    return m >= 8 * 60 && m < 20 * 60;
  });
  return inDayWindow.length > 0 ? inDayWindow : [...slots];
}

/** Picks up to `limit` non-overlapping candidate slots (falling back to dense list when fewer than 2). */
export function pickDiverseSuggestedSlots(
  slots: readonly SuggestedTimeSlotDTO[],
  limit = 4,
): SuggestedTimeSlotDTO[] {
  const nonOverlapping: SuggestedTimeSlotDTO[] = [];
  for (const slot of slots) {
    const startMs = Date.parse(slot.startAt);
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || startMs >= Date.parse(prev.endAt)) nonOverlapping.push(slot);
  }
  return (nonOverlapping.length >= 2 ? nonOverlapping : slots).slice(0, limit);
}

/** Formats a short comma-separated list of attendees missing availability data (`no_data`). */
export function formatNoDataAttendeesNote(
  attendees: readonly AttendeeAvailabilityDTO[],
): string | null {
  const missing = attendees.filter((a) => a.selectedSlotStatus === "no_data");
  if (missing.length === 0) return null;
  const shown = missing
    .slice(0, 2)
    .map((a) => a.displayName)
    .join(", ");
  const rest = missing.length > 2 ? ` +${missing.length - 2}` : "";
  return `Нет данных расписания: ${shown}${rest}`;
}

export interface AvailabilityStatusStripProps {
  loading: boolean;
  error: string | null;
  data: CalendarAvailabilityResponseDTO | null;
  timezone: string;
  onOpenAssistant?: () => void;
  onApplySlot?: (slot: SuggestedTimeSlotDTO) => void;
  showQuickSlots?: boolean;
}

export function AvailabilityStatusStrip({
  loading,
  error,
  data,
  timezone,
  onOpenAssistant,
  onApplySlot,
  showQuickSlots = false,
}: AvailabilityStatusStripProps) {
  const summary = data?.proposedSummary ?? null;
  const noDataNote = useMemo(
    () => (data?.attendees ? formatNoDataAttendeesNote(data.attendees) : null),
    [data?.attendees],
  );
  const conflicts = useMemo(
    () =>
      (data?.attendees ?? []).filter(
        (a) =>
          a.selectedSlotStatus === "busy" ||
          a.selectedSlotStatus === "oof" ||
          a.selectedSlotStatus === "tentative",
      ),
    [data],
  );
  const freeSlots = useMemo(() => {
    const allFree = (data?.suggestedSlots ?? []).filter((s) => s.allFree);
    const proposedStartMin = summary?.startAt
      ? parseTimeToMinutes(formatZonedHM(summary.startAt, timezone))
      : null;
    const proposedDurMin =
      summary?.startAt && summary?.endAt
        ? (Date.parse(summary.endAt) - Date.parse(summary.startAt)) / 60_000
        : 0;
    const isExtendedSlot =
      proposedDurMin >= 720 ||
      (proposedStartMin !== null &&
        (proposedStartMin < 8 * 60 ||
          proposedStartMin >= 20 * 60 ||
          proposedStartMin + proposedDurMin > 20 * 60));
    const pool = filterDayWindowSlots(allFree, timezone, isExtendedSlot);
    return pickDiverseSuggestedSlots(pool, 4);
  }, [data, summary?.endAt, summary?.startAt, timezone]);
  if (error)
    return (
      <div
        data-testid="availability-strip-error"
        className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-200"
      >
        <span className="truncate">Не удалось проверить занятость: {error}</span>
        {onOpenAssistant && (
          <button
            type="button"
            onClick={onOpenAssistant}
            className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
          >
            Открыть сетку
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  if (loading && !data)
    return (
      <div
        data-testid="availability-strip-loading"
        className="flex items-center gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2 text-[11px] text-fg-muted"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
        <span>Проверяем занятость участников...</span>
      </div>
    );
  if (!data || !summary) return null;

  const hasHard = summary.conflictCount > 0;
  const hasTent = !hasHard && summary.tentativeCount > 0;
  const toneCls = hasHard
    ? "border-rose-500/30 bg-rose-500/[0.08] text-fg"
    : hasTent
      ? "border-amber-500/30 bg-amber-500/[0.08] text-fg"
      : "border-emerald-500/30 bg-emerald-500/[0.08] text-fg";
  return (
    <div
      data-testid="availability-status-strip"
      className={`overflow-hidden rounded-xl border text-xs ${toneCls}`}
    >
      <div className="space-y-1 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {loading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
            ) : hasHard ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : hasTent ? (
              <HelpCircle className="h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <div className="min-w-0 font-semibold leading-snug text-fg">
              {hasHard && summary.tentativeCount > 0
                ? `Свободно ${summary.freeCount} из ${summary.totalCount}: занято ${summary.conflictCount}, под вопросом ${summary.tentativeCount}`
                : hasHard
                  ? `Конфликт в расписании: занято ${summary.conflictCount} из ${summary.totalCount} участников`
                  : hasTent
                    ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount} участников`
                    : summary.freeCount >= summary.totalCount
                      ? `Все участники свободны (${summary.freeCount}/${summary.totalCount})`
                      : `Конфликтов нет (свободно ${summary.freeCount} из ${summary.totalCount})`}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {data.ewsUsed && (
              <span
                title="Данные объединены с Exchange / Outlook в реальном времени"
                className="hidden sm:inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300"
              >
                <Server className="h-2.5 w-2.5" />
                Exchange
              </span>
            )}
            {onOpenAssistant && (
              <button
                type="button"
                data-testid="open-scheduling-assistant-btn"
                onClick={onOpenAssistant}
                className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-fg hover:bg-surface-hover transition"
              >
                <span>Открыть сетку</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {conflicts.length > 0 && (
          <div className="pl-6 text-[11px] leading-snug text-fg-secondary">
            {conflicts
              .slice(0, 4)
              .map((c) => `${c.displayName} (${BUSY_META[c.selectedSlotStatus].shortLabel})`)
              .join(", ")}
            {conflicts.length > 4 ? ` +${conflicts.length - 4}` : ""}
          </div>
        )}
        {noDataNote && (
          <div className="pl-6 text-[10.5px] leading-snug text-fg-muted">{noDataNote}</div>
        )}
      </div>
      {showQuickSlots && (hasHard || hasTent) && freeSlots.length > 0 && onApplySlot && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-surface/95 px-3 py-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary">
            <Sparkles className="h-3 w-3 text-emerald-500" />
            Свободные окна:
          </span>
          {freeSlots.map((slot) => {
            const crossesMidnight =
              formatZonedDateStr(new Date(slot.endAt), timezone) !==
              formatZonedDateStr(new Date(slot.startAt), timezone);
            return (
              <button
                key={slot.startAt}
                type="button"
                data-testid={`quick-free-slot-${formatZonedHM(slot.startAt, timezone)}`}
                onClick={() => onApplySlot(slot)}
                className="lsm-slot-chip rounded-lg border px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-500/15 transition tabular-nums"
              >
                {formatZonedHM(slot.startAt, timezone)}–{formatZonedHM(slot.endAt, timezone)}
                {crossesMidnight ? " (+1 д.)" : ""}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function filterSelectableColleagues<
  T extends { id: string; displayName: string; email?: string | null; tags?: string[] | null },
>(
  users: readonly T[],
  currentUserId: string,
  participantSet: ReadonlySet<string>,
  query: string,
  limit = 50,
): T[] {
  const q = query.trim().toLowerCase();
  return users
    .filter((u) => u.id !== currentUserId && !participantSet.has(u.id))
    .filter(
      (u) =>
        !q ||
        u.displayName.toLowerCase().includes(q) ||
        (u.email?.toLowerCase().includes(q) ?? false) ||
        (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false),
    )
    .slice(0, limit);
}

export function computeDesktopTimelineScrollLeft(params: {
  visibleWidthPx: number;
  effectiveFullDay: boolean;
  selStart: number;
  leftPct: number;
  widthPct: number;
  slotWidthPx: number;
  timelineWidthPx: number;
}): number {
  const {
    visibleWidthPx,
    effectiveFullDay,
    selStart,
    leftPct,
    widthPct,
    slotWidthPx,
    timelineWidthPx,
  } = params;
  if (!effectiveFullDay && selStart <= 13 * 60) return 0;
  const hourWidthPx = slotWidthPx * 2;
  const startPx = (leftPct / 100) * timelineWidthPx;
  const centerLeft = ((leftPct + widthPct / 2) / 100) * timelineWidthPx - visibleWidthPx / 2;
  const targetLeft = Math.min(centerLeft, Math.max(0, startPx - hourWidthPx));
  return Math.max(0, Math.floor(targetLeft / hourWidthPx) * hourWidthPx);
}

export function buildBusyBlockPresentation(
  block: AvailabilityBlockDTO,
  dateStr: string,
  timezone: string,
): { label: string; tooltip: string; meta: (typeof BUSY_META)[AvailabilityBusyType] } {
  const meta = BUSY_META[block.busyType];
  const sHM = formatZonedHM(block.startAt, timezone);
  const eHM = formatZonedHM(block.endAt, timezone);
  const bStartNext = formatZonedDateStr(new Date(block.startAt), timezone) > dateStr;
  const bEndNext = formatZonedDateStr(new Date(block.endAt), timezone) > dateStr;
  const src =
    block.source === "exchange_ews"
      ? "Exchange / Outlook"
      : block.source === "exchange_cache"
        ? "Outlook (кэш)"
        : "LSM.Comms";
  const label = block.subject
    ? block.subject
    : block.isPrivate
      ? "Личное событие"
      : meta.shortLabel;
  const tooltip = `${label}\n${sHM}${bStartNext ? " (+1 д.)" : ""} – ${eHM}${bEndNext ? " (+1 д.)" : ""} • ${meta.label}\nИсточник: ${src}${block.location ? `\nМесто: ${block.location}` : ""}`;
  return { label, tooltip, meta };
}
