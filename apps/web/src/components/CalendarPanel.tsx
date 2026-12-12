import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarAvailabilityResponseDTO,
  type CalendarEventDTO,
  type CancelMeetingOccurrenceInput,
  type ExchangeAccountDTO,
  type ExchangeExternalEventDTO,
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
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
  ExternalLink,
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
import {
  type CalendarScope,
  type CalendarViewMode,
  startOfIsoWeek,
  toDateKey,
} from "../lib/calendarViewMode";
import {
  formatDurationRu,
  formatTimeHM,
  formatZonedDateStr,
  formatZonedTimeStr,
  getBrowserTimezone,
  getDayWindowInTimezone,
  parseDateInTimezone,
} from "../lib/dateTime";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";
import {
  buildMonthGrid,
  MONTH_NAMES,
  RSVP_META,
  WEEKDAY_HEADERS,
} from "./calendar/calendarHelpers";
import { AvailabilityStatusStrip, SchedulingAssistant } from "./SchedulingAssistant";

export interface CalendarSidebarProps {
  anchorDate: Date;
  onSelectDate: (date: Date) => void;
  scope: CalendarScope;
  onScopeChange: (scope: CalendarScope) => void;
  includeInstant: boolean;
  onIncludeInstantChange: (next: boolean) => void;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  onSelectEvent: (event: CalendarEventDTO) => void;
  onSelectExternalEvent: (event: ExchangeExternalEventDTO) => void;
  onCreateMeeting: (initialDate?: Date) => void;
  onJoinMeeting: (meeting: MeetingSummary) => void;
}

