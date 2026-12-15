import {
  type CalendarAvailabilityResponseDTO,
  type CreateMeetingInput,
  type ExchangeContactDTO,
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
  ISO_WEEKDAY_SHORT_RU,
  type MeetingAccessPolicy,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  type PublicUser,
  type RecordingLayout,
  type RecordingMode,
  type RecurrenceEndType,
  type RecurrenceFrequency,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  Clock,
  FileText,
  Film,
  Globe,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Mic,
  Repeat,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import {
  COMMON_TIMEZONES,
  DURATION_PRESETS,
  formatZonedDateStr,
  formatZonedTimeStr,
  getBrowserTimezone,
  getDayWindowInTimezone,
  getIsoDowFromDateStr,
  getNextHalfHour,
  parseDateInTimezone,
  toLocalDateKey,
  toLocalTimeInput,
} from "../lib/dateTime";
import { useModalA11y } from "../lib/useModalA11y";
import { MeetingParticipantsSection } from "./MeetingParticipantsSection";
import { AvailabilityStatusStrip, SchedulingAssistant } from "./SchedulingAssistant";
import { SelectedUsersPicker } from "./ui/ContactChipPicker";

const ACCESS_POLICY_OPTIONS: Array<{ value: MeetingAccessPolicy; label: string; hint: string }> = [
  {
    value: "organizer_only",
    label: "Только организатор",
    hint: "Организатор и администраторы",
  },
  {
    value: "participants",
    label: "Участники встречи",
    hint: "Приглашённые и подключившиеся",
  },
  { value: "all_employees", label: "Все сотрудники", hint: "Любой сотрудник компании" },
  {
    value: "selected_users",
    label: "Выбранные сотрудники",
    hint: "Организатор и список ниже",
  },
];
type UiRecurrencePreset = "none" | "daily" | "weekdays" | "weekly" | "biweekly" | "monthly";

export interface MeetingModalSubmitPayload
  extends Omit<CreateMeetingInput, "breakoutRoomsEnabled"> {
  title: string;
  breakoutRoomsEnabled?: boolean;
  notifyAttendees?: ExchangeNotifyMode;
}
export interface MeetingModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  initialMeeting?: MeetingSummary | null;
  initialDate?: Date | null;
  initialDraft?: {
    title?: string;
    description?: string;
    participantIds?: string[];
    externalAttendeeEmails?: string[];
    durationMinutes?: number;
    recurrence?: MeetingRecurrenceRule | null;
    allowExternalGuests?: boolean;
  } | null;
  defaultScheduled?: boolean;
  exchangeConnected?: boolean;
  defaultSyncToExchange?: boolean;
  busy?: boolean;
  onOpenAiModal?: () => void;
  onOpenExchangeSettings?: () => void;
  onSubmit: (payload: MeetingModalSubmitPayload, editingMeetingId?: string) => Promise<void>;
}

