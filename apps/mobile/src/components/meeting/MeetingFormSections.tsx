import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatRecurrenceSummary,
  formatZonedDateStr,
  getIsoDowFromDateStr,
  type PublicUser,
} from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  ACCESS_POLICY_OPTIONS,
  buildRecurrenceRule,
  EXCHANGE_NOTIFY_OPTIONS,
  getWeekdayShortLabel,
  type MeetingFormValues,
  RECURRENCE_PRESET_OPTIONS,
  type RecurrenceDraftState,
  WEEKDAY_ORDER,
} from "../../screens/meetingScheduleUi";
import { RADII, SPACING, useAppTheme } from "../../theme";
import {
  Badge,
  ChipGroup,
  createThemedStyles,
  DateTimeField,
  FormField,
  SearchBar,
  SwitchRow,
} from "../../ui";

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

function RecurrenceEditorCard({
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
  const summary = formatRecurrenceSummary(
    buildRecurrenceRule(state, timezone),
    dateValue.toISOString(),
    timezone,
  );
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
            interval: preset === "biweekly" ? 2 : state.preset === "biweekly" ? 1 : state.interval,
            byWeekday: state.byWeekday.length > 0 ? state.byWeekday : [fallbackDow],
          })
        }
        options={RECURRENCE_PRESET_OPTIONS.map((o) => ({ id: o.value, label: o.label }))}
      />
      {state.preset !== "none" ? (
        <View style={s.details}>
          {state.preset === "weekly" || state.preset === "biweekly" ? (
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
                onChange({ ...state, interval: Math.max(1, Math.min(52, Number(txt) || 1)) })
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
              label="Количество повторов (1–365)"
              value={String(state.count)}
              onChangeText={(txt) =>
                onChange({ ...state, count: Math.max(1, Math.min(365, Number(txt) || 1)) })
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
              onChange={(d) => {
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, "0");
                const day = String(d.getDate()).padStart(2, "0");
                onChange({ ...state, until: `${y}-${m}-${day}` });
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function MeetingSecurityAccessCard({
  isEdit,
  exchangeConnected,
  exchangeSynced,
  users,
  values,
  onPatch,
}: {
  isEdit: boolean;
  exchangeConnected: boolean;
  exchangeSynced: boolean;
  users: PublicUser[];
  values: MeetingFormValues;
  onPatch: (patch: Partial<MeetingFormValues>) => void;
}) {
  const s = useStyles();

  return (
    <View style={{ gap: 10 }}>
      {!isEdit && exchangeConnected ? (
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
          onValueChange={(allowExternalGuests) =>
            onPatch({
              allowExternalGuests,
              ...(!allowExternalGuests ? { lobbyEnabled: false } : {}),
            })
          }
        />
        {values.allowExternalGuests ? (
          <SwitchRow
            label="Зал ожидания (лобби)"
            subtitle="Гости ждут одобрения ведущего"
            value={values.lobbyEnabled}
            onValueChange={(lobbyEnabled) => onPatch({ lobbyEnabled })}
          />
        ) : (
          <Text style={s.mutedText}>
            Внешние гости не смогут войти — потребуется корпоративный аккаунт.
          </Text>
        )}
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
        {values.recordingMode === "audio_video" ? (
          <>
            <Text style={s.subLabel}>Раскладка видеозаписи</Text>
            <ChipGroup
              value={values.recordingLayout}
              onChange={(recordingLayout) => onPatch({ recordingLayout })}
              options={[
                { id: "smart", label: "Сетка + экран" },
                { id: "speaker", label: "Активный докладчик" },
              ]}
            />
          </>
        ) : null}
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
          onValueChange={(autoGenerateSummary) =>
            onPatch({
              autoGenerateSummary,
              ...(!autoGenerateSummary ? { sendSummaryByEmail: false } : {}),
            })
          }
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

/** Collapsible advanced meeting settings block (recurrence + Exchange + security + recording). */
export function MeetingAdvancedSectionCard({
  open,
  onToggle,
  advChips,
  isScheduled,
  isEdit,
  exchangeConnected,
  exchangeSynced,
  users,
  values,
  onPatch,
}: {
  open: boolean;
  onToggle: () => void;
  advChips: string[];
  isScheduled: boolean;
  isEdit: boolean;
  exchangeConnected: boolean;
  exchangeSynced: boolean;
  users: PublicUser[];
  values: MeetingFormValues;
  onPatch: (patch: Partial<MeetingFormValues>) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.cardBlock}>
      <Pressable
        onPress={onToggle}
        style={s.rowBetween}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={s.rowInline}>
          <Ionicons name="options-outline" size={16} color={colors.accent} />
          <Text style={s.secTitle}>Дополнительные настройки</Text>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.textMuted} />
      </Pressable>
      {!open ? (
        advChips.length > 0 ? (
          <View style={s.chipsWrap}>
            {advChips.map((chip) => (
              <Badge key={chip} size="xs" tone="neutral" label={chip} />
            ))}
          </View>
        ) : (
          <Text style={s.mutedText}>Повторение, гости и лобби, запись, сессионные залы</Text>
        )
      ) : (
        <View style={s.section}>
          {isScheduled ? (
            <RecurrenceEditorCard
              state={values.recurrenceState}
              dateValue={values.dateValue}
              timezone={values.timezone}
              onChange={(recurrenceState) => onPatch({ recurrenceState })}
            />
          ) : null}
          <MeetingSecurityAccessCard
            isEdit={isEdit}
            exchangeConnected={exchangeConnected}
            exchangeSynced={exchangeSynced}
            users={users}
            values={values}
            onPatch={onPatch}
          />
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  section: { gap: SPACING.md },
  rowInline: { flexDirection: "row", alignItems: "center", gap: 8 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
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