export function CalendarSidebar({
  anchorDate,
  onSelectDate,
  scope,
  onScopeChange,
  includeInstant,
  onIncludeInstantChange,
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  onSelectEvent,
  onSelectExternalEvent,
  onJoinMeeting,
}: CalendarSidebarProps) {
  const todayKey = toDateKey(new Date());
  const selectedDayKey = toDateKey(anchorDate);
  const miniDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const eventDatesSet = useMemo(
    () =>
      new Set([
        ...events.map((ev) => toDateKey(new Date(ev.startAt))),
        ...externalEvents.map((ext) => toDateKey(new Date(ext.startAt))),
      ]),
    [events, externalEvents],
  );
  const upcomingMixed = useMemo(() => {
    const nowMs = Date.now() - 30 * 60_000;
    return [
      ...events
        .filter((ev) => Date.parse(ev.endAt) >= nowMs)
        .map((ev) => ({ kind: "lsm" as const, startMs: Date.parse(ev.startAt), ev })),
      ...externalEvents
        .filter((ext) => !ext.isCancelled && Date.parse(ext.endAt) >= nowMs)
        .map((ext) => ({ kind: "outlook" as const, startMs: Date.parse(ext.startAt), ext })),
    ]
      .sort((a, b) => a.startMs - b.startMs)
      .slice(0, 8);
  }, [events, externalEvents]);

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between px-3.5 pt-1">
        <h2 className="text-[15px] font-semibold tracking-tight text-white">Календарь</h2>
      </div>
      <div className="border-b border-white/[0.07] px-3 pb-3 space-y-2.5">
        <div className="lsm-segment-track grid grid-cols-2 rounded-lg p-0.5 text-xs font-medium">
          {(
            [
              { id: "mine", label: "Мои встречи" },
              { id: "organized", label: "Организатор" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`calendar-scope-${item.id}`}
              onClick={() => onScopeChange(item.id)}
              className={`rounded-md py-1.5 transition ${scope === item.id ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer select-none px-0.5">
          <input
            type="checkbox"
            data-testid="calendar-include-instant-toggle"
            checked={includeInstant}
            onChange={(e) => onIncludeInstantChange(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-white/20 bg-canvas text-accent focus:ring-accent"
          />
          <span>Показывать мгновенные встречи</span>
        </label>
      </div>
      <div className="border-b border-white/[0.06] px-3 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-100">
            {MONTH_NAMES[anchorDate.getMonth()]} {anchorDate.getFullYear()}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onSelectDate(new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1))
              }
              className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                onSelectDate(new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1))
              }
              className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white"
              aria-label="Следующий месяц"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-slate-500 mb-1">
          {WEEKDAY_HEADERS.map((wd) => (
            <div key={wd} className="py-0.5">
              {wd}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {miniDays.map((day) => {
            const key = toDateKey(day);
            const inMo = day.getMonth() === anchorDate.getMonth();
            const isTod = key === todayKey;
            const isSel = key === selectedDayKey;
            const hasEv = eventDatesSet.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectDate(day)}
                className={`relative mx-auto flex h-7 w-7 flex-col items-center justify-center rounded-full text-[11px] tabular-nums transition ${isSel ? "bg-accent font-semibold text-white" : isTod ? "border border-blue-400/60 bg-blue-500/15 font-semibold text-blue-300" : inMo ? "text-slate-200 hover:bg-white/[0.08]" : "text-slate-500 hover:bg-white/[0.04]"}`}
              >
                <span>{day.getDate()}</span>
                {hasEv && (
                  <span
                    className={`absolute bottom-0.5 h-1 w-1 rounded-full ${isSel ? "bg-white" : "bg-sky-400"}`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-1 min-h-0 flex-col">
        <div className="px-3.5 pt-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Ближайшие встречи
        </div>
        <div className="lsm-scroll flex-1 overflow-y-auto px-2 pb-3 space-y-1.5">
          {upcomingMixed.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500">
              В выбранном периоде нет предстоящих встреч.
            </div>
          ) : (
            upcomingMixed.map((item) => {
              if (item.kind === "outlook") {
                const ext = item.ext;
                const start = new Date(ext.startAt);
                return (
                  <button
                    key={`ext-${ext.id}`}
                    type="button"
                    onClick={() => onSelectExternalEvent(ext)}
                    className={`block w-full text-left cursor-pointer rounded-xl border p-2.5 transition ${selectedExternalEventId === ext.id ? "border-cyan-400/60 bg-cyan-900/45" : "border-cyan-500/20 bg-cyan-950/25 hover:bg-cyan-950/45"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-cyan-50">
                        {ext.subject}
                      </span>
                      <span className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-300">
                        Outlook
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400">
                      {start.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })} •{" "}
                      {formatTimeHM(start)}
                    </div>
                  </button>
                );
              }
              const ev = item.ev;
              const start = new Date(ev.startAt);
              return (
                <div
                  key={ev.occurrenceId}
                  className={`relative rounded-xl border p-2.5 transition ${selectedOccurrenceId === ev.occurrenceId ? "border-sky-400/50 bg-selection/85" : "border-white/[0.06] bg-surface-elevated/75 hover:bg-surface-elevated"}`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    className="block w-full text-left cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-white">
                        {ev.effectiveTitle}
                      </span>
                      <div className="flex items-center gap-1 shrink-0 mt-0.5">
                        {ev.isModifiedOccurrence && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-amber-400"
                            title="Перенесена"
                          />
                        )}
                        {ev.isRecurring && <Repeat className="h-3 w-3 text-sky-400" />}
                      </div>
                    </div>
                    <div className="mt-1 pr-14 text-[11px] text-slate-400">
                      {start.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })} •{" "}
                      {formatTimeHM(start)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onJoinMeeting(ev.meeting)}
                    className="absolute bottom-2 right-2.5 inline-flex items-center gap-1 rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 hover:bg-sky-500/35"
                  >
                    <Video className="h-2.5 w-2.5" />
                    Войти
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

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
  const [rescheduleTitle, setRescheduleTitle] = useState("");
  const [rescheduleNotify, setRescheduleNotify] = useState<ExchangeNotifyMode>("auto");
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [rescheduleAvailData, setRescheduleAvailData] =
    useState<CalendarAvailabilityResponseDTO | null>(null);
  const [rescheduleAvailLoading, setRescheduleAvailLoading] = useState(false);
  const [rescheduleAvailError, setRescheduleAvailError] = useState<string | null>(null);
  const [assistantTimeStr, setAssistantTimeStr] = useState("10:00");
  const [assistantDuration, setAssistantDuration] = useState(60);
  const [assistantParticipantIds, setAssistantParticipantIds] = useState<string[]>([]);
  const [assistantExtraEmails, setAssistantExtraEmails] = useState<string[]>([]);
  const weekScrollRef = useRef<HTMLDivElement | null>(null);
  const rescheduleModalRef = useRef<HTMLDivElement | null>(null);

  useModalA11y({
    open: Boolean(rescheduleTarget),
    onClose: () => {
      if (!reschedulingMeetingId) setRescheduleTarget(null);
    },
    containerRef: rescheduleModalRef,
  });
  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate || !rescheduleTime) {
      setRescheduleAvailData(null);
      setRescheduleAvailError(null);
      return;
    }
    const dw = getDayWindowInTimezone(rescheduleDate, browserTz);
    const dt = parseDateInTimezone(rescheduleDate, rescheduleTime, browserTz);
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
          emails: rescheduleTarget.meeting.externalAttendeeEmails ?? [],
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(rescheduleDuration || 60))),
          slotStepMinutes: 30,
          timezone: browserTz,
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
    browserTz,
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
  useEffect(() => {
    if (viewMode === "week" && weekScrollRef.current) weekScrollRef.current.scrollTop = 8 * 56 - 16;
  }, [viewMode]);

  function openRescheduleModal(ev: CalendarEventDTO) {
    const s = new Date(ev.startAt);
    setRescheduleTarget(ev);
    setRescheduleScope(ev.isRecurring ? "single" : "series");
    setRescheduleDate(toDateKey(s));
    setRescheduleTime(
      `${String(s.getHours()).padStart(2, "0")}:${String(s.getMinutes()).padStart(2, "0")}`,
    );
    setRescheduleDuration(ev.effectiveDurationMinutes || ev.meeting.durationMinutes || 60);
    setRescheduleTitle(ev.effectiveTitle);
    setRescheduleNotify("auto");
    setRescheduleError(null);
  }
  async function handleRescheduleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setRescheduleError(null);
    if (!rescheduleDate || !rescheduleTime) return setRescheduleError("Укажите новую дату и время");
    const nextDt = new Date(`${rescheduleDate}T${rescheduleTime}:00`);
    if (!Number.isFinite(nextDt.getTime()))
      return setRescheduleError("Некорректная дата или время");
    const dur = Math.max(5, Math.min(1440, Math.round(rescheduleDuration || 60)));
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
        let iso = nextDt.toISOString();
        if (rescheduleTarget.isRecurring && rescheduleTarget.meeting.scheduledAt) {
          const delta = nextDt.getTime() - Date.parse(rescheduleTarget.startAt);
          const base = Date.parse(rescheduleTarget.meeting.scheduledAt);
          if (Number.isFinite(base) && Number.isFinite(delta))
            iso = new Date(base + delta).toISOString();
        }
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
  const eventsByDay = useMemo(() => {
    const m = new Map<string, CalendarEventDTO[]>();
    for (const ev of events) {
      const k = toDateKey(new Date(ev.startAt));
      m.set(k, [...(m.get(k) ?? []), ev]);
    }
    return m;
  }, [events]);
  const externalByDay = useMemo(() => {
    const m = new Map<string, ExchangeExternalEventDTO[]>();
    for (const ext of externalEvents)
      if (!ext.isCancelled) {
        const k = toDateKey(new Date(ext.startAt));
        m.set(k, [...(m.get(k) ?? []), ext]);
      }
    return m;
  }, [externalEvents]);
  const monthDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => {
    const s = startOfIsoWeek(anchorDate);
    return Array.from(
      { length: 7 },
      (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i),
    );
  }, [anchorDate]);
  const agendaGroups = useMemo(() => {
    type Entry =
      | { kind: "lsm"; startMs: number; ev: CalendarEventDTO }
      | { kind: "outlook"; startMs: number; ext: ExchangeExternalEventDTO };
    const byKey = new Map<string, Entry[]>();
    for (const ev of events) {
      const d = new Date(ev.startAt);
      const k = toDateKey(d);
      byKey.set(k, [...(byKey.get(k) ?? []), { kind: "lsm", startMs: d.getTime(), ev }]);
    }
    for (const ext of externalEvents)
      if (!ext.isCancelled) {
        const d = new Date(ext.startAt);
        const k = toDateKey(d);
        byKey.set(k, [...(byKey.get(k) ?? []), { kind: "outlook", startMs: d.getTime(), ext }]);
      }
    return [...byKey.entries()]
      .map(([dateKey, items]) => {
        items.sort((a, b) => a.startMs - b.startMs);
        const [y, m, d] = dateKey.split("-").map(Number);
        return { dateKey, date: new Date(y!, m! - 1, d!), items };
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [events, externalEvents]);
  const headerTitle = useMemo(() => {
    if (viewMode === "assistant")
      return anchorDate.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    if (viewMode === "week") {
      const f = weekDays[0]!;
      const l = weekDays[6]!;
      return f.getMonth() === l.getMonth()
        ? `${f.getDate()}–${l.getDate()} ${MONTH_NAMES[f.getMonth()]} ${f.getFullYear()}`
        : `${f.getDate()} ${f.toLocaleDateString("ru-RU", { month: "short" })} – ${l.getDate()} ${l.toLocaleDateString("ru-RU", { month: "short" })} ${l.getFullYear()}`;
    }
    return `${MONTH_NAMES[anchorDate.getMonth()]} ${anchorDate.getFullYear()}`;
  }, [anchorDate, viewMode, weekDays]);

  const handleNavigate = (dir: -1 | 1) =>
    onAnchorDateChange(
      viewMode === "month"
        ? new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1)
        : new Date(
            anchorDate.getFullYear(),
            anchorDate.getMonth(),
            anchorDate.getDate() +
              dir * (viewMode === "assistant" ? 1 : viewMode === "week" ? 7 : 14),
          ),
    );
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div data-testid="calendar-panel" className="flex flex-1 min-h-0 flex-col bg-canvas">
      <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-surface px-3 py-2 sm:px-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 items-center rounded-lg border border-white/[0.08] bg-canvas p-0.5">
            <button
              type="button"
              data-testid="calendar-prev-btn"
              onClick={() => handleNavigate(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.07] hover:text-white transition"
              aria-label="Назад"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="calendar-today-btn"
              onClick={() => onAnchorDateChange(new Date())}
              className="h-7 rounded-md px-2.5 text-xs font-medium text-slate-200 hover:bg-white/[0.07] transition"
            >
              Сегодня
            </button>
            <button
              type="button"
              data-testid="calendar-next-btn"
              onClick={() => handleNavigate(1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.07] hover:text-white transition"
              aria-label="Вперёд"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h1
            data-testid="calendar-header-title"
            className="text-[15px] font-semibold tracking-tight text-white tabular-nums"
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
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition ${viewMode === id ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"}`}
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
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-elevated px-2.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition"
          >
            <Server className="h-3.5 w-3.5 text-slate-400" />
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
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-surface-elevated text-slate-300 hover:bg-surface-hover disabled:opacity-50 transition"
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
                <div className="grid grid-cols-7 border-b border-white/[0.06] bg-surface-subtle text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
                  {WEEKDAY_HEADERS.map((wd) => (
                    <div key={wd} className="py-2">
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="lsm-scroll grid flex-1 min-h-0 grid-cols-7 grid-rows-6 divide-x divide-y divide-white/[0.05] overflow-y-auto">
                  {monthDays.map((day) => {
                    const key = toDateKey(day);
                    const inMo = day.getMonth() === anchorDate.getMonth();
                    const isTod = key === todayKey;
                    const combined = [
                      ...(eventsByDay.get(key) ?? []).map((ev) => ({
                        kind: "lsm" as const,
                        startMs: Date.parse(ev.startAt),
                        ev,
                      })),
                      ...(externalByDay.get(key) ?? []).map((ext) => ({
                        kind: "outlook" as const,
                        startMs: Date.parse(ext.startAt),
                        ext,
                      })),
                    ].sort((a, b) => a.startMs - b.startMs);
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
                        className={`group relative flex min-h-[104px] flex-col p-1.5 transition ${inMo ? "bg-canvas hover:bg-surface-subtle" : "bg-canvas/90 hover:bg-surface-subtle"}`}
                      >
                        <button
                          type="button"
                          aria-label={`Создать встречу ${key}`}
                          onClick={createAtDay}
                          className="mb-1 flex w-full items-center justify-between px-0.5 cursor-pointer"
                        >
                          <span
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums ${isTod ? "bg-accent text-white font-semibold" : inMo ? "text-slate-200" : "text-slate-500"}`}
                          >
                            {day.getDate()}
                          </span>
                          <span className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-slate-400 hover:text-sky-300 transition">
                            <Plus className="h-3 w-3" />
                          </span>
                        </button>
                        <div className="flex flex-1 flex-col space-y-1 min-h-0 overflow-hidden">
                          {vis.map((item) => {
                            if (item.kind === "outlook") {
                              const ext = item.ext;
                              const st = new Date(ext.startAt);
                              return (
                                <button
                                  key={`ext-${ext.id}`}
                                  type="button"
                                  data-testid={`calendar-external-event-${ext.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectExternalEvent(ext);
                                  }}
                                  title={`Outlook: ${formatTimeHM(st)} ${ext.subject}`}
                                  className={`flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] transition truncate ${selectedExternalEvent?.id === ext.id ? "bg-cyan-600 text-white ring-1 ring-cyan-300" : "bg-cyan-500/18 text-cyan-100 hover:bg-cyan-500/30 border border-cyan-500/35"}`}
                                >
                                  <span className="shrink-0 font-mono text-[10px] opacity-80">
                                    {formatTimeHM(st)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate font-medium">
                                    {ext.subject}
                                  </span>
                                </button>
                              );
                            }
                            const ev = item.ev;
                            const st = new Date(ev.startAt);
                            const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                            return (
                              <button
                                key={ev.occurrenceId}
                                type="button"
                                data-testid={`calendar-event-${ev.meetingId}`}
                                data-occurrence-id={ev.occurrenceId}
                                data-occurrence-index={ev.occurrenceIndex}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectEvent(ev);
                                }}
                                title={`${formatTimeHM(st)} ${ev.effectiveTitle}${ev.isModifiedOccurrence ? " (перенесена)" : ""}`}
                                className={`flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] transition truncate ${sel ? "bg-accent text-white ring-1 ring-sky-300" : ev.isModifiedOccurrence ? "bg-amber-500/20 text-amber-100 hover:bg-amber-500/30 border border-amber-500/35" : ev.meeting.isOrganizer ? "bg-sky-500/20 text-sky-100 hover:bg-sky-500/30 border border-sky-500/30" : ev.meeting.isParticipant ? "bg-emerald-500/18 text-emerald-100 hover:bg-emerald-500/28 border border-emerald-500/30" : "bg-surface-elevated text-slate-200 border border-white/[0.06]"}`}
                              >
                                <span className="shrink-0 font-mono text-[10px] opacity-80">
                                  {formatTimeHM(st)}
                                </span>
                                <span className="min-w-0 flex-1 truncate font-medium">
                                  {ev.effectiveTitle}
                                </span>
                                {ev.isModifiedOccurrence && (
                                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />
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
                              className="w-full rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-sky-400 hover:bg-sky-500/10"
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
              data-testid="calendar-week-grid"
              className="lsm-scroll flex flex-1 min-h-0 flex-col overflow-x-auto"
            >
              <div className="flex flex-1 min-h-0 min-w-[700px] flex-col">
                <div className="grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-white/[0.06] bg-surface-subtle shrink-0">
                  <div className="border-r border-white/[0.06]" />
                  {weekDays.map((d, idx) => {
                    const k = toDateKey(d);
                    const tod = k === todayKey;
                    return (
                      <div
                        key={k}
                        className={`border-r border-white/[0.05] px-2 py-2 text-center ${tod ? "bg-sky-500/10" : ""}`}
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          {WEEKDAY_HEADERS[idx]}
                        </div>
                        <div
                          className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold ${tod ? "bg-accent text-white" : "text-slate-100"}`}
                        >
                          {d.getDate()}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div ref={weekScrollRef} className="lsm-scroll flex-1 overflow-y-auto">
                  <div className="relative grid grid-cols-[56px_repeat(7,minmax(0,1fr))] min-h-[1344px]">
                    <div className="border-r border-white/[0.06] bg-surface-subtle">
                      {HOURS_OF_DAY.map((h) => (
                        <div
                          key={`hour-label-${h}`}
                          className="h-14 border-b border-white/[0.04] pr-2 pt-1 text-right font-mono text-[10px] text-slate-500"
                        >
                          {String(h).padStart(2, "0")}:00
                        </div>
                      ))}
                    </div>
                    {weekDays.map((day) => {
                      const key = toDateKey(day);
                      const tod = key === todayKey;
                      const blks = [
                        ...(eventsByDay.get(key) ?? []).map((ev) => {
                          const s = new Date(ev.startAt);
                          return {
                            kind: "lsm" as const,
                            id: ev.occurrenceId,
                            startMin: s.getHours() * 60 + s.getMinutes(),
                            dur: Math.max(20, ev.effectiveDurationMinutes || 60),
                            ev,
                          };
                        }),
                        ...(externalByDay.get(key) ?? []).map((ext) => {
                          const s = new Date(ext.startAt);
                          const e = new Date(ext.endAt);
                          return {
                            kind: "outlook" as const,
                            id: `ext-${ext.id}`,
                            startMin: s.getHours() * 60 + s.getMinutes(),
                            dur: Math.max(
                              20,
                              Math.round((e.getTime() - s.getTime()) / 60_000) || 60,
                            ),
                            ext,
                          };
                        }),
                      ];
                      return (
                        <div
                          key={key}
                          className={`relative border-r border-white/[0.05] ${tod ? "bg-sky-500/[0.03]" : ""}`}
                        >
                          {HOURS_OF_DAY.map((h) => (
                            <button
                              key={`${key}-hour-${h}`}
                              type="button"
                              aria-label={`Создать встречу ${key} ${String(h).padStart(2, "0")}:00`}
                              onClick={() =>
                                onCreateMeetingAt(
                                  new Date(
                                    day.getFullYear(),
                                    day.getMonth(),
                                    day.getDate(),
                                    h,
                                    0,
                                    0,
                                  ),
                                )
                              }
                              className="block w-full h-14 border-b border-white/[0.04] hover:bg-sky-500/[0.06] cursor-pointer transition"
                            />
                          ))}
                          {tod && (
                            <div
                              style={{ top: `${(nowMin / 60) * 56}px` }}
                              className="pointer-events-none absolute inset-x-0 z-10 flex items-center"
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
                            const style = {
                              top: `${(blk.startMin / 60) * 56}px`,
                              height: `${Math.max(26, (blk.dur / 60) * 56 - 2)}px`,
                              left: `calc(${l}% + 2px)`,
                              width: `calc(${w}% - 4px)`,
                            };
                            if (blk.kind === "outlook") {
                              const ext = blk.ext;
                              return (
                                <button
                                  key={blk.id}
                                  type="button"
                                  data-testid={`calendar-week-external-${ext.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectExternalEvent(ext);
                                  }}
                                  style={style}
                                  className={`absolute z-20 overflow-hidden rounded-lg border px-1.5 py-1 text-left transition ${selectedExternalEvent?.id === ext.id ? "border-cyan-300 bg-cyan-600 text-white shadow-lg" : "border-cyan-400/45 bg-cyan-500/20 text-cyan-50 hover:bg-cyan-500/30"}`}
                                >
                                  <div className="flex items-center gap-1 text-[10px] font-mono opacity-85">
                                    <span>{formatTimeHM(new Date(ext.startAt))}</span>
                                    <span className="rounded bg-black/25 px-1 text-[8px]">
                                      Outlook
                                    </span>
                                  </div>
                                  <div className="truncate text-[11px] font-semibold leading-tight">
                                    {ext.subject}
                                  </div>
                                </button>
                              );
                            }
                            const ev = blk.ev;
                            const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                            return (
                              <button
                                key={ev.occurrenceId}
                                type="button"
                                data-testid={`calendar-week-event-${ev.meetingId}`}
                                data-occurrence-id={ev.occurrenceId}
                                data-occurrence-index={ev.occurrenceIndex}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectEvent(ev);
                                }}
                                style={style}
                                className={`absolute z-20 overflow-hidden rounded-lg border px-1.5 py-1 text-left transition ${sel ? "border-sky-300 bg-accent text-white shadow-lg" : ev.isModifiedOccurrence ? "border-amber-400/50 bg-amber-500/25 text-amber-50 hover:bg-amber-500/35" : ev.meeting.isOrganizer ? "border-sky-400/40 bg-sky-500/25 text-sky-50 hover:bg-sky-500/35" : "border-emerald-400/35 bg-emerald-500/20 text-emerald-50 hover:bg-emerald-500/30"}`}
                              >
                                <div className="flex items-center gap-1 text-[10px] font-mono opacity-85">
                                  <span>{formatTimeHM(new Date(ev.startAt))}</span>
                                  {ev.isRecurring && <Repeat className="h-2.5 w-2.5 shrink-0" />}
                                </div>
                                <div className="truncate text-[11px] font-semibold leading-tight">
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
            </div>
          )}

          {viewMode === "agenda" && (
            <div
              data-testid="calendar-agenda-list"
              className="lsm-scroll flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
            >
              {agendaGroups.length === 0 ? (
                <div className="mx-auto max-w-md rounded-2xl border border-white/[0.06] bg-surface/80 p-8 text-center space-y-3">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
                    <CalendarIcon className="h-6 w-6" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">Нет запланированных встреч</h3>
                  <p className="text-xs text-slate-400">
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
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${tod ? "bg-accent text-white" : "border border-white/[0.08] bg-surface text-slate-200"}`}
                        >
                          {g.date.toLocaleDateString("ru-RU", {
                            weekday: "short",
                            day: "2-digit",
                            month: "long",
                          })}
                        </span>
                        {tod && (
                          <span className="text-[11px] font-medium text-sky-400">Сегодня</span>
                        )}
                      </div>
                      <div className="space-y-2">
                        {g.items.map((item) => {
                          if (item.kind === "outlook") {
                            const ext = item.ext;
                            return (
                              <button
                                key={`ext-${ext.id}`}
                                type="button"
                                data-testid={`calendar-agenda-external-${ext.id}`}
                                onClick={() => onSelectExternalEvent(ext)}
                                className={`block w-full text-left cursor-pointer rounded-2xl border p-4 transition ${selectedExternalEvent?.id === ext.id ? "border-cyan-400/60 bg-cyan-950/50" : "border-cyan-500/25 bg-surface-subtle hover:border-cyan-400/45"}`}
                              >
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-cyan-300">
                                      {formatTimeHM(new Date(ext.startAt))} –{" "}
                                      {formatTimeHM(new Date(ext.endAt))}
                                    </span>
                                    <span className="text-sm font-semibold text-white">
                                      {ext.subject}
                                    </span>
                                    <span className="rounded-full border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                                      Outlook / Exchange
                                    </span>
                                  </div>
                                  {ext.location && (
                                    <div className="inline-flex items-center gap-1 text-xs text-slate-300">
                                      <MapPin className="h-3 w-3 text-cyan-400" />
                                      <span className="truncate">{ext.location}</span>
                                    </div>
                                  )}
                                  {ext.bodyPreview && (
                                    <p className="line-clamp-2 text-xs text-slate-400">
                                      {ext.bodyPreview}
                                    </p>
                                  )}
                                </div>
                              </button>
                            );
                          }
                          const ev = item.ev;
                          const sel = selectedEvent?.occurrenceId === ev.occurrenceId;
                          return (
                            <div
                              key={ev.occurrenceId}
                              data-testid={`calendar-agenda-event-${ev.meetingId}`}
                              data-occurrence-id={ev.occurrenceId}
                              data-occurrence-index={ev.occurrenceIndex}
                              className={`rounded-2xl border p-4 transition ${sel ? "border-sky-400/60 bg-surface-elevated" : "border-white/[0.06] bg-surface hover:border-white/[0.14] hover:bg-surface-elevated"}`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <button
                                  type="button"
                                  onClick={() => onSelectEvent(ev)}
                                  className="min-w-0 flex-1 space-y-1.5 text-left cursor-pointer"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-sky-300">
                                      {formatTimeHM(new Date(ev.startAt))} –{" "}
                                      {formatTimeHM(new Date(ev.endAt))}
                                    </span>
                                    <span className="text-sm font-semibold text-white">
                                      {ev.effectiveTitle}
                                    </span>
                                    {ev.isModifiedOccurrence && (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                                        Перенесена
                                      </span>
                                    )}
                                    {ev.isRecurring && (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                        <Repeat className="h-2.5 w-2.5" />
                                        {formatRecurrenceSummary(
                                          ev.meeting.recurrence,
                                          ev.meeting.scheduledAt,
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  {ev.effectiveDescription && (
                                    <p className="line-clamp-2 text-xs text-slate-300">
                                      {ev.effectiveDescription}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 pt-0.5">
                                    <span className="inline-flex items-center gap-1">
                                      <Users className="h-3 w-3 text-slate-400" />
                                      {Math.max(1, ev.meeting.participants.length)} уч.
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      {ev.meeting.allowExternalGuests ? (
                                        <>
                                          <Globe className="h-3 w-3 text-emerald-400" />
                                          {ev.meeting.lobbyEnabled
                                            ? "Внешние (лобби)"
                                            : "Внешние разрешены"}
                                        </>
                                      ) : (
                                        <>
                                          <Lock className="h-3 w-3 text-amber-400" />
                                          Только сотрудники
                                        </>
                                      )}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Film className="h-3 w-3 text-sky-400" />
                                      Запись: {ACCESS_POLICY_LABELS_RU[ev.meeting.recordingAccess]}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <FileText className="h-3 w-3 text-violet-400" />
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
                                    className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-slate-200 transition"
                                  >
                                    {copiedMeetingId === ev.meeting.id ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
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
                timezone={browserTz}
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
                    parseDateInTimezone(toDateKey(anchorDate), assistantTimeStr, browserTz) ??
                    anchorDate;
                  if (onCreateMeetingFromAssistant)
                    onCreateMeetingFromAssistant({
                      startDate: dt,
                      durationMinutes: assistantDuration,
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
            className="flex w-full max-w-[336px] shrink-0 flex-col border-l border-white/[0.06] bg-surface-subtle shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/[0.06] px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-sky-400">
                  <CalendarIcon className="h-3.5 w-3.5" />
                  <span>
                    {selectedEvent.isScheduled ? "Запланированная встреча" : "Мгновенная встреча"}
                  </span>
                  {selectedEvent.isModifiedOccurrence && (
                    <span
                      data-testid="calendar-event-modified-badge"
                      className="rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200"
                    >
                      Перенесена
                    </span>
                  )}
                </div>
                <h2 className="mt-1 text-base font-semibold text-white break-words">
                  {selectedEvent.effectiveTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectEvent(null)}
                aria-label="Закрыть детали"
                className="rounded-full p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white"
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3 py-2 text-xs font-medium text-slate-200 transition"
                >
                  {copiedMeetingId === selectedEvent.meeting.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />В Outlook (.ics)
                </button>
                {selectedEvent.meeting.exchangeSynced ? (
                  <span
                    data-testid="calendar-detail-exchange-synced-badge"
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300"
                  >
                    <Check className="h-3 w-3" />В Exchange
                  </span>
                ) : exchangeAccount?.status === "connected" ? (
                  <button
                    type="button"
                    data-testid="calendar-detail-push-exchange-btn"
                    disabled={syncingMeetingId === selectedEvent.meeting.id}
                    onClick={() => onSyncMeetingToExchange(selectedEvent.meeting)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 transition"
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
              <div className="rounded-xl border border-white/[0.06] bg-canvas/75 p-3 space-y-2 text-xs">
                <div className="flex items-start gap-2.5 text-slate-200">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                  <div>
                    <div className="font-medium">
                      {new Date(selectedEvent.startAt).toLocaleDateString("ru-RU", {
                        weekday: "long",
                        day: "2-digit",
                        month: "long",
                        year: "numeric",
                      })}
                    </div>
                    <div className="text-slate-400">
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
                      })}{" "}
                      ({formatDurationRu(selectedEvent.effectiveDurationMinutes)}) •{" "}
                      {selectedEvent.meeting.timezone}
                    </div>
                    {selectedEvent.isModifiedOccurrence && (
                      <div className="mt-1 text-[11px] text-amber-300/90">
                        Исходное время в серии:{" "}
                        {new Date(selectedEvent.originalStartAt).toLocaleString("ru-RU", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    )}
                  </div>
                </div>
                {selectedEvent.meeting.recurrence &&
                  selectedEvent.meeting.recurrence.frequency !== "none" && (
                    <div className="flex items-center gap-2.5 text-sky-300 border-t border-white/[0.06] pt-2">
                      <Repeat className="h-4 w-4 shrink-0" />
                      <span>
                        {formatRecurrenceSummary(
                          selectedEvent.meeting.recurrence,
                          selectedEvent.meeting.scheduledAt,
                        )}
                      </span>
                    </div>
                  )}
              </div>
              {selectedEvent.effectiveDescription && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Описание
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-canvas/75 p-3 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {selectedEvent.effectiveDescription}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                      className={`inline-flex items-center justify-center gap-1 rounded-xl border py-1.5 text-[11px] font-medium transition ${selectedEvent.meeting.myRsvpStatus === status ? RSVP_META[status].badgeClass : "border-white/[0.08] bg-canvas/75 text-slate-300 hover:bg-surface-elevated"}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2 rounded-xl border border-white/[0.06] bg-canvas/75 p-3 text-xs">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Доступ и безопасность
                </div>
                <div className="flex items-start gap-2.5">
                  {selectedEvent.meeting.allowExternalGuests ? (
                    <Globe className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <div>
                    <div className="font-medium text-slate-100">
                      {selectedEvent.meeting.allowExternalGuests
                        ? selectedEvent.meeting.lobbyEnabled
                          ? "Внешние участники через комнату ожидания"
                          : "Внешние участники разрешены по ссылке"
                        : "Внешние участники отключены"}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Код комнаты:{" "}
                      <span className="font-mono">{selectedEvent.meeting.inviteSlug}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 border-t border-white/[0.05] pt-2">
                  <Film className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                  <div className="min-w-0">
                    <div className="text-slate-200">
                      <span className="text-slate-400">Запись: </span>
                      <span className="font-medium">
                        {ACCESS_POLICY_LABELS_RU[selectedEvent.meeting.recordingAccess]}
                      </span>
                    </div>
                    {selectedEvent.meeting.recordingAccess === "selected_users" &&
                      selectedEvent.meeting.recordingAccessUsers.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {selectedEvent.meeting.recordingAccessUsers
                            .map((u) => u.displayName)
                            .join(", ")}
                        </div>
                      )}
                  </div>
                </div>
                <div className="flex items-start gap-2.5 border-t border-white/[0.05] pt-2">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                  <div className="min-w-0">
                    <div className="text-slate-200">
                      <span className="text-slate-400">Транскрибация: </span>
                      <span className="font-medium">
                        {ACCESS_POLICY_LABELS_RU[selectedEvent.meeting.transcriptAccess]}
                      </span>
                    </div>
                    {selectedEvent.meeting.transcriptAccess === "selected_users" &&
                      selectedEvent.meeting.transcriptAccessUsers.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {selectedEvent.meeting.transcriptAccessUsers
                            .map((u) => u.displayName)
                            .join(", ")}
                        </div>
                      )}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Участники (
                  {selectedEvent.meeting.participants.length +
                    (selectedEvent.meeting.externalAttendeeEmails?.length ?? 0)}
                  )
                </div>
                <div className="space-y-1.5">
                  {selectedEvent.meeting.participants.length === 0 &&
                  (selectedEvent.meeting.externalAttendeeEmails?.length ?? 0) === 0 ? (
                    <div className="text-xs text-slate-500">
                      Организатор: {selectedEvent.meeting.organizerName || "Сотрудник"}
                    </div>
                  ) : (
                    <>
                      {selectedEvent.meeting.participants.map((p) => (
                        <div
                          key={p.userId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-canvas/60 px-2.5 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(p.displayName)}`}
                            >
                              {getInitials(p.displayName)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-slate-100">
                                  {p.displayName}
                                </span>
                                {p.role === "organizer" && (
                                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                                    Организатор
                                  </span>
                                )}
                              </div>
                              {p.email && (
                                <div className="truncate text-[10px] text-slate-500">{p.email}</div>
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
                          className="flex items-center justify-between gap-2 rounded-xl border border-cyan-500/20 bg-cyan-950/20 px-2.5 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(email)}`}
                            >
                              {getInitials(email)}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-cyan-100">
                                {email}
                              </div>
                              <div className="truncate text-[10px] text-slate-400">
                                Приглашён по email (Exchange / Outlook)
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
                            Outlook
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
              <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Материалы встречи
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    data-testid="calendar-detail-open-chat-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "chat")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/[0.08] bg-surface py-2 text-[11px] font-medium text-slate-200 hover:bg-surface-elevated transition"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
                    Чат
                  </button>
                  <button
                    type="button"
                    data-testid="calendar-detail-open-recordings-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "recordings")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/[0.08] bg-surface py-2 text-[11px] font-medium text-slate-200 hover:bg-surface-elevated transition"
                  >
                    {selectedEvent.meeting.canAccessRecordings ? (
                      <Film className="h-3.5 w-3.5 text-sky-400" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    Записи
                  </button>
                  <button
                    type="button"
                    data-testid="calendar-detail-open-transcripts-btn"
                    onClick={() => onOpenMeetingWorkspace(selectedEvent.meeting, "transcripts")}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/[0.08] bg-surface py-2 text-[11px] font-medium text-slate-200 hover:bg-surface-elevated transition"
                  >
                    {selectedEvent.meeting.canAccessTranscript ? (
                      <FileText className="h-3.5 w-3.5 text-violet-400" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    Текст
                  </button>
                </div>
              </div>
            </div>
            {selectedEvent.meeting.isOrganizer && (
              <div className="border-t border-white/[0.06] bg-surface-subtle p-3 space-y-2">
                {confirmDeleteId === selectedEvent.meeting.id ? (
                  <div className="space-y-2 rounded-xl border border-rose-500/40 bg-rose-950/50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-rose-100">
                        {selectedEvent.isRecurring
                          ? "Отменить только эту встречу или всю серию?"
                          : "Удалить встречу?"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-white/10"
                      >
                        Отмена
                      </button>
                    </div>
                    {selectedEvent.meeting.exchangeSynced && (
                      <label className="flex items-center gap-2 text-[11px] text-rose-200/90 cursor-pointer select-none">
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
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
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
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/15 px-2.5 py-2 text-xs font-medium text-amber-100 hover:bg-amber-500/25 transition"
                      >
                        <CalendarClock className="h-3.5 w-3.5 text-amber-300" />
                        Перенести
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="calendar-detail-edit-btn"
                      onClick={() => onEditMeeting(selectedEvent.meeting)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-2.5 py-2 text-xs font-medium text-slate-100 transition"
                    >
                      <Edit3 className="h-3.5 w-3.5 text-sky-400" />
                      {selectedEvent.isScheduled ? "Настройки" : "Редактировать"}
                    </button>
                    <button
                      type="button"
                      data-testid="calendar-detail-delete-btn"
                      onClick={() => setConfirmDeleteId(selectedEvent.meeting.id)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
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
          <aside
            data-testid="calendar-external-event-detail"
            className="flex w-full max-w-[336px] shrink-0 flex-col border-l border-white/[0.06] bg-surface-subtle shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/[0.06] px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-cyan-400">
                  <Server className="h-3.5 w-3.5" />
                  <span>Outlook / Exchange</span>
                </div>
                <h2 className="mt-1 text-base font-semibold text-white break-words">
                  {selectedExternalEvent.subject}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onSelectExternalEvent(null)}
                aria-label="Закрыть детали"
                className="rounded-full p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="lsm-scroll flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="rounded-xl border border-white/[0.06] bg-canvas/75 p-3 space-y-2">
                <div className="flex items-start gap-2.5 text-slate-200">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                  <div>
                    <div className="font-medium">
                      {new Date(selectedExternalEvent.startAt).toLocaleDateString("ru-RU", {
                        weekday: "long",
                        day: "2-digit",
                        month: "long",
                        year: "numeric",
                      })}
                    </div>
                    <div className="text-slate-400">
                      {formatTimeHM(new Date(selectedExternalEvent.startAt))} –{" "}
                      {formatTimeHM(new Date(selectedExternalEvent.endAt))}
                    </div>
                  </div>
                </div>
                {selectedExternalEvent.location && (
                  <div className="flex items-start gap-2.5 border-t border-white/[0.06] pt-2 text-slate-200">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                    <div className="min-w-0 break-all">
                      {/^https?:\/\//i.test(selectedExternalEvent.location.trim()) ? (
                        <a
                          href={selectedExternalEvent.location.trim()}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          <span>{selectedExternalEvent.location.trim()}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span>{selectedExternalEvent.location}</span>
                      )}
                    </div>
                  </div>
                )}
                {selectedExternalEvent.organizerName && (
                  <div className="border-t border-white/[0.06] pt-2 text-slate-400">
                    Организатор:{" "}
                    <span className="font-medium text-slate-200">
                      {selectedExternalEvent.organizerName}
                    </span>
                    {selectedExternalEvent.organizerEmail && (
                      <span className="ml-1 text-[11px]">
                        ({selectedExternalEvent.organizerEmail})
                      </span>
                    )}
                  </div>
                )}
              </div>
              {selectedExternalEvent.bodyPreview && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Описание из Outlook
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-canvas/75 p-3 leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {selectedExternalEvent.bodyPreview}
                  </div>
                </div>
              )}
              {selectedExternalEvent.attendees.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Участники ({selectedExternalEvent.attendees.length})
                  </div>
                  <div className="space-y-1">
                    {(() => {
                      const seen = new Map<string, number>();
                      return selectedExternalEvent.attendees.map((att) => {
                        const base = `${att.email || att.name || "attendee"}-${att.responseType ?? ""}`;
                        const count = seen.get(base) ?? 0;
                        seen.set(base, count + 1);
                        return (
                          <div
                            key={`${base}#${count}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-canvas/60 px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-100">
                                {att.name || att.email}
                              </div>
                              {att.email && att.name !== att.email && (
                                <div className="truncate text-[10px] text-slate-500">
                                  {att.email}
                                </div>
                              )}
                            </div>
                            {att.responseType && (
                              <span className="shrink-0 rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] text-slate-300">
                                {att.responseType}
                              </span>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {rescheduleTarget && (
        <div
          data-testid="calendar-reschedule-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Перенос встречи"
          onClick={(e) => {
            if (e.target === e.currentTarget && !reschedulingMeetingId) setRescheduleTarget(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.defaultPrevented && !reschedulingMeetingId) {
              setRescheduleTarget(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4 backdrop-blur-sm"
        >
          <div
            ref={rescheduleModalRef}
            className="animate-lsm-pop w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] bg-surface-subtle px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">Перенести встречу</h3>
                  <p className="truncate max-w-[260px] text-[11px] text-slate-400">
                    {rescheduleTarget.effectiveTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(reschedulingMeetingId)}
                onClick={() => setRescheduleTarget(null)}
                className="rounded-full p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => void handleRescheduleSubmit(e)}
              className="p-5 space-y-4 text-xs"
            >
              {rescheduleError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-rose-200">
                  {rescheduleError}
                </div>
              )}
              {rescheduleTarget.isRecurring && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Что перенести?
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="reschedule-scope-single"
                      onClick={() => setRescheduleScope("single")}
                      className={`rounded-xl border px-3 py-2.5 text-left transition ${rescheduleScope === "single" ? "border-amber-400/60 bg-amber-500/15 text-amber-100" : "border-white/[0.08] bg-canvas text-slate-300 hover:bg-surface-subtle"}`}
                    >
                      <div className="font-semibold">Только эту встречу</div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        Остальная серия останется по графику
                      </div>
                    </button>
                    <button
                      type="button"
                      data-testid="reschedule-scope-series"
                      onClick={() => setRescheduleScope("series")}
                      className={`rounded-xl border px-3 py-2.5 text-left transition ${rescheduleScope === "series" ? "border-sky-400/60 bg-sky-500/15 text-sky-100" : "border-white/[0.08] bg-canvas text-slate-300 hover:bg-surface-subtle"}`}
                    >
                      <div className="font-semibold">Всю серию</div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        Сдвинет все повторения
                      </div>
                    </button>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="calendar-reschedule-date"
                    className="text-[11px] font-medium text-slate-300"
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
                    className="w-full rounded-xl border border-white/[0.08] bg-canvas px-3 py-2 text-xs text-white focus:border-sky-500/60 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="calendar-reschedule-time"
                    className="text-[11px] font-medium text-slate-300"
                  >
                    Новое время
                  </label>
                  <input
                    id="calendar-reschedule-time"
                    type="time"
                    data-testid="reschedule-time"
                    required
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.08] bg-canvas px-3 py-2 text-xs text-white focus:border-sky-500/60 focus:outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="calendar-reschedule-duration"
                  className="text-[11px] font-medium text-slate-300"
                >
                  Длительность (минут)
                </label>
                <div className="flex items-center gap-2">
                  {[30, 45, 60, 90].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setRescheduleDuration(m)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${rescheduleDuration === m ? "border-sky-400/60 bg-sky-500/20 text-sky-100" : "border-white/[0.08] bg-canvas text-slate-300 hover:bg-surface-subtle"}`}
                    >
                      {m} м
                    </button>
                  ))}
                  <input
                    id="calendar-reschedule-duration"
                    type="number"
                    data-testid="reschedule-duration"
                    min={5}
                    max={1440}
                    value={rescheduleDuration}
                    onChange={(e) => setRescheduleDuration(Number(e.target.value) || 60)}
                    className="w-20 rounded-lg border border-white/[0.08] bg-canvas px-2.5 py-1.5 text-xs text-white focus:border-sky-500/60 focus:outline-none"
                  />
                </div>
              </div>
              <AvailabilityStatusStrip
                loading={rescheduleAvailLoading}
                error={rescheduleAvailError}
                data={rescheduleAvailData}
                timezone={browserTz}
                showQuickSlots={true}
                onApplySlot={(slot: SuggestedTimeSlotDTO) => {
                  const s = new Date(slot.startAt);
                  if (Number.isFinite(s.getTime())) {
                    setRescheduleDate(formatZonedDateStr(s, browserTz));
                    setRescheduleTime(formatZonedTimeStr(s, browserTz));
                  }
                }}
              />
              {rescheduleTarget.isRecurring && rescheduleScope === "single" && (
                <div className="space-y-1">
                  <label
                    htmlFor="calendar-reschedule-title"
                    className="text-[11px] font-medium text-slate-300"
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
                    className="w-full rounded-xl border border-white/[0.08] bg-canvas px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
                  />
                </div>
              )}
              {rescheduleTarget.meeting.exchangeSynced && (
                <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-cyan-100">
                    <Server className="h-3.5 w-3.5 text-cyan-400" />
                    Уведомления в Exchange / Outlook
                  </div>
                  <select
                    data-testid="reschedule-notify-mode"
                    value={rescheduleNotify}
                    onChange={(e) => setRescheduleNotify(e.target.value as ExchangeNotifyMode)}
                    className="w-full rounded-lg border border-white/[0.08] bg-surface px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                  >
                    <option value="auto">Отправить 1 уведомление участникам о новом времени</option>
                    <option value="none">Тихо — перенести в Exchange без рассылки писем</option>
                  </select>
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(reschedulingMeetingId)}
                  onClick={() => setRescheduleTarget(null)}
                  className="rounded-xl border border-white/10 bg-surface-elevated px-4 py-2 text-xs font-medium text-slate-200 transition"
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
    </div>
  );
}