export function MeetingModal({
  open,
  onClose,
  token,
  users,
  availableTags,
  currentUserId,
  initialMeeting = null,
  initialDate = null,
  initialDraft = null,
  defaultScheduled = true,
  exchangeConnected = false,
  defaultSyncToExchange = true,
  busy = false,
  onOpenAiModal,
  onOpenExchangeSettings,
  onSubmit,
}: MeetingModalProps) {
  const isEdit = Boolean(initialMeeting);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalA11y({
    open,
    onClose: () => {
      if (!busy) onClose();
    },
    containerRef: dialogRef,
  });

  const browserTz = useMemo(() => getBrowserTimezone(), []);
  const timezoneOptions = useMemo(
    () =>
      (COMMON_TIMEZONES as readonly string[]).includes(browserTz)
        ? [...COMMON_TIMEZONES]
        : [browserTz, ...COMMON_TIMEZONES],
    [browserTz],
  );

  const [activeTab, setActiveTab] = useState<"details" | "assistant">("details");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isScheduled, setIsScheduled] = useState(true);
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [timezone, setTimezone] = useState(browserTz);
  const [recurrencePreset, setRecurrencePreset] = useState<UiRecurrencePreset>("none");
  const [recurrenceInterval, setRecurrenceInterval] = useState(1);
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState<number[]>([1]);
  const [recurrenceEndType, setRecurrenceEndType] = useState<RecurrenceEndType>("never");
  const [recurrenceUntilDate, setRecurrenceUntilDate] = useState("");
  const [recurrenceCount, setRecurrenceCount] = useState(10);
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [moderatorUserIds, setModeratorUserIds] = useState<string[]>([]);
  const [extraEmails, setExtraEmails] = useState<string[]>([]);
  const [externalNames, setExternalNames] = useState<Record<string, string>>({});
  const [participantSearch, setParticipantSearch] = useState("");
  const [availabilityData, setAvailabilityData] = useState<CalendarAvailabilityResponseDTO | null>(
    null,
  );
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [availTick, setAvailTick] = useState(0);
  const availForceRef = useRef(false);
  const lastAvailTickRef = useRef(0);
  const [descFocused, setDescFocused] = useState(false);
  const [exp, setExp] = useState({
    tz: false,
    dept: false,
    email: false,
    adv: false,
    rec: false,
    sec: false,
    recSet: false,
    spec: false,
  });
  const toggleExp = (k: keyof typeof exp) => setExp((p) => ({ ...p, [k]: !p[k] }));
  const [allowExternalGuests, setAllowExternalGuests] = useState(true);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(false);
  const [recordingMode, setRecordingMode] = useState<RecordingMode>("audio_video");
  const [recordingLayout, setRecordingLayout] = useState<RecordingLayout>("smart");
  const [recordingAccess, setRecordingAccess] = useState<MeetingAccessPolicy>("participants");
  const [recordingAccessUserIds, setRecordingAccessUserIds] = useState<string[]>([]);
  const [transcriptAccess, setTranscriptAccess] = useState<MeetingAccessPolicy>("participants");
  const [transcriptAccessUserIds, setTranscriptAccessUserIds] = useState<string[]>([]);
  const [syncToExchange, setSyncToExchange] = useState(defaultSyncToExchange);
  const [notifyAttendees, setNotifyAttendees] = useState<ExchangeNotifyMode>("auto");
  const [formError, setFormError] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    setActiveTab("details");
    setFormError(null);
    setParticipantSearch("");
    setExtraEmails([]);
    setAvailabilityData(null);
    setAvailabilityError(null);
    setNotifyAttendees("auto");
    setDescFocused(false);
    if (initialMeeting) {
      const hasSched = Boolean(initialMeeting.scheduledAt);
      const dt = hasSched ? new Date(initialMeeting.scheduledAt!) : getNextHalfHour(initialDate);
      const tz = initialMeeting.timezone || browserTz;
      const dStr = formatZonedDateStr(dt, tz);
      const rec = initialMeeting.recurrence;
      setTitle(initialMeeting.title);
      setDescription(initialMeeting.description ?? "");
      setIsScheduled(hasSched);
      setDateStr(dStr);
      setTimeStr(formatZonedTimeStr(dt, tz));
      setDurationMinutes(initialMeeting.durationMinutes || 60);
      setTimezone(tz);
      if (!rec || rec.frequency === "none") {
        setRecurrencePreset("none");
        setRecurrenceInterval(1);
        setRecurrenceWeekdays([getIsoDowFromDateStr(dStr)]);
        setRecurrenceEndType("never");
        setRecurrenceUntilDate("");
        setRecurrenceCount(10);
      } else {
        setRecurrencePreset(
          rec.frequency === "weekly" && rec.interval === 2
            ? "biweekly"
            : (rec.frequency as UiRecurrencePreset),
        );
        setRecurrenceInterval(
          rec.frequency === "weekly" && rec.interval === 2 ? 2 : rec.interval || 1,
        );
        setRecurrenceWeekdays(rec.byWeekday?.length ? rec.byWeekday : [getIsoDowFromDateStr(dStr)]);
        setRecurrenceEndType(rec.endType ?? "never");
        setRecurrenceUntilDate(rec.until ? formatZonedDateStr(new Date(rec.until), tz) : "");
        setRecurrenceCount(rec.count ?? 10);
      }
      const mods = initialMeeting.participants
        .filter((p) => p.role === "moderator" && p.userId !== currentUserId)
        .map((p) => p.userId);
      setParticipantIds(
        initialMeeting.participants
          .filter((p) => p.role !== "organizer" && p.userId !== currentUserId)
          .map((p) => p.userId),
      );
      setModeratorUserIds(mods);
      setExtraEmails(initialMeeting.externalAttendeeEmails ?? []);
      setAllowExternalGuests(initialMeeting.allowExternalGuests);
      setLobbyEnabled(initialMeeting.lobbyEnabled);
      setBreakoutRoomsEnabled(Boolean(initialMeeting.breakoutRoomsEnabled));
      setRecordingMode(initialMeeting.recordingMode ?? "audio_video");
      setRecordingLayout(initialMeeting.recordingLayout ?? "smart");
      setRecordingAccess(initialMeeting.recordingAccess);
      setRecordingAccessUserIds(initialMeeting.recordingAccessUserIds ?? []);
      setTranscriptAccess(initialMeeting.transcriptAccess);
      setTranscriptAccessUserIds(initialMeeting.transcriptAccessUserIds ?? []);
      const hRec = Boolean(rec && rec.frequency !== "none");
      const hSec = !initialMeeting.allowExternalGuests || initialMeeting.lobbyEnabled;
      const hRecSet =
        (initialMeeting.recordingMode ?? "audio_video") !== "audio_video" ||
        (initialMeeting.recordingLayout ?? "smart") !== "smart" ||
        initialMeeting.recordingAccess !== "participants" ||
        initialMeeting.transcriptAccess !== "participants";
      const hSpec = Boolean(initialMeeting.breakoutRoomsEnabled) || mods.length > 0;
      setExp({
        tz: tz !== browserTz,
        dept: false,
        email: false,
        adv: hRec || hSec || hRecSet || hSpec,
        rec: hRec,
        sec: hSec,
        recSet: hRecSet,
        spec: hSpec,
      });
    } else {
      const dt = getNextHalfHour(initialDate);
      const dStr = toLocalDateKey(dt);
      const dRec = initialDraft?.recurrence ?? null;
      setTitle(initialDraft?.title ?? "");
      setDescription(initialDraft?.description ?? "");
      setIsScheduled(defaultScheduled);
      setDateStr(dStr);
      setTimeStr(toLocalTimeInput(dt));
      setDurationMinutes(initialDraft?.durationMinutes ?? 60);
      setTimezone(browserTz);
      setRecurrencePreset(
        !dRec
          ? "none"
          : dRec.frequency === "weekly" && (dRec.interval ?? 1) === 2
            ? "biweekly"
            : dRec.frequency,
      );
      setRecurrenceInterval(
        !dRec
          ? 1
          : dRec.frequency === "weekly" && (dRec.interval ?? 1) === 2
            ? 2
            : (dRec.interval ?? 1),
      );
      setRecurrenceWeekdays(
        dRec?.byWeekday?.length ? dRec.byWeekday : [getIsoDowFromDateStr(dStr)],
      );
      setRecurrenceEndType("never");
      setRecurrenceUntilDate(toLocalDateKey(new Date(dt.getTime() + 90 * 86_400_000)));
      setRecurrenceCount(10);
      setParticipantIds(initialDraft?.participantIds ?? []);
      setModeratorUserIds([]);
      setExtraEmails(initialDraft?.externalAttendeeEmails ?? []);
      setAllowExternalGuests(initialDraft?.allowExternalGuests ?? true);
      setLobbyEnabled(false);
      setBreakoutRoomsEnabled(false);
      setRecordingMode("audio_video");
      setRecordingLayout("smart");
      setRecordingAccess("participants");
      setRecordingAccessUserIds([]);
      setTranscriptAccess("participants");
      setTranscriptAccessUserIds([]);
      setSyncToExchange(defaultSyncToExchange);
      setExp({
        tz: false,
        dept: false,
        email: false,
        adv: false,
        rec: false,
        sec: false,
        recSet: false,
        spec: false,
      });
    }
  }, [
    open,
    initialMeeting,
    initialDate,
    initialDraft,
    defaultScheduled,
    defaultSyncToExchange,
    browserTz,
    currentUserId,
  ]);

  const builtRecurrence = useMemo<MeetingRecurrenceRule | null>(() => {
    if (!isScheduled || recurrencePreset === "none") return null;
    const freq: RecurrenceFrequency = recurrencePreset === "biweekly" ? "weekly" : recurrencePreset;
    const interval =
      recurrencePreset === "biweekly"
        ? 2
        : recurrencePreset === "weekdays"
          ? 1
          : Math.max(1, Math.min(52, recurrenceInterval || 1));
    const untilIso =
      recurrenceEndType === "until" && recurrenceUntilDate
        ? (parseDateInTimezone(recurrenceUntilDate, "23:59:59", timezone)?.toISOString() ?? null)
        : null;
    return {
      frequency: freq,
      interval,
      ...(freq === "weekly"
        ? {
            byWeekday: recurrenceWeekdays.length
              ? [...recurrenceWeekdays].sort((a, b) => a - b)
              : [getIsoDowFromDateStr(dateStr)],
          }
        : {}),
      endType: recurrenceEndType,
      until: recurrenceEndType === "until" ? untilIso : null,
      count:
        recurrenceEndType === "count" ? Math.max(1, Math.min(365, recurrenceCount || 1)) : null,
    };
  }, [
    isScheduled,
    recurrencePreset,
    recurrenceInterval,
    recurrenceWeekdays,
    recurrenceEndType,
    recurrenceUntilDate,
    recurrenceCount,
    dateStr,
    timezone,
  ]);

  const scheduledIsoPreview = useMemo(
    () =>
      isScheduled && dateStr && timeStr
        ? (parseDateInTimezone(dateStr, timeStr, timezone)?.toISOString() ?? null)
        : null,
    [isScheduled, dateStr, timeStr, timezone],
  );
  const pKey = JSON.stringify(participantIds);
  const eKey = JSON.stringify(extraEmails);

  useEffect(() => {
    lastAvailTickRef.current = availTick;
    if (!open || !isScheduled || !dateStr) {
      setAvailabilityData(null);
      return;
    }
    const dw = getDayWindowInTimezone(dateStr, timezone);
    if (!dw) return;
    const stableUserIds = JSON.parse(pKey) as string[];
    const stableEmails = JSON.parse(eKey) as string[];
    const forceRefresh = availForceRef.current;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setAvailabilityLoading(true);
      setAvailabilityError(null);
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dw.from.toISOString(),
          to: dw.to.toISOString(),
          userIds: stableUserIds,
          emails: stableEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: scheduledIsoPreview,
          excludeMeetingId: initialMeeting?.id ?? null,
          forceRefresh,
        });
        if (!cancelled) {
          setAvailabilityData(res);
          availForceRef.current = false;
        }
      } catch (err) {
        if (!cancelled)
          setAvailabilityError(err instanceof Error ? err.message : "Ошибка загрузки расписания");
      } finally {
        if (!cancelled) setAvailabilityLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [
    open,
    isScheduled,
    token,
    dateStr,
    timezone,
    pKey,
    eKey,
    durationMinutes,
    scheduledIsoPreview,
    initialMeeting?.id,
    availTick,
  ]);

  const handleApplyQuickSlot = useCallback(
    (slot: SuggestedTimeSlotDTO) => {
      const st = new Date(slot.startAt);
      if (!Number.isFinite(st.getTime())) return;
      const nd = formatZonedDateStr(st, timezone);
      setDateStr(nd);
      setTimeStr(formatZonedTimeStr(st, timezone));
      if (recurrencePreset === "none") setRecurrenceWeekdays([getIsoDowFromDateStr(nd)]);
    },
    [timezone, recurrencePreset],
  );

  const colleagues = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    return users.filter(
      (u) =>
        u.id !== currentUserId &&
        (!q ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false)),
    );
  }, [users, currentUserId, participantSearch]);

  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);
  const selectedUsers = useMemo(
    () => users.filter((u) => participantSet.has(u.id)),
    [users, participantSet],
  );
  const showAvailStrip =
    isScheduled &&
    (participantIds.length + extraEmails.length > 0 ||
      Boolean(
        availabilityData?.proposedSummary &&
          (availabilityData.proposedSummary.conflictCount > 0 ||
            availabilityData.proposedSummary.tentativeCount > 0),
      ) ||
      Boolean(availabilityError));
  const advChips = useMemo(() => {
    const c: string[] = [];
    if (isScheduled && builtRecurrence)
      c.push(`Повтор: ${formatRecurrenceSummary(builtRecurrence, scheduledIsoPreview)}`);
    if (!allowExternalGuests) c.push("Только сотрудники");
    else if (lobbyEnabled) c.push("Зал ожидания");
    if (recordingMode === "audio_only") c.push("Запись: аудио");
    else if (recordingLayout === "speaker") c.push("Запись: докладчик");
    if (recordingAccess !== "participants" || transcriptAccess !== "participants")
      c.push("Права доступа");
    if (breakoutRoomsEnabled) c.push("Сессионные залы");
    if (moderatorUserIds.length > 0) c.push(`Модераторы: ${moderatorUserIds.length}`);
    return c;
  }, [
    isScheduled,
    builtRecurrence,
    scheduledIsoPreview,
    allowExternalGuests,
    lobbyEnabled,
    recordingMode,
    recordingLayout,
    recordingAccess,
    transcriptAccess,
    breakoutRoomsEnabled,
    moderatorUserIds.length,
  ]);

  if (!open) return null;
  const toggleParticipant = (uid: string) =>
    setParticipantIds((p) => {
      if (p.includes(uid)) {
        setModeratorUserIds((m) => m.filter((id) => id !== uid));
        return p.filter((id) => id !== uid);
      }
      return [...p, uid];
    });

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const trimmed = title.trim();
    if (!trimmed) return setFormError("Укажите название встречи");
    let scheduledAt: string | null = null;
    if (isScheduled) {
      if (!dateStr || !timeStr) return setFormError("Укажите дату и время начала встречи");
      const dt = parseDateInTimezone(dateStr, timeStr, timezone);
      if (!dt) return setFormError("Некорректная дата или время встречи");
      scheduledAt = dt.toISOString();
      if (
        builtRecurrence?.endType === "until" &&
        (!builtRecurrence.until || Date.parse(builtRecurrence.until) < dt.getTime())
      )
        return setFormError("Дата окончания повторений должна быть не раньше начала встречи");
    }
    try {
      await onSubmit(
        {
          title: trimmed,
          description: description.trim() || null,
          scheduledAt,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
          timezone,
          recurrence: builtRecurrence,
          participantIds,
          moderatorUserIds: moderatorUserIds.filter((id) => participantSet.has(id)),
          externalAttendeeEmails: extraEmails,
          allowExternalGuests,
          lobbyEnabled: allowExternalGuests ? lobbyEnabled : false,
          breakoutRoomsEnabled,
          recordingMode,
          recordingLayout,
          recordingAccess,
          recordingAccessUserIds:
            recordingAccess === "selected_users" ? recordingAccessUserIds : [],
          transcriptAccess,
          transcriptAccessUserIds:
            transcriptAccess === "selected_users" ? transcriptAccessUserIds : [],
          ...(exchangeConnected && isScheduled && !isEdit ? { syncToExchange } : {}),
          ...(!isEdit && !isScheduled && participantIds.length > 0
            ? { ringParticipants: true }
            : {}),
          ...(isEdit ? { notifyAttendees } : {}),
        },
        initialMeeting?.id,
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Не удалось сохранить встречу");
    }
  }

  return (
    <div
      data-testid="meeting-modal"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Редактировать встречу" : "Новая встреча"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-3 sm:p-5 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        className={`animate-lsm-pop flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl transition-[max-width] duration-200 ${activeTab === "assistant" && isScheduled ? "max-w-5xl" : "max-w-2xl"}`}
      >
        <div className="border-b border-line bg-surface-subtle/60 px-5 py-2.5 shrink-0 space-y-2 shadow-[0_1px_0_var(--lsm-border)]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-accent-soft text-accent">
                <CalendarClock className="h-4 w-4" />
              </div>
              <h2 className="truncate text-[15px] font-semibold tracking-tight text-fg">
                {isEdit ? "Редактировать встречу" : "Новая встреча"}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {!isEdit && onOpenAiModal && (
                <>
                  <button
                    type="button"
                    data-testid="meeting-modal-switch-ai-btn"
                    disabled={busy}
                    onClick={onOpenAiModal}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    <span className="hidden sm:inline">Создать с ИИ</span>
                  </button>
                  <span aria-hidden="true" className="h-4 w-px bg-line-strong" />
                </>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                aria-label="Закрыть"
                className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-hover hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {isScheduled && (
            <div className="lsm-segment-track mx-auto flex w-full max-w-[540px] items-center gap-1 rounded-xl p-1">
              <button
                type="button"
                data-testid="meeting-modal-tab-details"
                onClick={() => setActiveTab("details")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${activeTab === "details" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
              >
                <Video className="h-3.5 w-3.5" />
                <span>Детали встречи</span>
              </button>
              <button
                type="button"
                data-testid="meeting-modal-tab-assistant"
                onClick={() => setActiveTab("assistant")}
                className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${activeTab === "assistant" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>Помощник по планированию</span>
                {availabilityData?.proposedSummary && (
                  <span
                    data-testid="meeting-modal-assistant-tab-badge"
                    className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${availabilityData.proposedSummary.conflictCount > 0 ? "bg-rose-500/20 text-rose-300 border border-rose-500/35" : availabilityData.proposedSummary.tentativeCount > 0 ? "bg-amber-500/20 text-amber-300 border border-amber-500/35" : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"}`}
                  >
                    {availabilityData.proposedSummary.conflictCount > 0 ||
                    availabilityData.proposedSummary.tentativeCount > 0
                      ? `Свободно ${availabilityData.proposedSummary.freeCount}/${availabilityData.proposedSummary.totalCount}`
                      : "Свободно"}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleFormSubmit(e)} className="flex flex-1 min-h-0 flex-col">
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="lsm-scroll flex-1 overflow-y-auto px-5 pt-2.5 pb-4 space-y-2">
              {formError && (
                <div
                  role="alert"
                  data-testid="meeting-modal-error"
                  className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2 text-xs text-rose-200"
                >
                  {formError}
                </div>
              )}
              {activeTab === "assistant" && isScheduled ? (
                <SchedulingAssistant
                  token={token}
                  users={users}
                  availableTags={availableTags}
                  currentUserId={currentUserId}
                  dateStr={dateStr}
                  timeStr={timeStr}
                  durationMinutes={durationMinutes}
                  timezone={timezone}
                  participantIds={participantIds}
                  extraEmails={extraEmails}
                  onChangeExtraEmails={setExtraEmails}
                  onChangeParticipants={setParticipantIds}
                  onChangeDate={(nd) => {
                    setDateStr(nd);
                    if (recurrencePreset === "none")
                      setRecurrenceWeekdays([getIsoDowFromDateStr(nd)]);
                  }}
                  onChangeTime={setTimeStr}
                  onChangeDuration={setDurationMinutes}
                  excludeMeetingId={initialMeeting?.id ?? null}
                  exchangeConnected={exchangeConnected}
                  onOpenExchangeSettings={onOpenExchangeSettings}
                  externalData={availabilityData}
                  externalLoading={availabilityLoading}
                  externalError={availabilityError}
                  onRequestRefresh={(f = false) => {
                    if (f) availForceRef.current = true;
                    setAvailTick((t) => t + 1);
                  }}
                  mode="embedded"
                />
              ) : (
                <>
                  <section className="space-y-2 rounded-2xl border border-line bg-surface-subtle p-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="meeting-modal-title-input"
                        className="block text-[11px] font-medium text-fg-secondary"
                      >
                        Название встречи <span className="text-rose-400">*</span>
                      </label>
                      <input
                        id="meeting-modal-title-input"
                        type="text"
                        required
                        maxLength={120}
                        data-testid="meeting-modal-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Например, Демо спринта"
                        aria-label="Название встречи"
                        className="w-full rounded-xl border border-line-strong bg-surface px-3.5 py-2 text-[14px] font-semibold text-fg placeholder:font-normal placeholder:text-fg-dim focus:border-accent focus:outline-none transition"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="meeting-modal-description-input"
                        className="block text-[11px] font-medium text-fg-secondary"
                      >
                        Повестка и заметки
                      </label>
                      <textarea
                        id="meeting-modal-description-input"
                        rows={
                          descFocused || description.trim().length > 0 || description.includes("\n")
                            ? 2
                            : 1
                        }
                        maxLength={2000}
                        data-testid="meeting-modal-description"
                        value={description}
                        onFocus={() => setDescFocused(true)}
                        onBlur={() => setDescFocused(false)}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Повестка, ссылки или заметка для участников..."
                        aria-label="Описание и повестка"
                        className="w-full resize-none rounded-xl border border-line-strong bg-surface px-3.5 py-1.5 text-xs leading-relaxed text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none transition-[height]"
                      />
                    </div>
                  </section>

                  <section className="space-y-2 rounded-2xl border border-line bg-surface-subtle p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                        <Clock className="h-3.5 w-3.5 text-accent" />
                        <span>Когда</span>
                      </div>
                      <fieldset
                        aria-label="Тип встречи по времени"
                        className="lsm-segment-track inline-flex items-center rounded-lg border-0 p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={isScheduled}
                          data-testid="meeting-modal-scheduled-toggle"
                          onClick={() => setIsScheduled(true)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${isScheduled ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"}`}
                        >
                          Запланировать
                        </button>
                        <button
                          type="button"
                          aria-pressed={!isScheduled}
                          data-testid="meeting-modal-instant-toggle"
                          onClick={() => setIsScheduled(false)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${!isScheduled ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"}`}
                        >
                          Сейчас
                        </button>
                      </fieldset>
                    </div>
                    {isScheduled ? (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="date"
                            required={isScheduled}
                            data-testid="meeting-modal-date"
                            aria-label="Дата начала"
                            value={dateStr}
                            onChange={(e) => {
                              setDateStr(e.target.value);
                              if (recurrencePreset === "none")
                                setRecurrenceWeekdays([getIsoDowFromDateStr(e.target.value)]);
                            }}
                            className="h-9 min-w-[140px] rounded-xl border border-line-strong bg-surface px-3 text-xs font-medium text-fg focus:border-accent focus:outline-none"
                          />
                          <input
                            type="time"
                            required={isScheduled}
                            data-testid="meeting-modal-time"
                            aria-label="Время начала"
                            value={timeStr}
                            onChange={(e) => setTimeStr(e.target.value)}
                            className="h-9 w-[122px] rounded-xl border border-line-strong bg-surface px-2.5 text-xs font-medium text-fg focus:border-accent focus:outline-none"
                          />
                          <span className="inline-flex h-9 items-center px-0.5 text-xs font-medium text-fg-muted tabular-nums">
                            {(() => {
                              const [hh, mm] = timeStr.split(":").map(Number);
                              const endTotal =
                                ((hh || 0) * 60 + (mm || 0) + durationMinutes) % 1440;
                              return `– ${String(Math.floor(endTotal / 60)).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
                            })()}
                          </span>
                          <button
                            type="button"
                            data-testid="meeting-modal-timezone-toggle"
                            onClick={() => toggleExp("tz")}
                            title="Выбрать часовой пояс"
                            className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-medium text-fg-secondary hover:border-line-strong hover:text-fg transition"
                          >
                            <Globe className="h-3 w-3 text-fg-muted" />
                            <span>{timezone}</span>
                            <ChevronDown
                              className={`h-3 w-3 transition-transform ${exp.tz || timezone !== browserTz ? "rotate-180" : ""}`}
                            />
                          </button>
                          {getIsoDowFromDateStr(dateStr) >= 6 && (
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                              Выходной
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-medium text-fg-muted">
                            Длительность:
                          </span>
                          <div className="lsm-segment-track inline-flex items-center rounded-xl p-0.5">
                            {DURATION_PRESETS.map((p) => (
                              <button
                                key={p.minutes}
                                type="button"
                                onClick={() => setDurationMinutes(p.minutes)}
                                className={`h-7 rounded-lg px-2 text-[11px] font-medium transition ${durationMinutes === p.minutes ? "bg-accent text-white shadow-xs" : "text-fg-secondary hover:text-fg"}`}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                          <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[11px] text-fg-secondary focus-within:border-accent">
                            <span className="text-[11px] text-fg-secondary">Своя:</span>
                            <input
                              type="number"
                              min={5}
                              max={1440}
                              step={5}
                              data-testid="meeting-modal-duration"
                              aria-label="Своя длительность в минутах"
                              value={durationMinutes}
                              onChange={(e) => setDurationMinutes(Number(e.target.value) || 30)}
                              className="w-9 bg-transparent text-right text-xs font-medium text-fg tabular-nums focus:outline-none"
                            />
                            <span className="text-[11px] text-fg-secondary">мин</span>
                          </div>
                        </div>
                        {(exp.tz || timezone !== browserTz) && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-slate-400 shrink-0">
                              Часовой пояс:
                            </span>
                            <select
                              data-testid="meeting-modal-timezone"
                              value={timezone}
                              onChange={(e) => setTimezone(e.target.value)}
                              className="h-8 flex-1 rounded-lg border border-white/[0.08] bg-canvas px-2.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                            >
                              {timezoneOptions.map((tz) => (
                                <option key={tz} value={tz}>
                                  {tz}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {showAvailStrip && (
                          <AvailabilityStatusStrip
                            loading={availabilityLoading}
                            error={availabilityError}
                            data={availabilityData}
                            timezone={timezone}
                            onOpenAssistant={() => setActiveTab("assistant")}
                            onApplySlot={handleApplyQuickSlot}
                            showQuickSlots={true}
                          />
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Мгновенная встреча откроется сразу после создания
                        {participantIds.length > 0
                          ? " — выбранные участники получат входящий вызов."
                          : "."}
                      </p>
                    )}
                  </section>

                  <MeetingParticipantsSection
                    token={token}
                    users={users}
                    colleagues={colleagues}
                    selectedUsers={selectedUsers}
                    currentUserId={currentUserId}
                    participantIds={participantIds}
                    participantSet={participantSet}
                    moderatorUserIds={moderatorUserIds}
                    extraEmails={extraEmails}
                    externalNames={externalNames}
                    availableTags={availableTags}
                    exchangeConnected={exchangeConnected}
                    participantSearch={participantSearch}
                    deptOpen={exp.dept}
                    emailOpen={exp.email}
                    onToggleDept={() => toggleExp("dept")}
                    onToggleEmail={() => toggleExp("email")}
                    onSearchChange={setParticipantSearch}
                    onToggleParticipant={toggleParticipant}
                    onAddParticipants={(ids) =>
                      setParticipantIds((p) => Array.from(new Set([...p, ...ids])))
                    }
                    onAddExternalEmail={(email: string, c?: ExchangeContactDTO) => {
                      const l = email.trim().toLowerCase();
                      if (c?.displayName && c.displayName !== l)
                        setExternalNames((p) => ({ ...p, [l]: c.displayName }));
                      setExtraEmails((p) => (p.some((e) => e.toLowerCase() === l) ? p : [...p, l]));
                    }}
                    onRemoveExternalEmail={(email) =>
                      setExtraEmails((p) =>
                        p.filter((e) => e.toLowerCase() !== email.toLowerCase()),
                      )
                    }
                  />

                  {exchangeConnected && isScheduled && !isEdit && (
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.05] px-3.5 py-2 text-xs cursor-pointer">
                      <span className="inline-flex items-center gap-2 font-medium text-cyan-100">
                        <Server className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                        <span>Отправить приглашение в Exchange / Outlook</span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="meeting-modal-sync-exchange"
                        checked={syncToExchange}
                        onChange={(e) => setSyncToExchange(e.target.checked)}
                        className="h-4 w-4 rounded border-white/20 bg-surface text-cyan-500"
                      />
                    </label>
                  )}
                  {isEdit && exchangeConnected && initialMeeting?.exchangeSynced && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.05] px-3.5 py-2 text-xs">
                      <span className="inline-flex items-center gap-2 font-medium text-cyan-100">
                        <Server className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                        <span>Уведомления в Exchange</span>
                      </span>
                      <select
                        data-testid="meeting-modal-notify-mode"
                        value={notifyAttendees}
                        onChange={(e) => setNotifyAttendees(e.target.value as ExchangeNotifyMode)}
                        className="h-8 rounded-lg border border-white/[0.08] bg-surface px-2.5 text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                      >
                        <option value="auto">Умно (без спама)</option>
                        <option value="none">Тихо (без писем)</option>
                        <option value="changed_only">Только новым/удалённым</option>
                        <option value="all">Отправить всем</option>
                      </select>
                    </div>
                  )}

                  <section className="rounded-2xl border border-line bg-surface-subtle overflow-hidden">
                    <button
                      type="button"
                      data-testid="meeting-modal-advanced-toggle"
                      aria-expanded={exp.adv}
                      onClick={() => toggleExp("adv")}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-tint transition cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>Дополнительные настройки</span>
                        </div>
                        {advChips.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {advChips.map((c) => (
                              <span
                                key={c}
                                className="rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent"
                              >
                                {c}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div className="truncate text-[11px] text-fg-muted">
                            Повторение, гости и лобби, запись, сессионные залы
                          </div>
                        )}
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${exp.adv ? "rotate-180" : ""}`}
                      />
                    </button>

                    {exp.adv && (
                      <div className="border-t border-line bg-canvas/35 divide-y divide-line/70">
                        {isScheduled && (
                          <div>
                            <button
                              type="button"
                              data-testid="meeting-modal-section-recurrence-toggle"
                              aria-expanded={exp.rec}
                              onClick={() => toggleExp("rec")}
                              className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left hover:bg-tint transition cursor-pointer"
                            >
                              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                                <Repeat className="h-3.5 w-3.5 text-accent" />
                                <span>Повторение</span>
                                {builtRecurrence && (
                                  <span className="rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-accent">
                                    {formatRecurrenceSummary(builtRecurrence, scheduledIsoPreview)}
                                  </span>
                                )}
                              </div>
                              {!exp.rec && (
                                <span className="text-[11px] font-medium text-fg-muted">
                                  Настроить
                                </span>
                              )}
                            </button>
                            {exp.rec && (
                              <div className="px-4 pb-3.5 pt-1 space-y-2.5">
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                  <select
                                    data-testid="meeting-modal-recurrence-freq"
                                    value={recurrencePreset}
                                    onChange={(e) => {
                                      const n = e.target.value as UiRecurrencePreset;
                                      setRecurrencePreset(n);
                                      if (n === "biweekly") setRecurrenceInterval(2);
                                      else if (n === "weekly" || n === "daily" || n === "monthly")
                                        setRecurrenceInterval(1);
                                      if (
                                        (n === "weekly" || n === "biweekly") &&
                                        recurrenceWeekdays.length === 0
                                      )
                                        setRecurrenceWeekdays([getIsoDowFromDateStr(dateStr)]);
                                    }}
                                    className={`w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none ${recurrencePreset === "none" || recurrencePreset === "weekdays" || recurrencePreset === "biweekly" ? "sm:col-span-2" : ""}`}
                                  >
                                    <option value="none">Не повторять (однократно)</option>
                                    <option value="daily">Ежедневно</option>
                                    <option value="weekdays">По будням (Пн–Пт)</option>
                                    <option value="weekly">Еженедельно</option>
                                    <option value="biweekly">Раз в 2 недели</option>
                                    <option value="monthly">Ежемесячно</option>
                                  </select>
                                  {recurrencePreset !== "none" &&
                                    recurrencePreset !== "weekdays" &&
                                    recurrencePreset !== "biweekly" && (
                                      <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-surface-subtle px-3 py-1.5 text-xs text-slate-300">
                                        <span className="shrink-0 text-slate-400">Интервал:</span>
                                        <input
                                          type="number"
                                          min={1}
                                          max={52}
                                          data-testid="meeting-modal-recurrence-interval"
                                          value={recurrenceInterval}
                                          onChange={(e) =>
                                            setRecurrenceInterval(
                                              Math.max(1, Number(e.target.value) || 1),
                                            )
                                          }
                                          className="w-14 rounded-md border border-white/10 bg-surface px-2 py-0.5 text-center text-xs text-white focus:border-sky-500/60 focus:outline-none"
                                        />
                                        <span className="text-slate-400">
                                          {recurrencePreset === "daily"
                                            ? "дн."
                                            : recurrencePreset === "weekly"
                                              ? "нед."
                                              : "мес."}
                                        </span>
                                      </div>
                                    )}
                                </div>
                                {(recurrencePreset === "weekly" ||
                                  recurrencePreset === "biweekly") && (
                                  <div className="space-y-1">
                                    <span className="text-[11px] text-slate-400">Дни недели</span>
                                    <div className="flex flex-wrap gap-1.5">
                                      {[1, 2, 3, 4, 5, 6, 7].map((dow) => (
                                        <button
                                          key={dow}
                                          type="button"
                                          data-testid={`meeting-modal-weekday-${dow}`}
                                          onClick={() =>
                                            setRecurrenceWeekdays((p) =>
                                              p.includes(dow)
                                                ? p.length === 1
                                                  ? p
                                                  : p.filter((d) => d !== dow)
                                                : [...p, dow].sort((a, b) => a - b),
                                            )
                                          }
                                          className={`h-8 w-9 rounded-lg text-xs font-medium transition ${recurrenceWeekdays.includes(dow) ? "bg-accent text-white shadow-sm shadow-sky-500/20" : "border border-white/[0.08] bg-surface-subtle text-slate-400 hover:bg-surface-elevated hover:text-slate-200"}`}
                                        >
                                          {ISO_WEEKDAY_SHORT_RU[dow]}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {recurrencePreset !== "none" && (
                                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    <select
                                      data-testid="meeting-modal-recurrence-end"
                                      value={recurrenceEndType}
                                      onChange={(e) =>
                                        setRecurrenceEndType(e.target.value as RecurrenceEndType)
                                      }
                                      className={`w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none ${recurrenceEndType === "never" ? "sm:col-span-2" : ""}`}
                                    >
                                      <option value="never">Повторять бессрочно</option>
                                      <option value="until">Повторять до даты</option>
                                      <option value="count">Ограничить числом повторений</option>
                                    </select>
                                    {recurrenceEndType === "until" && (
                                      <input
                                        type="date"
                                        data-testid="meeting-modal-recurrence-until"
                                        value={recurrenceUntilDate}
                                        min={dateStr}
                                        onChange={(e) => setRecurrenceUntilDate(e.target.value)}
                                        className="w-full rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
                                      />
                                    )}
                                    {recurrenceEndType === "count" && (
                                      <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-surface-subtle px-3 py-1.5 text-xs text-slate-300">
                                        <input
                                          type="number"
                                          min={1}
                                          max={365}
                                          data-testid="meeting-modal-recurrence-count"
                                          value={recurrenceCount}
                                          onChange={(e) =>
                                            setRecurrenceCount(
                                              Math.max(1, Number(e.target.value) || 1),
                                            )
                                          }
                                          className="w-16 rounded-md border border-white/10 bg-surface px-2 py-0.5 text-center text-xs text-white focus:border-sky-500/60 focus:outline-none"
                                        />
                                        <span className="text-slate-400">встреч в серии</span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        <div>
                          <button
                            type="button"
                            data-testid="meeting-modal-section-security-toggle"
                            aria-expanded={exp.sec}
                            onClick={() => toggleExp("sec")}
                            className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left hover:bg-tint transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                              <Globe className="h-3.5 w-3.5 text-amber-400" />
                              <span>Безопасность и доступ</span>
                              {!exp.sec && (
                                <span className="rounded-full border border-line bg-tint px-2 py-0.5 text-[10px] font-normal normal-case tracking-normal text-fg-secondary">
                                  {!allowExternalGuests
                                    ? "Только сотрудники"
                                    : lobbyEnabled
                                      ? "Гости через лобби"
                                      : "Гости по ссылке"}
                                </span>
                              )}
                            </div>
                            {!exp.sec && (
                              <span className="text-[11px] font-medium text-fg-muted">
                                Настроить
                              </span>
                            )}
                          </button>
                          {exp.sec && (
                            <div className="px-4 pb-2.5 pt-0.5 space-y-1.5">
                              <label className="flex items-start justify-between gap-3 rounded-xl bg-surface/70 px-3 py-2 cursor-pointer">
                                <div className="space-y-0.5">
                                  <div className="text-xs font-medium text-fg">
                                    Разрешить подключение внешних участников по ссылке
                                  </div>
                                  <div className="text-[11px] text-fg-muted">
                                    {allowExternalGuests
                                      ? "Клиенты и подрядчики смогут войти в браузере по ссылке без корпоративного аккаунта"
                                      : "Доступ только для авторизованных сотрудников компании"}
                                  </div>
                                </div>
                                <span className="relative mt-0.5 inline-flex shrink-0">
                                  <input
                                    type="checkbox"
                                    data-testid="meeting-modal-allow-external"
                                    checked={allowExternalGuests}
                                    onChange={(e) => {
                                      setAllowExternalGuests(e.target.checked);
                                      if (!e.target.checked) setLobbyEnabled(false);
                                    }}
                                    className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
                                  />
                                  <span
                                    aria-hidden="true"
                                    className={`pointer-events-none inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent ${allowExternalGuests ? "bg-accent justify-end" : "border border-line-strong bg-tint-strong justify-start"}`}
                                  >
                                    <span
                                      className={`h-4 w-4 rounded-full shadow-xs ${allowExternalGuests ? "bg-white" : "bg-white dark:bg-slate-400"}`}
                                    />
                                  </span>
                                </span>
                              </label>
                              {allowExternalGuests ? (
                                <label className="flex items-start justify-between gap-3 rounded-xl bg-surface/70 px-3 py-2 cursor-pointer">
                                  <div className="space-y-0.5">
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                      <Shield className="h-3.5 w-3.5 text-amber-400" />
                                      Комната ожидания (лобби)
                                    </div>
                                    <div className="text-[11px] text-fg-muted">
                                      Внешние гости ждут ручного подтверждения от организатора перед
                                      входом в комнату
                                    </div>
                                  </div>
                                  <span className="relative mt-0.5 inline-flex shrink-0">
                                    <input
                                      type="checkbox"
                                      data-testid="meeting-modal-lobby"
                                      checked={lobbyEnabled}
                                      onChange={(e) => setLobbyEnabled(e.target.checked)}
                                      className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
                                    />
                                    <span
                                      aria-hidden="true"
                                      className={`pointer-events-none inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400 ${lobbyEnabled ? "bg-amber-500 justify-end" : "border border-line-strong bg-tint-strong justify-start"}`}
                                    >
                                      <span
                                        className={`h-4 w-4 rounded-full shadow-xs ${lobbyEnabled ? "bg-white" : "bg-white dark:bg-slate-400"}`}
                                      />
                                    </span>
                                  </span>
                                </label>
                              ) : (
                                <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
                                  <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                  <span>
                                    Внешние гости при переходе по ссылке получат отказ — потребуется
                                    вход в корпоративный аккаунт.
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <div>
                          <button
                            type="button"
                            data-testid="meeting-modal-section-recording-toggle"
                            aria-expanded={exp.recSet}
                            onClick={() => toggleExp("recSet")}
                            className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left hover:bg-tint transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                              <Film className="h-3.5 w-3.5 text-emerald-400" />
                              <span>Запись и доступ к материалам</span>
                              {!exp.recSet && (
                                <span className="rounded-full border border-line bg-tint px-2 py-0.5 text-[10px] font-normal normal-case tracking-normal text-fg-secondary">
                                  {recordingMode === "audio_only" ? "Только звук" : "Видео + звук"}
                                </span>
                              )}
                            </div>
                            {!exp.recSet && (
                              <span className="text-[11px] font-medium text-fg-muted">
                                Настроить
                              </span>
                            )}
                          </button>
                          {exp.recSet && (
                            <div className="px-4 pb-2.5 pt-0.5 space-y-2">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-medium text-fg">
                                    Формат серверной записи по умолчанию
                                  </span>
                                  <span className="text-[11px] text-fg-muted">
                                    Можно изменить при старте
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    data-testid="meeting-modal-recording-mode-audio-video"
                                    onClick={() => setRecordingMode("audio_video")}
                                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${recordingMode === "audio_video" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                                  >
                                    <Video className="h-4 w-4 shrink-0 text-accent" />
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold">Видео + звук</div>
                                      <div className="text-[10px] text-fg-muted">
                                        MP4 • камеры, экран, аудио
                                      </div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="meeting-modal-recording-mode-audio-only"
                                    onClick={() => setRecordingMode("audio_only")}
                                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${recordingMode === "audio_only" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                                  >
                                    <Mic className="h-4 w-4 shrink-0 text-emerald-400" />
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold">Только звук</div>
                                      <div className="text-[10px] text-fg-muted">
                                        MP3 • лёгкая аудиозапись
                                      </div>
                                    </div>
                                  </button>
                                </div>
                                {recordingMode === "audio_video" && (
                                  <div className="pt-1.5 border-t border-white/[0.06] space-y-1.5">
                                    <div className="text-xs font-medium text-fg">
                                      Раскладка видеозаписи
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <button
                                        type="button"
                                        data-testid="meeting-modal-recording-layout-smart"
                                        onClick={() => setRecordingLayout("smart")}
                                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${recordingLayout === "smart" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                                      >
                                        <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-accent" />
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-semibold">
                                            Сетка + экран
                                          </div>
                                          <div className="text-[10px] text-fg-muted">
                                            Плитки, при шаре — фокус
                                          </div>
                                        </div>
                                      </button>
                                      <button
                                        type="button"
                                        data-testid="meeting-modal-recording-layout-speaker"
                                        onClick={() => setRecordingLayout("speaker")}
                                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${recordingLayout === "speaker" ? "border-accent bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                                      >
                                        <Users className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-semibold">
                                            Активный докладчик
                                          </div>
                                          <div className="text-[10px] text-fg-muted">
                                            Крупно говорящий + экран
                                          </div>
                                        </div>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
                                {(
                                  [
                                    [
                                      "Доступ к записи встречи",
                                      <Film key="f" className="h-3.5 w-3.5 text-sky-400" />,
                                      "meeting-modal-recording-access",
                                      "recording-access-user",
                                      recordingAccess,
                                      setRecordingAccess,
                                      recordingAccessUserIds,
                                      setRecordingAccessUserIds,
                                    ],
                                    [
                                      "Доступ к транскрибации и ИИ-итогам",
                                      <FileText key="t" className="h-3.5 w-3.5 text-violet-400" />,
                                      "meeting-modal-transcript-access",
                                      "transcript-access-user",
                                      transcriptAccess,
                                      setTranscriptAccess,
                                      transcriptAccessUserIds,
                                      setTranscriptAccessUserIds,
                                    ],
                                  ] as const
                                ).map(([lbl, icon, tid, pfx, val, setVal, ids, setIds]) => (
                                  <div key={tid} className="space-y-1.5">
                                    <label
                                      htmlFor={tid}
                                      className="flex items-center gap-1.5 text-xs font-medium text-fg"
                                    >
                                      {icon}
                                      {lbl}
                                    </label>
                                    <select
                                      id={tid}
                                      data-testid={tid}
                                      value={val}
                                      onChange={(e) =>
                                        setVal(e.target.value as MeetingAccessPolicy)
                                      }
                                      className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-xs text-fg focus:border-accent focus:outline-none"
                                    >
                                      {ACCESS_POLICY_OPTIONS.map((o) => (
                                        <option key={o.value} value={o.value}>
                                          {o.label}
                                        </option>
                                      ))}
                                    </select>
                                    <p className="text-[11px] leading-snug text-fg-muted">
                                      {ACCESS_POLICY_OPTIONS.find((o) => o.value === val)?.hint}
                                    </p>
                                    {val === "selected_users" && (
                                      <SelectedUsersPicker
                                        itemTestIdPrefix={pfx}
                                        users={users}
                                        excludeIds={[currentUserId]}
                                        selectedIds={ids}
                                        onChange={setIds}
                                        maxHeightClass="max-h-28"
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        <div>
                          <button
                            type="button"
                            data-testid="meeting-modal-special-settings-toggle"
                            aria-expanded={exp.spec}
                            onClick={() => toggleExp("spec")}
                            className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left hover:bg-tint transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
                              <Layers className="h-3.5 w-3.5 text-sky-400" />
                              <span>Сессионные залы и модераторы</span>
                              {!exp.spec &&
                                (breakoutRoomsEnabled || moderatorUserIds.length > 0) && (
                                  <span className="rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-accent">
                                    {breakoutRoomsEnabled
                                      ? "Залы вкл"
                                      : `Модераторы: ${moderatorUserIds.length}`}
                                  </span>
                                )}
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${exp.spec ? "rotate-180" : ""}`}
                            />
                          </button>
                          {exp.spec && (
                            <div className="px-4 pb-3.5 pt-1 space-y-2.5">
                              <label className="flex items-start justify-between gap-3 rounded-xl bg-surface/70 px-3 py-2.5 cursor-pointer">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                    <Layers className="h-3.5 w-3.5 text-sky-400" />
                                    Сессионные залы (разбиение по комнатам)
                                  </div>
                                  <div className="text-[11px] text-fg-muted">
                                    Позволяет ведущим и модераторам делить участников на отдельные
                                    комнаты во время встречи
                                  </div>
                                </div>
                                <span className="relative mt-0.5 inline-flex shrink-0">
                                  <input
                                    type="checkbox"
                                    data-testid="meeting-modal-breakout-enabled"
                                    checked={breakoutRoomsEnabled}
                                    onChange={(e) => setBreakoutRoomsEnabled(e.target.checked)}
                                    className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
                                  />
                                  <span
                                    aria-hidden="true"
                                    className={`pointer-events-none inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent ${breakoutRoomsEnabled ? "bg-accent justify-end" : "border border-line-strong bg-tint-strong justify-start"}`}
                                  >
                                    <span
                                      className={`h-4 w-4 rounded-full shadow-xs ${breakoutRoomsEnabled ? "bg-white" : "bg-white dark:bg-slate-400"}`}
                                    />
                                  </span>
                                </span>
                              </label>
                              <div className="rounded-xl bg-surface/70 px-3 py-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                    <Shield className="h-3.5 w-3.5 text-violet-400" />
                                    Модераторы встречи
                                  </span>
                                  <span className="text-[11px] text-fg-muted">
                                    {moderatorUserIds.length > 0
                                      ? users
                                          .filter((u) => moderatorUserIds.includes(u.id))
                                          .map((u) => u.displayName)
                                          .slice(0, 2)
                                          .join(", ") +
                                        (moderatorUserIds.length > 2
                                          ? ` +${moderatorUserIds.length - 2}`
                                          : "")
                                      : "Только организатор"}
                                  </span>
                                </div>
                                <p className="text-[11px] text-fg-muted">
                                  Модераторы могут управлять микрофонами, лобби, записью и
                                  сессионными залами.
                                </p>
                                <SelectedUsersPicker
                                  itemTestIdPrefix="special-moderators-user"
                                  users={users}
                                  excludeIds={[currentUserId]}
                                  selectedIds={moderatorUserIds}
                                  maxHeightClass="max-h-28"
                                  onChange={(nextMods) => {
                                    setModeratorUserIds(nextMods);
                                    setParticipantIds((p) =>
                                      Array.from(new Set([...p, ...nextMods])),
                                    );
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-surface via-surface/75 to-transparent"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-subtle/60 px-5 py-3 shrink-0">
            <div className="text-[11px]">
              {isScheduled &&
                activeTab === "details" &&
                exp.adv &&
                (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("assistant")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-medium text-amber-500 dark:text-amber-300 hover:bg-amber-500/20 transition cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Есть конфликт · Подобрать слот →</span>
                  </button>
                )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="h-8 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="meeting-modal-submit"
                disabled={busy || !title.trim()}
                title={
                  isScheduled && (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0
                    ? "У части участников есть конфликт в это время"
                    : undefined
                }
                className={`inline-flex h-8 items-center gap-2 rounded-lg px-4 text-xs font-semibold text-white disabled:opacity-50 transition ${
                  !isEdit &&
                  isScheduled &&
                  (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0
                    ? "bg-amber-700 hover:bg-amber-600"
                    : "bg-accent hover:bg-accent-hover"
                }`}
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isEdit
                  ? "Сохранить изменения"
                  : isScheduled && (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0
                    ? "Создать с конфликтом"
                    : "Создать встречу"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
