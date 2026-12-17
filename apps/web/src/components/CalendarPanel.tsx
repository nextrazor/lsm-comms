import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarAvailabilityResponseDTO,
  type CalendarEventDTO,
  type CancelMeetingOccurrenceInput,
  type ExchangeAccountDTO,
  type ExchangeExternalEventDTO,
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
  groupCalendarEventsByDay,
  type MeetingRecurrenceRule,
  type MeetingRsvpStatus,
  type MeetingSummary,
  type PublicUser,
  type SuggestedTimeSlotDTO,
  type UpdateMeetingOccurrenceInput,
} from "@lsm/shared/client";
import {
  CalendarClock,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  Globe,
  HelpCircle,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Repeat,
  Server,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
  XCircle,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { type CalendarViewMode, startOfIsoWeek, toDateKey } from "../lib/calendarViewMode";
import {
  clampMeetingDuration,
  computeEndTimeFromDuration,
  computeRescheduledSeriesStartIso,
  formatDurationRu,
  formatLocalEquivalentTimeRange,
  formatTimeHM,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getBrowserTimezone,
  getDayWindowInTimezone,
  getZonedDayOffset,
  parseDateInTimezone,
} from "../lib/dateTime";
import { useGuardedModal } from "../lib/modalDismiss";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { resolveEndTimeChange } from "../lib/useDurationDraft";
import { CalendarNewBadge } from "./calendar/CalendarNewBadge";
import {
  buildAgendaDayGroups,
  buildMonthGrid,
  buildWeekBlocksByDay,
  formatCalendarHeaderTitle,
  formatWeekBlockTimeParts,
  getCalendarEventBlockClass,
  getCalendarEventPillClass,
  getCalendarOutlookBlockClass,
  getCalendarOutlookPillClass,
  isNewMeetingHighlighted,
  isRescheduleFormDirty,
  NEW_MEETING_HIGHLIGHT_RING,
  RSVP_META,
  resolveCalendarEventTone,
  stepCalendarAnchorDate,
  WEEKDAY_HEADERS,
} from "./calendar/calendarHelpers";
import { ExternalEventDetailPanel } from "./calendar/ExternalEventDetailPanel";
import { DurationPopoverInput } from "./meeting/DurationPopoverInput";
import { AvailabilityStatusStrip, SchedulingAssistant } from "./SchedulingAssistant";
import { ModalCloseConfirmDialog } from "./ui/ModalCloseConfirmDialog";

export { CalendarSidebar } from "./calendar/CalendarSidebar";

const HOURS_OF_DAY = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
] as const;

export interface CalendarPanelProps {
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  anchorDate: Date;
  onAnchorDateChange: (date: Date) => void;
  viewMode: CalendarViewMode;
  onViewModeChange: (mode: CalendarViewMode) => void;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  exchangeAccount: ExchangeAccountDTO | null;
  exchangeSyncing: boolean;
  loading: boolean;
  selectedEvent: CalendarEventDTO | null;
  selectedExternalEvent: ExchangeExternalEventDTO | null;
  highlightedNewKeys?: ReadonlySet<string>;
  onSelectEvent: (event: CalendarEventDTO | null) => void;
  onSelectExternalEvent: (event: ExchangeExternalEventDTO | null) => void;
  copiedMeetingId: string | null;
  rsvpBusyMeetingId: string | null;
  deletingMeetingId: string | null;
  reschedulingMeetingId?: string | null;
  syncingMeetingId: string | null;
  onCreateMeetingAt: (date?: Date) => void;
  onOpenAiMeetingModal?: () => void;
  onCreateMeetingFromAssistant?: (opts: {
    startDate: Date;
    durationMinutes: number;
    participantIds: string[];
    externalAttendeeEmails: string[];
    timezone?: string;
    title?: string;
    description?: string;
    recurrence?: MeetingRecurrenceRule | null;
    allowExternalGuests?: boolean;
  }) => void;
  onEditMeeting: (meeting: MeetingSummary) => void;
  onDeleteMeeting: (meetingId: string, notify?: ExchangeNotifyMode) => Promise<void>;
  onRescheduleOccurrence: (meetingId: string, body: UpdateMeetingOccurrenceInput) => Promise<void>;
  onRescheduleSeries: (
    meetingId: string,
    body: { scheduledAt: string; durationMinutes: number; notifyAttendees: ExchangeNotifyMode },
  ) => Promise<void>;
  onCancelOccurrence: (meetingId: string, body: CancelMeetingOccurrenceInput) => Promise<void>;
  onUpdateRsvp: (meetingId: string, status: MeetingRsvpStatus) => Promise<void>;
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onCopyLink: (meeting: MeetingSummary) => void;
  onDownloadIcs: (meeting: MeetingSummary) => void;
  onSyncMeetingToExchange: (meeting: MeetingSummary) => void;
  onOpenExchangeSettings: () => void;
  onSyncExchangeCalendar: () => void;
  onOpenMeetingWorkspace: (
    meeting: MeetingSummary,
    tab?: "chat" | "recordings" | "transcripts",
  ) => void;
}

