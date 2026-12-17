import type {
  AttendeeAvailabilityDTO,
  AvailabilityBlockDTO,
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
  Server,
  Sparkles,
  Tag,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import {
  clampMeetingDuration,
  computeEndTimeFromDuration,
  computeNonWorkingBands,
  formatZonedDateStr,
  formatZonedHM,
  getDayWindowInTimezone,
  parseDateInTimezone,
  resolveTimezoneOptions,
  shiftDateStr,
} from "../lib/dateTime";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import {
  AvailabilityStatusStrip,
  BUSY_META,
  buildBusyBlockPresentation,
  computeAvailabilityBlockGeom,
  computeAvailabilitySummarySlots,
  computeDesktopTimelineScrollLeft,
  computeSelectionPillLeftPx,
  filterDayWindowSlots,
  filterSelectableColleagues,
  formatNoDataAttendeesNote,
  formatTimelineClock,
  getSelectedSlotSummaryClasses,
  SA_HATCH_BG_STYLE as HATCH_BG_STYLE,
  minutesToHM,
  parseTimeToMinutes,
  pickDiverseSuggestedSlots,
  withUniqueBlockKeys,
} from "./AvailabilityStatusStrip";
import { SchedulingDurationBar } from "./meeting/SchedulingDurationBar";
import { SchedulingParticipantSearch } from "./meeting/SchedulingParticipantSearch";
import { ExchangeContactChipInput } from "./ui/ContactChipPicker";

export { AvailabilityStatusStrip, BUSY_META };

const ATTENDEE_COL_W = 228;
const EMPTY_EMAILS: string[] = [];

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
  onChangeTimezone?: (nextTimezone: string) => void;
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
  onChangeTimezone,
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
          durationMinutes: clampMeetingDuration(durationMinutes || 60),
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
  const selDur = clampMeetingDuration(durationMinutes || 60);
  const selEndInfo = useMemo(
    () => computeEndTimeFromDuration(timeStr, selDur, { dateStr, timeZone: timezone }),
    [dateStr, selDur, timeStr, timezone],
  );
  const selEndTimelineMin = useMemo(() => {
    const raw = selEndInfo.dayOffset * 1440 + parseTimeToMinutes(selEndInfo.endTimeStr);
    return raw > selStart ? raw : Math.max(selStart + 15, selStart + selDur);
  }, [selDur, selEndInfo.dayOffset, selEndInfo.endTimeStr, selStart]);
  const forcedFullDay = selStart < 8 * 60 || selEndTimelineMin > 20 * 60;
  const effectiveFullDay = showFullDay || forcedFullDay;
  const startHour = effectiveFullDay ? 0 : 8;
  const endHour = effectiveFullDay
    ? Math.max(24, Math.min(48, Math.ceil(selEndTimelineMin / 60)))
    : 20;
  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const totalViewMin = endMin - startMin;
  const slotStep = 30;
  const slotCount = totalViewMin / slotStep;
  const slotWidthPx = effectiveFullDay ? 28 : 21;
  const timelineWidthPx = slotCount * slotWidthPx;

  const selectionOverlay = useMemo(() => {
    const cs = Math.max(startMin, selStart);
    const ce = Math.min(endMin, selEndTimelineMin);
    return ce <= cs
      ? null
      : {
          leftPct: ((cs - startMin) / totalViewMin) * 100,
          widthPct: ((ce - cs) / totalViewMin) * 100,
        };
  }, [selStart, selEndTimelineMin, startMin, endMin, totalViewMin]);

  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [endHour, startHour],
  );
  const slotMinutes = useMemo(
    () => Array.from({ length: slotCount }, (_, i) => startMin + i * slotStep),
    [slotCount, startMin],
  );
  const lastScrolledKeyRef = useRef("");

  useEffect(() => {
    const key = `${dateStr}|${selStart}|${effectiveFullDay ? 1 : 0}`;
    if (lastScrolledKeyRef.current === key) return;
    const prevParts = lastScrolledKeyRef.current.split("|");
    const smooth =
      prevParts[0] === dateStr &&
      prevParts[2] === (effectiveFullDay ? "1" : "0") &&
      lastScrolledKeyRef.current !== "";
    lastScrolledKeyRef.current = key;
    const scroller = timelineScrollRef.current;
    if (!scroller || !selectionOverlay) return;
    const visW = Math.max(0, scroller.clientWidth - ATTENDEE_COL_W);
    if (visW <= 0) return;
    const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
    scroller.scrollTo({
      left: computeDesktopTimelineScrollLeft({
        visibleWidthPx: visW,
        effectiveFullDay,
        selStart,
        leftPct: selectionOverlay.leftPct,
        widthPct: selectionOverlay.widthPct,
        slotWidthPx,
        timelineWidthPx,
      }),
      behavior,
    });
  }, [dateStr, effectiveFullDay, selStart, selectionOverlay, slotWidthPx, timelineWidthPx]);

  const attendees = data?.attendees ?? [];
  const summary = data?.proposedSummary ?? null;
  const noDataNote = useMemo(() => formatNoDataAttendeesNote(attendees), [attendees]);
  const sumCls = getSelectedSlotSummaryClasses(
    summary?.conflictCount ?? 0,
    summary?.tentativeCount ?? 0,
  );
  const rawSuggestedSlots = data?.suggestedSlots ?? [];
  const suggestedSlots = useMemo(
    () => filterDayWindowSlots(rawSuggestedSlots, timezone, effectiveFullDay),
    [rawSuggestedSlots, effectiveFullDay, timezone],
  );
  const summarySlots = useMemo(
    () =>
      computeAvailabilitySummarySlots({
        dayWindow,
        slotCount,
        startMin,
        slotStep,
        attendees,
        dateStr,
        timezone,
      }),
    [dayWindow, slotCount, startMin, attendees, dateStr, timezone],
  );

  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);
  const addableColleagues = useMemo(
    () => filterSelectableColleagues(users, currentUserId, participantSet, addSearch, 50),
    [users, currentUserId, participantSet, addSearch],
  );

  const applySlot = (slot: SuggestedTimeSlotDTO) => {
    const d = new Date(slot.startAt);
    if (Number.isFinite(d.getTime())) {
      onChangeDate(formatZonedDateStr(d, timezone));
      onChangeTime(formatZonedHM(slot.startAt, timezone));
    }
  };
  const handleSelectTimelineMinute = useCallback(
    (minuteOfDay: number) => {
      const dayOffset = Math.floor(minuteOfDay / 1440);
      if (dayOffset > 0) onChangeDate(shiftDateStr(dateStr, dayOffset));
      onChangeTime(minutesToHM(((minuteOfDay % 1440) + 1440) % 1440));
    },
    [dateStr, onChangeDate, onChangeTime],
  );
  const findNextFree = () => {
    const f =
      suggestedSlots.find((s) => s.allFree && s.withinWorkingHours) ??
      suggestedSlots.find((s) => s.allFree);
    if (f) applySlot(f);
    else onChangeDate(shiftDateStr(dateStr, 1));
  };
  const getBlockGeom = (b: AvailabilityBlockDTO) =>
    dayWindow
      ? computeAvailabilityBlockGeom({
          block: b,
          dateStr,
          timezone,
          startMin,
          endMin,
          totalViewMin,
        })
      : null;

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
          ? "border border-rose-500/45 bg-rose-600 text-white dark:border-rose-500/50 dark:bg-rose-500/25 dark:text-rose-100"
          : "bg-sky-500 text-white";
  const todayStr = useMemo(() => formatZonedDateStr(new Date(), timezone), [timezone]);

  return (
    <div
      data-testid="scheduling-assistant"
      className={`flex flex-col gap-3 ${mode === "standalone" ? "flex-1 min-h-0 p-3 sm:p-4" : ""}`}
    >
      <div className="space-y-2 rounded-xl border border-line bg-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 items-center gap-0.5 rounded-lg border border-line bg-canvas p-0.5">
              <button
                type="button"
                data-testid="sa-prev-day-btn"
                onClick={() => onChangeDate(shiftDateStr(dateStr, -1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-tint-strong hover:text-fg transition"
                aria-label="Предыдущий день"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="date"
                data-testid="sa-date-input"
                value={dateStr}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                className="h-7 w-[131px] bg-transparent px-1 text-xs font-medium text-fg tabular-nums focus:outline-none"
              />
              <button
                type="button"
                data-testid="sa-today-btn"
                onClick={() => onChangeDate(todayStr)}
                className="h-6.5 rounded-md border border-line bg-tint px-2 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong hover:text-fg transition"
              >
                Сегодня
              </button>
              <button
                type="button"
                data-testid="sa-next-day-btn"
                onClick={() => onChangeDate(shiftDateStr(dateStr, 1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-tint-strong hover:text-fg transition"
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
                className="h-8 w-[122px] rounded-lg border border-line bg-canvas px-2 text-xs font-semibold text-fg tabular-nums focus:border-accent focus:outline-none"
              />
              <span className="text-xs font-medium text-fg-secondary tabular-nums whitespace-nowrap">
                – {selEndInfo.endTimeStr}
                {selEndInfo.dayOffset > 0 ? (
                  <span className="ml-1 text-[10.5px] font-semibold text-accent whitespace-nowrap">
                    (+{selEndInfo.dayOffset} д.)
                  </span>
                ) : null}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="sa-toggle-fullday"
              disabled={forcedFullDay}
              aria-pressed={effectiveFullDay}
              onClick={() => setShowFullDay((v) => !v)}
              title={
                forcedFullDay
                  ? "Выбранный интервал выходит за 08:00–20:00 — показан расширенный диапазон"
                  : "Переключить диапазон часов (рабочие / сутки)"
              }
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium tabular-nums whitespace-nowrap transition disabled:cursor-default disabled:opacity-85 ${effectiveFullDay ? "border-accent/50 bg-accent/15 text-accent" : "border-line bg-canvas text-fg-secondary hover:bg-tint"}`}
            >
              <Clock className="h-3 w-3 opacity-75" />
              <span>
                {endHour > 24
                  ? `Шкала ${endHour} ч (до ${String(endHour - 24).padStart(2, "0")}:00 +1 д.)`
                  : effectiveFullDay
                    ? "Шкала 00–24"
                    : "Шкала 08–20"}
              </span>
              {!forcedFullDay && (
                <ChevronDown
                  className={`h-3 w-3 opacity-60 transition-transform ${effectiveFullDay ? "rotate-180" : ""}`}
                />
              )}
            </button>
            <button
              type="button"
              data-testid="sa-refresh-btn"
              disabled={loading}
              onClick={handleRefresh}
              title="Обновить занятость (LSM.Comms + Exchange EWS)"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-canvas text-fg-secondary hover:bg-tint-strong hover:text-fg disabled:opacity-50 transition"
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          <SchedulingDurationBar selectedMinutes={selDur} onChangeDuration={onChangeDuration} />
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-fg-secondary">
            <span className="inline-flex items-center gap-1.5 text-fg-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              LSM.Comms
            </span>
            {data?.ewsUsed ? (
              <span
                data-testid="sa-ews-live-badge"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300"
              >
                <Server className="h-3 w-3" />
                Exchange (Live EWS)
              </span>
            ) : exchangeConnected ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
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
              <span className="rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-500/30 dark:text-amber-300">
                Выходной
              </span>
            )}
            {onChangeTimezone ? (
              <select
                aria-label="Часовой пояс"
                data-testid="sa-timezone-select"
                value={timezone}
                onChange={(e) => onChangeTimezone(e.target.value)}
                className="h-6 rounded-md border border-line bg-canvas px-1.5 text-[10.5px] font-medium text-fg-secondary focus:border-accent focus:outline-none"
              >
                {resolveTimezoneOptions(timezone).map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            ) : (
              <span className="rounded-md bg-tint px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
                {timezone}
              </span>
            )}
          </div>
        </div>
      </div>

      {data?.ewsWarning && (
        <div
          data-testid="sa-ews-warning"
          className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Exchange EWS временно недоступен ({data.ewsWarning}). Показана занятость из календаря
            LSM.Comms и локального кэша.
          </span>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      <div
        className={`grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_264px] ${mode === "standalone" ? "flex-1 min-h-0" : "items-start"}`}
      >
        <div className="flex min-w-0 flex-col rounded-xl border border-line bg-surface">
          <div
            ref={timelineScrollRef}
            className={`lsm-scroll relative overflow-x-auto overflow-y-auto rounded-t-xl ${mode === "embedded" ? "max-h-[368px]" : ""}`}
          >
            <div style={{ width: `${ATTENDEE_COL_W + timelineWidthPx}px`, minWidth: "100%" }}>
              <div className="sticky top-0 z-20 flex border-b border-line bg-surface-elevated">
                <div
                  style={{ width: `${ATTENDEE_COL_W}px` }}
                  className="sticky left-0 z-30 flex shrink-0 items-center justify-between border-r border-line bg-surface-elevated px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-muted"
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
                  <div className="relative h-7 border-b border-line/70 bg-surface-subtle/60">
                    {selectionOverlay && (
                      <div
                        style={{
                          left: `${computeSelectionPillLeftPx(selectionOverlay.leftPct, selectionOverlay.widthPct, timelineWidthPx)}px`,
                        }}
                        className="pointer-events-none absolute inset-y-0 z-10 flex -translate-x-1/2 items-center justify-center"
                      >
                        <span
                          data-testid="sa-selection-badge"
                          className={`whitespace-nowrap rounded px-1.5 py-0 text-[10px] font-bold leading-4 shadow-xs tabular-nums ${selPillCls}`}
                        >
                          {minutesToHM(selStart)}–{selEndInfo.endTimeStr}
                          {selEndInfo.dayOffset > 0 ? ` (+${selEndInfo.dayOffset} д.)` : ""}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex">
                    {hours.map((hour, idx) => (
                      <div
                        key={hour}
                        style={{ width: `${slotWidthPx * 2}px` }}
                        className={`flex shrink-0 overflow-hidden whitespace-nowrap ${
                          hour === 24
                            ? "flex-col justify-center border-l-2 border-accent/60 pl-1.5 py-0.5 leading-tight"
                            : `items-center ${idx > 0 ? "border-l border-line-strong" : ""} pl-1.5 py-1.5`
                        } text-left text-[10.5px] font-medium text-fg-secondary tabular-nums`}
                      >
                        <span className={hour === 24 ? "text-[10px]" : ""}>
                          {String(hour % 24).padStart(2, "0")}:00
                        </span>
                        {hour === 24 && (
                          <span
                            data-testid="sa-next-day-marker"
                            className="text-[8.5px] font-bold text-accent"
                          >
                            +1 д.
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="relative">
                <div
                  data-testid="sa-summary-row"
                  className="flex border-b border-line bg-surface-elevated/65"
                >
                  <div
                    style={{ width: `${ATTENDEE_COL_W}px` }}
                    className="sticky left-0 z-10 flex shrink-0 items-center justify-between gap-2 border-r border-line bg-surface-elevated px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-fg">Все участники</div>
                      <div className="text-[10px] text-fg-muted">Сводная занятость</div>
                    </div>
                    {summary && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${summary.conflictCount > 0 ? "border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-200" : summary.tentativeCount > 0 ? "border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-200" : "border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200"}`}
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
                          data-testid={
                            c.minuteOfDay >= 1440
                              ? `sa-slot-+1d-${minutesToHM(c.minuteOfDay % 1440)}`
                              : `sa-slot-${minutesToHM(c.minuteOfDay)}`
                          }
                          onClick={() => handleSelectTimelineMinute(c.minuteOfDay)}
                          title={`${formatTimelineClock(c.minuteOfDay)}–${formatTimelineClock(c.minuteOfDay + slotStep)}: свободны ${c.freeCount} из ${c.totalCount}`}
                          style={{ width: `${slotWidthPx}px` }}
                          className={`h-full shrink-0 border-r transition hover:bg-blue-400/20 ${c.slotIdx % 2 === 1 ? "border-line" : "border-line/40"} ${bg}`}
                        />
                      );
                    })}
                  </div>
                </div>

                {attendees.map((att: AttendeeAvailabilityDTO) => {
                  const st = BUSY_META[att.selectedSlotStatus];
                  const nonWorkBands = dayWindow
                    ? computeNonWorkingBands(
                        startMin,
                        endMin,
                        dayWindow.isoWeekday,
                        att.workingHours,
                      )
                    : [];
                  const dispName =
                    (att.email && resolvedNamesByEmail[att.email.toLowerCase()]) || att.displayName;
                  const rowKey = att.userId ?? att.email ?? att.key;
                  return (
                    <div
                      key={att.key}
                      data-testid={`sa-attendee-row-${rowKey}`}
                      className="group flex border-b border-line/70 last:border-b-0 hover:bg-tint/60"
                    >
                      <div
                        style={{ width: `${ATTENDEE_COL_W}px` }}
                        className="sticky left-0 z-10 flex shrink-0 items-center justify-between gap-1.5 border-r border-line bg-surface px-2.5 py-2 group-hover:bg-surface-hover"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(dispName)}`}
                          >
                            {getInitials(dispName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-xs font-medium text-fg">
                                {dispName}
                              </span>
                              {att.isOrganizer && (
                                <span className="shrink-0 rounded border border-line-strong bg-tint-strong px-1.5 py-0.5 text-[9px] font-semibold leading-none text-fg-secondary">
                                  Вы
                                </span>
                              )}
                              {att.isExternalMailbox && (
                                <span className="shrink-0 rounded bg-cyan-500/15 px-1 py-0.5 text-[9px] font-semibold leading-none text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-200">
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
                                  className="text-[9px] text-cyan-700 dark:text-cyan-400/90"
                                >
                                  EWS
                                </span>
                              )}
                              {att.ewsError && (
                                <span
                                  title={att.ewsError}
                                  className="text-[9px] text-amber-600 dark:text-amber-400"
                                >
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
                        {nonWorkBands.map((band) => (
                          <div
                            key={band.startMin}
                            style={{
                              left: `${((band.startMin - startMin) / totalViewMin) * 100}%`,
                              width: `${((band.endMin - band.startMin) / totalViewMin) * 100}%`,
                            }}
                            className="lsm-nonworking-hatch pointer-events-none absolute inset-y-0 opacity-90"
                          />
                        ))}
                        {slotMinutes.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => handleSelectTimelineMinute(m)}
                            style={{ width: `${slotWidthPx}px` }}
                            className={`h-full shrink-0 border-r bg-canvas/35 transition hover:bg-blue-400/20 ${(m / slotStep) % 2 === 1 ? "border-line-strong" : "border-line/50"}`}
                            aria-label={`Выбрать ${formatTimelineClock(m)}`}
                          />
                        ))}
                        {withUniqueBlockKeys(att.blocks).map(({ key: blockKey, block }) => {
                          const geom = getBlockGeom(block);
                          if (!geom) return null;
                          const {
                            label: lbl,
                            tooltip,
                            meta: bm,
                          } = buildBusyBlockPresentation(block, dateStr, timezone);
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
                              title={tooltip}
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
                {endHour > 24 && (
                  <div
                    className="pointer-events-none absolute inset-y-0 z-[9] w-0.5 bg-accent/45"
                    style={{
                      left: `${ATTENDEE_COL_W + ((1440 - startMin) / totalViewMin) * timelineWidthPx}px`,
                    }}
                  />
                )}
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

          <div className="rounded-b-xl border-t border-line bg-surface-elevated px-3 py-2.5 space-y-2">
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
                <span className="lsm-nonworking-hatch inline-block h-3 w-3.5 rounded-[3px] border border-line-strong" />
                <span>Нерабочие</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SchedulingParticipantSearch
                addableColleagues={addableColleagues}
                search={addSearch}
                onSearchChange={setAddSearch}
                onAddUser={(userId) => onChangeParticipants([...participantIds, userId])}
              />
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
                    data-testid="sa-email-toggle-btn"
                    aria-expanded={emailOpen}
                    onClick={() => setEmailOpen((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition ${emailOpen ? "border-cyan-500/45 bg-cyan-500/12 text-cyan-800 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-300" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                  >
                    <span>
                      + По email
                      {!emailOpen && extraEmails.length > 0 ? ` (${extraEmails.length})` : ""}
                    </span>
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
            {onChangeExtraEmails && (exchangeConnected || emailOpen) && (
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

        <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface">
          <div className="space-y-2 border-b border-line bg-surface-elevated px-3 py-2.5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-wider text-fg-muted">
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-accent" />
                Выбранный слот
              </div>
              <div className="whitespace-nowrap text-[13px] font-bold leading-tight text-fg tabular-nums">
                {minutesToHM(selStart)}–{selEndInfo.endTimeStr}
                {selEndInfo.dayOffset > 0 ? (
                  <span className="ml-1.5 whitespace-nowrap text-[11px] font-semibold text-accent">
                    (+{selEndInfo.dayOffset} д.)
                  </span>
                ) : null}
              </div>
            </div>
            {summary ? (
              <div
                data-testid="sa-selected-summary"
                className={`rounded-lg border px-2.5 py-2 text-[11px] ${sumCls.boxClass}`}
              >
                <div className="font-semibold">
                  {summary.conflictCount > 0 && summary.tentativeCount > 0
                    ? `Занято: ${summary.conflictCount}, под вопросом: ${summary.tentativeCount} из ${summary.totalCount}`
                    : summary.conflictCount > 0
                      ? `Конфликт у ${summary.conflictCount} из ${summary.totalCount}`
                      : summary.tentativeCount > 0
                        ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount}`
                        : summary.freeCount >= summary.totalCount
                          ? `Все ${summary.totalCount} участников свободны`
                          : `Конфликтов нет (свободно ${summary.freeCount} из ${summary.totalCount})`}
                </div>
                {summary.conflictCount > 0 || summary.tentativeCount > 0 ? (
                  <div className={`mt-1.5 space-y-0.5 text-[11px] ${sumCls.detailClass}`}>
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
                  <div className={`mt-0.5 text-[10.5px] ${sumCls.detailClass}`}>
                    Пересечений в LSM.Comms{data?.ewsUsed ? " и Exchange" : ""} не найдено
                  </div>
                )}
                {noDataNote && (
                  <div className={`mt-1 text-[10.5px] ${sumCls.detailClass} opacity-85`}>
                    {noDataNote}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-fg-dim">Загрузка расписания...</div>
            )}
          </div>
          <div className="relative flex flex-1 min-h-0 flex-col">
            <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                Слоты
              </span>
              <button
                type="button"
                data-testid="sa-find-free-btn"
                onClick={findNextFree}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-200 shadow-xs hover:bg-emerald-500/25 whitespace-nowrap transition cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                <span>Автоподбор</span>
              </button>
            </div>
            <div
              className={`lsm-scroll flex-1 overflow-y-auto px-2.5 pb-4 space-y-1.5 ${mode === "embedded" ? "max-h-[280px]" : "max-h-[300px] lg:max-h-none"}`}
            >
              {suggestedSlots.length === 0 ? (
                <div className="rounded-lg border border-line-subtle bg-canvas p-4 text-center text-xs text-fg-dim">
                  {loading
                    ? "Ищем свободные окна..."
                    : "На этот день нет подходящих слотов. Попробуйте другой день или уменьшите длительность."}
                </div>
              ) : (
                <>
                  {(showAllSlots || mode === "standalone"
                    ? suggestedSlots
                    : pickDiverseSuggestedSlots(suggestedSlots, 4)
                  ).map((slot) => {
                    const startHM = formatZonedHM(slot.startAt, timezone);
                    const endHM = formatZonedHM(slot.endAt, timezone);
                    const crossesMidnight =
                      formatZonedDateStr(new Date(slot.endAt), timezone) !==
                      formatZonedDateStr(new Date(slot.startAt), timezone);
                    const active =
                      formatZonedDateStr(new Date(slot.startAt), timezone) === dateStr &&
                      startHM === timeStr;
                    return (
                      <button
                        key={slot.startAt}
                        type="button"
                        data-testid={`sa-suggested-slot-${startHM}`}
                        data-all-free={slot.allFree ? "true" : "false"}
                        onClick={() => applySlot(slot)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${active ? "border-accent bg-accent/15 text-fg" : slot.allFree ? "border-line bg-canvas text-fg hover:border-emerald-500/45 hover:bg-emerald-500/[0.06]" : "border-line-subtle bg-canvas/70 text-fg-secondary hover:bg-tint"}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                            <span>
                              {startHM} – {endHM}
                              {crossesMidnight ? " (+1 д.)" : ""}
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
                          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${slot.allFree ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300"}`}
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
