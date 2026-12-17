import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeNotifyMode,
  formatRecurrenceSummary,
  formatZonedDateStr,
  getIsoDowFromDateStr,
  getLocalTimezone,
  type MeetingAccessPolicy,
  type MeetingSummary,
  type PublicUser,
  parseDateInTimezone,
  type RecordingMode,
} from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  ACCESS_POLICY_OPTIONS,
  buildRecurrenceRule,
  EXCHANGE_NOTIFY_OPTIONS,
  getWeekdayShortLabel,
  parseRecurrenceState,
  RECURRENCE_PRESET_OPTIONS,
  type RecurrenceDraftState,
  WEEKDAY_ORDER,
} from "../../screens/meetingScheduleUi";
import { RADII, useAppTheme } from "../../theme";
import {
  ChipGroup,
  createThemedStyles,
  DateTimeField,
  FormField,
  SearchBar,
  SwitchRow,
} from "../../ui";
import type { MeetingFormDraftInput } from "./MeetingFormModal";

function SelectedUsersPicker({
  users,
  selectedIds,
  onChangeSelectedIds,
  title = "Выбранные пользователи",
}: {
  users: PublicUser[];
  selectedIds: string[];
  onChangeSelectedIds: (ids: string[]) => void;
  title?: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      q
        ? users.filter((u) =>
            `${u.displayName} ${u.fullName ?? ""} ${u.email ?? ""}`.toLowerCase().includes(q),
          )
        : users
    ).slice(0, 18);
  }, [users, query]);

  return (
    <View style={s.accessBox}>
      <Text style={s.subLabel}>
        {title} ({selectedIds.length})
      </Text>
      <SearchBar value={query} onChangeText={setQuery} placeholder="Фильтр сотрудников..." />
      <View style={s.weekdayRow}>
        {filtered.map((u) => {
          const active = selectedSet.has(u.id);
          return (
            <Pressable
              key={u.id}
              onPress={() =>
                onChangeSelectedIds(
                  active ? selectedIds.filter((id) => id !== u.id) : [...selectedIds, u.id],
                )
              }
              style={[s.tagChip, active && s.dayPillActive]}
            >
              <Ionicons
                name={active ? "checkmark" : "add"}
                size={12}
                color={active ? colors.primaryText : colors.textSecondary}
              />
              <Text style={[s.dayText, active && s.dayTextActive]} numberOfLines={1}>
                {u.displayName}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export interface MeetingFormValues {
  title: string;
  description: string;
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
  recordingAccess: MeetingAccessPolicy;
  recordingAccessUserIds: string[];
  transcriptAccess: MeetingAccessPolicy;
  transcriptAccessUserIds: string[];
  syncToExchange: boolean;
  notifyAttendees: ExchangeNotifyMode;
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
      timezone: meeting.timezone || localTz,
      dateValue: meeting.scheduledAt
        ? new Date(meeting.scheduledAt)
        : new Date(Date.now() + 30 * 60_000),
      durationStr: String(meeting.durationMinutes || 60),
      recurrenceState: parseRecurrenceState(meeting.recurrence),
      participantIds: meeting.participants
        .map((p) => p.userId)
        .filter((id) => id !== currentUserId),
      optionalParticipantIds: meeting.participants
        .filter((p) => p.role !== "organizer" && p.isOptional && p.userId !== currentUserId)
        .map((p) => p.userId),
      moderatorIds: meeting.participants.filter((p) => p.role === "moderator").map((p) => p.userId),
      externalEmails: Array.from(
        new Set([
          ...meeting.externalAttendeeEmails,
          ...(meeting.optionalExternalAttendeeEmails ?? []),
        ]),
      ),
      optionalExternalEmails: [...(meeting.optionalExternalAttendeeEmails ?? [])],
      allowExternalGuests: meeting.allowExternalGuests,
      lobbyEnabled: meeting.lobbyEnabled,
      breakoutEnabled: meeting.breakoutRoomsEnabled !== false,
      autoStartRecording: Boolean(meeting.autoStartRecording),
      autoGenerateSummary: Boolean(meeting.autoGenerateSummary),
      sendSummaryByEmail: Boolean(meeting.sendSummaryByEmail),
      recordingMode: meeting.recordingMode ?? "audio_video",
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
    timezone: tz,
    dateValue: parsed ?? new Date(Date.now() + 30 * 60_000),
    durationStr: String(initialDraft?.durationMinutes ?? 60),
    recurrenceState: parseRecurrenceState(initialDraft?.recurrence ?? null),
    participantIds: (initialDraft?.participantIds ?? []).filter((id) => id !== currentUserId),
    optionalParticipantIds: [],
    moderatorIds: initialDraft?.moderatorUserIds ?? [],
    externalEmails: initialDraft?.externalAttendeeEmails ?? [],
    optionalExternalEmails: [],
    allowExternalGuests: initialDraft?.allowExternalGuests ?? true,
    lobbyEnabled: false,
    breakoutEnabled: true,
    autoStartRecording: false,
    autoGenerateSummary: false,
    sendSummaryByEmail: false,
    recordingMode: "audio_video",
    recordingAccess: "participants",
    recordingAccessUserIds: [],
    transcriptAccess: "participants",
    transcriptAccessUserIds: [],
    syncToExchange: initialDraft?.syncToExchange ?? exchangeConnected,
    notifyAttendees: "auto",
  };
}

export function RecurrenceEditorCard({
  state,
  dateValue,
  timezone,
  onChange,
}: {
  state: RecurrenceDraftState;
  dateValue: Date;
  timezone: string;
  onChange: (next: RecurrenceDraftState) => void;
}) {
  const s = useStyles();
  const summary = formatRecurrenceSummary(buildRecurrenceRule(state), timezone);
  const fallbackDow = getIsoDowFromDateStr(formatZonedDateStr(dateValue, timezone));

  return (
    <View style={s.cardBlock}>
      <View style={s.rowBetween}>
        <Text style={s.secTitle}>Повторение</Text>
        <Text style={s.mutedText}>{summary}</Text>
      </View>
      <ChipGroup
        scrollable
        value={state.preset}
        onChange={(preset) =>
          onChange({
            ...state,
            preset,
            byWeekday: state.byWeekday.length > 0 ? state.byWeekday : [fallbackDow],
          })
        }
        options={RECURRENCE_PRESET_OPTIONS.map((o) => ({ id: o.value, label: o.label }))}
      />
      {state.preset !== "none" ? (
        <View style={s.details}>
          {state.preset === "weekly" ? (
            <View style={s.weekdayRow}>
              {WEEKDAY_ORDER.map((dow) => {
                const active = state.byWeekday.includes(dow);
                return (
                  <Pressable
                    key={dow}
                    onPress={() => {
                      const next = active
                        ? state.byWeekday.filter((d) => d !== dow)
                        : [...state.byWeekday, dow];
                      onChange({
                        ...state,
                        byWeekday: next.length > 0 ? next : [fallbackDow],
                      });
                    }}
                    style={[s.dayPill, active && s.dayPillActive]}
                  >
                    <Text style={[s.dayText, active && s.dayTextActive]}>
                      {getWeekdayShortLabel(dow)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {state.preset !== "weekdays" && state.preset !== "biweekly" ? (
            <FormField
              label="Интервал (каждые N)"
              value={String(state.interval)}
              onChangeText={(txt) =>
                onChange({ ...state, interval: Math.max(1, Math.min(30, Number(txt) || 1)) })
              }
              keyboardType="number-pad"
            />
          ) : null}
          <ChipGroup
            value={state.endType}
            onChange={(endType) => onChange({ ...state, endType })}
            options={[
              { id: "never", label: "Бессрочно" },
              { id: "count", label: "Число встреч" },
              { id: "until", label: "До даты" },
            ]}
          />
          {state.endType === "count" ? (
            <FormField
              label="Количество повторов (1–200)"
              value={String(state.count)}
              onChangeText={(txt) =>
                onChange({ ...state, count: Math.max(1, Math.min(200, Number(txt) || 1)) })
              }
              keyboardType="number-pad"
            />
          ) : null}
          {state.endType === "until" ? (
            <DateTimeField
              label="Дата окончания серии"
              mode="date"
              value={
                state.until
                  ? new Date(`${state.until}T12:00:00`)
                  : new Date(dateValue.getTime() + 30 * 86_400_000)
              }
              onChange={(d) => onChange({ ...state, until: formatZonedDateStr(d, timezone) })}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function MeetingSecurityAccessCard({
  isEdit,
  exchangeSynced,
  users,
  values,
  onPatch,
}: {
  isEdit: boolean;
  exchangeSynced: boolean;
  users: PublicUser[];
  values: MeetingFormValues;
  onPatch: (patch: Partial<MeetingFormValues>) => void;
}) {
  const s = useStyles();

  return (
    <View style={{ gap: 10 }}>
      {!isEdit ? (
        <SwitchRow
          label="Синхронизировать с Exchange"
          subtitle="Отправить приглашение в календарь Exchange/Outlook"
          icon="calendar-outline"
          value={values.syncToExchange}
          onValueChange={(syncToExchange) => onPatch({ syncToExchange })}
        />
      ) : exchangeSynced ? (
        <View style={s.cardBlock}>
          <Text style={s.secTitle}>Уведомление Exchange</Text>
          <ChipGroup
            scrollable
            value={values.notifyAttendees}
            onChange={(notifyAttendees) => onPatch({ notifyAttendees })}
            options={EXCHANGE_NOTIFY_OPTIONS.map((o) => ({ id: o.value, label: o.label }))}
          />
        </View>
      ) : null}

      <View style={s.cardBlock}>
        <Text style={s.secTitle}>Безопасность и комната</Text>
        <SwitchRow
          label="Внешние гости по ссылке"
          subtitle="Подключение без учётной записи"
          value={values.allowExternalGuests}
          onValueChange={(allowExternalGuests) => onPatch({ allowExternalGuests })}
        />
        <SwitchRow
          label="Зал ожидания (лобби)"
          subtitle="Гости ждут одобрения ведущего"
          value={values.lobbyEnabled}
          onValueChange={(lobbyEnabled) => onPatch({ lobbyEnabled })}
        />
        <SwitchRow
          label="Сессионные залы (Breakout)"
          subtitle="Деление на подкомнаты во время звонка"
          value={values.breakoutEnabled}
          onValueChange={(breakoutEnabled) => onPatch({ breakoutEnabled })}
        />
      </View>

      <View style={s.cardBlock}>
        <Text style={s.secTitle}>Запись и транскрибация</Text>
        <ChipGroup
          value={values.recordingMode}
          onChange={(recordingMode) => onPatch({ recordingMode })}
          options={[
            { id: "audio_video", label: "Видео + аудио" },
            { id: "audio_only", label: "Только аудио" },
          ]}
        />
        <SwitchRow
          label="Автозапуск записи"
          subtitle="Начинать запись при входе первого участника"
          value={values.autoStartRecording}
          onValueChange={(autoStartRecording) => onPatch({ autoStartRecording })}
        />
        <SwitchRow
          label="Автогенерация саммари"
          subtitle="Формировать ИИ-итоги встречи автоматически"
          value={values.autoGenerateSummary}
          onValueChange={(autoGenerateSummary) => onPatch({ autoGenerateSummary })}
        />
        <SwitchRow
          label="Отправка саммари в почту"
          subtitle="Рассылать готовые итоги участникам через Exchange"
          value={values.sendSummaryByEmail}
          onValueChange={(sendSummaryByEmail) =>
            onPatch({
              sendSummaryByEmail,
              ...(sendSummaryByEmail && !values.autoGenerateSummary
                ? { autoGenerateSummary: true }
                : {}),
            })
          }
        />
        <Text style={s.subLabel}>Доступ к записям</Text>
        <ChipGroup
          scrollable
          value={values.recordingAccess}
          onChange={(recordingAccess) => onPatch({ recordingAccess })}
          options={ACCESS_POLICY_OPTIONS.map((o) => ({ id: o.value, label: o.label }))}
        />
        {values.recordingAccess === "selected_users" ? (
          <SelectedUsersPicker
            users={users}
            selectedIds={values.recordingAccessUserIds}
            onChangeSelectedIds={(recordingAccessUserIds) => onPatch({ recordingAccessUserIds })}
            title="Доступ к записям"
          />
        ) : null}
        <Text style={s.subLabel}>Доступ к транскрибации</Text>
        <ChipGroup
          scrollable
          value={values.transcriptAccess}
          onChange={(transcriptAccess) => onPatch({ transcriptAccess })}
          options={ACCESS_POLICY_OPTIONS.map((o) => ({ id: o.value, label: o.label }))}
        />
        {values.transcriptAccess === "selected_users" ? (
          <SelectedUsersPicker
            users={users}
            selectedIds={values.transcriptAccessUserIds}
            onChangeSelectedIds={(transcriptAccessUserIds) => onPatch({ transcriptAccessUserIds })}
            title="Доступ к транскрибации"
          />
        ) : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  cardBlock: {
    gap: 8,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  mutedText: { color: colors.textDim, fontSize: 12 },
  details: { gap: 8, paddingTop: 4 },
  weekdayRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  dayPill: {
    width: 34,
    height: 32,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  dayPillActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  dayText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  dayTextActive: { color: colors.primaryText, fontWeight: "700" },
  accessBox: {
    gap: 8,
    padding: 10,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
}));
