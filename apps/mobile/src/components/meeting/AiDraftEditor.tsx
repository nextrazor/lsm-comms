import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AiMeetingDraftPayloadDTO,
  type CalendarAvailabilityResponseDTO,
  clampMeetingDuration,
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  formatRecurrenceSummary,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getLocalTimezone,
  getZonedDayOffset,
  type PublicUser,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { toLocalDateNoon, toLocalTimeSafe } from "../../screens/meetingScheduleUi";
import { RADII, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  createThemedStyles,
  DateTimeField,
  FormField,
  SearchBar,
  SwitchRow,
} from "../../ui";
import { DurationPickerRow } from "./DurationPickerRow";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AiDraftEditorCard({
  draft,
  reasoning,
  candidateSlots,
  availability,
  users,
  currentUserId,
  exchangeConnected = false,
  syncToExchange,
  onChangeSyncToExchange,
  onChangeDraft,
  onApplyTimeIso,
  onError,
  renderAvailabilitySummary,
}: {
  draft: AiMeetingDraftPayloadDTO;
  reasoning?: string;
  candidateSlots: SuggestedTimeSlotDTO[];
  availability: CalendarAvailabilityResponseDTO | null;
  users: PublicUser[];
  currentUserId?: string;
  exchangeConnected?: boolean;
  syncToExchange: boolean;
  onChangeSyncToExchange: (v: boolean) => void;
  onChangeDraft: (next: AiMeetingDraftPayloadDTO) => void;
  onApplyTimeIso: (iso: string) => void;
  onError: (msg: string | null) => void;
  renderAvailabilitySummary?: (props: {
    availability: CalendarAvailabilityResponseDTO | null;
    timezone: string;
    proposedStartAt: string | null;
  }) => ReactNode;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [userSearch, setUserSearch] = useState("");
  const [extEmail, setExtEmail] = useState("");

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u] as const)), [users]);
  const filteredCandidates = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = users.filter((u) => u.id !== currentUserId);
    return (
      q ? list.filter((u) => `${u.displayName} ${u.email ?? ""}`.toLowerCase().includes(q)) : list
    ).slice(0, 8);
  }, [currentUserId, userSearch, users]);

  const tz = draft.timezone || getLocalTimezone();
  const draftDateValue = useMemo(
    () =>
      parseDateInTimezone(draft.dateStr, draft.timeStr, tz) ??
      (draft.startAt ? new Date(draft.startAt) : new Date(Date.now() + 30 * 60_000)),
    [draft.dateStr, draft.startAt, draft.timeStr, tz],
  );
  const startDateStr = draft.dateStr || formatZonedDateStr(draftDateValue, tz);
  const startTimeStr = draft.timeStr || formatZonedTimeStr(draftDateValue, tz);
  const endInfo = useMemo(
    () =>
      computeEndTimeFromDuration(startTimeStr, draft.durationMinutes || 60, {
        dateStr: startDateStr,
        timeZone: tz,
      }),
    [draft.durationMinutes, startDateStr, startTimeStr, tz],
  );

  return (
    <View style={s.draftCard}>
      <View style={s.rowBetween}>
        <Text style={s.secTitle}>Черновик встречи</Text>
        {reasoning ? (
          <Text style={s.reasonText} numberOfLines={2}>
            {reasoning}
          </Text>
        ) : null}
      </View>
      <FormField
        label="Название"
        value={draft.title}
        onChangeText={(title) => onChangeDraft({ ...draft, title })}
      />
      <DateTimeField
        label="Дата"
        mode="date"
        value={toLocalDateNoon(startDateStr)}
        onChange={(picked) => {
          const pad = (n: number) => String(n).padStart(2, "0");
          const nextDate = `${picked.getFullYear()}-${pad(picked.getMonth() + 1)}-${pad(picked.getDate())}`;
          const zoned = parseDateInTimezone(nextDate, startTimeStr, tz);
          onApplyTimeIso((zoned ?? picked).toISOString());
        }}
      />
      <View style={s.twoCols}>
        <View style={s.flex1}>
          <DateTimeField
            label="Начало"
            mode="time"
            value={toLocalTimeSafe(startTimeStr)}
            onChange={(picked) => {
              const pad = (n: number) => String(n).padStart(2, "0");
              const nextTime = `${pad(picked.getHours())}:${pad(picked.getMinutes())}`;
              const zoned = parseDateInTimezone(startDateStr, nextTime, tz);
              onApplyTimeIso((zoned ?? picked).toISOString());
            }}
          />
        </View>
        <View style={s.flex1}>
          <DateTimeField
            label={endInfo.dayOffset > 0 ? `Конец (+${endInfo.dayOffset} д.)` : "Конец"}
            mode="time"
            value={toLocalTimeSafe(endInfo.endTimeStr)}
            onChange={(picked) => {
              const pad = (n: number) => String(n).padStart(2, "0");
              const endTimeStr = `${pad(picked.getHours())}:${pad(picked.getMinutes())}`;
              const nextDur = computeDurationFromStartEnd(startTimeStr, endTimeStr, {
                dateStr: startDateStr,
                timeZone: tz,
              });
              onChangeDraft({ ...draft, durationMinutes: clampMeetingDuration(nextDur) });
            }}
          />
        </View>
      </View>
      <DurationPickerRow
        label="Длительность"
        durationMinutes={draft.durationMinutes}
        onChangeDuration={(durationMinutes) =>
          onChangeDraft({ ...draft, durationMinutes: clampMeetingDuration(durationMinutes) })
        }
      />
      {draft.recurrence && draft.recurrence.frequency !== "none" ? (
        <View style={s.rowBetween}>
          <Badge
            tone="violet"
            icon="repeat"
            label={formatRecurrenceSummary(draft.recurrence, draft.startAt, draft.timezone)}
          />
          <Btn
            size="xs"
            variant="ghost"
            label="Убрать повтор"
            onPress={() => onChangeDraft({ ...draft, recurrence: null })}
          />
        </View>
      ) : null}
      {renderAvailabilitySummary ? (
        renderAvailabilitySummary({
          availability,
          timezone: draft.timezone,
          proposedStartAt: draft.startAt,
        })
      ) : availability?.proposedSummary ? (
        <Badge
          tone={availability.proposedSummary.allFree ? "success" : "warning"}
          label={
            availability.proposedSummary.allFree
              ? "Все участники свободны"
              : `Занято: ${availability.proposedSummary.conflictCount}`
          }
        />
      ) : null}
      {candidateSlots.length ? (
        <View style={s.chipsWrap}>
          {candidateSlots.slice(0, 6).map((slot) => {
            const active = slot.startAt === draft.startAt;
            const sHM = formatZonedHM(slot.startAt, tz);
            const eHM = formatZonedHM(slot.endAt, tz);
            const dayOff = getZonedDayOffset(slot.startAt, slot.endAt, tz);
            return (
              <Pressable
                key={slot.startAt}
                onPress={() => onApplyTimeIso(slot.startAt)}
                style={[s.slotChip, active && s.slotChipActive]}
              >
                <Text style={[s.slotChipText, active && s.slotChipTextActive]}>
                  {sHM}–{eHM}
                  {dayOff > 0 ? ` (+${dayOff} д.)` : ""}
                  {slot.allFree ? " ✓" : ""}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Text style={s.subLabel}>
        Участники ({draft.participantIds.length + draft.externalAttendeeEmails.length})
      </Text>
      <View style={s.chipsWrap}>
        {draft.participantIds.map((id) => (
          <Pressable
            key={id}
            onPress={() =>
              onChangeDraft({
                ...draft,
                participantIds: draft.participantIds.filter((x) => x !== id),
              })
            }
            style={s.personChip}
          >
            <Text style={s.personChipText}>{usersById.get(id)?.displayName ?? id.slice(0, 6)}</Text>
            <Ionicons name="close" size={13} color={colors.textDim} />
          </Pressable>
        ))}
        {draft.externalAttendeeEmails.map((em) => (
          <Pressable
            key={em}
            onPress={() =>
              onChangeDraft({
                ...draft,
                externalAttendeeEmails: draft.externalAttendeeEmails.filter((x) => x !== em),
              })
            }
            style={s.personChip}
          >
            <Text style={s.personChipText}>{em}</Text>
            <Ionicons name="close" size={13} color={colors.textDim} />
          </Pressable>
        ))}
      </View>
      <SearchBar
        value={userSearch}
        onChangeText={setUserSearch}
        placeholder="Добавить коллегу..."
      />
      {userSearch.trim() ? (
        <View style={s.chipsWrap}>
          {filteredCandidates.map((u) => {
            const sel = draft.participantIds.includes(u.id);
            return (
              <Pressable
                key={u.id}
                onPress={() =>
                  onChangeDraft({
                    ...draft,
                    participantIds: sel
                      ? draft.participantIds.filter((x) => x !== u.id)
                      : [...draft.participantIds, u.id],
                  })
                }
                style={[s.slotChip, sel && s.slotChipActive]}
              >
                <Text style={s.slotChipText}>
                  {sel ? "✓ " : "+ "}
                  {u.displayName}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <FormField
        value={extEmail}
        onChangeText={setExtEmail}
        placeholder="Внешний email..."
        keyboardType="email-address"
        autoCapitalize="none"
        right={
          <Btn
            size="xs"
            variant="secondary"
            label="+"
            onPress={() => {
              const clean = extEmail.trim().toLowerCase();
              if (!EMAIL_RE.test(clean)) return onError("Введите корректный email");
              onError(null);
              if (!draft.externalAttendeeEmails.includes(clean)) {
                onChangeDraft({
                  ...draft,
                  externalAttendeeEmails: [...draft.externalAttendeeEmails, clean],
                });
              }
              setExtEmail("");
            }}
          />
        }
      />
      {exchangeConnected ? (
        <SwitchRow
          label="Синхронизировать с Exchange"
          value={syncToExchange}
          onValueChange={onChangeSyncToExchange}
        />
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  draftCard: {
    gap: 10,
    padding: 12,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  twoCols: { flexDirection: "row", gap: 8 },
  flex1: { flex: 1 },
  secTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  reasonText: { color: colors.textSecondary, fontSize: 11, flex: 1, textAlign: "right" },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  slotChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  slotChipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  slotChipText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  slotChipTextActive: { color: colors.primaryText, fontWeight: "700" },
  personChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  personChipText: { color: colors.text, fontSize: 12 },
}));