export function CalendarPanel({
  token,
  users,
  availableTags,
  currentUserId,
  anchorDate,
  onAnchorDateChange,
  viewMode,
  onViewModeChange,
  events,
  externalEvents,
  exchangeAccount,
  exchangeSyncing,
  loading,
  selectedEvent,
  selectedExternalEvent,
  highlightedNewKeys,
  onSelectEvent,
  onSelectExternalEvent,
  copiedMeetingId,
  rsvpBusyMeetingId,
  deletingMeetingId,
  reschedulingMeetingId = null,
  syncingMeetingId,
  onCreateMeetingAt,
  onOpenAiMeetingModal,
  onCreateMeetingFromAssistant,
  onEditMeeting,
  onDeleteMeeting,
  onRescheduleOccurrence,
  onRescheduleSeries,
  onCancelOccurrence,
  onUpdateRsvp,
  onJoinMeeting,
  onCopyLink,
  onDownloadIcs,
  onSyncMeetingToExchange,
  onOpenExchangeSettings,
  onSyncExchangeCalendar,
  onOpenMeetingWorkspace,
}: CalendarPanelProps) {
  const browserTz = useMemo(() => getBrowserTimezone(), []);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteSilent, setDeleteSilent] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<CalendarEventDTO | null>(null);
  const [rescheduleScope, setRescheduleScope] = useState<"single" | "series">("single");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [rescheduleDuration, setRescheduleDuration] = useState(60);
  const rescheduleTz = rescheduleTarget?.meeting.timezone || browserTz;
  const rescheduleEndInfo = useMemo(
    () =>
      computeEndTimeFromDuration(rescheduleTime, rescheduleDuration, {
        dateStr: rescheduleDate,
        timeZone: rescheduleTz,
      }),
    [rescheduleDate, rescheduleDuration, rescheduleTime, rescheduleTz],
  );
  const [rescheduleEndFocused, setRescheduleEndFocused] = useState(false);
  const [rescheduleEndDraft, setRescheduleEndDraft] = useState("10:00");
  useEffect(() => {
    if (!rescheduleEndFocused) setRescheduleEndDraft(rescheduleEndInfo.endTimeStr);
  }, [rescheduleEndFocused, rescheduleEndInfo.endTimeStr]);
  const [rescheduleTitle, setRescheduleTitle] = useState("");
  const [rescheduleNotify, setRescheduleNotify] = useState<ExchangeNotifyMode>("auto");
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [rescheduleAvailData, setRescheduleAvailData] =
    useState<CalendarAvailabilityResponseDTO | null>(null);
  const [rescheduleAvailLoading, setRescheduleAvailLoading] = useState(false);
  const [rescheduleAvailError, setRescheduleAvailError] = useState<string | null>(null);
  const [assistantTimeStr, setAssistantTimeStr] = useState("10:00");
  const [assistantDuration, setAssistantDuration] = useState(60);
  const [assistantTimezone, setAssistantTimezone] = useState(browserTz);
  const [assistantParticipantIds, setAssistantParticipantIds] = useState<string[]>([]);
  const [assistantExtraEmails, setAssistantExtraEmails] = useState<string[]>([]);
  const weekScrollRef = useRef<HTMLDivElement | null>(null);
  const rescheduleModalRef = useRef<HTMLDivElement | null>(null);

  const rescheduleDirty = isRescheduleFormDirty(rescheduleTarget, {
    date: rescheduleDate,
    time: rescheduleTime,
    duration: rescheduleDuration,
    title: rescheduleTitle,
    scope: rescheduleScope,
    notify: rescheduleNotify,
  });
  const rescheduleGuard = useGuardedModal({
    open: Boolean(rescheduleTarget),
    dirty: rescheduleDirty,
    disabled: Boolean(reschedulingMeetingId),
    onClose: () => setRescheduleTarget(null),
    containerRef: rescheduleModalRef,
  });
  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate || !rescheduleTime) {
      setRescheduleAvailData(null);
      setRescheduleAvailError(null);
      return;
    }
    const dw = getDayWindowInTimezone(rescheduleDate, rescheduleTz);
    const dt = parseDateInTimezone(rescheduleDate, rescheduleTime, rescheduleTz);
    if (!dw || !dt) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setRescheduleAvailLoading(true);
      setRescheduleAvailError(null);
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dw.from.toISOString(),
          to: dw.to.toISOString(),
          userIds: rescheduleTarget.meeting.participants
            .map((p) => p.userId)
            .filter((uid) => uid !== currentUserId),
          emails: Array.from(
            new Set([
              ...(rescheduleTarget.meeting.externalAttendeeEmails ?? []),
              ...(rescheduleTarget.meeting.optionalExternalAttendeeEmails ?? []),
            ]),
          ),
          includeOrganizer: true,
          durationMinutes: clampMeetingDuration(rescheduleDuration || 60),
          slotStepMinutes: 30,
          timezone: rescheduleTz,
          proposedStartAt: dt.toISOString(),
          excludeMeetingId: rescheduleTarget.meetingId,
          excludeOccurrenceStartAt:
            rescheduleTarget.isRecurring && rescheduleScope === "single"
              ? rescheduleTarget.originalStartAt
              : null,
        });
        if (!cancelled) setRescheduleAvailData(res);
      } catch (err) {
        if (!cancelled)
          setRescheduleAvailError(err instanceof Error ? err.message : "Ошибка проверки занятости");
      } finally {
        if (!cancelled) setRescheduleAvailLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [
    rescheduleTarget,
    rescheduleScope,
    rescheduleDate,
    rescheduleTime,
    rescheduleDuration,
    rescheduleTz,
    currentUserId,
    token,
  ]);

  const prevOccurrenceIdRef = useRef<string | undefined>(selectedEvent?.occurrenceId);
  useEffect(() => {
    if (prevOccurrenceIdRef.current !== selectedEvent?.occurrenceId) {
      prevOccurrenceIdRef.current = selectedEvent?.occurrenceId;
      setConfirmDeleteId(null);
      setDeleteSilent(false);
    }
  }, [selectedEvent?.occurrenceId]);

  function openRescheduleModal(ev: CalendarEventDTO) {
    const s = new Date(ev.startAt);
    const tz = ev.meeting.timezone || browserTz;
    const initTime = formatZonedTimeStr(s, tz);
    setRescheduleTarget(ev);
    setRescheduleScope(ev.isRecurring ? "single" : "series");
    setRescheduleDate(formatZonedDateStr(s, tz));
    setRescheduleTime(initTime);
    const initDur = clampMeetingDuration(
      ev.effectiveDurationMinutes || ev.meeting.durationMinutes || 60,
    );
    setRescheduleDuration(initDur);
    setRescheduleEndFocused(false);
    setRescheduleEndDraft(
      computeEndTimeFromDuration(initTime, initDur, {
        dateStr: formatZonedDateStr(s, tz),
        timeZone: tz,
      }).endTimeStr,
    );
    setRescheduleTitle(ev.effectiveTitle);
    setRescheduleNotify("auto");
    setRescheduleError(null);
  }
  async function handleRescheduleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setRescheduleError(null);
    if (!rescheduleDate || !rescheduleTime) return setRescheduleError("Укажите новую дату и время");
    const nextDt = parseDateInTimezone(rescheduleDate, rescheduleTime, rescheduleTz);
    if (!nextDt) return setRescheduleError("Некорректная дата или время");
    const dur = clampMeetingDuration(rescheduleDuration);
    try {
      if (rescheduleTarget.isRecurring && rescheduleScope === "single") {
        const t = rescheduleTitle.trim();
        await onRescheduleOccurrence(rescheduleTarget.meetingId, {
          originalStartAt: rescheduleTarget.originalStartAt,
          occurrenceIndex: rescheduleTarget.occurrenceIndex,
          newStartAt: nextDt.toISOString(),
          durationMinutes: dur,
          ...(t && t !== rescheduleTarget.meeting.title ? { title: t } : {}),
          notifyAttendees: rescheduleNotify,
        });
      } else {
        const iso = computeRescheduledSeriesStartIso(
          rescheduleTarget.startAt,
          rescheduleTarget.meeting.scheduledAt,
          nextDt.toISOString(),
          rescheduleTarget.isRecurring,
          rescheduleTz,
        );
        await onRescheduleSeries(rescheduleTarget.meetingId, {
          scheduledAt: iso,
          durationMinutes: dur,
          notifyAttendees: rescheduleNotify,
        });
      }
      setRescheduleTarget(null);
    } catch (err) {
      setRescheduleError(err instanceof Error ? err.message : "Не удалось перенести встречу");
    }
  }

  const todayKey = toDateKey(new Date());
  const entriesByDay = useMemo(
    () => groupCalendarEventsByDay(events, externalEvents),
    [events, externalEvents],
  );
  const weekBlocksByDay = useMemo(
    () => buildWeekBlocksByDay(events, externalEvents),
    [events, externalEvents],
  );
  const monthDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => {
    const s = startOfIsoWeek(anchorDate);
    return Array.from(
      { length: 7 },
      (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i),
    );
  }, [anchorDate]);
  const selectedEventRef = useRef(selectedEvent);
  selectedEventRef.current = selectedEvent;
  const weekDaysRef = useRef<Date[]>([]);
  weekDaysRef.current = weekDays;
  useEffect(() => {
    if (viewMode !== "week" || !weekScrollRef.current) return;
    let targetHour = 8;
    const sel = selectedEventRef.current;
    if (sel) {
      const evStart = new Date(sel.startAt);
      const evKey = toDateKey(evStart);
      if (weekDaysRef.current.some((d) => toDateKey(d) === evKey)) {
        const h = evStart.getHours();
        if (h < 8 || h >= 19) targetHour = Math.max(0, Math.min(h - 1, 18));
      }
    }
    weekScrollRef.current.scrollTop = Math.max(0, targetHour * 56 - 16);
  }, [viewMode]);
  const agendaGroups = useMemo(() => buildAgendaDayGroups(entriesByDay), [entriesByDay]);
  const headerTitle = useMemo(
    () => formatCalendarHeaderTitle(anchorDate, viewMode, weekDays),
    [anchorDate, viewMode, weekDays],
  );

  const handleNavigate = (dir: -1 | 1) =>
    onAnchorDateChange(stepCalendarAnchorDate(anchorDate, viewMode, dir));
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div data-testid="calendar-panel" className="flex flex-1 min-h-0 flex-col bg-canvas">
      <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 sm:px-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 items-center rounded-lg border border-line bg-canvas p-0.5">
            <button
              type="button"
              data-testid="calendar-prev-btn"
              onClick={() => handleNavigate(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg transition"
              aria-label="Назад"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="calendar-today-btn"
              onClick={() => onAnchorDateChange(new Date())}
              className="h-7 rounded-md px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
            >
              Сегодня
            </button>
            <button
              type="button"
              data-testid="calendar-next-btn"
              onClick={() => handleNavigate(1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg transition"
              aria-label="Вперёд"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h1
            data-testid="calendar-header-title"
            className="text-[15px] font-semibold tracking-tight text-fg tabular-nums"
          >
            {headerTitle}
          </h1>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-accent" />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="lsm-segment-track flex h-8 items-center rounded-lg p-0.5 text-xs font-medium">
            {(
              [
                { id: "month", label: "Месяц", icon: CalendarIcon },
                { id: "week", label: "Неделя", icon: Clock },
                { id: "agenda", label: "Список", icon: List },
                { id: "assistant", label: "Помощник", icon: LayoutGrid },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                data-testid={`calendar-view-${id}`}
                onClick={() => onViewModeChange(id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition ${viewMode === id ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="calendar-exchange-settings-btn"
            onClick={onOpenExchangeSettings}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-elevated px-2.5 text-xs font-medium text-fg hover:bg-surface-hover transition"
          >
            <Server className="h-3.5 w-3.5 text-fg-muted" />
            <span className="hidden md:inline">Exchange</span>
            {exchangeAccount?.status === "connected" && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            )}
          </button>
          {exchangeAccount?.status === "connected" && (
            <button
              type="button"
              data-testid="calendar-exchange-sync-btn"
              disabled={exchangeSyncing}
              onClick={onSyncExchangeCalendar}
              title="Синхронизировать календарь с Exchange"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line-strong bg-surface-elevated text-fg-secondary hover:bg-surface-hover disabled:opacity-50 transition"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${exchangeSyncing ? "animate-spin text-accent" : ""}`}
              />
            </button>
          )}
          {onOpenAiMeetingModal && (
            <button
              type="button"
              data-testid="calendar-ai-draft-btn"
              onClick={onOpenAiMeetingModal}
              title="Создать встречу с ИИ: текстом, голосом и правками"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-elevated px-2.5 text-xs font-medium text-fg hover:bg-surface-hover transition"
            >
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              <span className="hidden sm:inline">Создать с ИИ</span>
            </button>
          )}
          <button
            type="button"
            data-testid="calendar-create-meeting-btn"
            onClick={() => onCreateMeetingAt()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Новая встреча</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
          {viewMode === "month" && (
            <div
              data-testid="calendar-month-grid"
              className="lsm-scroll flex flex-1 min-h-0 flex-col overflow-x-auto"
            >
              <div className="flex flex-1 min-h-0 min-w-[680px] flex-col">
                <div className="grid grid-cols-7 border-b border-line bg-surface-subtle text-center text-[11px] font-semibold uppercase tracking-wider text-fg-muted shrink-0">
                  {WEEKDAY_HEADERS.map((wd) => (
                    <div key={wd} className="py-2">
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="lsm-scroll grid flex-1 min-h-0 grid-cols-7 grid-rows-6 divide-x divide-y divide-line-subtle overflow-y-auto">
                  {monthDays.map((day) => {
                    const key = toDateKey(day);
                    const inMo = day.getMonth() === anchorDate.getMonth();
                    const isTod = key === todayKey;
                    const combined = entriesByDay.get(key) ?? [];
                    const vis = combined.slice(0, 3);
                    const ov = combined.length - vis.length;
                    const createAtDay = () =>
                      onCreateMeetingAt(
                        new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0, 0),
                      );
                    return (
                      <div
                        key={key}
                        data-testid={`calendar-day-${key}`}
                        className={`group relative flex min-h-[104px] flex-col p-1.5 transition ${inMo ? "bg-canvas hover:bg-surface-subtle" : "bg-canvas/70 hover:bg-surface-subtle"}`}
                      >
                        <button
                          type="button"
                          aria-label={`Создать встречу ${key}`}
                          onClick={createAtDay}
                          className="mb-1 flex w-full items-center justify-between px-0.5 cursor-pointer"
                        >
                          <span
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums ${isTod ? "bg-accent text-white font-semibold" : inMo ? "text-fg" : "text-fg-dim"}`}
                          >
                            {day.getDate()}
                          </span>
                          <span className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-fg-muted hover:text-accent transition">
                            <Plus className="h-3 w-3" />
                          </span>
                        </button>
                        <div className="flex flex-1 flex-col space-y-1 min-h-0 overflow-hidden">
                          {vis.map((item) => {
                            if (item.kind === "outlook") {
                              const ext = item.ext;
                              const st = new Date(ext.startAt);
                              const isHl = isNewMeetingHighlighted(
                                "exchange",
                                ext.ewsItemId,
                                ext.isNew,
                                highlightedNewKeys,
                              );
                              return (
                                <button
                                  key={`ext-${ext.id}:${key}`}
                                  type="button"
                                  data-testid={
                                    item.isContinuation
                                      ? `calendar-external-event-${ext.id}-cont-${key}`
                                      : `calendar-external-event-${ext.id}`
                                  }
                                  data-new-meeting={isHl ? "true" : undefined}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectExternalEvent(ext);
                                  }}
                                  title={`Outlook: ${formatTimeHM(st)}–${formatTimeHM(new Date(ext.endAt))}${item.spanDayOffset > 0 ? ` (+${item.spanDayOffset} д.)` : ""} ${ext.subject}`}
                                  className={`flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] transition truncate ${isHl ? "ring-1 ring-amber-400" : ""} ${getCalendarOutlookPillClass(selectedExternalEvent?.id === ext.id)}`}
                                >
                                  {isHl && (
                                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                                  )}
                                  <span className="shrink-0 font-mono text-[10px] opacity-85">
                                    {item.isContinuation ? "↳ 00:00" : formatTimeHM(st)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate font-medium">
                                    {ext.subject}
                                  </span>
                                  {!item.isContinuation && item.spanDayOffset > 0 && (
                                    <span className="shrink-0 text-[9px] font-semibold opacity-80">
                                      +{item.spanDayOffset} д.
                                    </span>
                                  )}
                                </button>
                              );
                            }
                            const ev = item.ev;
                            const st = new Date(ev.startAt);
                            const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                            const isHl = isNewMeetingHighlighted(
                              "lsm",
                              ev.meetingId,
                              ev.meeting.isNew,
                              highlightedNewKeys,
                            );
                            return (
                              <button
                                key={`${ev.occurrenceId}:${key}`}
                                type="button"
                                data-testid={
                                  item.isContinuation
                                    ? `calendar-event-${ev.meetingId}-cont-${key}`
                                    : `calendar-event-${ev.meetingId}`
                                }
                                data-new-meeting={isHl ? "true" : undefined}
                                data-occurrence-id={ev.occurrenceId}
                                data-occurrence-index={ev.occurrenceIndex}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectEvent(ev);
                                }}
                                title={`${formatTimeHM(st)}–${formatTimeHM(new Date(ev.endAt))}${item.spanDayOffset > 0 ? ` (+${item.spanDayOffset} д.)` : ""} ${ev.effectiveTitle}${ev.isModifiedOccurrence ? " (перенесена)" : ""}`}
                                className={`flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] transition truncate ${isHl ? "ring-1 ring-amber-400" : ""} ${getCalendarEventPillClass(resolveCalendarEventTone({ selected: sel, isModifiedOccurrence: ev.isModifiedOccurrence, isOrganizer: ev.meeting.isOrganizer, isParticipant: ev.meeting.isParticipant }))}`}
                              >
                                {isHl && (
                                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                                )}
                                <span className="shrink-0 font-mono text-[10px] opacity-85">
                                  {item.isContinuation ? "↳ 00:00" : formatTimeHM(st)}
                                </span>
                                <span className="min-w-0 flex-1 truncate font-medium">
                                  {ev.effectiveTitle}
                                </span>
                                {!item.isContinuation && item.spanDayOffset > 0 && (
                                  <span className="shrink-0 text-[9px] font-semibold opacity-80">
                                    +{item.spanDayOffset} д.
                                  </span>
                                )}
                                {ev.isModifiedOccurrence && (
                                  <span
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${sel ? "bg-amber-200" : "bg-amber-600 dark:bg-amber-300"}`}
                                  />
                                )}
                                {ev.isRecurring && (
                                  <Repeat className="h-2.5 w-2.5 shrink-0 opacity-75" />
                                )}
                              </button>
                            );
                          })}
                          {ov > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAnchorDateChange(day);
                                onViewModeChange("agenda");
                              }}
                              className="w-full rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-accent hover:bg-accent-soft"
                            >
                              +{ov} ещё
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Добавить встречу на ${key}`}
                            onClick={createAtDay}
                            className="min-h-4 w-full flex-1 cursor-pointer"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {viewMode === "week" && (
            <div
              ref={weekScrollRef}
              data-testid="calendar-week-grid"
              className="lsm-scroll relative flex-1 min-h-0 overflow-auto"
            >
              <div className="min-w-[490px]">
                <div className="sticky top-0 z-30 grid grid-cols-[50px_repeat(7,minmax(0,1fr))] border-b border-line bg-surface-subtle">
                  <div className="sticky left-0 top-0 z-40 border-r border-line bg-surface-subtle" />
                  {weekDays.map((d, idx) => {
                    const k = toDateKey(d);
                    const tod = k === todayKey;
                    return (
                      <div
                        key={k}
                        className={`border-r border-line-subtle px-2 py-2 text-center ${tod ? "bg-accent-soft/70" : ""}`}
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                          {WEEKDAY_HEADERS[idx]}
                        </div>
                        <div
                          className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold ${tod ? "bg-accent text-white" : "text-fg"}`}
                        >
                          {d.getDate()}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="relative grid grid-cols-[50px_repeat(7,minmax(0,1fr))] min-h-[1344px]">
                  <div className="sticky left-0 z-20 border-r border-line bg-surface-subtle">
                    {HOURS_OF_DAY.map((h) => (
                      <div
                        key={`hour-label-${h}`}
                        className="h-14 border-b border-line-subtle pr-1.5 pt-1 text-right font-mono text-[10px] text-fg-dim"
                      >
                        {String(h).padStart(2, "0")}:00
                      </div>
                    ))}
                  </div>
                  {weekDays.map((day) => {
                    const key = toDateKey(day);
                    const tod = key === todayKey;
                    const blks = weekBlocksByDay.get(key) ?? [];
                    return (
                      <div
                        key={key}
                        className={`relative overflow-hidden border-r border-line-subtle ${tod ? "bg-accent-soft/25" : ""}`}
                      >
                        {HOURS_OF_DAY.map((h) => (
                          <button
                            key={`${key}-hour-${h}`}
                            type="button"
                            aria-label={`Создать встречу ${key} ${String(h).padStart(2, "0")}:00`}
                            onClick={() =>
                              onCreateMeetingAt(
                                new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0, 0),
                              )
                            }
                            className="block w-full h-14 border-b border-line-subtle hover:bg-accent-soft/50 cursor-pointer transition"
                          />
                        ))}
                        {tod && (
                          <div
                            style={{ top: `${(nowMin / 60) * 56}px` }}
                            className="pointer-events-none absolute inset-x-0 z-[5] flex items-center"
                          >
                            <span className="-ml-1 h-2 w-2 rounded-full bg-rose-500" />
                            <div className="h-[1.5px] flex-1 bg-rose-500/80" />
                          </div>
                        )}
                        {blks.map((blk) => {
                          const ov = blks.filter(
                            (o) =>
                              o.startMin < blk.startMin + blk.dur &&
                              o.startMin + o.dur > blk.startMin,
                          );
                          const w = 100 / Math.max(1, ov.length);
                          const l =
                            Math.max(
                              0,
                              ov.findIndex((o) => o.id === blk.id),
                            ) * w;
                          const maxH = Math.max(16, ((1440 - blk.startMin) / 60) * 56 - 2);
                          const style = {
                            top: `${(blk.startMin / 60) * 56}px`,
                            height: `${Math.min(maxH, Math.max(26, (blk.dur / 60) * 56 - 2))}px`,
                            left: `calc(${l}% + 2px)`,
                            width: `calc(${w}% - 4px)`,
                          };
                          const edgeCls =
                            blk.isContinuation && blk.continuesNextDay
                              ? "rounded-none border-y-dashed"
                              : blk.isContinuation
                                ? "rounded-b-lg rounded-t-none border-t-dashed"
                                : blk.continuesNextDay
                                  ? "rounded-t-lg rounded-b-none border-b-dashed"
                                  : "rounded-lg";
                          if (blk.kind === "outlook") {
                            const ext = blk.ext;
                            const extTime = formatWeekBlockTimeParts(
                              blk.isContinuation,
                              blk.continuesNextDay,
                              ext.startAt,
                              ext.endAt,
                            );
                            const isHl = isNewMeetingHighlighted(
                              "exchange",
                              ext.ewsItemId,
                              ext.isNew,
                              highlightedNewKeys,
                            );
                            return (
                              <button
                                key={blk.id}
                                type="button"
                                title={`${ext.subject} · ${formatTimeHM(new Date(ext.startAt))}–${formatTimeHM(new Date(ext.endAt))}`}
                                data-testid={
                                  blk.isContinuation
                                    ? `calendar-week-external-${ext.id}-cont-${key}`
                                    : `calendar-week-external-${ext.id}`
                                }
                                data-new-meeting={isHl ? "true" : undefined}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectExternalEvent(ext);
                                }}
                                style={style}
                                className={`absolute z-10 overflow-hidden border px-1 xl:px-1.5 py-1 text-left transition ${edgeCls} ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${getCalendarOutlookBlockClass(selectedExternalEvent?.id === ext.id)}`}
                              >
                                <div
                                  className={`flex items-center gap-x-0.5 text-[9.5px] font-medium tabular-nums leading-tight opacity-90 ${blk.dur >= 60 ? "flex-wrap" : "overflow-hidden"}`}
                                >
                                  <span className="whitespace-nowrap">{extTime.start}</span>
                                  {extTime.end && (
                                    <span className="whitespace-nowrap">{extTime.end}</span>
                                  )}
                                  {isHl && <CalendarNewBadge variant="xs" />}
                                  <span
                                    className={`rounded px-1 text-[8px] font-semibold ${selectedExternalEvent?.id === ext.id ? "bg-white/20 text-white" : "bg-cyan-700/15 text-cyan-900 dark:bg-black/25 dark:text-cyan-50"}`}
                                  >
                                    Outlook
                                  </span>
                                </div>
                                <div
                                  className={`text-[11px] font-semibold leading-tight ${blk.dur >= 60 ? "line-clamp-3 break-words" : "truncate"}`}
                                >
                                  {ext.subject}
                                </div>
                              </button>
                            );
                          }
                          const ev = blk.ev;
                          const evTime = formatWeekBlockTimeParts(
                            blk.isContinuation,
                            blk.continuesNextDay,
                            ev.startAt,
                            ev.endAt,
                          );
                          const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                          const isHl = isNewMeetingHighlighted(
                            "lsm",
                            ev.meetingId,
                            ev.meeting.isNew,
                            highlightedNewKeys,
                          );
                          return (
                            <button
                              key={blk.id}
                              type="button"
                              title={`${ev.effectiveTitle} · ${formatZonedHM(ev.startAt, ev.meeting.timezone)}–${formatZonedHM(ev.endAt, ev.meeting.timezone)} (${ev.meeting.timezone})`}
                              data-testid={
                                blk.isContinuation
                                  ? `calendar-week-event-${ev.meetingId}-cont-${key}`
                                  : `calendar-week-event-${ev.meetingId}`
                              }
                              data-new-meeting={isHl ? "true" : undefined}
                              data-occurrence-id={ev.occurrenceId}
                              data-occurrence-index={ev.occurrenceIndex}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectEvent(ev);
                              }}
                              style={style}
                              className={`absolute z-10 overflow-hidden border px-1 xl:px-1.5 py-1 text-left transition ${edgeCls} ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${getCalendarEventBlockClass(resolveCalendarEventTone({ selected: sel, isModifiedOccurrence: ev.isModifiedOccurrence, isOrganizer: ev.meeting.isOrganizer, isParticipant: ev.meeting.isParticipant }))}`}
                            >
                              <div
                                className={`flex items-center gap-x-0.5 text-[9.5px] font-medium tabular-nums leading-tight opacity-90 ${blk.dur >= 60 ? "flex-wrap" : "overflow-hidden"}`}
                              >
                                <span className="whitespace-nowrap">{evTime.start}</span>
                                {evTime.end && (
                                  <span className="whitespace-nowrap">{evTime.end}</span>
                                )}
                                {isHl && <CalendarNewBadge variant="xs" />}
                                {ev.isRecurring && <Repeat className="h-2.5 w-2.5 shrink-0" />}
                              </div>
                              <div
                                className={`text-[11px] font-semibold leading-tight ${blk.dur >= 60 ? "line-clamp-3 break-words" : "truncate"}`}
                              >
                                {ev.effectiveTitle}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {viewMode === "agenda" && (
            <div
              data-testid="calendar-agenda-list"
              className="lsm-scroll flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
            >
              {agendaGroups.length === 0 ? (
                <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface/80 p-8 text-center space-y-3">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                    <CalendarIcon className="h-6 w-6" />
                  </div>
                  <h3 className="text-sm font-semibold text-fg">Нет запланированных встреч</h3>
                  <p className="text-xs text-fg-muted">
                    Создайте первую встречу с расписанием, участниками и правилами доступа к записи
                    и транскрибации.
                  </p>
                  <button
                    type="button"
                    onClick={() => onCreateMeetingAt()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Запланировать встречу
                  </button>
                </div>
              ) : (
                agendaGroups.map((g) => {
                  const tod = g.dateKey === todayKey;
                  return (
                    <div key={g.dateKey} className="space-y-2.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${tod ? "bg-accent text-white" : "border border-line bg-surface text-fg"}`}
                        >
                          {g.date.toLocaleDateString("ru-RU", {
                            weekday: "short",
                            day: "2-digit",
                            month: "long",
                          })}
                        </span>
                        {tod && (
                          <span className="text-[11px] font-medium text-accent">Сегодня</span>
                        )}
                      </div>
                      <div className="space-y-2">
                        {g.items.map((item) => {
                          if (item.kind === "outlook") {
                            const ext = item.ext;
                            const isHl = isNewMeetingHighlighted(
                              "exchange",
                              ext.ewsItemId,
                              ext.isNew,
                              highlightedNewKeys,
                            );
                            const dayOff = getZonedDayOffset(ext.startAt, ext.endAt, browserTz);
                            return (
                              <button
                                key={`ext-${ext.id}:${g.dateKey}`}
                                type="button"
                                data-testid={
                                  item.isContinuation
                                    ? `calendar-agenda-external-${ext.id}-cont-${g.dateKey}`
                                    : `calendar-agenda-external-${ext.id}`
                                }
                                data-new-meeting={isHl ? "true" : undefined}
                                onClick={() => onSelectExternalEvent(ext)}
                                className={`block w-full text-left cursor-pointer rounded-2xl border p-4 transition ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${selectedExternalEvent?.id === ext.id ? "border-cyan-500/60 bg-cyan-500/12 dark:bg-cyan-950/50" : "border-cyan-500/30 bg-surface-subtle hover:border-cyan-500/55"}`}
                              >
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-cyan-800 dark:text-cyan-300">
                                      {item.isContinuation
                                        ? `↳ 00:00 – ${item.continuesNextDay ? "24:00 (+1 д.)" : formatTimeHM(new Date(ext.endAt))}`
                                        : `${formatTimeHM(new Date(ext.startAt))} – ${formatTimeHM(new Date(ext.endAt))}`}
                                      {!item.isContinuation && dayOff > 0 ? (
                                        <span className="ml-1 text-[11px] text-cyan-700 dark:text-cyan-200">
                                          (+{dayOff} д.)
                                        </span>
                                      ) : null}
                                    </span>
                                    {item.isContinuation && (
                                      <span className="rounded-full border border-cyan-500/35 bg-cyan-500/12 px-2 py-0.5 text-[10px] font-medium text-cyan-800 dark:text-cyan-200">
                                        Продолжение
                                      </span>
                                    )}
                                    <span className="text-sm font-semibold text-fg">
                                      {ext.subject}
                                    </span>
                                    {isHl && <CalendarNewBadge variant="pill" />}
                                    <span className="rounded-full border border-cyan-500/35 bg-cyan-500/12 px-2 py-0.5 text-[10px] font-semibold text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-200">
                                      Outlook / Exchange
                                    </span>
                                  </div>
                                  {ext.location && (
                                    <div className="inline-flex items-center gap-1 text-xs text-fg-secondary">
                                      <MapPin className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                                      <span className="truncate">{ext.location}</span>
                                    </div>
                                  )}
                                  {(ext.bodyText || ext.bodyPreview) && (
                                    <p className="line-clamp-2 text-xs text-fg-muted">
                                      {ext.bodyText || ext.bodyPreview}
                                    </p>
                                  )}
                                  {(ext.attendees.length > 0 ||
                                    ext.organizerName ||
                                    ext.organizerEmail) && (
                                    <div className="flex flex-wrap items-center gap-2.5 pt-0.5 text-[11px] text-fg-muted">
                                      {ext.attendees.length > 0 && (
                                        <span className="inline-flex items-center gap-1">
                                          <Users className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
                                          {ext.attendees.length} уч.
                                        </span>
                                      )}
                                      {(ext.organizerName || ext.organizerEmail) && (
                                        <span className="truncate">
                                          Организатор: {ext.organizerName || ext.organizerEmail}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </button>
                            );
                          }
                          const ev = item.ev;
                          const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                          const isHl = isNewMeetingHighlighted(
                            "lsm",
                            ev.meetingId,
                            ev.meeting.isNew,
                            highlightedNewKeys,
                          );
                          const dayOff = getZonedDayOffset(ev.startAt, ev.endAt, browserTz);
                          return (
                            <div
                              key={`${ev.occurrenceId}:${g.dateKey}`}
                              data-testid={
                                item.isContinuation
                                  ? `calendar-agenda-event-${ev.meetingId}-cont-${g.dateKey}`
                                  : `calendar-agenda-event-${ev.meetingId}`
                              }
                              data-new-meeting={isHl ? "true" : undefined}
                              data-occurrence-id={ev.occurrenceId}
                              data-occurrence-index={ev.occurrenceIndex}
                              className={`rounded-2xl border p-4 transition ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${sel ? "border-accent/60 bg-surface-elevated" : "border-line bg-surface hover:border-line-strong hover:bg-surface-elevated"}`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <button
                                  type="button"
                                  onClick={() => onSelectEvent(ev)}
                                  className="min-w-0 flex-1 space-y-1.5 text-left cursor-pointer"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-300">
                                      {item.isContinuation
                                        ? `↳ 00:00 – ${item.continuesNextDay ? "24:00 (+1 д.)" : formatTimeHM(new Date(ev.endAt))}`
                                        : `${formatTimeHM(new Date(ev.startAt))} – ${formatTimeHM(new Date(ev.endAt))}`}
                                      {!item.isContinuation && dayOff > 0 ? (
                                        <span className="ml-1 text-[11px] text-accent">
                                          (+{dayOff} д.)
                                        </span>
                                      ) : null}
                                    </span>
                                    {item.isContinuation && (
                                      <span className="rounded-full border border-accent/35 bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent">
                                        Продолжение
                                      </span>
                                    )}
                                    <span className="text-sm font-semibold text-fg">
                                      {ev.effectiveTitle}
                                    </span>
                                    {isHl && <CalendarNewBadge variant="pill" />}
                                    {ev.isModifiedOccurrence && (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                                        Перенесена
                                      </span>
                                    )}
                                    {ev.isRecurring && (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                        <Repeat className="h-2.5 w-2.5" />
                                        {formatRecurrenceSummary(
                                          ev.meeting.recurrence,
                                          ev.meeting.scheduledAt,
                                          ev.meeting.timezone,
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  {ev.effectiveDescription && (
                                    <p className="line-clamp-2 text-xs text-fg-secondary">
                                      {ev.effectiveDescription}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-muted pt-0.5">
                                    <span className="inline-flex items-center gap-1">
                                      <Users className="h-3 w-3 text-fg-muted" />
                                      {Math.max(1, ev.meeting.participants.length)} уч.
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      {ev.meeting.allowExternalGuests ? (
                                        <>
                                          <Globe className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                          {ev.meeting.lobbyEnabled
                                            ? "Внешние (лобби)"
                                            : "Внешние разрешены"}
                                        </>
                                      ) : (
                                        <>
                                          <Lock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                                          Только сотрудники
                                        </>
                                      )}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Film className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                                      Запись: {ACCESS_POLICY_LABELS_RU[ev.meeting.recordingAccess]}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <FileText className="h-3 w-3 text-violet-600 dark:text-violet-400" />
                                      Транскрипт:{" "}
                                      {ACCESS_POLICY_LABELS_RU[ev.meeting.transcriptAccess]}
                                    </span>
                                  </div>
                                </button>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJoinMeeting(ev.meeting);
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition"
                                  >
                                    <Video className="h-3.5 w-3.5" />
                                    Войти
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onCopyLink(ev.meeting);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-xl border border-line-strong bg-surface-elevated px-2.5 py-1.5 text-xs text-fg-secondary hover:bg-surface-hover transition"
                                  >
                                    {copiedMeetingId === ev.meeting.id ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {viewMode === "assistant" && (
            <div className="lsm-scroll flex flex-1 min-h-0 flex-col overflow-y-auto">
              <SchedulingAssistant
                token={token}
                users={users}
                availableTags={availableTags}
                currentUserId={currentUserId}
                dateStr={toDateKey(anchorDate)}
                timeStr={assistantTimeStr}
                durationMinutes={assistantDuration}
                timezone={assistantTimezone}
                onChangeTimezone={setAssistantTimezone}
                participantIds={assistantParticipantIds}
                extraEmails={assistantExtraEmails}
                onChangeExtraEmails={setAssistantExtraEmails}
                onChangeParticipants={setAssistantParticipantIds}
                onChangeDate={(ns) => {
                  const p = ns.split("-").map(Number);
                  if (p.length === 3 && p.every(Number.isFinite))
                    onAnchorDateChange(new Date(p[0]!, p[1]! - 1, p[2]!));
                }}
                onChangeTime={setAssistantTimeStr}
                onChangeDuration={setAssistantDuration}
                exchangeConnected={exchangeAccount?.status === "connected"}
                mode="standalone"
                onCreateMeetingFromSlot={() => {
                  const dt =
                    parseDateInTimezone(
                      toDateKey(anchorDate),
                      assistantTimeStr,
                      assistantTimezone,
                    ) ?? anchorDate;
                  if (onCreateMeetingFromAssistant)
                    onCreateMeetingFromAssistant({
                      startDate: dt,
                      durationMinutes: assistantDuration,
                      timezone: assistantTimezone,
                      participantIds: assistantParticipantIds,
                      externalAttendeeEmails: assistantExtraEmails,
                    });
                  else onCreateMeetingAt(dt);
                }}
              />
            </div>
          )}
        </div>

        {selectedEvent && (
          <aside
            data-testid="calendar-event-detail"
            className="flex w-full max-w-[300px] xl:max-w-[336px] shrink-0 flex-col border-l border-line bg-surface-subtle shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-accent">
                  <CalendarIcon className="h-3.5 w-3.5" />
                  <span>
                    {selectedEvent.isScheduled ? "Запланированная встреча" : "Мгновенная встреча"}
                  </span>
                  {selectedEvent.isModifiedOccurrence && (
                    <span
                      data-testid="calendar-event-modified-badge"
                      className="rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200"
                    >
                      Перенесена
                    </span>
                  )}
                </div>
                <h2 className="mt-1 text-base font-semibold text-fg break-words">
                  {selectedEvent.effectiveTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectEvent(null)}
                aria-label="Закрыть детали"
                className="rounded-full p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="lsm-scroll flex-1 overflow-y-auto p-4 space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="calendar-detail-join-btn"
                  onClick={() => onJoinMeeting(selectedEvent.meeting)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
                >
                  <Video className="h-4 w-4" />
                  Войти в ВКС
                </button>
                <button
                  type="button"
                  data-testid="calendar-detail-copy-btn"
                  onClick={() => onCopyLink(selectedEvent.meeting)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-surface-elevated px-3 py-2 text-xs font-medium text-fg hover:bg-surface-hover transition"
                >
                  {copiedMeetingId === selectedEvent.meeting.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedMeetingId === selectedEvent.meeting.id
                    ? "Скопировано"
                    : selectedEvent.meeting.allowExternalGuests
                      ? "Ссылка"
                      : "Ссылка (внутр.)"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="calendar-detail-ics-btn"
                  onClick={() => onDownloadIcs(selectedEvent.meeting)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-surface-elevated px-2.5 py-1.5 text-[11px] font-medium text-fg hover:bg-surface-hover transition"
                >
                  <Download className="h-3.5 w-3.5 text-accent" />В Outlook (.ics)
                </button>
                {selectedEvent.meeting.exchangeSynced ? (
                  <span
                    data-testid="calendar-detail-exchange-synced-badge"
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300"
                  >
                    <Check className="h-3 w-3" />В Exchange
                  </span>
                ) : exchangeAccount?.status === "connected" ? (
                  <button
                    type="button"
                    data-testid="calendar-detail-push-exchange-btn"
                    disabled={syncingMeetingId === selectedEvent.meeting.id}
                    onClick={() => onSyncMeetingToExchange(selectedEvent.meeting)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/12 px-2.5 py-1.5 text-[11px] font-medium text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50 transition"
                  >
                    {syncingMeetingId === selectedEvent.meeting.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Server className="h-3 w-3" />
                    )}
                    Отправить в Exchange
                  </button>
                ) : null}
              </div>
              <div className="rounded-xl border border-line bg-canvas/75 p-3 space-y-2 text-xs">
                <div className="flex items-start gap-2.5 text-fg">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <div>
                    <div className="font-medium">
                      {new Date(selectedEvent.startAt).toLocaleDateString("ru-RU", {
                        weekday: "long",
                        day: "2-digit",
                        month: "long",
                        year: "numeric",
                        timeZone: selectedEvent.meeting.timezone,
                      })}
                    </div>
                    <div className="text-fg-muted">
                      {new Date(selectedEvent.startAt).toLocaleTimeString("ru-RU", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: selectedEvent.meeting.timezone,
                      })}{" "}
                      –{" "}
                      {new Date(selectedEvent.endAt).toLocaleTimeString("ru-RU", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: selectedEvent.meeting.timezone,
                      })}
                      {(() => {
                        const dayOff = getZonedDayOffset(
                          selectedEvent.startAt,
                          selectedEvent.endAt,
                          selectedEvent.meeting.timezone,
                        );
                        return dayOff > 0 ? (
                          <span className="ml-1 font-medium text-accent">(+{dayOff} д.)</span>
                        ) : null;
                      })()} ({formatDurationRu(selectedEvent.effectiveDurationMinutes)}) •{" "}
                      {selectedEvent.meeting.timezone}
                    </div>
                    {(() => {
                      const localEquiv = formatLocalEquivalentTimeRange(
                        selectedEvent.startAt,
                        selectedEvent.endAt,
                        selectedEvent.meeting.timezone,
                        browserTz,
                      );
                      return localEquiv ? (
                        <div className="mt-0.5 text-[11px] text-fg-dim tabular-nums">
                          Ваше время: {localEquiv} ({browserTz})
                        </div>
                      ) : null;
                    })()}
                    {selectedEvent.isModifiedOccurrence && (
                      <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300/90">
                        Исходное время в серии:{" "}
                        {new Date(selectedEvent.originalStartAt).toLocaleString("ru-RU", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: selectedEvent.meeting.timezone,
                        })}
                      </div>
                    )}
                  </div>
                </div>
                {selectedEvent.meeting.recurrence &&
                  selectedEvent.meeting.recurrence.frequency !== "none" && (
                    <div className="flex items-center gap-2.5 text-sky-700 dark:text-sky-300 border-t border-line pt-2">
                      <Repeat className="h-4 w-4 shrink-0" />
                      <span>
                        {formatRecurrenceSummary(
                          selectedEvent.meeting.recurrence,
                          selectedEvent.meeting.scheduledAt,
                          selectedEvent.meeting.timezone,
                        )}
                      </span>
                    </div>
                  )}
              </div>
              {selectedEvent.effectiveDescription && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                    Описание
                  </div>
                  <div className="rounded-xl border border-line bg-canvas/75 p-3 text-xs leading-relaxed text-fg whitespace-pre-wrap">
                    {selectedEvent.effectiveDescription}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  Ваш статус участия
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { status: "accepted", label: "Пойду", icon: Check },
                      { status: "tentative", label: "Возможно", icon: HelpCircle },
                      { status: "declined", label: "Не смогу", icon: XCircle },
                    ] as const
                  ).map(({ status, label, icon: Icon }) => (
                    <button
                      key={status}
                      type="button"
                      data-testid={`calendar-rsvp-${status}`}
                      disabled={rsvpBusyMeetingId === selectedEvent.meeting.id}
                      onClick={() => void onUpdateRsvp(selectedEvent.meeting.id, status)}
                      className={`inline-flex items-center justify-center gap-1 rounded-xl border py-1.5 text-[11px] font-medium transition ${selectedEvent.meeting.myRsvpStatus === status ? RSVP_META[status].badgeClass : "border-line bg-canvas/75 text-fg-secondary hover:bg-surface-elevated"}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2 rounded-xl border border-line bg-canvas/75 p-3 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  Доступ и безопасность
                </div>
                <div className="flex items-start gap-2.5">
                  {selectedEvent.meeting.allowExternalGuests ? (
                    <Globe className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  )}
                  <div>
                    <div className="font-medium text-fg">
                      {selectedEvent.meeting.allowExternalGuests
                        ? selectedEvent.meeting.lobbyEnabled
                          ? "Внешние участники через комнату ожидания"
                          : "Внешние участники разрешены по ссылке"
                        : "Внешние участники отключены"}
                    </div>
                    <div className="text-[11px] text-fg-muted">
                      Код комнаты:{" "}
                      <span className="font-mono">{selectedEvent.meeting.inviteSlug}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 border-t border-line pt-2">
                  <Film className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <div className="min-w-0">
                    <div className="text-fg">
                      <span className="text-fg-muted">Запись: </span>
                      <span className="font-medium">
                        {ACCESS_POLICY_LABELS_RU[selectedEvent.meeting.recordingAccess]}
                      </span>
                    </div>
                    {selectedEvent.meeting.recordingAccess === "selected_users" &&
                      selectedEvent.meeting.recordingAccessUsers.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-fg-muted">
                          {selectedEvent.meeting.recordingAccessUsers
                            .map((u) => u.displayName)
                            .join(", ")}
                        </div>
                      )}
                  </div>
                </div>
                <div className="flex items-start gap-2.5 border-t border-line pt-2">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
                  <div className="min-w-0">
                    <div className="text-fg">
                      <span className="text-fg-muted">Транскрибация: </span>
                      <span className="font-medium">
                        {ACCESS_POLICY_LABELS_RU[selectedEvent.meeting.transcriptAccess]}
                      </span>
                    </div>
                    {selectedEvent.meeting.transcriptAccess === "selected_users" &&
                      selectedEvent.meeting.transcriptAccessUsers.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-fg-muted">
                          {selectedEvent.meeting.transcriptAccessUsers
                            .map((u) => u.displayName)
                            .join(", ")}
                        </div>
                      )}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  Участники (
                  {selectedEvent.meeting.participants.length +
                    (selectedEvent.meeting.externalAttendeeEmails?.length ?? 0) +
                    (selectedEvent.meeting.optionalExternalAttendeeEmails?.length ?? 0)}
                  )
                </div>
                <div className="space-y-1.5">
                  {selectedEvent.meeting.participants.length === 0 &&
                  (selectedEvent.meeting.externalAttendeeEmails?.length ?? 0) === 0 &&
                  (selectedEvent.meeting.optionalExternalAttendeeEmails?.length ?? 0) === 0 ? (
                    <div className="text-xs text-fg-dim">
                      Организатор: {selectedEvent.meeting.organizerName || "Сотрудник"}
                    </div>
                  ) : (
                    <>
                      {[...selectedEvent.meeting.participants]
                        .sort(
                          (a, b) => Number(Boolean(a.isOptional)) - Number(Boolean(b.isOptional)),
                        )
                        .map((p) => (
                          <div
                            key={p.userId}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 ${p.isOptional ? "border-dashed border-amber-500/35 bg-amber-500/[0.06]" : "border-line bg-canvas/60"}`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <div
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(p.displayName)}`}
                              >
                                {getInitials(p.displayName)}
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-xs font-medium text-fg">
                                    {p.displayName}
                                  </span>
                                  {p.role === "organizer" && (
                                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
                                      Организатор
                                    </span>
                                  )}
                                  {p.isOptional && (
                                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                      Необязательный
                                    </span>
                                  )}
                                </div>
                                {p.email && (
                                  <div className="truncate text-[10px] text-fg-dim">{p.email}</div>
                                )}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${RSVP_META[p.rsvpStatus].badgeClass}`}
                            >
                              {RSVP_META[p.rsvpStatus].label}
                            </span>
                          </div>
                        ))}
                      {(selectedEvent.meeting.externalAttendeeEmails ?? []).map((email) => (
                        <div
                          key={email}
                          data-testid={`calendar-detail-external-attendee-${email}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-cyan-50 dark:bg-cyan-950/20 px-2.5 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(email)}`}
                            >
                              {getInitials(email)}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-cyan-950 dark:text-cyan-100">
                                {email}
                              </div>
                              <div className="truncate text-[10px] text-fg-muted">
                                Приглашён по email (Exchange / Outlook)
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-800 dark:text-cyan-200">
                            Outlook
                          </span>
                        </div>
                      ))}
                      {(selectedEvent.meeting.optionalExternalAttendeeEmails ?? []).map((email) => (
                        <div
                          key={`opt-${email}`}
                          data-testid={`calendar-detail-optional-external-attendee-${email}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-amber-500/35 bg-amber-50 dark:bg-amber-950/15 px-2.5 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(email)}`}
                            >
                              {getInitials(email)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-amber-950 dark:text-amber-100">
                                  {email}
                                </span>
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                                  Необязательный
                                </span>
                              </div>
                              <div className="truncate text-[10px] text-fg-muted">
                                Приглашён по email (Exchange / Outlook)
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-800 dark:text-cyan-200">
                            Outlook
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
              <div className="space-y-1.5 border-t border-line pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  Материалы встречи
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    data-testid="calendar-detail-open-chat-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "chat")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-line bg-surface py-2 text-[11px] font-medium text-fg hover:bg-surface-elevated transition"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    Чат
                  </button>
                  <button
                    type="button"
                    data-testid="calendar-detail-open-recordings-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "recordings")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-line bg-surface py-2 text-[11px] font-medium text-fg hover:bg-surface-elevated transition"
                  >
                    {selectedEvent.meeting.canAccessRecordings ? (
                      <Film className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    Записи
                  </button>
                  <button
                    type="button"
                    data-testid="calendar-detail-open-transcripts-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "transcripts")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-line bg-surface py-2 text-[11px] font-medium text-fg hover:bg-surface-elevated transition"
                  >
                    {selectedEvent.meeting.canAccessTranscript ? (
                      <FileText className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    Текст
                  </button>
                </div>
              </div>
            </div>
            {selectedEvent.meeting.isOrganizer && (
              <div className="border-t border-line bg-surface-subtle p-3 space-y-2">
                {confirmDeleteId === selectedEvent.meeting.id ? (
                  <div className="space-y-2 rounded-xl border border-rose-500/40 bg-rose-50 dark:bg-rose-950/50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-rose-900 dark:text-rose-100">
                        {selectedEvent.isRecurring
                          ? "Отменить только эту встречу или всю серию?"
                          : "Удалить встречу?"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg px-1.5 py-0.5 text-[11px] text-fg-secondary hover:bg-surface-hover"
                      >
                        Отмена
                      </button>
                    </div>
                    {selectedEvent.meeting.exchangeSynced && (
                      <label className="flex items-center gap-2 text-[11px] text-rose-800 dark:text-rose-200/90 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="calendar-delete-silent-checkbox"
                          checked={deleteSilent}
                          onChange={(e) => setDeleteSilent(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-rose-400/40 bg-canvas text-rose-500"
                        />
                        <span>Без рассылки писем отмены в Exchange</span>
                      </label>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                      {selectedEvent.isRecurring && (
                        <button
                          type="button"
                          data-testid="calendar-delete-single-occurrence-btn"
                          disabled={deletingMeetingId === selectedEvent.meeting.id}
                          onClick={() =>
                            void onCancelOccurrence(selectedEvent.meeting.id, {
                              originalStartAt: selectedEvent.originalStartAt,
                              occurrenceIndex: selectedEvent.occurrenceIndex,
                              notifyAttendees: deleteSilent ? "none" : "auto",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
                        >
                          {deletingMeetingId === selectedEvent.meeting.id && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          Только эту
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="calendar-detail-confirm-delete-btn"
                        disabled={deletingMeetingId === selectedEvent.meeting.id}
                        onClick={() =>
                          void onDeleteMeeting(
                            selectedEvent.meeting.id,
                            deleteSilent ? "none" : "auto",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                      >
                        {deletingMeetingId === selectedEvent.meeting.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        {selectedEvent.isRecurring ? "Всю серию" : "Удалить"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    {selectedEvent.isScheduled && (
                      <button
                        type="button"
                        data-testid="calendar-detail-reschedule-btn"
                        onClick={() => openRescheduleModal(selectedEvent)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-400/30 dark:text-amber-100 hover:bg-amber-500/25 transition"
                      >
                        <CalendarClock className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
                        Перенести
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="calendar-detail-edit-btn"
                      onClick={() => onEditMeeting(selectedEvent.meeting)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface-elevated px-2.5 py-2 text-xs font-medium text-fg hover:bg-surface-hover transition"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-accent" />
                      {selectedEvent.isScheduled ? "Настройки" : "Редактировать"}
                    </button>
                    <button
                      type="button"
                      data-testid="calendar-detail-delete-btn"
                      onClick={() => setConfirmDeleteId(selectedEvent.meeting.id)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition"
                      title="Удалить встречу"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {!selectedEvent && selectedExternalEvent && (
          <ExternalEventDetailPanel
            event={selectedExternalEvent}
            onClose={() => onSelectExternalEvent(null)}
          />
        )}
      </div>

      {rescheduleTarget && (
        <div
          data-testid="calendar-reschedule-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Перенос встречи"
          {...rescheduleGuard.backdropHandlers}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4 backdrop-blur-sm"
        >
          <div
            ref={rescheduleModalRef}
            className="animate-lsm-pop flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-line bg-surface-subtle px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-fg">Перенести встречу</h3>
                  <p className="truncate max-w-[260px] text-[11px] text-fg-muted">
                    {rescheduleTarget.effectiveTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(reschedulingMeetingId)}
                onClick={rescheduleGuard.requestClose}
                aria-label="Закрыть"
                className="rounded-full p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => void handleRescheduleSubmit(e)}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="lsm-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
                {rescheduleError && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-200">
                    {rescheduleError}
                  </div>
                )}
                {rescheduleTarget.isRecurring && (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                      Что перенести?
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid="reschedule-scope-single"
                        onClick={() => setRescheduleScope("single")}
                        className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${rescheduleScope === "single" ? "border-amber-500/50 bg-amber-500/12 text-fg" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                      >
                        <div className="font-semibold">Только эту встречу</div>
                        <div className="mt-0.5 text-[10px] text-fg-muted">
                          Остальная серия останется по графику
                        </div>
                      </button>
                      <button
                        type="button"
                        data-testid="reschedule-scope-series"
                        onClick={() => setRescheduleScope("series")}
                        className={`rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${rescheduleScope === "series" ? "border-accent/55 bg-accent-soft text-fg" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                      >
                        <div className="font-semibold">Всю серию</div>
                        <div className="mt-0.5 text-[10px] text-fg-muted">
                          Сдвинет все повторения
                        </div>
                      </button>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <div className="col-span-2 space-y-1 sm:col-span-1">
                    <label
                      htmlFor="calendar-reschedule-date"
                      className="text-[11px] font-medium text-fg-secondary"
                    >
                      Новая дата
                    </label>
                    <input
                      id="calendar-reschedule-date"
                      type="date"
                      data-testid="reschedule-date"
                      required
                      value={rescheduleDate}
                      onChange={(e) => setRescheduleDate(e.target.value)}
                      className="w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="calendar-reschedule-time"
                      className="text-[11px] font-medium text-fg-secondary"
                    >
                      Начало
                    </label>
                    <input
                      id="calendar-reschedule-time"
                      type="time"
                      data-testid="reschedule-time"
                      required
                      value={rescheduleTime}
                      onChange={(e) => setRescheduleTime(e.target.value)}
                      className="w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <label
                        htmlFor="calendar-reschedule-end-time"
                        className="text-[11px] font-medium text-fg-secondary"
                      >
                        Конец
                      </label>
                      {rescheduleEndInfo.dayOffset > 0 && (
                        <span
                          title="Встреча заканчивается на следующий день"
                          className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent leading-none"
                        >
                          +{rescheduleEndInfo.dayOffset} д.
                        </span>
                      )}
                    </div>
                    <input
                      id="calendar-reschedule-end-time"
                      type="time"
                      data-testid="reschedule-end-time"
                      required
                      value={
                        rescheduleEndFocused ? rescheduleEndDraft : rescheduleEndInfo.endTimeStr
                      }
                      onFocus={() => {
                        setRescheduleEndDraft(rescheduleEndInfo.endTimeStr);
                        setRescheduleEndFocused(true);
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRescheduleEndDraft(val);
                        const nextDur = resolveEndTimeChange(rescheduleTime, val, false, {
                          dateStr: rescheduleDate,
                          timeZone: rescheduleTz,
                        });
                        if (nextDur !== null) setRescheduleDuration(clampMeetingDuration(nextDur));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const nextDur = resolveEndTimeChange(
                            rescheduleTime,
                            rescheduleEndDraft,
                            true,
                            { dateStr: rescheduleDate, timeZone: rescheduleTz },
                          );
                          if (nextDur !== null) {
                            setRescheduleDuration(clampMeetingDuration(nextDur));
                            setRescheduleEndDraft(
                              computeEndTimeFromDuration(rescheduleTime, nextDur, {
                                dateStr: rescheduleDate,
                                timeZone: rescheduleTz,
                              }).endTimeStr,
                            );
                          }
                        }
                      }}
                      onBlur={() => {
                        setRescheduleEndFocused(false);
                        const nextDur = resolveEndTimeChange(
                          rescheduleTime,
                          rescheduleEndDraft,
                          true,
                          { dateStr: rescheduleDate, timeZone: rescheduleTz },
                        );
                        if (nextDur !== null) {
                          setRescheduleDuration(clampMeetingDuration(nextDur));
                          setRescheduleEndDraft(
                            computeEndTimeFromDuration(rescheduleTime, nextDur, {
                              dateStr: rescheduleDate,
                              timeZone: rescheduleTz,
                            }).endTimeStr,
                          );
                        } else {
                          setRescheduleEndDraft(rescheduleEndInfo.endTimeStr);
                        }
                      }}
                      className="w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="calendar-reschedule-duration"
                    className="block text-[11px] font-medium text-fg-secondary"
                  >
                    Длительность ({rescheduleTz})
                  </label>
                  <DurationPopoverInput
                    inputId="calendar-reschedule-duration"
                    presetsBtnTestId="reschedule-duration-presets-btn"
                    optionTestIdPrefix="reschedule-duration-option-"
                    listboxId="reschedule-duration-listbox"
                    durationMinutes={rescheduleDuration}
                    onSelectDurationPreset={(m) => setRescheduleDuration(clampMeetingDuration(m))}
                  />
                </div>
                <AvailabilityStatusStrip
                  loading={rescheduleAvailLoading}
                  error={rescheduleAvailError}
                  data={rescheduleAvailData}
                  timezone={rescheduleTz}
                  showQuickSlots={true}
                  onApplySlot={(slot: SuggestedTimeSlotDTO) => {
                    const s = new Date(slot.startAt);
                    if (Number.isFinite(s.getTime())) {
                      setRescheduleDate(formatZonedDateStr(s, rescheduleTz));
                      setRescheduleTime(formatZonedTimeStr(s, rescheduleTz));
                    }
                  }}
                />
                {rescheduleTarget.isRecurring && rescheduleScope === "single" && (
                  <div className="space-y-1">
                    <label
                      htmlFor="calendar-reschedule-title"
                      className="text-[11px] font-medium text-fg-secondary"
                    >
                      Название для этого экземпляра (необязательно)
                    </label>
                    <input
                      id="calendar-reschedule-title"
                      type="text"
                      data-testid="reschedule-title"
                      value={rescheduleTitle}
                      onChange={(e) => setRescheduleTitle(e.target.value)}
                      placeholder={rescheduleTarget.meeting.title}
                      className="w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
                    />
                  </div>
                )}
                {rescheduleTarget.meeting.exchangeSynced && (
                  <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg">
                      <Server className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                      Уведомления в Exchange / Outlook
                    </div>
                    <select
                      data-testid="reschedule-notify-mode"
                      aria-label="Уведомления в Exchange / Outlook"
                      value={rescheduleNotify}
                      onChange={(e) => setRescheduleNotify(e.target.value as ExchangeNotifyMode)}
                      className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-cyan-500/60 focus:outline-none"
                    >
                      <option value="auto">
                        Отправить 1 уведомление участникам о новом времени
                      </option>
                      <option value="none">Тихо — перенести в Exchange без рассылки писем</option>
                    </select>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-surface-subtle/60 px-5 py-3">
                <button
                  type="button"
                  disabled={Boolean(reschedulingMeetingId)}
                  onClick={rescheduleGuard.requestClose}
                  className="rounded-xl border border-line-strong bg-surface px-4 py-2 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  data-testid="reschedule-submit-btn"
                  disabled={Boolean(reschedulingMeetingId)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition"
                >
                  {reschedulingMeetingId && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {rescheduleTarget.isRecurring && rescheduleScope === "single"
                    ? "Перенести только эту"
                    : "Перенести"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ModalCloseConfirmDialog
        open={rescheduleGuard.confirmOpen}
        onStay={rescheduleGuard.cancelClose}
        onDiscard={rescheduleGuard.confirmDiscard}
      />
    </div>
  );
}
