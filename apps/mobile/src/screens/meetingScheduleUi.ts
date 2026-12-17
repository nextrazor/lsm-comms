import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarEventDTO,
  COMMON_TIMEZONES,
  clampMeetingDuration,
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
  formatZonedDateStr,
  getLocalTimezone,
  getMeetingJoinAvailability,
  ISO_WEEKDAY_SHORT_RU,
  type MeetingAccessPolicy,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  parseDateInTimezone,
  type RecordingLayout,
  type RecordingMode,
  type RecurrenceEndType,
  type RecurrenceFrequency,
} from "@lsm/shared/client";

export type RecurrencePresetKey = RecurrenceFrequency | "biweekly";

export interface RecurrenceDraftState {
  preset: RecurrencePresetKey;
  interval: number;
  byWeekday: number[];
  endType: RecurrenceEndType;
  until: string;
  count: number;
}

export interface PreJoinMediaPrefs {
  initialAudio: boolean;
  initialVideo: boolean;
  cameraFacing?: "user" | "environment";
}

export const RECURRENCE_PRESET_OPTIONS: ReadonlyArray<{
  value: RecurrencePresetKey;
  label: string;
}> = [
  { value: "none", label: "Без повтора" },
  { value: "daily", label: "Ежедневно" },
  { value: "weekdays", label: "По будням" },
  { value: "weekly", label: "Еженедельно" },
  { value: "biweekly", label: "Раз в 2 нед." },
  { value: "monthly", label: "Ежемесячно" },
];

export const ACCESS_POLICY_OPTIONS: ReadonlyArray<{
  value: MeetingAccessPolicy;
  label: string;
}> = [
  { value: "organizer_only", label: ACCESS_POLICY_LABELS_RU.organizer_only },
  { value: "participants", label: ACCESS_POLICY_LABELS_RU.participants },
  { value: "all_employees", label: ACCESS_POLICY_LABELS_RU.all_employees },
  { value: "selected_users", label: ACCESS_POLICY_LABELS_RU.selected_users },
];

export const EXCHANGE_NOTIFY_OPTIONS: ReadonlyArray<{
  value: ExchangeNotifyMode;
  label: string;
}> = [
  { value: "auto", label: "Авто (только при изменениях)" },
  { value: "changed_only", label: "Только добавленным/удалённым" },
  { value: "all", label: "Уведомить всех участников" },
  { value: "none", label: "Не отправлять письма" },
];

export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 7] as const;

export function getWeekdayShortLabel(isoDow: number): string {
  return ISO_WEEKDAY_SHORT_RU[isoDow] ?? String(isoDow);
}

const pendingPreJoinPrefs = new Map<string, PreJoinMediaPrefs>();

export function setPendingPreJoinMediaPrefs(meetingId: string, prefs: PreJoinMediaPrefs): void {
  pendingPreJoinPrefs.set(meetingId, prefs);
}

export function consumePendingPreJoinMediaPrefs(meetingId: string): PreJoinMediaPrefs | null {
  const existing = pendingPreJoinPrefs.get(meetingId) ?? null;
  if (existing) pendingPreJoinPrefs.delete(meetingId);
  return existing;
}

export function resolveMeetingCardSchedule(item: MeetingSummary) {
  const availability = getMeetingJoinAvailability(item);
  const isEnded = availability.status === "ended";
  const isTooEarly = availability.status === "too_early";
  return {
    availability,
    isEnded,
    isTooEarly,
    statusText: isEnded ? "Завершена" : isTooEarly ? "Запланирована" : "Активна",
  };
}

export function getUpcomingEventView(ev: CalendarEventDTO, idx: number) {
  const status: string = ev.meeting?.status ?? ev.status ?? "active";
  const meetingId = ev.meetingId ?? ev.meeting?.id ?? null;
  const statusLabel =
    status === "ended" ? " · Завершена" : status === "cancelled" ? " · Отменена" : "";
  const raw = ev.effectiveDurationMinutes ?? ev.durationMinutes ?? ev.meeting?.durationMinutes;
  const diff = Date.parse(ev.endAt) - Date.parse(ev.startAt);
  const durationMin =
    typeof raw === "number" && Number.isFinite(raw) && raw > 0
      ? Math.round(raw)
      : Number.isFinite(diff) && diff > 0
        ? Math.max(1, Math.round(diff / 60_000))
        : 30;
  return {
    key: ev.occurrenceId || ev.eventId || `${meetingId ?? "cal"}-${idx}`,
    title: ev.effectiveTitle || ev.title || ev.meeting?.title || "Встреча",
    meetingId,
    durationMin,
    statusLabel,
    canJoin: Boolean(meetingId && status !== "ended" && status !== "cancelled"),
  };
}

