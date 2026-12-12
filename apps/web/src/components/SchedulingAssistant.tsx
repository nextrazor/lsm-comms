import type {
  AttendeeAvailabilityDTO,
  AvailabilityBlockDTO,
  AvailabilityBusyType,
  CalendarAvailabilityResponseDTO,
  ExchangeContactDTO,
  PublicUser,
  SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Tag,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import {
  formatZonedDateStr,
  formatZonedHM,
  getDayWindowInTimezone,
  parseDateInTimezone,
  shiftDateStr,
} from "../lib/dateTime";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import { ExchangeContactChipInput } from "./ui/ContactChipPicker";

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
    badgeClass: "border-emerald-500/30 bg-emerald-500/12 text-emerald-300",
    blockClass: "bg-emerald-500/15 border-emerald-500/30 text-emerald-200",
    legendSwatchClass: "bg-emerald-500/20 border border-emerald-500/45",
  },
  busy: {
    label: "Занят",
    shortLabel: "Занят",
    badgeClass: "border-blue-500/35 bg-blue-500/15 text-blue-300",
    blockClass: "bg-accent/90 border-blue-400/70 text-white",
    legendSwatchClass: "bg-accent/90 border border-blue-400/70",
  },
  tentative: {
    label: "Под вопросом",
    shortLabel: "Возможно",
    badgeClass: "border-amber-500/35 bg-amber-500/15 text-amber-300",
    blockClass: "bg-amber-500/25 border-amber-400/70 text-amber-100",
    legendSwatchClass: "bg-amber-500/30 border border-amber-400/70",
    striped: true,
  },
  oof: {
    label: "Нет на месте (OOF)",
    shortLabel: "Нет на месте",
    badgeClass: "border-purple-500/40 bg-purple-500/15 text-purple-300",
    blockClass: "bg-purple-600/80 border-purple-400/75 text-white",
    legendSwatchClass: "bg-purple-600/80 border border-purple-400/75",
  },
  working_elsewhere: {
    label: "Работает удалённо",
    shortLabel: "Удалённо",
    badgeClass: "border-cyan-500/35 bg-cyan-500/15 text-cyan-300",
    blockClass: "bg-cyan-500/20 border-cyan-400/65 border-dashed text-cyan-100",
    legendSwatchClass: "bg-cyan-500/20 border border-dashed border-cyan-400/65",
  },
  no_data: {
    label: "Нет данных",
    shortLabel: "Нет данных",
    badgeClass: "border-slate-500/30 bg-slate-500/15 text-slate-300",
    blockClass: "bg-slate-600/35 border-slate-400/45 text-slate-200",
    legendSwatchClass: "bg-slate-600/40 border border-slate-400/45",
    striped: true,
  },
};

const HATCH_BG_STYLE = {
  backgroundImage:
    "repeating-linear-gradient(135deg, rgba(255,255,255,0.12) 0px, rgba(255,255,255,0.12) 4px, transparent 4px, transparent 8px)",
};
const ATTENDEE_COL_W = 196;
const DURATION_QUICK = [
  { label: "30м", minutes: 30 },
  { label: "45м", minutes: 45 },
  { label: "1ч", minutes: 60 },
  { label: "1.5ч", minutes: 90 },
  { label: "2ч", minutes: 120 },
];
const EMPTY_EMAILS: string[] = [];

