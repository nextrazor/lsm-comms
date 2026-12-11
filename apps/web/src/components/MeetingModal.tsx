import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CalendarClock,
  Check,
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
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  formatRecurrenceSummary,
  getZonedParts,
  ISO_WEEKDAY_SHORT_RU,
  zonedPartsToUtcDate,
  type CalendarAvailabilityResponseDTO,
  type CreateMeetingInput,
  type ExchangeContactDTO,
  type ExchangeNotifyMode,
  type MeetingAccessPolicy,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  type PublicUser,
  type RecordingLayout,
  type RecordingMode,
  type RecurrenceEndType,
  type RecurrenceFrequency,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared";
import { api } from "../api";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";
import { ExchangeContactInput } from "./ExchangeContactInput";
import {
  AvailabilityStatusStrip,
  getDayWindowInTimezone,
  SchedulingAssistant,
} from "./SchedulingAssistant";

function parseZonedDateTime(dateStr: string, timeStr: string, timeZone: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeStr);
  if (!dm || !tm) return null;
  const d = zonedPartsToUtcDate(
    {
      year: Number(dm[1]),
      month: Number(dm[2]),
      day: Number(dm[3]),
      hour: Number(tm[1]),
      minute: Number(tm[2]),
      second: tm[3] ? Number(tm[3]) : 0,
    },
    timeZone,
  );
  return Number.isFinite(d.getTime()) ? d : null;
}