export function parseMeetingSlugOrCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = segments.at(-1) ?? "";
      return decodeURIComponent(last).trim();
    }
  } catch {
    // Fall back to path parsing for partial links or raw slugs
  }
  const noQuery = (trimmed.split("?")[0] ?? "").split("#")[0] ?? "";
  const parts = noQuery.split("/").filter(Boolean);
  return (parts.at(-1) ?? trimmed).trim();
}

export function buildMeetingShareUrl(serverUrl: string, inviteSlug: string): string {
  const base = serverUrl.replace(/\/+$/, "");
  return `${base}/m/${encodeURIComponent(inviteSlug)}`;
}

export function formatRecordingDuration(durationSec: number | null | undefined): string {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 0) {
    return "0:00";
  }
  const total = Math.round(durationSec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function getMeetingParticipantCountLabel(meeting: MeetingSummary): string {
  const count =
    meeting.participants.length +
    meeting.externalAttendeeEmails.length +
    (meeting.optionalExternalAttendeeEmails?.length ?? 0);
  if (count === 0) return "Без приглашённых";
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} участник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} участника`;
  return `${count} участников`;
}

export function resolveTimezoneOptions(extraTz?: string | null): string[] {
  const list: string[] = [];
  const trimmed = extraTz?.trim();
  if (trimmed && !(COMMON_TIMEZONES as readonly string[]).includes(trimmed)) {
    list.push(trimmed);
  }
  for (const tz of COMMON_TIMEZONES) {
    list.push(tz);
  }
  return list;
}

function createDefaultRecurrenceState(): RecurrenceDraftState {
  return {
    preset: "none",
    interval: 1,
    byWeekday: [1],
    endType: "never",
    until: "",
    count: 10,
  };
}

export function parseRecurrenceState(
  rule: MeetingRecurrenceRule | null | undefined,
  timeZone?: string,
): RecurrenceDraftState {
  if (!rule || rule.frequency === "none") {
    return createDefaultRecurrenceState();
  }
  const interval = Math.max(1, Math.min(52, rule.interval || 1));
  const preset: RecurrencePresetKey =
    rule.frequency === "weekly" && interval === 2 ? "biweekly" : rule.frequency;
  const untilDate = rule.until
    ? timeZone
      ? formatZonedDateStr(new Date(rule.until), timeZone)
      : rule.until.slice(0, 10)
    : "";
  return {
    preset,
    interval,
    byWeekday: rule.byWeekday && rule.byWeekday.length > 0 ? [...rule.byWeekday] : [1],
    endType: rule.endType ?? "never",
    until: untilDate,
    count: Math.max(1, Math.min(365, rule.count ?? 10)),
  };
}

export function buildRecurrenceRule(
  state: RecurrenceDraftState,
  timeZone?: string,
): MeetingRecurrenceRule | null {
  if (state.preset === "none") return null;
  const frequency: RecurrenceFrequency = state.preset === "biweekly" ? "weekly" : state.preset;
  const interval =
    state.preset === "biweekly"
      ? 2
      : state.preset === "weekdays"
        ? 1
        : Math.max(1, Math.min(52, state.interval || 1));
  const rule: MeetingRecurrenceRule = {
    frequency,
    interval,
    endType: state.endType,
  };
  if (frequency === "weekly" && state.byWeekday.length > 0) {
    rule.byWeekday = [...state.byWeekday].sort((a, b) => a - b);
  }
  if (state.endType === "until" && /^\d{4}-\d{2}-\d{2}$/.test(state.until.trim())) {
    const trimmed = state.until.trim();
    const zonedUntil = timeZone ? parseDateInTimezone(trimmed, "23:59:59", timeZone) : null;
    rule.until = zonedUntil ? zonedUntil.toISOString() : `${trimmed}T23:59:59.000Z`;
  } else if (state.endType === "count") {
    rule.count = Math.max(1, Math.min(365, Math.round(state.count) || 1));
  }
  return rule;
}

export function toLocalDateNoon(dateStr: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0) : new Date();
}

export function toLocalTimeSafe(timeStr: string): Date {
  const m = /^(\d{2}):(\d{2})/.exec(timeStr);
  return new Date(2026, 0, 15, m ? Number(m[1]) : 9, m ? Number(m[2]) : 0, 0, 0);
}

/** Clamps draft duration string to `[5, 1440]` for mobile form submit (mirrors Web useDurationDraft). */
export function resolveMobileDurationForSubmit(draftStr: string, fallbackMinutes: number): number {
  const trimmed = draftStr.trim();
  const safeFallback = clampMeetingDuration(fallbackMinutes);
  if (!trimmed) return safeFallback;
  const num = Number(trimmed);
  return Number.isFinite(num) ? clampMeetingDuration(num, safeFallback) : safeFallback;
}

/** Serializes mobile meeting form state using resolved duration for clean dirty comparison. */
export function serializeMeetingFormValues(
  values: MeetingFormValues,
  effectiveDurationMinutes: number,
): string {
  return JSON.stringify({ ...values, durationStr: String(effectiveDurationMinutes) });
}

/** Formats concise tab badge text for live availability summary in mobile MeetingFormModal. */
export function formatAvailabilityTabBadge(
  summary: {
    freeCount: number;
    totalCount: number;
    conflictCount: number;
    tentativeCount: number;
  } | null,
): string | undefined {
  if (!summary) return undefined;
  if (summary.conflictCount > 0) return `занято: ${summary.conflictCount}`;
  if (summary.tentativeCount > 0) return `под ?: ${summary.tentativeCount}`;
  return "свободно";
}

/** Formats status label for mobile MeetingFormModal availability fallback banner. */
export function formatAvailabilitySummaryLabel(summary: {
  allFree: boolean;
  freeCount: number;
  totalCount: number;
  conflictCount: number;
  tentativeCount: number;
}): string {
  if (summary.conflictCount > 0) return `Занято участников: ${summary.conflictCount}`;
  if (summary.tentativeCount > 0) return `Под вопросом: ${summary.tentativeCount}`;
  return summary.freeCount >= summary.totalCount
    ? `Все свободны (${summary.freeCount}/${summary.totalCount})`
    : `Конфликтов нет (${summary.freeCount}/${summary.totalCount})`;
}

export interface MeetingFormDraftInput {
  title?: string;
  description?: string;
  scheduleMode?: "scheduled" | "now";
  dateStr?: string;
  timeStr?: string;
  durationMinutes?: number;
  timezone?: string;
  participantIds?: string[];
  moderatorUserIds?: string[];
  externalAttendeeEmails?: string[];
  recurrence?: ReturnType<typeof buildRecurrenceRule>;
  allowExternalGuests?: boolean;
  syncToExchange?: boolean;
}

export interface MeetingFormValues {
  title: string;
  description: string;
  scheduleMode: "scheduled" | "now";
  timezone: string;
  dateValue: Date;
  durationStr: string;
  recurrenceState: RecurrenceDraftState;
  participantIds: string[];
  optionalParticipantIds: string[];
  moderatorIds: string[];
  externalEmails: string[];
  optionalExternalEmails: string[];
  allowExternalGuests: boolean;
  lobbyEnabled: boolean;
  breakoutEnabled: boolean;
  autoStartRecording: boolean;
  autoGenerateSummary: boolean;
  sendSummaryByEmail: boolean;
  recordingMode: RecordingMode;
  recordingLayout: RecordingLayout;
  recordingAccess: MeetingAccessPolicy;
  recordingAccessUserIds: string[];
  transcriptAccess: MeetingAccessPolicy;
  transcriptAccessUserIds: string[];
  syncToExchange: boolean;
  notifyAttendees: ExchangeNotifyMode;
}

/** Returns formatted recurrence summary string for scheduled recurring meetings, or `""`. */
export function buildMeetingRecurrenceSummary(values: MeetingFormValues): string {
  if (values.scheduleMode !== "scheduled" || values.recurrenceState.preset === "none") return "";
  const rule = buildRecurrenceRule(values.recurrenceState, values.timezone);
  return formatRecurrenceSummary(rule, values.dateValue.toISOString(), values.timezone);
}

/** Summarizes non-default advanced settings for the collapsed settings card. */
export function buildMeetingAdvChips(values: MeetingFormValues): string[] {
  const chips: string[] = [];
  const recLabel = buildMeetingRecurrenceSummary(values);
  if (recLabel) chips.push(`Повтор: ${recLabel}`);
  if (!values.allowExternalGuests) chips.push("Только сотрудники");
  else if (values.lobbyEnabled) chips.push("Зал ожидания");
  if (values.recordingMode === "audio_only") chips.push("Запись: аудио");
  else if (values.recordingLayout === "speaker") chips.push("Запись: докладчик");
  if (values.autoStartRecording) chips.push("Автозапись");
  if (values.autoGenerateSummary) chips.push("Автосаммари");
  if (values.sendSummaryByEmail) chips.push("Саммари на почту");
  if (values.recordingAccess !== "participants" || values.transcriptAccess !== "participants") {
    chips.push("Права доступа");
  }
  if (values.breakoutEnabled) chips.push("Сессионные залы");
  if (values.moderatorIds.length > 0) chips.push(`Модераторы: ${values.moderatorIds.length}`);
  return chips;
}

export function buildInitialMeetingFormValues(args: {
  meeting?: MeetingSummary | null;
  initialDraft?: MeetingFormDraftInput | null;
  currentUserId?: string;
  exchangeConnected: boolean;
}): MeetingFormValues {
  const localTz = getLocalTimezone();
  const { meeting, initialDraft, currentUserId, exchangeConnected } = args;
  if (meeting) {
    return {
      title: meeting.title,
      description: meeting.description ?? "",
      scheduleMode: meeting.scheduledAt ? "scheduled" : "now",
      timezone: meeting.timezone || localTz,
      dateValue: meeting.scheduledAt
        ? new Date(meeting.scheduledAt)
        : new Date(Date.now() + 30 * 60_000),
      durationStr: String(meeting.durationMinutes || 60),
      recurrenceState: parseRecurrenceState(meeting.recurrence, meeting.timezone || localTz),
      participantIds: meeting.participants
        .filter((p) => p.role !== "organizer" && p.userId !== currentUserId)
        .map((p) => p.userId),
      optionalParticipantIds: meeting.participants
        .filter((p) => p.role !== "organizer" && p.isOptional && p.userId !== currentUserId)
        .map((p) => p.userId),
      moderatorIds: meeting.participants
        .filter((p) => p.role === "moderator" && p.userId !== currentUserId)
        .map((p) => p.userId),
      externalEmails: Array.from(
        new Set([
          ...meeting.externalAttendeeEmails,
          ...(meeting.optionalExternalAttendeeEmails ?? []),
        ]),
      ),
      optionalExternalEmails: [...(meeting.optionalExternalAttendeeEmails ?? [])],
      allowExternalGuests: meeting.allowExternalGuests,
      lobbyEnabled: meeting.lobbyEnabled,
      breakoutEnabled: Boolean(meeting.breakoutRoomsEnabled),
      autoStartRecording: Boolean(meeting.autoStartRecording),
      autoGenerateSummary: Boolean(meeting.autoGenerateSummary),
      sendSummaryByEmail: Boolean(meeting.sendSummaryByEmail),
      recordingMode: meeting.recordingMode ?? "audio_video",
      recordingLayout: meeting.recordingLayout ?? "smart",
      recordingAccess: meeting.recordingAccess ?? "participants",
      recordingAccessUserIds: [...meeting.recordingAccessUserIds],
      transcriptAccess: meeting.transcriptAccess ?? "participants",
      transcriptAccessUserIds: [...meeting.transcriptAccessUserIds],
      syncToExchange: Boolean(meeting.exchangeSynced),
      notifyAttendees: "auto",
    };
  }
  const tz = initialDraft?.timezone || localTz;
  const parsed =
    initialDraft?.dateStr && initialDraft?.timeStr
      ? parseDateInTimezone(initialDraft.dateStr, initialDraft.timeStr, tz)
      : null;
  return {
    title: initialDraft?.title ?? "",
    description: initialDraft?.description ?? "",
    scheduleMode: initialDraft?.scheduleMode ?? "scheduled",
    timezone: tz,
    dateValue: parsed ?? new Date(Date.now() + 30 * 60_000),
    durationStr: String(initialDraft?.durationMinutes ?? 60),
    recurrenceState: parseRecurrenceState(initialDraft?.recurrence ?? null, tz),
    participantIds: (initialDraft?.participantIds ?? []).filter((id) => id !== currentUserId),
    optionalParticipantIds: [],
    moderatorIds: (initialDraft?.moderatorUserIds ?? []).filter((id) => id !== currentUserId),
    externalEmails: initialDraft?.externalAttendeeEmails ?? [],
    optionalExternalEmails: [],
    allowExternalGuests: initialDraft?.allowExternalGuests ?? true,
    lobbyEnabled: false,
    breakoutEnabled: false,
    autoStartRecording: false,
    autoGenerateSummary: false,
    sendSummaryByEmail: false,
    recordingMode: "audio_video",
    recordingLayout: "smart",
    recordingAccess: "participants",
    recordingAccessUserIds: [],
    transcriptAccess: "participants",
    transcriptAccessUserIds: [],
    syncToExchange: initialDraft?.syncToExchange ?? exchangeConnected,
    notifyAttendees: "auto",
  };
}

/** Builds normalized create/update meeting request payload from mobile form values. */
export function buildMeetingSubmitPayload(
  values: MeetingFormValues,
  title: string,
  durationMinutes: number,
  isEdit: boolean,
) {
  const partSet = new Set(values.participantIds);
  const optEmailSet = new Set(values.optionalExternalEmails.map((e) => e.toLowerCase()));
  const isScheduled = values.scheduleMode === "scheduled";
  const base = {
    title,
    description: values.description.trim() || null,
    scheduledAt: isScheduled ? values.dateValue.toISOString() : null,
    durationMinutes,
    timezone: values.timezone,
    recurrence: isScheduled ? buildRecurrenceRule(values.recurrenceState, values.timezone) : null,
    participantIds: values.participantIds,
    optionalParticipantIds: values.optionalParticipantIds.filter((id) => partSet.has(id)),
    moderatorUserIds: values.moderatorIds.filter((id) => partSet.has(id)),
    externalAttendeeEmails: values.externalEmails.filter((e) => !optEmailSet.has(e.toLowerCase())),
    optionalExternalAttendeeEmails: values.externalEmails.filter((e) =>
      optEmailSet.has(e.toLowerCase()),
    ),
    allowExternalGuests: values.allowExternalGuests,
    lobbyEnabled: values.allowExternalGuests ? values.lobbyEnabled : false,
    breakoutRoomsEnabled: values.breakoutEnabled,
    recordingMode: values.recordingMode,
    recordingLayout: values.recordingLayout,
    autoStartRecording: values.autoStartRecording,
    autoGenerateSummary: values.autoGenerateSummary,
    sendSummaryByEmail: values.sendSummaryByEmail,
    recordingAccess: values.recordingAccess,
    recordingAccessUserIds:
      values.recordingAccess === "selected_users" ? values.recordingAccessUserIds : [],
    transcriptAccess: values.transcriptAccess,
    transcriptAccessUserIds:
      values.transcriptAccess === "selected_users" ? values.transcriptAccessUserIds : [],
  };
  return {
    ...base,
    ...(!isEdit && isScheduled ? { syncToExchange: values.syncToExchange } : {}),
    ...(!isEdit && !isScheduled && values.participantIds.length > 0
      ? { ringParticipants: true }
      : {}),
    ...(isEdit ? { notifyAttendees: values.notifyAttendees } : {}),
  };
}

/** Computes hour-snapped horizontal ScrollView offset for Mobile SchedulingAssistantGrid. */
export function computeMobileTimelineScrollX(params: {
  viewportWidth: number;
  attendeeColWidth: number;
  slotWidth: number;
  startMin: number;
  selStart: number;
  selectionLeft: number;
  selectionWidth: number;
}): number | null {
  const {
    viewportWidth,
    attendeeColWidth,
    slotWidth,
    startMin,
    selStart,
    selectionLeft,
    selectionWidth,
  } = params;
  if (viewportWidth <= attendeeColWidth) return null;
  if (startMin > 0 && selStart <= 13 * 60) return 0;
  const hourWidth = Math.max(1, slotWidth * 2);
  const contentLeft = attendeeColWidth + selectionLeft;
  const centerX = contentLeft + selectionWidth / 2 - viewportWidth / 2;
  const targetX = Math.min(centerX, Math.max(0, contentLeft - hourWidth));
  return Math.max(0, Math.floor(targetX / hourWidth) * hourWidth);
}