function withUniqueBlockKeys(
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

const minutesToHM = (total: number) => {
  const c = Math.max(0, Math.min(24 * 60, Math.round(total)));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};
const parseTimeToMinutes = (s: string) => {
  const m = /^(\d{2}):(\d{2})/.exec(s);
  return m ? Math.max(0, Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]))) : 540;
};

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
  const freeSlots = useMemo(
    () => (data?.suggestedSlots ?? []).filter((s) => s.allFree).slice(0, 4),
    [data],
  );
  if (error)
    return (
      <div
        data-testid="availability-strip-error"
        className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/35 px-3 py-2 text-[11px] text-rose-200"
      >
        <span className="truncate">Не удалось проверить занятость: {error}</span>
        {onOpenAssistant && (
          <button
            type="button"
            onClick={onOpenAssistant}
            className="shrink-0 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.12]"
          >
            Помощник
          </button>
        )}
      </div>
    );
  if (loading && !data)
    return (
      <div
        data-testid="availability-strip-loading"
        className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-surface-elevated px-3 py-2 text-[11px] text-fg-muted"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
        <span>Проверяем занятость участников...</span>
      </div>
    );
  if (!data || !summary) return null;

  const hasHard = summary.conflictCount > 0;
  const hasTent = !hasHard && summary.tentativeCount > 0;
  const toneCls = hasHard
    ? "border-rose-500/35 bg-rose-500/[0.09] text-rose-100"
    : hasTent
      ? "border-amber-500/35 bg-amber-500/[0.09] text-amber-100"
      : "border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-100";
  return (
    <div
      data-testid="availability-status-strip"
      className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 ${toneCls}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {loading ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
          ) : hasHard ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          ) : hasTent ? (
            <HelpCircle className="h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <div className="min-w-0">
            <div className="font-medium leading-snug">
              {hasHard
                ? `Конфликт в расписании: заняты ${summary.conflictCount} из ${summary.totalCount} участников`
                : hasTent
                  ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount} участников`
                  : `Все участники свободны (${summary.freeCount}/${summary.totalCount})`}
            </div>
            {conflicts.length > 0 && (
              <div className="mt-0.5 truncate text-[11px] opacity-85">
                {conflicts
                  .slice(0, 3)
                  .map((c) => `${c.displayName} (${BUSY_META[c.selectedSlotStatus].shortLabel})`)
                  .join(", ")}
                {conflicts.length > 3 ? ` +${conflicts.length - 3}` : ""}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {data.ewsUsed && (
            <span
              title="Данные объединены с Exchange / Outlook в реальном времени"
              className="hidden sm:inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-surface px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-surface-hover transition"
            >
              <CalendarClock className="h-3.5 w-3.5 text-accent" />
              <span>Помощник по планированию</span>
            </button>
          )}
        </div>
      </div>
      {showQuickSlots && (hasHard || hasTent) && freeSlots.length > 0 && onApplySlot && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
          <span className="inline-flex items-center gap-1 text-[11px] opacity-85">
            <Sparkles className="h-3 w-3 text-emerald-300" />
            Свободные окна:
          </span>
          {freeSlots.map((slot) => (
            <button
              key={slot.startAt}
              type="button"
              data-testid={`quick-free-slot-${formatZonedHM(slot.startAt, timezone)}`}
              onClick={() => onApplySlot(slot)}
              className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30 transition"
            >
              {formatZonedHM(slot.startAt, timezone)}–{formatZonedHM(slot.endAt, timezone)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface SchedulingAssistantProps {
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  timezone: string;
  participantIds: string[];
  extraEmails?: string[];
  onChangeExtraEmails?: (emails: string[]) => void;
  onChangeParticipants: (nextIds: string[]) => void;
  onChangeDate: (nextDateStr: string) => void;
  onChangeTime: (nextTimeStr: string) => void;
  onChangeDuration: (nextDurationMinutes: number) => void;
  excludeMeetingId?: string | null;
  excludeOccurrenceStartAt?: string | null;
  exchangeConnected?: boolean;
  externalData?: CalendarAvailabilityResponseDTO | null;
  externalLoading?: boolean;
  externalError?: string | null;
  onRequestRefresh?: (forceRefresh?: boolean) => void;
  onCreateMeetingFromSlot?: () => void;
  mode?: "embedded" | "standalone";
}

export function SchedulingAssistant({
  token,
  users,
  availableTags,
  currentUserId,
  dateStr,
  timeStr,
  durationMinutes,
  timezone,
  participantIds,
  extraEmails = EMPTY_EMAILS,
  onChangeExtraEmails,
  onChangeParticipants,
  onChangeDate,
  onChangeTime,
  onChangeDuration,
  excludeMeetingId = null,
  excludeOccurrenceStartAt = null,
  exchangeConnected = false,
  externalData,
  externalLoading,
  externalError,
  onRequestRefresh,
  onCreateMeetingFromSlot,
  mode = "embedded",
}: SchedulingAssistantProps) {
  const [showFullDay, setShowFullDay] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [resolvedNamesByEmail, setResolvedNamesByEmail] = useState<Record<string, string>>({});
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const isControlled = externalData !== undefined;
  const [internalData, setInternalData] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [internalLoading, setInternalLoading] = useState(false);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const handledRefreshTickRef = useRef(0);

  const dayWindow = useMemo(() => getDayWindowInTimezone(dateStr, timezone), [dateStr, timezone]);
  const proposedDate = useMemo(
    () => parseDateInTimezone(dateStr, timeStr, timezone),
    [dateStr, timeStr, timezone],
  );
  const participantIdsKey = JSON.stringify(participantIds);
  const extraEmailsKey = JSON.stringify(extraEmails);
  const stableParticipantIds = useMemo<string[]>(
    () => JSON.parse(participantIdsKey) as string[],
    [participantIdsKey],
  );
  const stableExtraEmails = useMemo<string[]>(
    () => JSON.parse(extraEmailsKey) as string[],
    [extraEmailsKey],
  );

  useEffect(() => {
    if (isControlled || !dayWindow) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setInternalLoading(true);
      setInternalError(null);
      const forceRefresh = refreshTick > handledRefreshTickRef.current;
      handledRefreshTickRef.current = refreshTick;
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dayWindow.from.toISOString(),
          to: dayWindow.to.toISOString(),
          userIds: stableParticipantIds,
          emails: stableExtraEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, durationMinutes || 60)),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: proposedDate ? proposedDate.toISOString() : null,
          excludeMeetingId,
          excludeOccurrenceStartAt,
          forceRefresh,
        });
        if (!cancelled) {
          setInternalData(res);
        }
      } catch (err) {
        if (!cancelled)
          setInternalError(err instanceof Error ? err.message : "Ошибка загрузки занятости");
      } finally {
        if (!cancelled) setInternalLoading(false);
      }
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    isControlled,
    token,
    dayWindow,
    stableParticipantIds,
    stableExtraEmails,
    durationMinutes,
    timezone,
    proposedDate,
    excludeMeetingId,
    excludeOccurrenceStartAt,
    refreshTick,
  ]);

  const data = isControlled ? externalData : internalData;
  const loading = isControlled ? Boolean(externalLoading) : internalLoading;
  const error = isControlled ? (externalError ?? null) : internalError;
  const handleRefresh = useCallback(() => {
    if (onRequestRefresh) onRequestRefresh(true);
    else setRefreshTick((t) => t + 1);
  }, [onRequestRefresh]);
  const startHour = showFullDay ? 0 : 8;
  const endHour = showFullDay ? 24 : 20;
  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const totalViewMin = endMin - startMin;
  const slotStep = 30;
  const slotCount = totalViewMin / slotStep;
  const slotWidthPx = showFullDay ? 28 : 34;
  const timelineWidthPx = slotCount * slotWidthPx;
  const selStart = useMemo(() => parseTimeToMinutes(timeStr), [timeStr]);
  const selDur = Math.max(5, Math.min(1440, durationMinutes || 60));
  const selEnd = selStart + selDur;

  const selectionOverlay = useMemo(() => {
    const cs = Math.max(startMin, selStart);
    const ce = Math.min(endMin, selEnd);
    return ce <= cs
      ? null
      : {
          leftPct: ((cs - startMin) / totalViewMin) * 100,
          widthPct: ((ce - cs) / totalViewMin) * 100,
        };
  }, [selStart, selEnd, startMin, endMin, totalViewMin]);

  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [endHour, startHour],
  );
  const slotMinutes = useMemo(
    () => Array.from({ length: slotCount }, (_, i) => startMin + i * slotStep),
    [slotCount, startMin],
  );
  const lastScrolledDateRef = useRef(dateStr);

  useEffect(() => {
    lastScrolledDateRef.current = dateStr;
    const scroller = timelineScrollRef.current;
    if (!scroller || !selectionOverlay) return;
    const visW = Math.max(0, scroller.clientWidth - ATTENDEE_COL_W);
    if (visW <= 0) return;
    const center =
      ATTENDEE_COL_W +
      ((selectionOverlay.leftPct + selectionOverlay.widthPct / 2) / 100) * timelineWidthPx;
    scroller.scrollTo({
      left: Math.max(0, center - ATTENDEE_COL_W - visW / 2),
      behavior: "smooth",
    });
  }, [dateStr, selectionOverlay, timelineWidthPx]);

  const attendees = data?.attendees ?? [];
  const summary = data?.proposedSummary ?? null;
  const suggestedSlots = data?.suggestedSlots ?? [];
  const summarySlots = useMemo(() => {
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
      const ss = baseMs + minuteOfDay * 60_000;
      const se = ss + slotStep * 60_000;
      let freeCount = 0;
      let worst = "free" as AvailabilityBusyType;
      for (const att of attendees) {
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
      };
    });
  }, [dayWindow, slotCount, startMin, attendees]);

  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);
  const addableColleagues = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return users
      .filter((u) => u.id !== currentUserId && !participantSet.has(u.id))
      .filter(
        (u) =>
          !q ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false),
      )
      .slice(0, 50);
  }, [users, currentUserId, participantSet, addSearch]);

  const applySlot = (slot: SuggestedTimeSlotDTO) => {
    const d = new Date(slot.startAt);
    if (Number.isFinite(d.getTime())) {
      onChangeDate(formatZonedDateStr(d, timezone));
      onChangeTime(formatZonedHM(slot.startAt, timezone));
    }
  };
  const findNextFree = () => {
    const f =
      suggestedSlots.find((s) => s.allFree && s.withinWorkingHours) ??
      suggestedSlots.find((s) => s.allFree);
    if (f) applySlot(f);
    else onChangeDate(shiftDateStr(dateStr, 1));
  };
  const getBlockGeom = (b: AvailabilityBlockDTO) => {
    if (!dayWindow) return null;
    const baseMs = dayWindow.from.getTime();
    const vs = baseMs + startMin * 60_000;
    const ve = baseMs + endMin * 60_000;
    const bs = Math.max(vs, Date.parse(b.startAt));
    const be = Math.min(ve, Date.parse(b.endAt));
    return be <= bs
      ? null
      : {
          leftPct: ((bs - vs) / (totalViewMin * 60_000)) * 100,
          widthPct: Math.max(0.8, ((be - bs) / (totalViewMin * 60_000)) * 100),
        };
  };

  const tone = !summary
    ? "sky"
    : summary.conflictCount > 0
      ? "rose"
      : summary.tentativeCount > 0
        ? "amber"
        : "emerald";
  const selBorderCls =
    tone === "emerald"
      ? "border-emerald-400/90 bg-emerald-400/[0.11]"
      : tone === "amber"
        ? "border-amber-400/90 bg-amber-400/[0.12]"
        : tone === "rose"
          ? "border-rose-400/90 bg-rose-500/[0.13]"
          : "border-sky-400/90 bg-sky-400/[0.11]";
  const selPillCls =
    tone === "emerald"
      ? "bg-emerald-500 text-slate-950"
      : tone === "amber"
        ? "bg-amber-400 text-slate-950"
        : tone === "rose"
          ? "bg-rose-500 text-white"
          : "bg-sky-500 text-white";
  const todayStr = useMemo(() => formatZonedDateStr(new Date(), timezone), [timezone]);

  return (
    <div
      data-testid="scheduling-assistant"
      className={`flex flex-col gap-3 ${mode === "standalone" ? "flex-1 min-h-0 p-3 sm:p-4" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 items-center gap-0.5 rounded-lg border border-white/[0.08] bg-canvas p-0.5">
            <button
              type="button"
              data-testid="sa-prev-day-btn"
              onClick={() => onChangeDate(shiftDateStr(dateStr, -1))}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
              aria-label="Предыдущий день"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <input
              type="date"
              data-testid="sa-date-input"
              value={dateStr}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="h-7 bg-transparent px-1.5 text-xs font-medium text-slate-100 tabular-nums focus:outline-none"
            />
            <button
              type="button"
              data-testid="sa-today-btn"
              onClick={() => onChangeDate(todayStr)}
              className="h-7 rounded-md px-2 text-[11px] font-medium text-slate-300 hover:bg-white/[0.08] hover:text-white transition"
            >
              Сегодня
            </button>
            <button
              type="button"
              data-testid="sa-next-day-btn"
              onClick={() => onChangeDate(shiftDateStr(dateStr, 1))}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
              aria-label="Следующий день"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-canvas px-2.5">
            <input
              type="time"
              data-testid="sa-time-input"
              value={timeStr}
              onChange={(e) => e.target.value && onChangeTime(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-100 tabular-nums focus:outline-none"
            />
            <span className="text-[11px] text-slate-500">–</span>
            <span className="text-xs font-medium text-slate-400 tabular-nums">
              {minutesToHM(selEnd)}
            </span>
          </div>
          <div className="lsm-segment-track flex h-8 items-center gap-0.5 rounded-lg p-0.5">
            {DURATION_QUICK.map((d) => (
              <button
                key={d.minutes}
                type="button"
                data-testid={`sa-duration-${d.minutes}`}
                onClick={() => onChangeDuration(d.minutes)}
                className={`h-7 rounded-md px-2 text-[11px] font-medium transition ${selDur === d.minutes ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"}`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="sa-toggle-fullday"
            onClick={() => setShowFullDay((v) => !v)}
            className={`h-8 rounded-lg border px-2.5 text-[11px] font-medium tabular-nums transition ${showFullDay ? "border-accent/50 bg-accent/15 text-blue-300" : "border-white/[0.08] bg-canvas text-slate-300 hover:bg-white/[0.06]"}`}
          >
            {showFullDay ? "00:00–24:00" : "08:00–20:00"}
          </button>
          <button
            type="button"
            data-testid="sa-find-free-btn"
            onClick={findNextFree}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 transition"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Автоподбор</span>
          </button>
          <button
            type="button"
            data-testid="sa-refresh-btn"
            disabled={loading}
            onClick={handleRefresh}
            title="Обновить занятость (LSM.Comms + Exchange EWS)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-canvas text-slate-300 hover:bg-white/[0.08] hover:text-white disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-accent" : ""}`} />
          </button>
          {onCreateMeetingFromSlot && (
            <button
              type="button"
              data-testid="sa-create-meeting-btn"
              onClick={onCreateMeetingFromSlot}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Создать встречу</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            Календарь LSM.Comms
          </span>
          <span className="text-slate-600">·</span>
          {data?.ewsUsed ? (
            <span
              data-testid="sa-ews-live-badge"
              className="inline-flex items-center gap-1 text-emerald-400"
            >
              <Server className="h-3 w-3" />
              Exchange Free/Busy (Live EWS)
            </span>
          ) : exchangeConnected ? (
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Server className="h-3 w-3" />
              Exchange: кэш / ожидание EWS
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Server className="h-3 w-3" />
              Exchange не подключён
            </span>
          )}
        </div>
        <span className="hidden sm:inline text-[11px] text-slate-500">
          Клик по ячейке выбирает начало · {timezone}
        </span>
      </div>

      {data?.ewsWarning && (
        <div
          data-testid="sa-ews-warning"
          className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Exchange EWS временно недоступен ({data.ewsWarning}). Показана занятость из календаря
            LSM.Comms и локального кэша.
          </span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div
        className={`grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_264px] ${mode === "standalone" ? "flex-1 min-h-0" : ""}`}
      >
        <div className="flex min-w-0 flex-col rounded-xl border border-white/[0.08] bg-surface">
          <div
            ref={timelineScrollRef}
            className="lsm-scroll relative min-h-[240px] flex-1 overflow-x-auto overflow-y-auto rounded-t-xl"
          >
            <div style={{ width: `${ATTENDEE_COL_W + timelineWidthPx}px`, minWidth: "100%" }}>
              <div className="sticky top-0 z-20 flex border-b border-white/[0.08] bg-surface-elevated">
                <div
                  style={{ width: `${ATTENDEE_COL_W}px` }}
                  className="sticky left-0 z-30 flex shrink-0 items-center justify-between border-r border-white/[0.08] bg-surface-elevated px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-accent" />
                    Участники ({attendees.length})
                  </span>
                  {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />}
                </div>
                <div
                  className="relative flex select-none"
                  style={{ width: `${timelineWidthPx}px` }}
                >
                  {hours.map((hour) => (
                    <div
                      key={hour}
                      style={{ width: `${slotWidthPx * 2}px` }}
                      className="shrink-0 border-r border-white/[0.06] px-1.5 py-2 text-[11px] font-medium text-slate-400 tabular-nums"
                    >
                      {String(hour).padStart(2, "0")}:00
                    </div>
                  ))}
                  {selectionOverlay && (
                    <div
                      style={{
                        left: `${selectionOverlay.leftPct + selectionOverlay.widthPct / 2}%`,
                      }}
                      className="pointer-events-none absolute inset-y-0 z-10 flex -translate-x-1/2 items-center justify-center"
                    >
                      <span
                        data-testid="sa-selection-badge"
                        className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-bold shadow-sm tabular-nums ${selPillCls}`}
                      >
                        {minutesToHM(selStart)}–{minutesToHM(selEnd)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="relative">
                <div
                  data-testid="sa-summary-row"
                  className="flex border-b border-white/[0.08] bg-surface-elevated/65"
                >
                  <div
                    style={{ width: `${ATTENDEE_COL_W}px` }}
                    className="sticky left-0 z-10 flex shrink-0 items-center justify-between gap-2 border-r border-white/[0.08] bg-surface-elevated px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">Все участники</div>
                      <div className="text-[10px] text-slate-400">Сводная занятость</div>
                    </div>
                    {summary && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${summary.conflictCount > 0 ? "border-rose-500/40 bg-rose-500/15 text-rose-300" : summary.tentativeCount > 0 ? "border-amber-500/40 bg-amber-500/15 text-amber-300" : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"}`}
                      >
                        {summary.freeCount}/{summary.totalCount}
                      </span>
                    )}
                  </div>
                  <div className="relative flex h-11" style={{ width: `${timelineWidthPx}px` }}>
                    {summarySlots.map((c) => {
                      const bg =
                        c.totalCount === 0
                          ? ""
                          : c.worst === "oof"
                            ? "bg-purple-500/30"
                            : c.worst === "busy"
                              ? "bg-rose-500/22"
                              : c.worst === "tentative"
                                ? "bg-amber-500/18"
                                : "bg-emerald-500/[0.08]";
                      return (
                        <button
                          key={c.slotIdx}
                          type="button"
                          data-testid={`sa-slot-${minutesToHM(c.minuteOfDay)}`}
                          onClick={() => onChangeTime(minutesToHM(c.minuteOfDay))}
                          title={`${minutesToHM(c.minuteOfDay)}–${minutesToHM(c.minuteOfDay + slotStep)}: свободны ${c.freeCount} из ${c.totalCount}`}
                          style={{ width: `${slotWidthPx}px` }}
                          className={`h-full shrink-0 border-r transition hover:bg-blue-400/20 ${c.slotIdx % 2 === 1 ? "border-white/[0.07]" : "border-white/[0.03]"} ${bg}`}
                        />
                      );
                    })}
                  </div>
                </div>

                {attendees.map((att: AttendeeAvailabilityDTO) => {
                  const st = BUSY_META[att.selectedSlotStatus];
                  const isWd = dayWindow
                    ? att.workingHours.daysOfWeek.includes(dayWindow.isoWeekday)
                    : true;
                  const whS = isWd ? att.workingHours.startMinutes : endMin;
                  const whE = isWd ? att.workingHours.endMinutes : startMin;
                  const nwLeft = Math.max(
                    0,
                    Math.min(100, ((whS - startMin) / totalViewMin) * 100),
                  );
                  const nwRightStart = Math.max(
                    0,
                    Math.min(100, ((whE - startMin) / totalViewMin) * 100),
                  );
                  const nwRight = Math.max(0, 100 - nwRightStart);
                  const dispName =
                    (att.email && resolvedNamesByEmail[att.email.toLowerCase()]) || att.displayName;
                  const rowKey = att.userId ?? att.email ?? att.key;
                  return (
                    <div
                      key={att.key}
                      data-testid={`sa-attendee-row-${rowKey}`}
                      className="group flex border-b border-white/[0.06] last:border-b-0 hover:bg-white/[0.02]"
                    >
                      <div
                        style={{ width: `${ATTENDEE_COL_W}px` }}
                        className="sticky left-0 z-10 flex shrink-0 items-center justify-between gap-1.5 border-r border-white/[0.08] bg-surface px-2.5 py-2 group-hover:bg-surface-hover"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(dispName)}`}
                          >
                            {getInitials(dispName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-xs font-medium text-slate-100">
                                {dispName}
                              </span>
                              {att.isOrganizer && (
                                <span className="shrink-0 rounded bg-blue-500/20 px-1 py-0.5 text-[9px] font-semibold leading-none text-blue-300">
                                  Вы
                                </span>
                              )}
                              {att.isExternalMailbox && (
                                <span className="shrink-0 rounded bg-cyan-500/20 px-1 py-0.5 text-[9px] font-semibold leading-none text-cyan-200">
                                  Outlook
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1">
                              <span
                                data-testid={`sa-attendee-status-${rowKey}`}
                                className={`inline-block rounded-full border px-1.5 py-0 text-[9px] font-semibold leading-4 ${st.badgeClass}`}
                              >
                                {st.shortLabel}
                              </span>
                              {att.sourceFlags.exchangeEws && !att.ewsError && (
                                <span
                                  title="Синхронизировано с Exchange EWS"
                                  className="text-[9px] text-cyan-400/90"
                                >
                                  EWS
                                </span>
                              )}
                              {att.ewsError && (
                                <span title={att.ewsError} className="text-[9px] text-amber-400">
                                  ⚠
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {!att.isOrganizer && (
                          <button
                            type="button"
                            onClick={() => {
                              if (att.userId)
                                onChangeParticipants(
                                  participantIds.filter((id) => id !== att.userId),
                                );
                              else if (att.email && onChangeExtraEmails)
                                onChangeExtraEmails(
                                  extraEmails.filter(
                                    (e) => e.toLowerCase() !== att.email!.toLowerCase(),
                                  ),
                                );
                            }}
                            title={`Убрать ${att.displayName}`}
                            className="shrink-0 rounded-md p-1 text-slate-500 opacity-70 hover:bg-white/[0.08] hover:text-rose-400 hover:opacity-100 transition"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <div
                        className="relative flex h-[52px]"
                        style={{ width: `${timelineWidthPx}px` }}
                      >
                        {nwLeft > 0 && (
                          <div
                            style={{ left: "0%", width: `${nwLeft}%` }}
                            className="lsm-nonworking-hatch pointer-events-none absolute inset-y-0"
                          />
                        )}
                        {nwRight > 0 && (
                          <div
                            style={{ left: `${nwRightStart}%`, width: `${nwRight}%` }}
                            className="lsm-nonworking-hatch pointer-events-none absolute inset-y-0"
                          />
                        )}
                        {slotMinutes.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => onChangeTime(minutesToHM(m))}
                            style={{ width: `${slotWidthPx}px` }}
                            className={`h-full shrink-0 border-r transition hover:bg-blue-400/15 ${(m / slotStep) % 2 === 1 ? "border-white/[0.06]" : "border-white/[0.025]"}`}
                            aria-label={`Выбрать ${minutesToHM(m)}`}
                          />
                        ))}
                        {withUniqueBlockKeys(att.blocks).map(({ key: blockKey, block }) => {
                          const geom = getBlockGeom(block);
                          if (!geom) return null;
                          const bm = BUSY_META[block.busyType];
                          const sHM = formatZonedHM(block.startAt, timezone);
                          const eHM = formatZonedHM(block.endAt, timezone);
                          const src =
                            block.source === "exchange_ews"
                              ? "Exchange / Outlook"
                              : block.source === "exchange_cache"
                                ? "Outlook (кэш)"
                                : "LSM.Comms";
                          const lbl = block.subject
                            ? block.subject
                            : block.isPrivate
                              ? "Личное событие"
                              : bm.shortLabel;
                          return (
                            <div
                              key={blockKey}
                              data-testid="sa-busy-block"
                              data-busy-type={block.busyType}
                              data-source={block.source}
                              style={{
                                left: `${geom.leftPct}%`,
                                width: `${geom.widthPct}%`,
                                ...(bm.striped ? HATCH_BG_STYLE : {}),
                              }}
                              title={`${lbl}\n${sHM} – ${eHM} • ${bm.label}\nИсточник: ${src}${block.location ? `\nМесто: ${block.location}` : ""}`}
                              className={`pointer-events-none absolute top-1.5 bottom-1.5 z-[5] flex items-center overflow-hidden rounded-md border px-1.5 text-[10px] font-medium shadow-sm ${bm.blockClass}`}
                            >
                              <span className="truncate">{lbl}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {selectionOverlay && (
                  <div
                    className="pointer-events-none absolute inset-y-0 z-10"
                    style={{
                      left: `calc(${ATTENDEE_COL_W}px + (${selectionOverlay.leftPct} * ${timelineWidthPx}px / 100))`,
                      width: `calc(${selectionOverlay.widthPct} * ${timelineWidthPx}px / 100)`,
                    }}
                  >
                    <div className={`h-full w-full border-x-2 ${selBorderCls}`} />
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-b-xl border-t border-white/[0.08] bg-surface-elevated px-3 py-2.5 space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="relative min-w-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  data-testid="sa-add-participant-search"
                  value={addSearch}
                  onFocus={() => setAddMenuOpen(true)}
                  onChange={(e) => {
                    setAddSearch(e.target.value);
                    setAddMenuOpen(true);
                  }}
                  placeholder="Добавить участника из каталога..."
                  className="h-8 w-full rounded-lg border border-white/[0.09] bg-canvas pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-accent focus:outline-none"
                />
                {addMenuOpen && (addSearch.trim() || addableColleagues.length > 0) && (
                  <div className="absolute bottom-full left-0 right-0 z-40 mb-1.5 max-h-48 overflow-y-auto rounded-xl border border-white/[0.12] bg-surface p-1.5 shadow-2xl">
                    <div className="flex items-center justify-between px-2 py-1 text-[10px] text-slate-400">
                      <span>Добавить коллегу в расписание</span>
                      <button
                        type="button"
                        onClick={() => setAddMenuOpen(false)}
                        className="text-slate-400 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    {addableColleagues.length === 0 ? (
                      <div className="px-2 py-3 text-center text-[11px] text-slate-500">
                        Все подходящие сотрудники уже добавлены
                      </div>
                    ) : (
                      addableColleagues.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          data-testid={`sa-add-user-${u.id}`}
                          onClick={() => {
                            onChangeParticipants([...participantIds, u.id]);
                            setAddSearch("");
                            setAddMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-surface-hover hover:text-white transition"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                            >
                              {getInitials(u.displayName)}
                            </div>
                            <span className="truncate">{u.displayName}</span>
                            {u.email && (
                              <span className="truncate text-[10px] text-slate-500">{u.email}</span>
                            )}
                          </div>
                          <Plus className="h-3.5 w-3.5 shrink-0 text-accent" />
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              {onChangeExtraEmails && (
                <ExchangeContactChipInput
                  token={token}
                  exchangeConnected={exchangeConnected}
                  users={users}
                  currentUserId={currentUserId}
                  selectedParticipantIds={participantIds}
                  selectedEmails={extraEmails}
                  onAddEmail={(email: string, contact?: ExchangeContactDTO) => {
                    const cleaned = email.trim().toLowerCase();
                    if (!cleaned) return;
                    if (contact?.displayName && contact.displayName !== cleaned)
                      setResolvedNamesByEmail((p) => ({ ...p, [cleaned]: contact.displayName }));
                    if (!extraEmails.some((e) => e.toLowerCase() === cleaned))
                      onChangeExtraEmails([...extraEmails, cleaned]);
                  }}
                  onSelectRegisteredUser={(uid) => {
                    if (!participantSet.has(uid)) onChangeParticipants([...participantIds, uid]);
                  }}
                  placeholder={
                    exchangeConnected
                      ? "Адресная книга Exchange / переговорная..."
                      : "Email коллеги из Outlook..."
                  }
                  buttonLabel="Добавить"
                  dropdownDirection="up"
                  inputTestId="sa-external-email-input"
                  addButtonTestId="sa-external-email-add-btn"
                  className="min-w-0"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              {availableTags.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] text-slate-500">
                    <Tag className="h-2.5 w-2.5" />
                    Отделы:
                  </span>
                  {availableTags.slice(0, 6).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        const m = users
                          .filter(
                            (u) =>
                              u.id !== currentUserId &&
                              u.tags?.some((t) => t.toLowerCase() === tag.toLowerCase()),
                          )
                          .map((u) => u.id);
                        if (m.length > 0)
                          onChangeParticipants(Array.from(new Set([...participantIds, ...m])));
                      }}
                      className={`rounded-full border px-2 py-0 text-[10px] font-medium transition hover:brightness-110 ${getTagBadgeClass(tag)}`}
                    >
                      +{tag}
                    </button>
                  ))}
                </div>
              ) : (
                <div />
              )}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-400">
                {(
                  ["free", "busy", "tentative", "oof", "working_elsewhere", "no_data"] as const
                ).map((bt) => (
                  <span key={bt} className="inline-flex items-center gap-1">
                    <span
                      className={`inline-block h-2.5 w-3.5 rounded-[3px] ${BUSY_META[bt].legendSwatchClass}`}
                      style={BUSY_META[bt].striped ? HATCH_BG_STYLE : undefined}
                    />
                    <span>{BUSY_META[bt].shortLabel}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-surface">
          <div className="space-y-2 border-b border-white/[0.08] bg-surface-elevated px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <CalendarClock className="h-3.5 w-3.5 text-accent" />
                Выбранный слот
              </span>
              <span className="text-xs font-bold text-white tabular-nums">
                {minutesToHM(selStart)}–{minutesToHM(selEnd)}
              </span>
            </div>
            {summary ? (
              <div
                data-testid="sa-selected-summary"
                className={`rounded-lg border px-2.5 py-2 text-[11px] ${summary.conflictCount > 0 ? "border-rose-500/35 bg-rose-500/10 text-rose-200" : summary.tentativeCount > 0 ? "border-amber-500/35 bg-amber-500/10 text-amber-200" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"}`}
              >
                <div className="font-semibold">
                  {summary.conflictCount > 0
                    ? `Конфликт у ${summary.conflictCount} из ${summary.totalCount}`
                    : summary.tentativeCount > 0
                      ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount}`
                      : `Все ${summary.totalCount} участников свободны`}
                </div>
                {summary.conflictCount > 0 || summary.tentativeCount > 0 ? (
                  <div className="mt-1 space-y-0.5 text-[10px] opacity-90">
                    {attendees
                      .filter(
                        (a) =>
                          a.selectedSlotStatus === "busy" ||
                          a.selectedSlotStatus === "oof" ||
                          a.selectedSlotStatus === "tentative",
                      )
                      .slice(0, 4)
                      .map((a) => (
                        <div key={a.key} className="truncate">
                          • {a.displayName} — {BUSY_META[a.selectedSlotStatus].label}
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="mt-0.5 text-[10px] opacity-85">
                    Пересечений в LSM.Comms{data?.ewsUsed ? " и Exchange" : ""} не найдено
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">Загрузка расписания...</div>
            )}
          </div>
          <div className="flex flex-1 min-h-0 flex-col">
            <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                Подходящее время
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">{selDur} мин</span>
            </div>
            <div
              className={`lsm-scroll flex-1 overflow-y-auto px-2.5 pb-2.5 space-y-1.5 ${mode === "embedded" ? "max-h-[290px]" : "max-h-[300px] lg:max-h-none"}`}
            >
              {suggestedSlots.length === 0 ? (
                <div className="rounded-lg border border-white/[0.06] bg-canvas p-4 text-center text-xs text-slate-500">
                  {loading
                    ? "Ищем свободные окна..."
                    : "На этот день нет подходящих слотов. Попробуйте другой день или уменьшите длительность."}
                </div>
              ) : (
                suggestedSlots.map((slot) => {
                  const startHM = formatZonedHM(slot.startAt, timezone);
                  const endHM = formatZonedHM(slot.endAt, timezone);
                  const active = startHM === timeStr;
                  return (
                    <button
                      key={slot.startAt}
                      type="button"
                      data-testid={`sa-suggested-slot-${startHM}`}
                      data-all-free={slot.allFree ? "true" : "false"}
                      onClick={() => applySlot(slot)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${active ? "border-accent bg-accent/15 text-white" : slot.allFree ? "border-white/[0.08] bg-canvas text-slate-100 hover:border-emerald-400/45 hover:bg-emerald-500/[0.06]" : "border-white/[0.06] bg-canvas/70 text-slate-300 hover:bg-white/[0.05]"}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                          <span>
                            {startHM} – {endHM}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 text-accent" />}
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-slate-400">
                          {slot.allFree
                            ? slot.withinWorkingHours
                              ? "Рабочие часы · без конфликтов"
                              : "Вне рабочих часов · без конфликтов"
                            : `Конфликт: ${slot.conflictAttendees.map((c) => c.displayName).join(", ")}`}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${slot.allFree ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300" : "border-amber-500/35 bg-amber-500/12 text-amber-300"}`}
                      >
                        {slot.availableCount}/{slot.totalCount}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
