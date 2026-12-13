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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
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
import { AvailabilityStatusStrip, BUSY_META } from "./AvailabilityStatusStrip";
import { ExchangeContactChipInput } from "./ui/ContactChipPicker";

export { AvailabilityStatusStrip, BUSY_META };

const HATCH_BG_STYLE = {
  backgroundImage:
    "repeating-linear-gradient(135deg, rgba(255,255,255,0.12) 0px, rgba(255,255,255,0.12) 4px, transparent 4px, transparent 8px)",
};
const ATTENDEE_COL_W = 196;
const DURATION_QUICK = [
  { label: "15 м", minutes: 15 },
  { label: "30 м", minutes: 30 },
  { label: "45 м", minutes: 45 },
  { label: "1 ч", minutes: 60 },
  { label: "1.5 ч", minutes: 90 },
  { label: "2 ч", minutes: 120 },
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
  onOpenExchangeSettings?: () => void;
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
  onOpenExchangeSettings,
  externalData,
  externalLoading,
  externalError,
  onRequestRefresh,
  onCreateMeetingFromSlot,
  mode = "embedded",
}: SchedulingAssistantProps) {
  const [showFullDay, setShowFullDay] = useState(false);
  const [showAllSlots, setShowAllSlots] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [deptOpen, setDeptOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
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
  const selStart = useMemo(() => parseTimeToMinutes(timeStr), [timeStr]);
  const selDur = Math.max(5, Math.min(1440, durationMinutes || 60));
  const selEnd = selStart + selDur;
  const effectiveFullDay = showFullDay || selStart < 8 * 60 || selEnd > 20 * 60;
  const startHour = effectiveFullDay ? 0 : 8;
  const endHour = effectiveFullDay ? 24 : 20;
  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const totalViewMin = endMin - startMin;
  const slotStep = 30;
  const slotCount = totalViewMin / slotStep;
  const slotWidthPx = effectiveFullDay ? 28 : 21;
  const timelineWidthPx = slotCount * slotWidthPx;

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
    const hourWidthPx = slotWidthPx * 2;
    if (!effectiveFullDay && selStart <= 13 * 60) {
      scroller.scrollTo({ left: 0, behavior: "auto" });
      return;
    }
    const targetLeft =
      ((selectionOverlay.leftPct + selectionOverlay.widthPct / 2) / 100) * timelineWidthPx -
      visW / 2;
    const snappedLeft = Math.max(0, Math.floor(targetLeft / hourWidthPx) * hourWidthPx);
    scroller.scrollTo({ left: snappedLeft, behavior: "auto" });
  }, [dateStr, effectiveFullDay, selStart, selectionOverlay, slotWidthPx, timelineWidthPx]);

  const attendees = data?.attendees ?? [];
  const summary = data?.proposedSummary ?? null;
  const rawSuggestedSlots = data?.suggestedSlots ?? [];
  const suggestedSlots = useMemo(() => {
    if (showFullDay) return rawSuggestedSlots;
    const inDayWindow = rawSuggestedSlots.filter((s) => {
      const m = parseTimeToMinutes(formatZonedHM(s.startAt, timezone));
      return m >= 8 * 60 && m < 20 * 60;
    });
    return inDayWindow.length > 0 ? inDayWindow : rawSuggestedSlots;
  }, [rawSuggestedSlots, showFullDay, timezone]);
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
      let anyWorking = attendees.length === 0;
      let worst = "free" as AvailabilityBusyType;
      for (const att of attendees) {
        const isWd = att.workingHours.daysOfWeek.includes(dayWindow.isoWeekday);
        if (
          isWd &&
          minuteOfDay >= att.workingHours.startMinutes &&
          minuteOfDay + slotStep <= att.workingHours.endMinutes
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
          ? "border border-rose-500/50 bg-rose-500/20 text-rose-200"
          : "bg-sky-500 text-white";
  const todayStr = useMemo(() => formatZonedDateStr(new Date(), timezone), [timezone]);

  return (
    <div
      data-testid="scheduling-assistant"
      className={`flex flex-col gap-3 ${mode === "standalone" ? "flex-1 min-h-0 p-3 sm:p-4" : ""}`}
    >
      <div className="space-y-2 rounded-xl border border-white/[0.08] bg-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 items-center gap-0.5 rounded-lg border border-white/[0.08] bg-canvas p-0.5">
              <button
                type="button"
                data-testid="sa-prev-day-btn"
                onClick={() => onChangeDate(shiftDateStr(dateStr, -1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
                aria-label="Предыдущий день"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="date"
                data-testid="sa-date-input"
                value={dateStr}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                className="h-7 w-[131px] bg-transparent px-1 text-xs font-medium text-slate-100 tabular-nums focus:outline-none"
              />
              <button
                type="button"
                data-testid="sa-today-btn"
                onClick={() => onChangeDate(todayStr)}
                className="h-6.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2 text-[11px] font-medium text-slate-200 hover:bg-white/[0.1] hover:text-white transition"
              >
                Сегодня
              </button>
              <button
                type="button"
                data-testid="sa-next-day-btn"
                onClick={() => onChangeDate(shiftDateStr(dateStr, 1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
                aria-label="Следующий день"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="time"
                data-testid="sa-time-input"
                value={timeStr}
                onChange={(e) => e.target.value && onChangeTime(e.target.value)}
                className="h-8 w-[122px] rounded-lg border border-white/[0.08] bg-canvas px-2 text-xs font-semibold text-slate-100 tabular-nums focus:border-accent focus:outline-none"
              />
              <span className="text-xs font-medium text-slate-300 tabular-nums">
                – {minutesToHM(selEnd)}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="sa-toggle-fullday"
              onClick={() => setShowFullDay((v) => !v)}
              title="Переключить диапазон часов (рабочие / сутки)"
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium tabular-nums whitespace-nowrap transition ${effectiveFullDay ? "border-accent/50 bg-accent/15 text-blue-300" : "border-white/[0.08] bg-canvas text-slate-300 hover:bg-white/[0.06]"}`}
            >
              <Clock className="h-3 w-3 opacity-75" />
              <span>{effectiveFullDay ? "00–24" : "08–20"}</span>
              <ChevronDown
                className={`h-3 w-3 opacity-60 transition-transform ${effectiveFullDay ? "rotate-180" : ""}`}
              />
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-fg-muted">Длительность:</span>
            <div className="lsm-segment-track flex h-7 items-center gap-0.5 rounded-lg p-0.5">
              {DURATION_QUICK.map((d) => (
                <button
                  key={d.minutes}
                  type="button"
                  data-testid={`sa-duration-${d.minutes}`}
                  onClick={() => onChangeDuration(d.minutes)}
                  className={`h-6 rounded-md px-2 text-[11px] font-medium whitespace-nowrap transition ${selDur === d.minutes ? "bg-accent text-white shadow-xs" : "text-slate-300 hover:text-white"}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-fg-secondary">
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              LSM.Comms
            </span>
            {data?.ewsUsed ? (
              <span
                data-testid="sa-ews-live-badge"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-emerald-300"
              >
                <Server className="h-3 w-3" />
                Exchange (Live EWS)
              </span>
            ) : exchangeConnected ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                <Server className="h-3 w-3" />
                Exchange: кэш
              </span>
            ) : onOpenExchangeSettings ? (
              <button
                type="button"
                onClick={onOpenExchangeSettings}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas/70 px-2 py-0.5 text-fg-secondary hover:border-accent/45 hover:text-fg transition cursor-pointer"
                title="Открыть настройки подключения Exchange / Outlook"
              >
                <Server className="h-3 w-3 text-fg-muted" />
                <span>Exchange не подключён</span>
                <span className="font-semibold text-accent">Подключить</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-fg-secondary">
                <Server className="h-3 w-3 text-fg-muted" />
                Exchange не подключён
              </span>
            )}
            {dayWindow && dayWindow.isoWeekday >= 6 && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                Выходной
              </span>
            )}
            <span className="rounded-md bg-tint px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
              {timezone}
            </span>
          </div>
        </div>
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
        className={`grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_264px] ${mode === "standalone" ? "flex-1 min-h-0" : "items-start"}`}
      >
        <div className="flex min-w-0 flex-col rounded-xl border border-white/[0.08] bg-surface">
          <div
            ref={timelineScrollRef}
            className="lsm-scroll relative overflow-x-auto overflow-y-auto rounded-t-xl"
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
                  className="relative flex flex-col select-none"
                  style={{ width: `${timelineWidthPx}px` }}
                >
                  <div className="relative h-7 border-b border-white/[0.05] bg-surface-subtle/60">
                    {selectionOverlay && (
                      <div
                        style={{
                          left: `${selectionOverlay.leftPct + selectionOverlay.widthPct / 2}%`,
                        }}
                        className="pointer-events-none absolute inset-y-0 z-10 flex -translate-x-1/2 items-center justify-center"
                      >
                        <span
                          data-testid="sa-selection-badge"
                          className={`whitespace-nowrap rounded px-1.5 py-0 text-[10px] font-bold leading-4 shadow-xs tabular-nums ${selPillCls}`}
                        >
                          {minutesToHM(selStart)}–{minutesToHM(selEnd)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex">
                    {hours.map((hour, idx) => (
                      <div
                        key={hour}
                        style={{ width: `${slotWidthPx * 2}px` }}
                        className={`shrink-0 ${idx > 0 ? "border-l border-white/[0.16]" : ""} pl-1.5 py-1.5 text-left text-[10.5px] font-medium text-fg-secondary tabular-nums`}
                      >
                        {String(hour).padStart(2, "0")}:00
                      </div>
                    ))}
                  </div>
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
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${summary.conflictCount > 0 ? "border-rose-400/55 bg-rose-500/20 text-rose-200" : summary.tentativeCount > 0 ? "border-amber-400/50 bg-amber-500/20 text-amber-200" : "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"}`}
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
                                : c.worst === "no_data"
                                  ? "bg-slate-500/12"
                                  : c.allNonWorking
                                    ? "lsm-nonworking-hatch opacity-80"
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
                                <span className="shrink-0 rounded border border-line-strong bg-tint-strong px-1.5 py-0.5 text-[9px] font-semibold leading-none text-fg-secondary">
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
                            className="shrink-0 rounded-md p-1 text-fg-secondary hover:bg-rose-500/15 hover:text-rose-400 transition"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <div
                        className="relative flex h-[52px]"
                        style={{ width: `${timelineWidthPx}px` }}
                      >
                        {isWd && nwLeft > 0 && (
                          <div
                            style={{ left: "0%", width: `${nwLeft}%` }}
                            className="lsm-nonworking-hatch pointer-events-none absolute inset-y-0 opacity-90"
                          />
                        )}
                        {isWd && nwRight > 0 && (
                          <div
                            style={{ left: `${nwRightStart}%`, width: `${nwRight}%` }}
                            className="lsm-nonworking-hatch pointer-events-none absolute inset-y-0 opacity-90"
                          />
                        )}
                        {!isWd && (
                          <div className="pointer-events-none absolute inset-0 bg-tint/50" />
                        )}
                        {slotMinutes.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => onChangeTime(minutesToHM(m))}
                            style={{ width: `${slotWidthPx}px` }}
                            className={`h-full shrink-0 border-r bg-canvas/35 transition hover:bg-blue-400/20 ${(m / slotStep) % 2 === 1 ? "border-white/[0.14]" : "border-white/[0.06]"}`}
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
                          const blockPx = (geom.widthPct / 100) * timelineWidthPx;
                          return (
                            <div
                              key={blockKey}
                              data-testid="sa-busy-block"
                              data-busy-type={block.busyType}
                              data-source={block.source}
                              style={{
                                left: `calc(${geom.leftPct}% + 2px)`,
                                width: `max(6px, calc(${geom.widthPct}% - 4px))`,
                                ...(bm.striped ? HATCH_BG_STYLE : {}),
                              }}
                              title={`${lbl}\n${sHM} – ${eHM} • ${bm.label}\nИсточник: ${src}${block.location ? `\nМесто: ${block.location}` : ""}`}
                              className={`pointer-events-none absolute top-1.5 bottom-1.5 z-[5] flex items-center overflow-hidden rounded-md border px-1.5 text-[10px] font-medium shadow-sm ${bm.blockClass}`}
                            >
                              {blockPx >= 64 && <span className="truncate">{lbl}</span>}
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
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line pb-2 text-[11px] font-medium text-fg-secondary">
              {(["free", "busy", "tentative", "oof", "working_elsewhere", "no_data"] as const).map(
                (bt) => (
                  <span key={bt} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className={`inline-block h-3 w-3.5 rounded-[3px] ${BUSY_META[bt].legendSwatchClass}`}
                      style={BUSY_META[bt].striped ? HATCH_BG_STYLE : undefined}
                    />
                    <span>{BUSY_META[bt].shortLabel}</span>
                  </span>
                ),
              )}
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="lsm-nonworking-hatch inline-block h-3 w-3.5 rounded-[3px] border border-slate-300/65" />
                <span>Нерабочие</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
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
                  placeholder="Поиск сотрудников по имени, email или тегу..."
                  className="h-8 w-full rounded-lg border border-white/[0.09] bg-canvas pl-8 pr-3 text-xs text-slate-100 placeholder:text-fg-muted focus:border-accent focus:outline-none"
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
              <div className="flex shrink-0 items-center gap-1.5">
                {availableTags.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={deptOpen}
                    onClick={() => setDeptOpen((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition ${deptOpen ? "border-accent/45 bg-accent-soft text-accent" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                  >
                    <Tag className="h-3 w-3" />
                    <span>+ По отделу</span>
                  </button>
                )}
                {onChangeExtraEmails && !exchangeConnected && (
                  <button
                    type="button"
                    aria-expanded={emailOpen || extraEmails.length > 0}
                    onClick={() => setEmailOpen((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition ${emailOpen || extraEmails.length > 0 ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-400" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                  >
                    <span>+ По email</span>
                  </button>
                )}
              </div>
            </div>
            {deptOpen && availableTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {availableTags.slice(0, 12).map((tag) => (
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
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition hover:brightness-110 ${getTagBadgeClass(tag)}`}
                  >
                    +{tag}
                  </button>
                ))}
              </div>
            )}
            {onChangeExtraEmails && (exchangeConnected || emailOpen || extraEmails.length > 0) && (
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
        </div>

        <div className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-surface">
          <div className="space-y-2 border-b border-white/[0.08] bg-surface-elevated px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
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
                className={`rounded-lg border px-2.5 py-2 text-[11px] ${summary.conflictCount > 0 ? "border-rose-500/45 bg-rose-950/60 text-rose-50" : summary.tentativeCount > 0 ? "border-amber-500/40 bg-amber-950/50 text-amber-50" : "border-emerald-500/35 bg-emerald-950/45 text-emerald-50"}`}
              >
                <div className="font-semibold">
                  {summary.conflictCount > 0 && summary.tentativeCount > 0
                    ? `Занято: ${summary.conflictCount}, под вопросом: ${summary.tentativeCount} из ${summary.totalCount}`
                    : summary.conflictCount > 0
                      ? `Конфликт у ${summary.conflictCount} из ${summary.totalCount}`
                      : summary.tentativeCount > 0
                        ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount}`
                        : `Все ${summary.totalCount} участников свободны`}
                </div>
                {summary.conflictCount > 0 || summary.tentativeCount > 0 ? (
                  <div className="mt-1.5 space-y-0.5 text-[11px] text-rose-100/95">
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
                          • <span className="font-medium">{a.displayName}</span> —{" "}
                          {BUSY_META[a.selectedSlotStatus].label}
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="mt-0.5 text-[10.5px] text-emerald-100/90">
                    Пересечений в LSM.Comms{data?.ewsUsed ? " и Exchange" : ""} не найдено
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">Загрузка расписания...</div>
            )}
          </div>
          <div className="relative flex flex-1 min-h-0 flex-col">
            <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                Слоты
              </span>
              <button
                type="button"
                data-testid="sa-find-free-btn"
                onClick={findNextFree}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-emerald-400/60 bg-emerald-500/20 px-2.5 text-[11px] font-semibold text-emerald-200 shadow-xs hover:bg-emerald-500/30 whitespace-nowrap transition cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                <span>Автоподбор</span>
              </button>
            </div>
            <div
              className={`lsm-scroll flex-1 overflow-y-auto px-2.5 pb-4 space-y-1.5 ${mode === "embedded" ? "max-h-[280px]" : "max-h-[300px] lg:max-h-none"}`}
            >
              {suggestedSlots.length === 0 ? (
                <div className="rounded-lg border border-white/[0.06] bg-canvas p-4 text-center text-xs text-slate-500">
                  {loading
                    ? "Ищем свободные окна..."
                    : "На этот день нет подходящих слотов. Попробуйте другой день или уменьшите длительность."}
                </div>
              ) : (
                <>
                  {(() => {
                    if (showAllSlots || mode === "standalone") return suggestedSlots;
                    const diverse: SuggestedTimeSlotDTO[] = [];
                    for (const slot of suggestedSlots) {
                      const prev = diverse[diverse.length - 1];
                      if (!prev || Date.parse(slot.startAt) >= Date.parse(prev.endAt))
                        diverse.push(slot);
                    }
                    return (diverse.length >= 2 ? diverse : suggestedSlots).slice(0, 4);
                  })().map((slot) => {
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
                          <div className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                            {slot.allFree
                              ? slot.withinWorkingHours
                                ? "Рабочие часы · свободно"
                                : dayWindow && dayWindow.isoWeekday >= 6
                                  ? "Выходной · свободно"
                                  : "Вне раб. часов · свободно"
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
                  })}
                  {mode === "embedded" && suggestedSlots.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setShowAllSlots((v) => !v)}
                      className="w-full rounded-lg border border-line bg-canvas/60 px-2.5 py-1.5 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong hover:text-fg transition"
                    >
                      {showAllSlots
                        ? "Свернуть список"
                        : `Показать ещё (${suggestedSlots.length - 4})`}
                    </button>
                  )}
                </>
              )}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-surface via-surface/75 to-transparent"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
