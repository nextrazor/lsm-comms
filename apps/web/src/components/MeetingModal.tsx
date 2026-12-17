import {
  type CalendarAvailabilityResponseDTO,
  type CreateMeetingInput,
  type ExchangeContactDTO,
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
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
  LayoutGrid,
  Loader2,
  Server,
  Sparkles,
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
  clampMeetingDuration,
  formatZonedDateStr,
  formatZonedTimeStr,
  getBrowserTimezone,
  getDayWindowInTimezone,
  getIsoDowFromDateStr,
  getNextHalfHour,
  parseDateInTimezone,
  resolveTimezoneOptions,
} from "../lib/dateTime";
import { useGuardedModal, useLayoutDirtySnapshot } from "../lib/modalDismiss";
import { MeetingParticipantsSection } from "./MeetingParticipantsSection";
import {
  MeetingAdvancedSettingsSection,
  type UiRecurrencePreset,
} from "./meeting/MeetingAdvancedSettingsSection";
import { MeetingScheduleSection } from "./meeting/MeetingScheduleSection";
import {
  DEFAULT_MEETING_MODAL_EXP,
  type MeetingModalExpandedState,
  resolveAssistantTabBadgeMeta,
  resolveInitialRecurrenceState,
} from "./meeting/meetingDraftHelpers";
import { SchedulingAssistant } from "./SchedulingAssistant";
import { ModalCloseConfirmDialog } from "./ui/ModalCloseConfirmDialog";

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
    timezone?: string;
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
  const advancedWrapRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const [scrolledPastSchedule, setScrolledPastSchedule] = useState(false);

  const browserTz = useMemo(() => getBrowserTimezone(), []);
  const timezoneOptions = useMemo(() => resolveTimezoneOptions(browserTz), [browserTz]);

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
  const [optionalParticipantIds, setOptionalParticipantIds] = useState<string[]>([]);
  const [moderatorUserIds, setModeratorUserIds] = useState<string[]>([]);
  const [extraEmails, setExtraEmails] = useState<string[]>([]);
  const [optionalExternalEmails, setOptionalExternalEmails] = useState<string[]>([]);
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
  const [exp, setExp] = useState<MeetingModalExpandedState>(DEFAULT_MEETING_MODAL_EXP);
  const toggleExp = (k: keyof typeof exp) => setExp((p) => ({ ...p, [k]: !p[k] }));
  const [allowExternalGuests, setAllowExternalGuests] = useState(true);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(false);
  const [recordingMode, setRecordingMode] = useState<RecordingMode>("audio_video");
  const [recordingLayout, setRecordingLayout] = useState<RecordingLayout>("smart");
  const [autoStartRecording, setAutoStartRecording] = useState(false);
  const [autoGenerateSummary, setAutoGenerateSummary] = useState(false);
  const [sendSummaryByEmail, setSendSummaryByEmail] = useState(false);
  const [recordingAccess, setRecordingAccess] = useState<MeetingAccessPolicy>("participants");
  const [recordingAccessUserIds, setRecordingAccessUserIds] = useState<string[]>([]);
  const [transcriptAccess, setTranscriptAccess] = useState<MeetingAccessPolicy>("participants");
  const [transcriptAccessUserIds, setTranscriptAccessUserIds] = useState<string[]>([]);
  const [syncToExchange, setSyncToExchange] = useState(defaultSyncToExchange);
  const [notifyAttendees, setNotifyAttendees] = useState<ExchangeNotifyMode>("auto");
  const [formError, setFormError] = useState<string | null>(null);
  const [initSeq, setInitSeq] = useState(0);

  const formSig = useMemo(
    () =>
      JSON.stringify([
        title,
        description,
        isScheduled,
        dateStr,
        timeStr,
        durationMinutes,
        timezone,
        recurrencePreset,
        recurrenceInterval,
        recurrenceWeekdays,
        recurrenceEndType,
        recurrenceUntilDate,
        recurrenceCount,
        participantIds,
        optionalParticipantIds,
        moderatorUserIds,
        extraEmails,
        optionalExternalEmails,
        allowExternalGuests,
        lobbyEnabled,
        breakoutRoomsEnabled,
        recordingMode,
        recordingLayout,
        autoStartRecording,
        autoGenerateSummary,
        sendSummaryByEmail,
        recordingAccess,
        recordingAccessUserIds,
        transcriptAccess,
        transcriptAccessUserIds,
        syncToExchange,
        notifyAttendees,
      ]),
    [
      title,
      description,
      isScheduled,
      dateStr,
      timeStr,
      durationMinutes,
      timezone,
      recurrencePreset,
      recurrenceInterval,
      recurrenceWeekdays,
      recurrenceEndType,
      recurrenceUntilDate,
      recurrenceCount,
      participantIds,
      optionalParticipantIds,
      moderatorUserIds,
      extraEmails,
      optionalExternalEmails,
      allowExternalGuests,
      lobbyEnabled,
      breakoutRoomsEnabled,
      recordingMode,
      recordingLayout,
      autoStartRecording,
      autoGenerateSummary,
      sendSummaryByEmail,
      recordingAccess,
      recordingAccessUserIds,
      transcriptAccess,
      transcriptAccessUserIds,
      syncToExchange,
      notifyAttendees,
    ],
  );
  const isDirty = useLayoutDirtySnapshot(
    open,
    `${initialMeeting?.id ?? "new"}:${initialDraft?.title ?? ""}:${initialDate?.getTime() ?? 0}:${defaultScheduled ? 1 : 0}:${initSeq}`,
    formSig,
  );
  const modalGuard = useGuardedModal({
    open,
    dirty: isDirty,
    disabled: busy,
    onClose,
    containerRef: dialogRef,
  });

  useLayoutEffect(() => {
    if (!open) return;
    setActiveTab("details");
    setFormError(null);
    setParticipantSearch("");
    setExtraEmails([]);
    setExternalNames({});
    setAvailabilityData(null);
    setAvailabilityError(null);
    setNotifyAttendees("auto");
    setDescFocused(false);
    if (initialMeeting) {
      const hasSched = Boolean(initialMeeting.scheduledAt);
      const dt = hasSched ? new Date(initialMeeting.scheduledAt!) : getNextHalfHour(initialDate);
      const tz = initialMeeting.timezone || browserTz;
      const dStr = formatZonedDateStr(dt, tz);
      const r = resolveInitialRecurrenceState(initialMeeting.recurrence, dStr, tz, "");
      setTitle(initialMeeting.title);
      setDescription(initialMeeting.description ?? "");
      setIsScheduled(hasSched);
      setDateStr(dStr);
      setTimeStr(formatZonedTimeStr(dt, tz));
      setDurationMinutes(clampMeetingDuration(initialMeeting.durationMinutes || 60));
      setTimezone(tz);
      setRecurrencePreset(r.preset);
      setRecurrenceInterval(r.interval);
      setRecurrenceWeekdays(r.byWeekday);
      setRecurrenceEndType(r.endType);
      setRecurrenceUntilDate(r.untilDate);
      setRecurrenceCount(r.count);
      const mods = initialMeeting.participants
        .filter((p) => p.role === "moderator" && p.userId !== currentUserId)
        .map((p) => p.userId);
      setParticipantIds(
        initialMeeting.participants
          .filter((p) => p.role !== "organizer" && p.userId !== currentUserId)
          .map((p) => p.userId),
      );
      setOptionalParticipantIds(
        initialMeeting.participants
          .filter((p) => p.role !== "organizer" && p.isOptional && p.userId !== currentUserId)
          .map((p) => p.userId),
      );
      setModeratorUserIds(mods);
      const reqExt = initialMeeting.externalAttendeeEmails ?? [];
      const optExt = initialMeeting.optionalExternalAttendeeEmails ?? [];
      setExtraEmails(Array.from(new Set([...reqExt, ...optExt])));
      setOptionalExternalEmails(optExt);
      setAllowExternalGuests(initialMeeting.allowExternalGuests);
      setLobbyEnabled(initialMeeting.lobbyEnabled);
      setBreakoutRoomsEnabled(Boolean(initialMeeting.breakoutRoomsEnabled));
      setRecordingMode(initialMeeting.recordingMode ?? "audio_video");
      setRecordingLayout(initialMeeting.recordingLayout ?? "smart");
      setAutoStartRecording(Boolean(initialMeeting.autoStartRecording));
      setAutoGenerateSummary(Boolean(initialMeeting.autoGenerateSummary));
      setSendSummaryByEmail(Boolean(initialMeeting.sendSummaryByEmail));
      setRecordingAccess(initialMeeting.recordingAccess);
      setRecordingAccessUserIds(initialMeeting.recordingAccessUserIds ?? []);
      setTranscriptAccess(initialMeeting.transcriptAccess);
      setTranscriptAccessUserIds(initialMeeting.transcriptAccessUserIds ?? []);
      setExp(DEFAULT_MEETING_MODAL_EXP);
    } else {
      const tz = initialDraft?.timezone || browserTz;
      const dt = initialDate ? new Date(initialDate.getTime()) : getNextHalfHour(initialDate);
      const dStr = formatZonedDateStr(dt, tz);
      const r = resolveInitialRecurrenceState(
        initialDraft?.recurrence ?? null,
        dStr,
        tz,
        formatZonedDateStr(new Date(dt.getTime() + 90 * 86_400_000), tz),
      );
      setTitle(initialDraft?.title ?? "");
      setDescription(initialDraft?.description ?? "");
      setIsScheduled(defaultScheduled);
      setDateStr(dStr);
      setTimeStr(formatZonedTimeStr(dt, tz));
      setDurationMinutes(clampMeetingDuration(initialDraft?.durationMinutes ?? 60));
      setTimezone(tz);
      setRecurrencePreset(r.preset);
      setRecurrenceInterval(r.interval);
      setRecurrenceWeekdays(r.byWeekday);
      setRecurrenceEndType(r.endType);
      setRecurrenceUntilDate(r.untilDate);
      setRecurrenceCount(r.count);
      setParticipantIds(initialDraft?.participantIds ?? []);
      setOptionalParticipantIds([]);
      setModeratorUserIds([]);
      setExtraEmails(initialDraft?.externalAttendeeEmails ?? []);
      setOptionalExternalEmails([]);
      setAllowExternalGuests(initialDraft?.allowExternalGuests ?? true);
      setLobbyEnabled(false);
      setBreakoutRoomsEnabled(false);
      setRecordingMode("audio_video");
      setRecordingLayout("smart");
      setAutoStartRecording(false);
      setAutoGenerateSummary(false);
      setSendSummaryByEmail(false);
      setRecordingAccess("participants");
      setRecordingAccessUserIds([]);
      setTranscriptAccess("participants");
      setTranscriptAccessUserIds([]);
      setSyncToExchange(defaultSyncToExchange);
      setExp(DEFAULT_MEETING_MODAL_EXP);
    }
    setInitSeq((n) => n + 1);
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
          durationMinutes: clampMeetingDuration(durationMinutes),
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
        if (!cancelled) {
          setAvailabilityError(err instanceof Error ? err.message : "Ошибка загрузки расписания");
        }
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

  const handleDateChange = useCallback(
    (nd: string) => {
      const prevDow = getIsoDowFromDateStr(dateStr);
      const nextDow = getIsoDowFromDateStr(nd);
      setDateStr(nd);
      if (recurrencePreset === "none") {
        setRecurrenceWeekdays([nextDow]);
      } else if (
        (recurrencePreset === "weekly" || recurrencePreset === "biweekly") &&
        recurrenceWeekdays.length === 1 &&
        recurrenceWeekdays[0] === prevDow
      ) {
        setRecurrenceWeekdays([nextDow]);
      }
    },
    [dateStr, recurrencePreset, recurrenceWeekdays],
  );

  const handleApplyQuickSlot = useCallback(
    (slot: SuggestedTimeSlotDTO) => {
      const st = new Date(slot.startAt);
      if (!Number.isFinite(st.getTime())) return;
      const nd = formatZonedDateStr(st, timezone);
      handleDateChange(nd);
      setTimeStr(formatZonedTimeStr(st, timezone));
    },
    [timezone, handleDateChange],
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

  const recurrenceSummary = useMemo(
    () =>
      isScheduled && builtRecurrence
        ? formatRecurrenceSummary(builtRecurrence, scheduledIsoPreview, timezone)
        : null,
    [isScheduled, builtRecurrence, scheduledIsoPreview, timezone],
  );

  const advChips = useMemo(() => {
    const c: string[] = [];
    if (recurrenceSummary) c.push(`Повтор: ${recurrenceSummary}`);
    if (!allowExternalGuests) c.push("Только сотрудники");
    else if (lobbyEnabled) c.push("Зал ожидания");
    if (recordingMode === "audio_only") c.push("Запись: аудио");
    else if (recordingLayout === "speaker") c.push("Запись: докладчик");
    if (autoStartRecording) c.push("Автозапись");
    if (autoGenerateSummary) c.push("Автосаммари");
    if (sendSummaryByEmail) c.push("Саммари на почту");
    if (recordingAccess !== "participants" || transcriptAccess !== "participants") {
      c.push("Права доступа");
    }
    if (breakoutRoomsEnabled) c.push("Сессионные залы");
    if (moderatorUserIds.length > 0) c.push(`Модераторы: ${moderatorUserIds.length}`);
    return c;
  }, [
    recurrenceSummary,
    allowExternalGuests,
    lobbyEnabled,
    recordingMode,
    recordingLayout,
    autoStartRecording,
    autoGenerateSummary,
    sendSummaryByEmail,
    recordingAccess,
    transcriptAccess,
    breakoutRoomsEnabled,
    moderatorUserIds.length,
  ]);

  const updateScrollState = useCallback(() => {
    const el = bodyScrollRef.current;
    if (!el) return;
    setHasMoreBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 28);
    setScrolledPastSchedule(el.scrollTop > 220);
  }, []);

  useEffect(() => {
    if (!open) return;
    const el = bodyScrollRef.current;
    if (!el) return;
    const panelId =
      activeTab === "assistant" ? "meeting-modal-panel-assistant" : "meeting-modal-panel-details";
    const panelEl = document.getElementById(panelId) ?? el.firstElementChild;
    const raf = requestAnimationFrame(updateScrollState);
    if (typeof ResizeObserver === "undefined") {
      return () => cancelAnimationFrame(raf);
    }
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    if (panelEl) ro.observe(panelEl);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, activeTab, updateScrollState]);

  if (!open) return null;

  const toggleParticipant = (uid: string) =>
    setParticipantIds((p) => {
      if (p.includes(uid)) {
        setModeratorUserIds((m) => m.filter((id) => id !== uid));
        setOptionalParticipantIds((o) => o.filter((id) => id !== uid));
        return p.filter((id) => id !== uid);
      }
      return [...p, uid];
    });
  const toggleParticipantOptional = (uid: string) =>
    setOptionalParticipantIds((o) =>
      o.includes(uid) ? o.filter((id) => id !== uid) : [...o, uid],
    );
  const toggleModerator = (uid: string) =>
    setModeratorUserIds((m) => (m.includes(uid) ? m.filter((id) => id !== uid) : [...m, uid]));
  const toggleExternalOptional = (email: string) => {
    const l = email.trim().toLowerCase();
    setOptionalExternalEmails((o) =>
      o.some((e) => e.toLowerCase() === l) ? o.filter((e) => e.toLowerCase() !== l) : [...o, l],
    );
  };

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const resolvedDuration = clampMeetingDuration(durationMinutes);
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
      ) {
        return setFormError("Дата окончания повторений должна быть не раньше начала встречи");
      }
    }
    try {
      const optEmailSet = new Set(optionalExternalEmails.map((em) => em.toLowerCase()));
      await onSubmit(
        {
          title: trimmed,
          description: description.trim() || null,
          scheduledAt,
          durationMinutes: resolvedDuration,
          timezone,
          recurrence: builtRecurrence,
          participantIds,
          optionalParticipantIds: optionalParticipantIds.filter((id) => participantSet.has(id)),
          moderatorUserIds: moderatorUserIds.filter((id) => participantSet.has(id)),
          externalAttendeeEmails: extraEmails.filter((em) => !optEmailSet.has(em.toLowerCase())),
          optionalExternalAttendeeEmails: extraEmails.filter((em) =>
            optEmailSet.has(em.toLowerCase()),
          ),
          allowExternalGuests,
          lobbyEnabled: allowExternalGuests ? lobbyEnabled : false,
          breakoutRoomsEnabled,
          recordingMode,
          recordingLayout,
          autoStartRecording,
          autoGenerateSummary,
          sendSummaryByEmail,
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
    <>
      <div
        data-testid="meeting-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? "Редактировать встречу" : "Новая встреча"}
        {...modalGuard.backdropHandlers}
        className="fixed inset-x-0 top-0 h-[var(--lsm-vh,100dvh)] z-50 flex items-center justify-center bg-scrim p-3 sm:p-5 backdrop-blur-sm"
      >
        <div
          ref={dialogRef}
          className={`animate-lsm-pop flex max-h-[calc(var(--lsm-vh,100dvh)-1.5rem)] sm:max-h-[min(calc(var(--lsm-vh,100dvh)-2.5rem),95vh)] w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl transition-[max-width] duration-200 ${
            activeTab === "assistant" && isScheduled ? "max-w-5xl" : "max-w-[700px]"
          }`}
        >
          <div className="shrink-0 space-y-2 border-b border-line bg-surface-subtle/60 px-5 py-2.5 shadow-[0_1px_0_var(--lsm-border)]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-accent-soft text-accent">
                  <CalendarClock className="h-4 w-4" />
                </div>
                <h2 className="truncate text-[15px] font-semibold tracking-tight text-fg">
                  {isEdit ? "Редактировать встречу" : "Новая встреча"}
                </h2>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {!isEdit && onOpenAiModal && (
                  <>
                    <button
                      type="button"
                      data-testid="meeting-modal-switch-ai-btn"
                      aria-label="Создать встречу с ИИ"
                      title="Создать встречу с ИИ"
                      disabled={busy}
                      onClick={onOpenAiModal}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-fg-secondary transition hover:bg-surface-hover hover:text-fg cursor-pointer"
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
                  onClick={modalGuard.requestClose}
                  aria-label="Закрыть"
                  className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-hover hover:text-fg cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {isScheduled && (
              <div
                role="tablist"
                aria-label="Режим планирования встречи"
                className="lsm-segment-track flex w-full items-center gap-1 rounded-xl p-1"
              >
                <button
                  type="button"
                  role="tab"
                  id="meeting-modal-tab-details"
                  aria-controls="meeting-modal-panel-details"
                  aria-selected={activeTab === "details"}
                  tabIndex={activeTab === "details" ? 0 : -1}
                  data-testid="meeting-modal-tab-details"
                  onClick={() => setActiveTab("details")}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "End") {
                      e.preventDefault();
                      setActiveTab("assistant");
                      document.getElementById("meeting-modal-tab-assistant")?.focus();
                    }
                  }}
                  className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer sm:px-2.5 ${
                    activeTab === "details" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"
                  }`}
                >
                  <Video className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate sm:hidden">Детали</span>
                  <span className="hidden truncate sm:inline">Детали встречи</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="meeting-modal-tab-assistant"
                  aria-controls="meeting-modal-panel-assistant"
                  aria-selected={activeTab === "assistant"}
                  tabIndex={activeTab === "assistant" ? 0 : -1}
                  data-testid="meeting-modal-tab-assistant"
                  onClick={() => setActiveTab("assistant")}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home") {
                      e.preventDefault();
                      setActiveTab("details");
                      document.getElementById("meeting-modal-tab-details")?.focus();
                    }
                  }}
                  className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-lg px-2 py-1.5 text-xs font-semibold transition cursor-pointer sm:px-2.5 ${
                    activeTab === "assistant" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="truncate sm:hidden">Помощник</span>
                  <span className="hidden truncate sm:inline">Помощник времени</span>
                  {(() => {
                    const badge = resolveAssistantTabBadgeMeta(
                      availabilityData?.proposedSummary ?? null,
                    );
                    if (!badge) return null;
                    return (
                      <span
                        data-testid="meeting-modal-assistant-tab-badge"
                        className={`shrink-0 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${badge.toneClass}`}
                      >
                        <span className="hidden sm:inline">{badge.desktopText}</span>
                        <span className="sm:hidden">{badge.mobileText}</span>
                      </span>
                    );
                  })()}
                </button>
              </div>
            )}
          </div>

          <form onSubmit={(e) => void handleFormSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              <div
                ref={bodyScrollRef}
                onScroll={updateScrollState}
                className="lsm-scroll flex-1 space-y-2 overflow-y-auto px-4 pt-2 pb-2 sm:px-5"
              >
                {formError && (
                  <div
                    role="alert"
                    data-testid="meeting-modal-error"
                    className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200"
                  >
                    {formError}
                  </div>
                )}
                {activeTab === "assistant" && isScheduled ? (
                  <div
                    role="tabpanel"
                    id="meeting-modal-panel-assistant"
                    aria-labelledby="meeting-modal-tab-assistant"
                  >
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
                      onChangeExtraEmails={(nextEmails) => {
                        const keep = new Set(nextEmails.map((em) => em.toLowerCase()));
                        setExtraEmails(nextEmails);
                        setOptionalExternalEmails((o) =>
                          o.filter((em) => keep.has(em.toLowerCase())),
                        );
                      }}
                      onChangeParticipants={(nextIds) => {
                        const keep = new Set(nextIds);
                        setParticipantIds(nextIds);
                        setOptionalParticipantIds((o) => o.filter((id) => keep.has(id)));
                        setModeratorUserIds((m) => m.filter((id) => keep.has(id)));
                      }}
                      onChangeDate={handleDateChange}
                      onChangeTime={setTimeStr}
                      onChangeDuration={(m) => setDurationMinutes(clampMeetingDuration(m))}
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
                  </div>
                ) : (
                  <div
                    role="tabpanel"
                    id="meeting-modal-panel-details"
                    aria-labelledby="meeting-modal-tab-details"
                    className="space-y-2"
                  >
                    <section className="space-y-1 rounded-2xl border border-line bg-surface-subtle/75 p-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="meeting-modal-title-input"
                          className="block text-[11px] font-medium text-fg-muted"
                        >
                          Название встречи <span className="text-rose-500">*</span>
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
                          className="h-8 w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-semibold text-fg placeholder:font-normal placeholder:text-fg-dim focus:border-accent focus:outline-none transition sm:px-3.5 sm:text-[14px]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="meeting-modal-description-input"
                          className="block text-[11px] font-medium text-fg-muted"
                        >
                          Повестка и заметки
                        </label>
                        <textarea
                          id="meeting-modal-description-input"
                          rows={
                            descFocused ||
                            description.includes("\n") ||
                            description.trim().length > 32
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
                          className="min-h-[32px] max-h-28 w-full resize-none rounded-xl border border-line-strong bg-surface px-3.5 py-1 text-xs leading-relaxed text-fg placeholder:text-fg-dim [field-sizing:content] focus:border-accent focus:outline-none transition-[height]"
                        />
                      </div>
                    </section>

                    <MeetingScheduleSection
                      isScheduled={isScheduled}
                      onChangeScheduled={setIsScheduled}
                      dateStr={dateStr}
                      onChangeDate={handleDateChange}
                      timeStr={timeStr}
                      onChangeTime={setTimeStr}
                      durationMinutes={durationMinutes}
                      onSelectDurationPreset={(m) => setDurationMinutes(clampMeetingDuration(m))}
                      timezone={timezone}
                      onChangeTimezone={setTimezone}
                      browserTz={browserTz}
                      timezoneOptions={timezoneOptions}
                      tzOpen={exp.tz}
                      onToggleTz={() => toggleExp("tz")}
                      recurrenceSummary={recurrenceSummary}
                      onOpenRecurrence={() => {
                        setExp((p) => ({ ...p, adv: true, rec: true }));
                        requestAnimationFrame(() => {
                          advancedWrapRef.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "nearest",
                          });
                        });
                      }}
                      showAvailStrip={showAvailStrip}
                      availabilityLoading={availabilityLoading}
                      availabilityError={availabilityError}
                      availabilityData={availabilityData}
                      participantCount={participantIds.length}
                      onOpenAssistant={() => setActiveTab("assistant")}
                      onApplyQuickSlot={handleApplyQuickSlot}
                    />

                    <MeetingParticipantsSection
                      token={token}
                      users={users}
                      colleagues={colleagues}
                      selectedUsers={selectedUsers}
                      currentUserId={currentUserId}
                      participantIds={participantIds}
                      participantSet={participantSet}
                      optionalParticipantIds={optionalParticipantIds}
                      moderatorUserIds={moderatorUserIds}
                      extraEmails={extraEmails}
                      optionalExternalEmails={optionalExternalEmails}
                      externalNames={externalNames}
                      availableTags={availableTags}
                      exchangeConnected={exchangeConnected}
                      participantSearch={participantSearch}
                      deptOpen={exp.dept}
                      emailOpen={exp.email}
                      resetKey={initSeq}
                      onToggleDept={() => toggleExp("dept")}
                      onToggleEmail={() => toggleExp("email")}
                      onSearchChange={setParticipantSearch}
                      onToggleParticipant={toggleParticipant}
                      onToggleParticipantOptional={toggleParticipantOptional}
                      onToggleModerator={toggleModerator}
                      onToggleDepartment={(ids, allSelected) => {
                        if (allSelected) {
                          const drop = new Set(ids);
                          setParticipantIds((p) => p.filter((id) => !drop.has(id)));
                          setOptionalParticipantIds((p) => p.filter((id) => !drop.has(id)));
                          setModeratorUserIds((p) => p.filter((id) => !drop.has(id)));
                        } else {
                          setParticipantIds((p) => Array.from(new Set([...p, ...ids])));
                        }
                      }}
                      onAddExternalEmail={(email: string, c?: ExchangeContactDTO) => {
                        const l = email.trim().toLowerCase();
                        if (c?.displayName && c.displayName !== l) {
                          setExternalNames((p) => ({ ...p, [l]: c.displayName }));
                        }
                        setExtraEmails((p) =>
                          p.some((em) => em.toLowerCase() === l) ? p : [...p, l],
                        );
                      }}
                      onToggleExternalOptional={toggleExternalOptional}
                      onRemoveExternalEmail={(email) => {
                        const l = email.toLowerCase();
                        setExtraEmails((p) => p.filter((em) => em.toLowerCase() !== l));
                        setOptionalExternalEmails((p) => p.filter((em) => em.toLowerCase() !== l));
                      }}
                    />

                    {exchangeConnected && isScheduled && !isEdit && (
                      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-2.5 text-xs">
                        <span className="inline-flex items-center gap-2 font-medium text-fg">
                          <Server className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                          <span>Отправить приглашение в Exchange / Outlook</span>
                        </span>
                        <input
                          type="checkbox"
                          data-testid="meeting-modal-sync-exchange"
                          checked={syncToExchange}
                          onChange={(e) => setSyncToExchange(e.target.checked)}
                          className="h-4 w-4 rounded border-line-strong bg-surface text-cyan-500"
                        />
                      </label>
                    )}

                    {isEdit && exchangeConnected && initialMeeting?.exchangeSynced && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] px-4 py-2.5 text-xs">
                        <label
                          htmlFor="meeting-modal-notify-mode-select"
                          className="inline-flex items-center gap-2 font-medium text-fg"
                        >
                          <Server className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                          <span>Уведомления в Exchange</span>
                        </label>
                        <select
                          id="meeting-modal-notify-mode-select"
                          data-testid="meeting-modal-notify-mode"
                          value={notifyAttendees}
                          onChange={(e) => setNotifyAttendees(e.target.value as ExchangeNotifyMode)}
                          className="h-9 rounded-xl border border-line-strong bg-surface px-3 text-xs text-fg focus:border-cyan-500/60 focus:outline-none"
                        >
                          <option value="auto">Умно (без спама)</option>
                          <option value="none">Тихо (без писем)</option>
                          <option value="changed_only">Только новым/удалённым</option>
                          <option value="all">Отправить всем</option>
                        </select>
                      </div>
                    )}

                    <div ref={advancedWrapRef}>
                      <MeetingAdvancedSettingsSection
                        isScheduled={isScheduled}
                        dateStr={dateStr}
                        timezone={timezone}
                        scheduledIsoPreview={scheduledIsoPreview}
                        exp={exp}
                        onToggleSection={(key) => toggleExp(key)}
                        advChips={advChips}
                        builtRecurrence={builtRecurrence}
                        recurrencePreset={recurrencePreset}
                        setRecurrencePreset={setRecurrencePreset}
                        recurrenceInterval={recurrenceInterval}
                        setRecurrenceInterval={setRecurrenceInterval}
                        recurrenceWeekdays={recurrenceWeekdays}
                        setRecurrenceWeekdays={setRecurrenceWeekdays}
                        recurrenceEndType={recurrenceEndType}
                        setRecurrenceEndType={setRecurrenceEndType}
                        recurrenceUntilDate={recurrenceUntilDate}
                        setRecurrenceUntilDate={setRecurrenceUntilDate}
                        recurrenceCount={recurrenceCount}
                        setRecurrenceCount={setRecurrenceCount}
                        allowExternalGuests={allowExternalGuests}
                        setAllowExternalGuests={setAllowExternalGuests}
                        lobbyEnabled={lobbyEnabled}
                        setLobbyEnabled={setLobbyEnabled}
                        breakoutRoomsEnabled={breakoutRoomsEnabled}
                        setBreakoutRoomsEnabled={setBreakoutRoomsEnabled}
                        moderatorUserIds={moderatorUserIds}
                        onChangeModeratorIds={(nextMods) => {
                          setModeratorUserIds(nextMods);
                          setParticipantIds((p) => Array.from(new Set([...p, ...nextMods])));
                        }}
                        recordingMode={recordingMode}
                        setRecordingMode={setRecordingMode}
                        recordingLayout={recordingLayout}
                        setRecordingLayout={setRecordingLayout}
                        autoStartRecording={autoStartRecording}
                        setAutoStartRecording={setAutoStartRecording}
                        autoGenerateSummary={autoGenerateSummary}
                        setAutoGenerateSummary={setAutoGenerateSummary}
                        sendSummaryByEmail={sendSummaryByEmail}
                        setSendSummaryByEmail={setSendSummaryByEmail}
                        exchangeConnected={exchangeConnected}
                        recordingAccess={recordingAccess}
                        setRecordingAccess={setRecordingAccess}
                        recordingAccessUserIds={recordingAccessUserIds}
                        setRecordingAccessUserIds={setRecordingAccessUserIds}
                        transcriptAccess={transcriptAccess}
                        setTranscriptAccess={setTranscriptAccess}
                        transcriptAccessUserIds={transcriptAccessUserIds}
                        setTranscriptAccessUserIds={setTranscriptAccessUserIds}
                        users={users}
                        currentUserId={currentUserId}
                      />
                    </div>
                  </div>
                )}
              </div>
              {hasMoreBelow && (
                <div
                  aria-hidden="true"
                  data-testid="meeting-modal-scroll-fade"
                  className="pointer-events-none absolute inset-x-0 bottom-0 flex h-7 items-end justify-center bg-gradient-to-t from-surface via-surface/75 to-transparent pb-0.5"
                >
                  <span className="inline-flex items-center gap-1 rounded-full border border-line-strong/80 bg-surface-elevated/95 px-2.5 py-0.5 text-[10px] font-medium text-fg-secondary shadow-xs">
                    <ChevronDown className="h-3 w-3 text-accent" />
                    Ниже ещё
                  </span>
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line bg-surface-subtle/60 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="text-[11px]">
                {isScheduled &&
                  activeTab === "details" &&
                  (exp.adv || scrolledPastSchedule) &&
                  (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("assistant")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-medium text-amber-700 dark:text-amber-300 transition hover:bg-amber-500/20 cursor-pointer"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Есть конфликт · Подобрать слот →</span>
                    </button>
                  )}
              </div>
              <div className="grid w-full grid-cols-2 gap-2.5 sm:flex sm:w-auto sm:items-center">
                <button
                  type="button"
                  disabled={busy}
                  onClick={modalGuard.requestClose}
                  className="min-h-9 w-full rounded-xl border border-line-strong bg-surface px-4 py-1.5 text-xs font-medium text-fg-secondary transition hover:bg-surface-hover hover:text-fg sm:w-auto cursor-pointer"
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
                  className={`inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-xl px-4 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50 sm:w-auto cursor-pointer ${
                    !isEdit &&
                    isScheduled &&
                    (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0
                      ? "bg-amber-700 hover:bg-amber-600"
                      : "bg-accent hover:bg-accent-hover"
                  }`}
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span className="sm:hidden">{isEdit ? "Сохранить" : "Создать"}</span>
                  <span className="hidden sm:inline">
                    {isEdit
                      ? "Сохранить изменения"
                      : isScheduled && (availabilityData?.proposedSummary?.conflictCount ?? 0) > 0
                        ? "Создать с конфликтом"
                        : "Создать встречу"}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
      <ModalCloseConfirmDialog
        open={modalGuard.confirmOpen}
        onStay={modalGuard.cancelClose}
        onDiscard={modalGuard.confirmDiscard}
      />
    </>
  );
}