function formatZonedDateInput(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function formatZonedTimeInput(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

const DURATION_PRESETS = [
  { label: "15 м", minutes: 15 },
  { label: "30 м", minutes: 30 },
  { label: "45 м", minutes: 45 },
  { label: "1 ч", minutes: 60 },
  { label: "1.5 ч", minutes: 90 },
  { label: "2 ч", minutes: 120 },
];

const COMMON_TIMEZONES = [
  "Europe/Moscow",
  "Europe/Samara",
  "Asia/Dubai",
  "Asia/Yekaterinburg",
  "Asia/Novosibirsk",
  "Asia/Krasnoyarsk",
  "Asia/Vladivostok",
  "Europe/Minsk",
  "Asia/Almaty",
  "Europe/London",
  "Europe/Berlin",
  "UTC",
];

const ACCESS_POLICY_OPTIONS: Array<{
  value: MeetingAccessPolicy;
  label: string;
  hint: string;
}> = [
  {
    value: "organizer_only",
    label: "Только организатор",
    hint: "Доступно только организатору встречи и администраторам",
  },
  {
    value: "participants",
    label: "Участники встречи",
    hint: "Организатор, приглашённые и подключившиеся сотрудники",
  },
  {
    value: "all_employees",
    label: "Все сотрудники",
    hint: "Любой внутренний сотрудник компании",
  },
  {
    value: "selected_users",
    label: "Выбранные сотрудники",
    hint: "Организатор + указанный ниже список сотрудников",
  },
];

type UiRecurrencePreset = "none" | "daily" | "weekdays" | "weekly" | "biweekly" | "monthly";

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function toLocalTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function getNextHalfHour(base?: Date | null): Date {
  if (base) {
    return new Date(base.getTime());
  }
  const d = new Date();
  d.setSeconds(0, 0);
  const mins = d.getMinutes();
  if (mins < 30) {
    d.setMinutes(30);
  } else {
    d.setHours(d.getHours() + 1, 0);
  }
  return d;
}

function getIsoDowFromDateString(dateStr: string): number {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 1;
  const d = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
  const dow = d.getDay();
  return dow === 0 ? 7 : dow;
}

function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export interface MeetingModalSubmitPayload extends Omit<CreateMeetingInput, "breakoutRoomsEnabled"> {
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
  onSubmit: (payload: MeetingModalSubmitPayload, editingMeetingId?: string) => Promise<void>;
}

function SelectedUsersPicker({
  testIdPrefix,
  users,
  currentUserId,
  selectedIds,
  onChange,
  summaryLabel = "Выбрано дополнительно",
  summaryHint = "организатор всегда имеет доступ",
}: {
  testIdPrefix: string;
  users: PublicUser[];
  currentUserId: string;
  selectedIds: string[];
  onChange: (next: string[]) => void;
  summaryLabel?: string;
  summaryHint?: string;
}) {
  const [search, setSearch] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => u.id !== currentUserId)
      .filter(
        (u) =>
          !q ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false),
      );
  }, [users, currentUserId, search]);

  const toggle = (uid: string) => {
    if (selectedSet.has(uid)) {
      onChange(selectedIds.filter((id) => id !== uid));
    } else {
      onChange([...selectedIds, uid]);
    }
  };

  return (
    <div className="mt-2.5 space-y-2 rounded-xl border border-white/[0.08] bg-[#0e1621]/90 p-2.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Найти сотрудника..."
          className="w-full rounded-lg border border-white/[0.08] bg-[#17212b] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
        />
      </div>
      <div className="lsm-scroll max-h-36 space-y-1 overflow-y-auto pr-1">
        {candidates.length === 0 ? (
          <div className="py-3 text-center text-[11px] text-slate-500">Сотрудники не найдены</div>
        ) : (
          candidates.map((u) => {
            const checked = selectedSet.has(u.id);
            return (
              <button
                key={u.id}
                type="button"
                data-testid={`${testIdPrefix}-user-${u.id}`}
                onClick={() => toggle(u.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                  checked
                    ? "bg-sky-500/15 text-sky-100 border border-sky-500/40"
                    : "border border-transparent text-slate-200 hover:bg-white/[0.05]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                  >
                    {getInitials(u.displayName)}
                  </div>
                  <span className="truncate">{u.displayName}</span>
                </div>
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    checked
                      ? "border-sky-400 bg-sky-500 text-white"
                      : "border-white/20 bg-transparent"
                  }`}
                >
                  {checked && <Check className="h-3 w-3" />}
                </span>
              </button>
            );
          })
        )}
      </div>
      <div className="text-[11px] text-slate-400">
        {summaryLabel}: <span className="font-semibold text-slate-200">{selectedIds.length}</span>{" "}
        ({summaryHint})
      </div>
    </div>
  );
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
  onSubmit,
}: MeetingModalProps) {
  const isEdit = Boolean(initialMeeting);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalA11y({
    open,
    onClose: () => {
      if (!busy) onClose();
    },
    containerRef: dialogRef,
  });
  const browserTz = useMemo(() => getBrowserTimezone(), []);
  const timezoneOptions = useMemo(() => {
    const set = new Set<string>([browserTz, ...COMMON_TIMEZONES]);
    if (initialMeeting?.timezone) set.add(initialMeeting.timezone);
    return Array.from(set);
  }, [browserTz, initialMeeting?.timezone]);

  const [activeTab, setActiveTab] = useState<"details" | "assistant">("details");
  const [title, setTitle] = useState(() => initialMeeting?.title ?? initialDraft?.title ?? "");
  const [description, setDescription] = useState(
    () => initialMeeting?.description ?? initialDraft?.description ?? "",
  );
  const [isScheduled, setIsScheduled] = useState(true);
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [timezone, setTimezone] = useState(browserTz);

  // Recurrence state
  const [recurrencePreset, setRecurrencePreset] = useState<UiRecurrencePreset>("none");
  const [recurrenceInterval, setRecurrenceInterval] = useState(1);
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState<number[]>([1]);
  const [recurrenceEndType, setRecurrenceEndType] = useState<RecurrenceEndType>("never");
  const [recurrenceUntilDate, setRecurrenceUntilDate] = useState("");
  const [recurrenceCount, setRecurrenceCount] = useState(10);

  // Participants & Scheduling Assistant state
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [moderatorUserIds, setModeratorUserIds] = useState<string[]>([]);
  const [extraEmails, setExtraEmails] = useState<string[]>([]);
  const [externalContactNames, setExternalContactNames] = useState<Record<string, string>>({});
  const [participantSearch, setParticipantSearch] = useState("");
  const [availabilityData, setAvailabilityData] = useState<CalendarAvailabilityResponseDTO | null>(
    null,
  );
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [availabilityRefreshTick, setAvailabilityRefreshTick] = useState(0);
  const [availabilityForceRefresh, setAvailabilityForceRefresh] = useState(false);

  // External & Access policies + Progressive Disclosure state
  const [descriptionFocused, setDescriptionFocused] = useState(false);
  const [timezoneExpanded, setTimezoneExpanded] = useState(false);
  const [departmentsExpanded, setDepartmentsExpanded] = useState(false);
  const [emailInputExpanded, setEmailInputExpanded] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [recurrenceSectionExpanded, setRecurrenceSectionExpanded] = useState(false);
  const [securitySectionExpanded, setSecuritySectionExpanded] = useState(false);
  const [recordingSectionExpanded, setRecordingSectionExpanded] = useState(false);
  const [allowExternalGuests, setAllowExternalGuests] = useState(true);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(false);
  const [specialSettingsExpanded, setSpecialSettingsExpanded] = useState(false);
  const [recordingMode, setRecordingMode] = useState<RecordingMode>("audio_video");
  const [recordingLayout, setRecordingLayout] = useState<RecordingLayout>("smart");
  const [recordingAccess, setRecordingAccess] = useState<MeetingAccessPolicy>("participants");
  const [recordingAccessUserIds, setRecordingAccessUserIds] = useState<string[]>([]);
  const [transcriptAccess, setTranscriptAccess] = useState<MeetingAccessPolicy>("participants");
  const [transcriptAccessUserIds, setTranscriptAccessUserIds] = useState<string[]>([]);
  const [syncToExchange, setSyncToExchange] = useState(defaultSyncToExchange);
  const [notifyAttendees, setNotifyAttendees] = useState<ExchangeNotifyMode>("auto");

  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab("details");
    setFormError(null);
    setParticipantSearch("");
    setExtraEmails([]);
    setAvailabilityData(null);
    setAvailabilityError(null);
    setNotifyAttendees("auto");
    setDescriptionFocused(false);
    setDepartmentsExpanded(false);
    setEmailInputExpanded(false);
    setRecurrenceSectionExpanded(false);
    setSecuritySectionExpanded(false);
    setRecordingSectionExpanded(false);

    if (initialMeeting) {
      setTitle(initialMeeting.title);
      setDescription(initialMeeting.description ?? "");
      const hasSchedule = Boolean(initialMeeting.scheduledAt);
      setIsScheduled(hasSchedule);
      const startDt = hasSchedule
        ? new Date(initialMeeting.scheduledAt!)
        : getNextHalfHour(initialDate);
      const effectiveTz = initialMeeting.timezone || browserTz;
      const startDateFormatted = formatZonedDateInput(startDt, effectiveTz);
      setDateStr(startDateFormatted);
      setTimeStr(formatZonedTimeInput(startDt, effectiveTz));
      setDurationMinutes(initialMeeting.durationMinutes || 60);
      setTimezone(effectiveTz);
      setTimezoneExpanded(effectiveTz !== browserTz);

      const rec = initialMeeting.recurrence;
      if (!rec || rec.frequency === "none") {
        setRecurrencePreset("none");
        setRecurrenceInterval(1);
        setRecurrenceWeekdays([getIsoDowFromDateString(startDateFormatted)]);
        setRecurrenceEndType("never");
        setRecurrenceUntilDate("");
        setRecurrenceCount(10);
      } else {
        if (rec.frequency === "weekly" && rec.interval === 2) {
          setRecurrencePreset("biweekly");
          setRecurrenceInterval(2);
        } else {
          setRecurrencePreset(rec.frequency as UiRecurrencePreset);
          setRecurrenceInterval(rec.interval || 1);
        }
        setRecurrenceWeekdays(
          rec.byWeekday && rec.byWeekday.length > 0
            ? rec.byWeekday
            : [getIsoDowFromDateString(startDateFormatted)],
        );
        setRecurrenceEndType(rec.endType ?? "never");
        setRecurrenceUntilDate(
          rec.until ? formatZonedDateInput(new Date(rec.until), effectiveTz) : "",
        );
        setRecurrenceCount(rec.count ?? 10);
      }

      const initialMods = initialMeeting.participants
        .filter((p) => p.role === "moderator" && p.userId !== currentUserId)
        .map((p) => p.userId);
      setParticipantIds(
        initialMeeting.participants
          .filter((p) => p.role !== "organizer" && p.userId !== currentUserId)
          .map((p) => p.userId),
      );
      setModeratorUserIds(initialMods);
      setExtraEmails(initialMeeting.externalAttendeeEmails ?? []);
      setAllowExternalGuests(initialMeeting.allowExternalGuests);
      setLobbyEnabled(initialMeeting.lobbyEnabled);
      setBreakoutRoomsEnabled(Boolean(initialMeeting.breakoutRoomsEnabled));
      setSpecialSettingsExpanded(Boolean(initialMeeting.breakoutRoomsEnabled));
      setRecordingMode(initialMeeting.recordingMode ?? "audio_video");
      setRecordingLayout(initialMeeting.recordingLayout ?? "smart");
      setRecordingAccess(initialMeeting.recordingAccess);
      setRecordingAccessUserIds(initialMeeting.recordingAccessUserIds ?? []);
      setTranscriptAccess(initialMeeting.transcriptAccess);
      setTranscriptAccessUserIds(initialMeeting.transcriptAccessUserIds ?? []);

      const hasRecurrence = Boolean(rec && rec.frequency !== "none");
      const hasSecurityOverrides = !initialMeeting.allowExternalGuests || initialMeeting.lobbyEnabled;
      const hasRecordingOverrides =
        (initialMeeting.recordingMode ?? "audio_video") !== "audio_video" ||
        (initialMeeting.recordingLayout ?? "smart") !== "smart" ||
        initialMeeting.recordingAccess !== "participants" ||
        initialMeeting.transcriptAccess !== "participants";
      const hasSpecialOverrides = Boolean(initialMeeting.breakoutRoomsEnabled) || initialMods.length > 0;
      const hasNonDefaultAdvanced =
        hasRecurrence || hasSecurityOverrides || hasRecordingOverrides || hasSpecialOverrides;
      setRecurrenceSectionExpanded(hasRecurrence);
      setSecuritySectionExpanded(hasSecurityOverrides);
      setRecordingSectionExpanded(hasRecordingOverrides);
      setSpecialSettingsExpanded(hasSpecialOverrides);
      setAdvancedExpanded(hasNonDefaultAdvanced);
    } else {
      const startDt = getNextHalfHour(initialDate);
      const initialDateStr = toLocalDateInput(startDt);
      const untilDefault = new Date(startDt.getTime() + 90 * 86_400_000);
      setTitle(initialDraft?.title ?? "");
      setDescription(initialDraft?.description ?? "");
      setIsScheduled(defaultScheduled);
      setDateStr(initialDateStr);
      setTimeStr(toLocalTimeInput(startDt));
      setDurationMinutes(initialDraft?.durationMinutes ?? 60);
      setTimezone(browserTz);
      setTimezoneExpanded(false);
      const draftRec = initialDraft?.recurrence ?? null;
      if (!draftRec) {
        setRecurrencePreset("none");
        setRecurrenceInterval(1);
        setRecurrenceWeekdays([getIsoDowFromDateString(initialDateStr)]);
      } else if (draftRec.frequency === "weekly" && (draftRec.interval ?? 1) === 2) {
        setRecurrencePreset("biweekly");
        setRecurrenceInterval(2);
        setRecurrenceWeekdays(
          draftRec.byWeekday && draftRec.byWeekday.length > 0
            ? draftRec.byWeekday
            : [getIsoDowFromDateString(initialDateStr)],
        );
      } else {
        setRecurrencePreset(draftRec.frequency);
        setRecurrenceInterval(draftRec.interval ?? 1);
        setRecurrenceWeekdays(
          draftRec.byWeekday && draftRec.byWeekday.length > 0
            ? draftRec.byWeekday
            : [getIsoDowFromDateString(initialDateStr)],
        );
      }
      setRecurrenceEndType("never");
      setRecurrenceUntilDate(toLocalDateInput(untilDefault));
      setRecurrenceCount(10);
      setParticipantIds(initialDraft?.participantIds ?? []);
      setModeratorUserIds([]);
      setExtraEmails(initialDraft?.externalAttendeeEmails ?? []);
      setAllowExternalGuests(initialDraft?.allowExternalGuests ?? true);
      setLobbyEnabled(false);
      setBreakoutRoomsEnabled(false);
      setSpecialSettingsExpanded(false);
      setAdvancedExpanded(false);
      setRecordingMode("audio_video");
      setRecordingLayout("smart");
      setRecordingAccess("participants");
      setRecordingAccessUserIds([]);
      setTranscriptAccess("participants");
      setTranscriptAccessUserIds([]);
      setSyncToExchange(defaultSyncToExchange);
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
    const freq: RecurrenceFrequency =
      recurrencePreset === "biweekly" ? "weekly" : recurrencePreset;
    const interval =
      recurrencePreset === "biweekly"
        ? 2
        : recurrencePreset === "weekdays"
          ? 1
          : Math.max(1, Math.min(52, recurrenceInterval || 1));

    let untilIso: string | null = null;
    if (recurrenceEndType === "until" && recurrenceUntilDate) {
      const endOfDay = parseZonedDateTime(recurrenceUntilDate, "23:59:59", timezone);
      if (endOfDay) {
        untilIso = endOfDay.toISOString();
      }
    }

    return {
      frequency: freq,
      interval,
      ...(freq === "weekly"
        ? {
            byWeekday:
              recurrenceWeekdays.length > 0
                ? [...recurrenceWeekdays].sort((a, b) => a - b)
                : [getIsoDowFromDateString(dateStr)],
          }
        : {}),
      endType: recurrenceEndType,
      until: recurrenceEndType === "until" ? untilIso : null,
      count:
        recurrenceEndType === "count"
          ? Math.max(1, Math.min(365, recurrenceCount || 1))
          : null,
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

  const scheduledIsoPreview = useMemo(() => {
    if (!isScheduled || !dateStr || !timeStr) return null;
    const dt = parseZonedDateTime(dateStr, timeStr, timezone);
    return dt ? dt.toISOString() : null;
  }, [isScheduled, dateStr, timeStr, timezone]);

  const participantIdsKey = participantIds.join(",");
  const extraEmailsKey = extraEmails.join(",");

  useEffect(() => {
    if (!open || !isScheduled || !dateStr) {
      setAvailabilityData(null);
      return;
    }
    const dayWindow = getDayWindowInTimezone(dateStr, timezone);
    if (!dayWindow) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAvailabilityLoading(true);
      setAvailabilityError(null);
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dayWindow.from.toISOString(),
          to: dayWindow.to.toISOString(),
          userIds: participantIds,
          emails: extraEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: scheduledIsoPreview,
          excludeMeetingId: initialMeeting?.id ?? null,
          forceRefresh: availabilityForceRefresh,
        });
        if (!cancelled) {
          setAvailabilityData(res);
          setAvailabilityForceRefresh(false);
        }
      } catch (err) {
        if (!cancelled) {
          setAvailabilityError(
            err instanceof Error ? err.message : "Ошибка загрузки расписания",
          );
        }
      } finally {
        if (!cancelled) {
          setAvailabilityLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    isScheduled,
    token,
    dateStr,
    timezone,
    participantIdsKey,
    extraEmailsKey,
    durationMinutes,
    scheduledIsoPreview,
    initialMeeting?.id,
    availabilityRefreshTick,
  ]);

  const handleRequestAvailabilityRefresh = useCallback((force = false) => {
    if (force) setAvailabilityForceRefresh(true);
    setAvailabilityRefreshTick((t) => t + 1);
  }, []);

  const handleApplyQuickSlot = useCallback(
    (slot: SuggestedTimeSlotDTO) => {
      const start = new Date(slot.startAt);
      if (!Number.isFinite(start.getTime())) return;
      const nextDate = formatZonedDateInput(start, timezone);
      const nextTime = formatZonedTimeInput(start, timezone);
      setDateStr(nextDate);
      setTimeStr(nextTime);
      if (recurrencePreset === "none") {
        setRecurrenceWeekdays([getIsoDowFromDateString(nextDate)]);
      }
    },
    [timezone, recurrencePreset],
  );

  const colleagues = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    return users
      .filter((u) => u.id !== currentUserId)
      .filter(
        (u) =>
          !q ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false),
      );
  }, [users, currentUserId, participantSearch]);

  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);
  const selectedParticipantUsers = useMemo(
    () => users.filter((u) => participantSet.has(u.id)),
    [users, participantSet],
  );

  const hasInvitees = participantIds.length + extraEmails.length > 0;
  const hasAvailabilityConflict = Boolean(
    availabilityData?.proposedSummary &&
      (availabilityData.proposedSummary.conflictCount > 0 ||
        availabilityData.proposedSummary.tentativeCount > 0),
  );
  const showAvailabilityStrip =
    isScheduled && (hasInvitees || hasAvailabilityConflict || Boolean(availabilityError));

  const advancedSummaryChips = useMemo(() => {
    const chips: string[] = [];
    if (isScheduled && builtRecurrence) {
      chips.push(`Повтор: ${formatRecurrenceSummary(builtRecurrence, scheduledIsoPreview)}`);
    }
    if (!allowExternalGuests) {
      chips.push("Только сотрудники");
    } else if (lobbyEnabled) {
      chips.push("Зал ожидания");
    }
    if (recordingMode === "audio_only") {
      chips.push("Запись: аудио");
    } else if (recordingLayout === "speaker") {
      chips.push("Запись: докладчик");
    }
    if (recordingAccess !== "participants" || transcriptAccess !== "participants") {
      chips.push("Права доступа");
    }
    if (breakoutRoomsEnabled) {
      chips.push("Сессионные залы");
    }
    if (moderatorUserIds.length > 0) {
      chips.push(`Модераторы: ${moderatorUserIds.length}`);
    }
    return chips;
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

  function toggleParticipant(userId: string) {
    setParticipantIds((prev) => {
      const removing = prev.includes(userId);
      if (removing) {
        setModeratorUserIds((mods) => mods.filter((id) => id !== userId));
        return prev.filter((id) => id !== userId);
      }
      return [...prev, userId];
    });
  }

  function addParticipantsByTag(tag: string) {
    const tagLower = tag.toLowerCase();
    const matching = users
      .filter(
        (u) =>
          u.id !== currentUserId &&
          u.tags?.some((t) => t.toLowerCase() === tagLower),
      )
      .map((u) => u.id);
    if (matching.length === 0) return;
    setParticipantIds((prev) => Array.from(new Set([...prev, ...matching])));
  }

  function toggleWeekday(isoDow: number) {
    setRecurrenceWeekdays((prev) => {
      if (prev.includes(isoDow)) {
        if (prev.length === 1) return prev; // keep at least one weekday selected
        return prev.filter((d) => d !== isoDow);
      }
      return [...prev, isoDow].sort((a, b) => a - b);
    });
  }

  function handlePresetChange(next: UiRecurrencePreset) {
    setRecurrencePreset(next);
    if (next === "biweekly") {
      setRecurrenceInterval(2);
    } else if (next === "weekly" || next === "daily" || next === "monthly") {
      setRecurrenceInterval(1);
    }
    if ((next === "weekly" || next === "biweekly") && recurrenceWeekdays.length === 0) {
      setRecurrenceWeekdays([getIsoDowFromDateString(dateStr)]);
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError("Укажите название встречи");
      return;
    }

    let scheduledAtIso: string | null = null;
    if (isScheduled) {
      if (!dateStr || !timeStr) {
        setFormError("Укажите дату и время начала встречи");
        return;
      }
      const dt = parseZonedDateTime(dateStr, timeStr, timezone);
      if (!dt) {
        setFormError("Некорректная дата или время встречи");
        return;
      }
      scheduledAtIso = dt.toISOString();

      if (
        builtRecurrence &&
        builtRecurrence.endType === "until" &&
        (!builtRecurrence.until || Date.parse(builtRecurrence.until) < dt.getTime())
      ) {
        setFormError("Дата окончания повторений должна быть не раньше начала встречи");
        return;
      }
    }

    const payload: MeetingModalSubmitPayload = {
      title: trimmedTitle,
      description: description.trim() ? description.trim() : null,
      scheduledAt: scheduledAtIso,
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
      ...(!isEdit && !isScheduled && participantIds.length > 0 ? { ringParticipants: true } : {}),
      ...(isEdit ? { notifyAttendees } : {}),
    };

    try {
      await onSubmit(payload, initialMeeting?.id);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060b12]/80 p-3 sm:p-5 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        className={`animate-lsm-pop flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[var(--lsm-surface)] text-slate-100 shadow-2xl transition-[max-width] duration-200 ${
          activeTab === "assistant" && isScheduled ? "max-w-5xl" : "max-w-2xl"
        }`}
      >
        {/* Header */}
        <div className="border-b border-white/[0.08] bg-[var(--lsm-surface-elevated)] px-5 py-3 shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.09] bg-[var(--lsm-bg)] text-[var(--lsm-accent)]">
                <CalendarClock className="h-4 w-4" />
              </div>
              <h2 className="truncate text-base font-semibold text-white">
                {isEdit ? "Редактировать встречу" : "Новая встреча"}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {!isEdit && onOpenAiModal && (
                <button
                  type="button"
                  data-testid="meeting-modal-switch-ai-btn"
                  disabled={busy}
                  onClick={onOpenAiModal}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[var(--lsm-surface)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] hover:text-white transition"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[var(--lsm-accent)]" />
                  <span className="hidden sm:inline">Создать с ИИ</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                aria-label="Закрыть"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/[0.07] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Tabs: Details | Scheduling Assistant (hidden for instant meetings) */}
          {isScheduled && (
            <div className="lsm-segment-track flex items-center gap-1 rounded-xl p-0.5">
              <button
                type="button"
                data-testid="meeting-modal-tab-details"
                onClick={() => setActiveTab("details")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  activeTab === "details"
                    ? "lsm-segment-active"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Video className="h-3.5 w-3.5" />
                <span>Детали встречи</span>
              </button>
              <button
                type="button"
                data-testid="meeting-modal-tab-assistant"
                onClick={() => setActiveTab("assistant")}
                className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  activeTab === "assistant"
                    ? "lsm-segment-active"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-[var(--lsm-accent)]" />
                <span>Помощник по планированию</span>
                {availabilityData?.proposedSummary && (
                  <span
                    data-testid="meeting-modal-assistant-tab-badge"
                    className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                      availabilityData.proposedSummary.conflictCount > 0
                        ? "bg-rose-500/20 text-rose-300 border border-rose-500/35"
                        : availabilityData.proposedSummary.tentativeCount > 0
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                          : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"
                    }`}
                  >
                    {availabilityData.proposedSummary.conflictCount > 0
                      ? `Конфликт: ${availabilityData.proposedSummary.conflictCount}`
                      : availabilityData.proposedSummary.tentativeCount > 0
                        ? `? ${availabilityData.proposedSummary.tentativeCount}`
                        : "Свободно"}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Form body */}
        <form onSubmit={handleFormSubmit} className="flex flex-1 min-h-0 flex-col">
          <div className="lsm-scroll flex-1 overflow-y-auto px-5 py-3.5 space-y-3">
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
                onChangeDate={(nextDate) => {
                  setDateStr(nextDate);
                  if (recurrencePreset === "none") {
                    setRecurrenceWeekdays([getIsoDowFromDateString(nextDate)]);
                  }
                }}
                onChangeTime={setTimeStr}
                onChangeDuration={setDurationMinutes}
                excludeMeetingId={initialMeeting?.id ?? null}
                exchangeConnected={exchangeConnected}
                externalData={availabilityData}
                externalLoading={availabilityLoading}
                externalError={availabilityError}
                onRequestRefresh={handleRequestAvailabilityRefresh}
                mode="embedded"
              />
            ) : (
              <>
                {/* 1. Название и компактное авто-расширяющееся описание */}
                <section className="space-y-2">
                  <input
                    type="text"
                    required
                    maxLength={120}
                    data-testid="meeting-modal-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Название встречи *"
                    aria-label="Название встречи"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#0e1621] px-3.5 py-2 text-sm font-medium text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
                  />
                  <textarea
                    rows={
                      descriptionFocused || description.trim().length > 0 || description.includes("\n")
                        ? 3
                        : 1
                    }
                    maxLength={2000}
                    data-testid="meeting-modal-description"
                    value={description}
                    onFocus={() => setDescriptionFocused(true)}
                    onBlur={() => setDescriptionFocused(false)}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Повестка, ссылки или заметка для участников..."
                    aria-label="Описание и повестка"
                    className="w-full resize-none rounded-xl border border-white/[0.08] bg-[#0e1621] px-3.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none transition-[height]"
                  />
                </section>

                {/* 2. Когда (компактная строка даты, времени, длительности и часового пояса) */}
                <section className="space-y-2.5 rounded-2xl border border-white/[0.06] bg-[#131c26]/70 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                      <Clock className="h-3.5 w-3.5 text-sky-400" />
                      <span>Когда</span>
                    </div>

                    <div className="flex items-center gap-3">
                      {isScheduled && (
                        <button
                          type="button"
                          data-testid="meeting-modal-timezone-toggle"
                          onClick={() => setTimezoneExpanded((v) => !v)}
                          title="Выбрать часовой пояс"
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0e1621]/80 px-2 py-0.5 text-[11px] text-slate-400 hover:border-white/[0.16] hover:text-slate-200 transition"
                        >
                          <Globe className="h-3 w-3 text-slate-400" />
                          <span>{timezone}</span>
                          <ChevronDown
                            className={`h-3 w-3 transition-transform ${
                              timezoneExpanded || timezone !== browserTz ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                      )}
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="meeting-modal-scheduled-toggle"
                          checked={isScheduled}
                          onChange={(e) => setIsScheduled(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-white/20 bg-[#0e1621] text-sky-500 focus:ring-sky-500"
                        />
                        <span>Запланированная</span>
                      </label>
                    </div>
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
                            if (recurrencePreset === "none") {
                              setRecurrenceWeekdays([getIsoDowFromDateString(e.target.value)]);
                            }
                          }}
                          className="h-8 rounded-lg border border-white/[0.08] bg-[#0e1621] px-2.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                        />
                        <input
                          type="time"
                          required={isScheduled}
                          data-testid="meeting-modal-time"
                          aria-label="Время начала"
                          value={timeStr}
                          onChange={(e) => setTimeStr(e.target.value)}
                          className="h-8 rounded-lg border border-white/[0.08] bg-[#0e1621] px-2.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                        />

                        <div className="flex flex-wrap items-center gap-1">
                          {DURATION_PRESETS.map((preset) => (
                            <button
                              key={preset.minutes}
                              type="button"
                              onClick={() => setDurationMinutes(preset.minutes)}
                              className={`h-8 rounded-lg px-2 text-[11px] font-medium transition ${
                                durationMinutes === preset.minutes
                                  ? "bg-[#3390ec] text-white"
                                  : "border border-white/[0.08] bg-[#0e1621] text-slate-300 hover:bg-[#202d3b]"
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1 text-xs text-slate-400">
                          <input
                            type="number"
                            min={5}
                            max={1440}
                            step={5}
                            data-testid="meeting-modal-duration"
                            aria-label="Длительность в минутах"
                            value={durationMinutes}
                            onChange={(e) => setDurationMinutes(Number(e.target.value) || 30)}
                            className="h-8 w-14 rounded-lg border border-white/[0.08] bg-[#0e1621] px-2 text-right text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                          />
                          <span className="text-[11px]">мин</span>
                        </div>
                      </div>

                      {(timezoneExpanded || timezone !== browserTz) && (
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-slate-400 shrink-0">Часовой пояс:</span>
                          <select
                            data-testid="meeting-modal-timezone"
                            value={timezone}
                            onChange={(e) => setTimezone(e.target.value)}
                            className="h-8 flex-1 rounded-lg border border-white/[0.08] bg-[#0e1621] px-2.5 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                          >
                            {timezoneOptions.map((tz) => (
                              <option key={tz} value={tz}>
                                {tz}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {showAvailabilityStrip && (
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

                {/* 3. Участники */}
                <section className="space-y-2.5 rounded-2xl border border-white/[0.06] bg-[#131c26]/70 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                      <Users className="h-3.5 w-3.5 text-sky-400" />
                      <span>Участники ({participantIds.length + extraEmails.length + 1})</span>
                      <span className="text-[10px] font-normal normal-case tracking-normal text-slate-500">
                        · Вы — организатор
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {availableTags.length > 0 && (
                        <button
                          type="button"
                          data-testid="meeting-modal-departments-toggle"
                          aria-expanded={departmentsExpanded}
                          onClick={() => setDepartmentsExpanded((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                            departmentsExpanded
                              ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                              : "border-white/[0.09] bg-[#0e1621]/70 text-slate-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <Tag className="h-3 w-3" />
                          <span>+ По отделу</span>
                        </button>
                      )}
                      {!exchangeConnected && (
                        <button
                          type="button"
                          data-testid="meeting-modal-email-toggle"
                          aria-expanded={emailInputExpanded || extraEmails.length > 0}
                          onClick={() => setEmailInputExpanded((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                            emailInputExpanded || extraEmails.length > 0
                              ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-200"
                              : "border-white/[0.09] bg-[#0e1621]/70 text-slate-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <span>+ По email</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Выбранные чипы */}
                  {(selectedParticipantUsers.length > 0 || extraEmails.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedParticipantUsers.map((u) => {
                        const isMod = moderatorUserIds.includes(u.id);
                        return (
                          <span
                            key={u.id}
                            className={`inline-flex items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-xs ${
                              isMod
                                ? "border-violet-500/45 bg-violet-500/15 text-violet-100"
                                : "border-sky-500/30 bg-sky-500/15 text-sky-100"
                            }`}
                          >
                            {isMod && (
                              <span title="Модератор встречи" className="inline-flex items-center">
                                <Shield className="h-3 w-3 text-violet-400" />
                              </span>
                            )}
                            <span>{u.displayName}</span>
                            <button
                              type="button"
                              onClick={() => toggleParticipant(u.id)}
                              className="rounded-full p-0.5 text-sky-300 hover:bg-sky-500/30 hover:text-white"
                              aria-label={`Удалить ${u.displayName}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        );
                      })}
                      {extraEmails.map((email) => {
                        const resolvedName = externalContactNames[email.toLowerCase()];
                        return (
                          <span
                            key={email}
                            data-testid={`meeting-modal-external-chip-${email}`}
                            className="inline-flex items-center gap-1 rounded-full border border-cyan-500/35 bg-cyan-500/15 pl-2 pr-1 py-0.5 text-xs text-cyan-100"
                          >
                            <span className="truncate max-w-[200px]">
                              {resolvedName ? `${resolvedName} (${email})` : email}
                            </span>
                            <span className="rounded bg-cyan-500/25 px-1 py-0 text-[9px] font-semibold text-cyan-200">
                              Outlook
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setExtraEmails((prev) =>
                                  prev.filter((e) => e.toLowerCase() !== email.toLowerCase()),
                                )
                              }
                              className="rounded-full p-0.5 text-cyan-300 hover:bg-cyan-500/30 hover:text-white"
                              aria-label={`Удалить ${email}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Свёртываемые теги отделов */}
                  {departmentsExpanded && availableTags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {availableTags.slice(0, 12).map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => addParticipantsByTag(tag)}
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-125 ${getTagBadgeClass(tag)}`}
                        >
                          +{tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Адресная книга Exchange / ввод email в 1 строку */}
                  {(exchangeConnected || emailInputExpanded || extraEmails.length > 0) && (
                    <ExchangeContactInput
                      token={token}
                      exchangeConnected={exchangeConnected}
                      users={users}
                      currentUserId={currentUserId}
                      selectedParticipantIds={participantIds}
                      selectedEmails={extraEmails}
                      onAddEmail={(email: string, contact?: ExchangeContactDTO) => {
                        const lower = email.trim().toLowerCase();
                        if (contact?.displayName && contact.displayName !== lower) {
                          setExternalContactNames((prev) => ({
                            ...prev,
                            [lower]: contact.displayName,
                          }));
                        }
                        setExtraEmails((prev) =>
                          prev.some((e) => e.toLowerCase() === lower) ? prev : [...prev, lower],
                        );
                      }}
                      onSelectRegisteredUser={(uid) => {
                        setParticipantIds((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
                      }}
                      placeholder={
                        exchangeConnected
                          ? "Пригласить из Exchange / Outlook или по email..."
                          : "Добавить внешнего участника по email..."
                      }
                      buttonLabel="Добавить"
                      dropdownDirection="down"
                      inputTestId="meeting-modal-exchange-contact-input"
                      addButtonTestId="meeting-modal-exchange-contact-add-btn"
                    />
                  )}

                  {/* Поиск и компактный список коллег */}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      data-testid="meeting-modal-participants-search"
                      value={participantSearch}
                      onChange={(e) => setParticipantSearch(e.target.value)}
                      placeholder="Поиск сотрудников по имени, email или тегу..."
                      className="h-8 w-full rounded-xl border border-white/[0.08] bg-[#0e1621] pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
                    />
                  </div>

                  <div className="lsm-scroll max-h-32 space-y-1 overflow-y-auto pr-1">
                    {colleagues.length === 0 ? (
                      <div className="py-3 text-center text-xs text-slate-500">
                        Другие сотрудники не найдены
                      </div>
                    ) : (
                      colleagues.map((u) => {
                        const checked = participantSet.has(u.id);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            data-testid={`meeting-modal-participant-${u.id}`}
                            onClick={() => toggleParticipant(u.id)}
                            className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition ${
                              checked
                                ? "border-sky-500/40 bg-sky-500/12 text-white"
                                : "border-white/[0.05] bg-[#0e1621]/60 text-slate-200 hover:bg-[#202d3b]"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <div
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                              >
                                {getInitials(u.displayName)}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium">{u.displayName}</div>
                                {u.email && (
                                  <div className="truncate text-[10px] text-slate-400">{u.email}</div>
                                )}
                              </div>
                            </div>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? "border-sky-400 bg-sky-500 text-white"
                                  : "border-white/20 bg-transparent"
                              }`}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* Компактная строка синхронизации Exchange */}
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
                      className="h-4 w-4 rounded border-white/20 bg-[#17212b] text-cyan-500"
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
                      className="h-8 rounded-lg border border-white/[0.08] bg-[#17212b] px-2.5 text-xs text-slate-100 focus:border-cyan-500/60 focus:outline-none"
                    >
                      <option value="auto">Умно (без спама)</option>
                      <option value="none">Тихо (без писем)</option>
                      <option value="changed_only">Только новым/удалённым</option>
                      <option value="all">Отправить всем</option>
                    </select>
                  </div>
                )}

                {/* 4. Master Progressive Disclosure Accordion «Дополнительные настройки» */}
                <section className="rounded-2xl border border-white/[0.08] bg-[#131c26]/70 overflow-hidden">
                  <button
                    type="button"
                    data-testid="meeting-modal-advanced-toggle"
                    aria-expanded={advancedExpanded}
                    onClick={() => setAdvancedExpanded((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.03] transition cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        <span>Дополнительные настройки</span>
                      </div>
                      {advancedSummaryChips.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {advancedSummaryChips.map((chip) => (
                            <span
                              key={chip}
                              className="rounded-full border border-sky-500/30 bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium text-sky-200"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="truncate text-[11px] text-slate-400">
                          Повторение, гости и лобби, запись, сессионные залы
                        </div>
                      )}
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                        advancedExpanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {advancedExpanded && (
                    <div className="border-t border-white/[0.07] p-3 space-y-2.5">
                      {/* Sub-accordion 1: Повторение (visible when isScheduled) */}
                      {isScheduled && (
                        <div className="rounded-xl border border-white/[0.06] bg-[#0e1621]/75 overflow-hidden">
                          <button
                            type="button"
                            data-testid="meeting-modal-section-recurrence-toggle"
                            aria-expanded={recurrenceSectionExpanded}
                            onClick={() => setRecurrenceSectionExpanded((prev) => !prev)}
                            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                              <Repeat className="h-3.5 w-3.5 text-sky-400" />
                              <span>Повторение</span>
                              {builtRecurrence && (
                                <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                  {formatRecurrenceSummary(builtRecurrence, scheduledIsoPreview)}
                                </span>
                              )}
                            </div>
                            <ChevronDown
                              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                                recurrenceSectionExpanded ? "rotate-180" : ""
                              }`}
                            />
                          </button>

                          {recurrenceSectionExpanded && (
                            <div className="border-t border-white/[0.06] p-3 space-y-2.5">
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                <select
                                  data-testid="meeting-modal-recurrence-freq"
                                  value={recurrencePreset}
                                  onChange={(e) =>
                                    handlePresetChange(e.target.value as UiRecurrencePreset)
                                  }
                                  className="w-full rounded-xl border border-white/[0.08] bg-[#131c26] px-3 py-2 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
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
                                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#131c26] px-3 py-1.5 text-xs text-slate-300">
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
                                        className="w-14 rounded-md border border-white/10 bg-[#17212b] px-2 py-0.5 text-center text-xs text-white focus:border-sky-500/60 focus:outline-none"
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

                              {(recurrencePreset === "weekly" || recurrencePreset === "biweekly") && (
                                <div className="space-y-1">
                                  <span className="text-[11px] text-slate-400">Дни недели</span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {[1, 2, 3, 4, 5, 6, 7].map((dow) => {
                                      const active = recurrenceWeekdays.includes(dow);
                                      return (
                                        <button
                                          key={dow}
                                          type="button"
                                          data-testid={`meeting-modal-weekday-${dow}`}
                                          onClick={() => toggleWeekday(dow)}
                                          className={`h-8 w-9 rounded-lg text-xs font-medium transition ${
                                            active
                                              ? "bg-[#3390ec] text-white shadow-sm shadow-sky-500/20"
                                              : "border border-white/[0.08] bg-[#131c26] text-slate-400 hover:bg-[#202d3b] hover:text-slate-200"
                                          }`}
                                        >
                                          {ISO_WEEKDAY_SHORT_RU[dow]}
                                        </button>
                                      );
                                    })}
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
                                    className="w-full rounded-xl border border-white/[0.08] bg-[#131c26] px-3 py-2 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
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
                                      className="w-full rounded-xl border border-white/[0.08] bg-[#131c26] px-3 py-2 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                                    />
                                  )}

                                  {recurrenceEndType === "count" && (
                                    <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#131c26] px-3 py-1.5 text-xs text-slate-300">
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
                                        className="w-16 rounded-md border border-white/10 bg-[#17212b] px-2 py-0.5 text-center text-xs text-white focus:border-sky-500/60 focus:outline-none"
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

                      {/* Sub-accordion 2: Безопасность и доступ */}
                      <div className="rounded-xl border border-white/[0.06] bg-[#0e1621]/75 overflow-hidden">
                        <button
                          type="button"
                          data-testid="meeting-modal-section-security-toggle"
                          aria-expanded={securitySectionExpanded}
                          onClick={() => setSecuritySectionExpanded((prev) => !prev)}
                          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                            <Globe className="h-3.5 w-3.5 text-amber-400" />
                            <span>Безопасность и доступ</span>
                            <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-normal text-slate-300">
                              {!allowExternalGuests
                                ? "Только сотрудники"
                                : lobbyEnabled
                                  ? "Гости через лобби"
                                  : "Гости по ссылке"}
                            </span>
                          </div>
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                              securitySectionExpanded ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        {securitySectionExpanded && (
                          <div className="border-t border-white/[0.06] p-3 space-y-2.5">
                            <label className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 cursor-pointer">
                              <div className="space-y-0.5">
                                <div className="text-xs font-medium text-slate-100">
                                  Разрешить подключение внешних участников по ссылке
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {allowExternalGuests
                                    ? "Клиенты и подрядчики смогут войти в браузере по ссылке без корпоративного аккаунта"
                                    : "Доступ только для авторизованных сотрудников компании"}
                                </div>
                              </div>
                              <input
                                type="checkbox"
                                data-testid="meeting-modal-allow-external"
                                checked={allowExternalGuests}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  setAllowExternalGuests(next);
                                  if (!next) setLobbyEnabled(false);
                                }}
                                className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#17212b] text-sky-500 focus:ring-sky-500"
                              />
                            </label>

                            {allowExternalGuests ? (
                              <label className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 cursor-pointer">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                    <Shield className="h-3.5 w-3.5 text-amber-400" />
                                    Комната ожидания (лобби)
                                  </div>
                                  <div className="text-[11px] text-slate-400">
                                    Внешние гости ждут ручного подтверждения от организатора перед входом в комнату
                                  </div>
                                </div>
                                <input
                                  type="checkbox"
                                  data-testid="meeting-modal-lobby"
                                  checked={lobbyEnabled}
                                  onChange={(e) => setLobbyEnabled(e.target.checked)}
                                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#17212b] text-sky-500 focus:ring-sky-500"
                                />
                              </label>
                            ) : (
                              <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                <span>
                                  Внешние гости при переходе по ссылке получат отказ — потребуется вход в
                                  корпоративный аккаунт.
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Sub-accordion 3: Запись и доступ к материалам */}
                      <div className="rounded-xl border border-white/[0.06] bg-[#0e1621]/75 overflow-hidden">
                        <button
                          type="button"
                          data-testid="meeting-modal-section-recording-toggle"
                          aria-expanded={recordingSectionExpanded}
                          onClick={() => setRecordingSectionExpanded((prev) => !prev)}
                          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                            <Film className="h-3.5 w-3.5 text-emerald-400" />
                            <span>Запись и доступ к материалам</span>
                            <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-normal text-slate-300">
                              {recordingMode === "audio_only" ? "Только звук" : "Видео + звук"}
                            </span>
                          </div>
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                              recordingSectionExpanded ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        {recordingSectionExpanded && (
                          <div className="border-t border-white/[0.06] p-3 space-y-3">
                            <div className="rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                  <Film className="h-3.5 w-3.5 text-rose-400" />
                                  Формат серверной записи по умолчанию
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  Можно изменить при старте
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  data-testid="meeting-modal-recording-mode-audio-video"
                                  onClick={() => setRecordingMode("audio_video")}
                                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition cursor-pointer ${
                                    recordingMode === "audio_video"
                                      ? "border-sky-500/60 bg-sky-500/15 text-sky-100"
                                      : "border-white/[0.08] bg-[#17212b] text-slate-300 hover:bg-[#1d2a38]"
                                  }`}
                                >
                                  <Video className="h-4 w-4 shrink-0 text-sky-400" />
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium">Видео + звук</div>
                                    <div className="text-[10px] text-slate-400">MP4 • камеры, экран, аудио</div>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  data-testid="meeting-modal-recording-mode-audio-only"
                                  onClick={() => setRecordingMode("audio_only")}
                                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition cursor-pointer ${
                                    recordingMode === "audio_only"
                                      ? "border-sky-500/60 bg-sky-500/15 text-sky-100"
                                      : "border-white/[0.08] bg-[#17212b] text-slate-300 hover:bg-[#1d2a38]"
                                  }`}
                                >
                                  <Mic className="h-4 w-4 shrink-0 text-emerald-400" />
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium">Только звук</div>
                                    <div className="text-[10px] text-slate-400">MP3 • лёгкая аудиозапись</div>
                                  </div>
                                </button>
                              </div>

                              {recordingMode === "audio_video" && (
                                <div className="pt-1.5 border-t border-white/[0.06] space-y-1.5">
                                  <div className="text-[11px] text-slate-400">
                                    Раскладка видеозаписи
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      data-testid="meeting-modal-recording-layout-smart"
                                      onClick={() => setRecordingLayout("smart")}
                                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${
                                        recordingLayout === "smart"
                                          ? "border-sky-500/60 bg-sky-500/15 text-sky-100"
                                          : "border-white/[0.08] bg-[#17212b] text-slate-300 hover:bg-[#1d2a38]"
                                      }`}
                                    >
                                      <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                                      <div className="min-w-0">
                                        <div className="text-[11px] font-medium">Сетка + экран</div>
                                        <div className="text-[10px] text-slate-400">Плитки, при шаре — фокус</div>
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="meeting-modal-recording-layout-speaker"
                                      onClick={() => setRecordingLayout("speaker")}
                                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition cursor-pointer ${
                                        recordingLayout === "speaker"
                                          ? "border-sky-500/60 bg-sky-500/15 text-sky-100"
                                          : "border-white/[0.08] bg-[#17212b] text-slate-300 hover:bg-[#1d2a38]"
                                      }`}
                                    >
                                      <Users className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                      <div className="min-w-0">
                                        <div className="text-[11px] font-medium">Активный докладчик</div>
                                        <div className="text-[10px] text-slate-400">Крупно говорящий + экран</div>
                                      </div>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div className="rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 space-y-2">
                                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                  <Film className="h-3.5 w-3.5 text-sky-400" />
                                  Доступ к записи встречи
                                </label>
                                <select
                                  data-testid="meeting-modal-recording-access"
                                  value={recordingAccess}
                                  onChange={(e) =>
                                    setRecordingAccess(e.target.value as MeetingAccessPolicy)
                                  }
                                  className="w-full rounded-lg border border-white/[0.08] bg-[#17212b] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                                >
                                  {ACCESS_POLICY_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                                <p className="text-[11px] leading-snug text-slate-400">
                                  {ACCESS_POLICY_OPTIONS.find((o) => o.value === recordingAccess)?.hint}
                                </p>
                                {recordingAccess === "selected_users" && (
                                  <SelectedUsersPicker
                                    testIdPrefix="recording-access"
                                    users={users}
                                    currentUserId={currentUserId}
                                    selectedIds={recordingAccessUserIds}
                                    onChange={setRecordingAccessUserIds}
                                  />
                                )}
                              </div>

                              <div className="rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 space-y-2">
                                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                  <FileText className="h-3.5 w-3.5 text-violet-400" />
                                  Доступ к транскрибации и ИИ-итогам
                                </label>
                                <select
                                  data-testid="meeting-modal-transcript-access"
                                  value={transcriptAccess}
                                  onChange={(e) =>
                                    setTranscriptAccess(e.target.value as MeetingAccessPolicy)
                                  }
                                  className="w-full rounded-lg border border-white/[0.08] bg-[#17212b] px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500/60 focus:outline-none"
                                >
                                  {ACCESS_POLICY_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                                <p className="text-[11px] leading-snug text-slate-400">
                                  {ACCESS_POLICY_OPTIONS.find((o) => o.value === transcriptAccess)?.hint}
                                </p>
                                {transcriptAccess === "selected_users" && (
                                  <SelectedUsersPicker
                                    testIdPrefix="transcript-access"
                                    users={users}
                                    currentUserId={currentUserId}
                                    selectedIds={transcriptAccessUserIds}
                                    onChange={setTranscriptAccessUserIds}
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Sub-accordion 4: Особые настройки (collapsed by default inside!) */}
                      <div className="rounded-xl border border-white/[0.06] bg-[#0e1621]/75 overflow-hidden">
                        <button
                          type="button"
                          data-testid="meeting-modal-special-settings-toggle"
                          aria-expanded={specialSettingsExpanded}
                          onClick={() => setSpecialSettingsExpanded((prev) => !prev)}
                          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                            <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                            <span>Особые настройки</span>
                            {breakoutRoomsEnabled && (
                              <span className="rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                                Сессионные залы
                              </span>
                            )}
                          </div>
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                              specialSettingsExpanded ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        {specialSettingsExpanded && (
                          <div className="border-t border-white/[0.06] p-3 space-y-2.5">
                            <label className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 cursor-pointer">
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                  <Layers className="h-3.5 w-3.5 text-sky-400" />
                                  Сессионные залы (разбиение по комнатам)
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  Позволяет ведущим и модераторам делить участников на отдельные комнаты во время встречи
                                </div>
                              </div>
                              <input
                                type="checkbox"
                                data-testid="meeting-modal-breakout-enabled"
                                checked={breakoutRoomsEnabled}
                                onChange={(e) => setBreakoutRoomsEnabled(e.target.checked)}
                                className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#17212b] text-sky-500 focus:ring-sky-500"
                              />
                            </label>

                            <div className="rounded-xl border border-white/[0.06] bg-[#131c26]/80 p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-100">
                                  <Shield className="h-3.5 w-3.5 text-violet-400" />
                                  Модераторы встречи
                                </span>
                                <span className="text-[11px] text-slate-400">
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
                              <p className="text-[11px] text-slate-400">
                                Модераторы могут управлять микрофонами, лобби, записью и сессионными залами.
                              </p>
                              <SelectedUsersPicker
                                testIdPrefix="special-moderators"
                                users={users}
                                currentUserId={currentUserId}
                                selectedIds={moderatorUserIds}
                                onChange={(nextModIds) => {
                                  setModeratorUserIds(nextModIds);
                                  setParticipantIds((prev) =>
                                    Array.from(new Set([...prev, ...nextModIds])),
                                  );
                                }}
                                summaryLabel="Назначено модераторов"
                                summaryHint="организатор всегда обладает правами модератора"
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

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.08] bg-[var(--lsm-surface-elevated)] px-5 py-3 shrink-0">
            <div>
              {activeTab === "assistant" && isScheduled && (
                <button
                  type="button"
                  data-testid="meeting-modal-back-to-details-btn"
                  onClick={() => setActiveTab("details")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[var(--lsm-surface)] px-3 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
                >
                  <Check className="h-3.5 w-3.5 text-[var(--lsm-accent)]" />
                  Применить время и вернуться к деталям
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="h-8 rounded-lg border border-white/[0.1] bg-[var(--lsm-surface)] px-3.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="meeting-modal-submit"
                disabled={busy || !title.trim()}
                className="inline-flex h-8 items-center gap-2 rounded-lg bg-[var(--lsm-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isEdit ? "Сохранить изменения" : "Создать встречу"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
