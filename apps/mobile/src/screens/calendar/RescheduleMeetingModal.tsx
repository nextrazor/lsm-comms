import {
  type CalendarEventDTO,
  DURATION_PRESETS,
  type ExchangeNotifyMode,
  formatZonedDateStr,
  formatZonedTimeStr,
  getLocalTimezone,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
  type UpdateMeetingOccurrenceInput,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  DateTimeField,
  ErrorBanner,
  FormField,
  ModalSheet,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { AvailabilityStatusStrip } from "./AvailabilityStatusStrip";

export interface RescheduleMeetingModalProps {
  visible: boolean;
  event: CalendarEventDTO | null;
  serverUrl: string;
  token: string;
  exchangeConnected?: boolean;
  submitting: boolean;
  onClose: () => void;
  onRescheduleOccurrence: (meetingId: string, body: UpdateMeetingOccurrenceInput) => Promise<void>;
  onRescheduleSeries: (
    meetingId: string,
    body: { scheduledAt: string; durationMinutes: number; notifyAttendees: ExchangeNotifyMode },
  ) => Promise<void>;
}

const parseDateOnly = (dateStr: string): Date => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
};

const parseTimeOnly = (dateStr: string, timeStr: string): Date => {
  const base = parseDateOnly(dateStr);
  const m = /^(\d{2}):(\d{2})/.exec(timeStr);
  base.setHours(m ? Number(m[1]) : 9, m ? Number(m[2]) : 0, 0, 0);
  return base;
};

export function RescheduleMeetingModal({
  visible,
  event,
  serverUrl,
  token,
  exchangeConnected,
  submitting,
  onClose,
  onRescheduleOccurrence,
  onRescheduleSeries,
}: RescheduleMeetingModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const timezone = event?.meeting.timezone || getLocalTimezone();
  const [scope, setScope] = useState<"occurrence" | "series">("occurrence");
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("09:00");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [durationText, setDurationText] = useState("60");
  const [titleOverride, setTitleOverride] = useState("");
  const [notifyExchange, setNotifyExchange] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !event) return;
    const tz = event.meeting.timezone || getLocalTimezone();
    const start = new Date(event.startAt);
    setScope(event.isRecurring ? "occurrence" : "series");
    setDateStr(formatZonedDateStr(start, tz));
    setTimeStr(formatZonedTimeStr(start, tz));
    setDurationMinutes(event.effectiveDurationMinutes);
    setDurationText(String(event.effectiveDurationMinutes));
    setTitleOverride(event.effectiveTitle);
    setNotifyExchange(true);
    setError(null);
  }, [event, visible]);

  const participantUserIds = useMemo(
    () => (event ? event.meeting.participants.map((p) => p.userId) : []),
    [event],
  );
  const externalEmails = useMemo(() => event?.meeting.externalAttendeeEmails ?? [], [event]);

  const availabilityQuery = useMemo(() => {
    if (!visible || !event || !token || !dateStr || !timeStr) return null;
    return {
      serverUrl,
      token,
      dateStr,
      timeStr,
      durationMinutes,
      userIds: participantUserIds,
      emails: externalEmails,
      timezone,
      exchangeConnected,
      excludeMeetingId: event.meetingId,
      excludeOccurrenceStartAt: scope === "occurrence" ? event.originalStartAt : null,
    };
  }, [
    dateStr,
    durationMinutes,
    event,
    exchangeConnected,
    externalEmails,
    participantUserIds,
    scope,
    serverUrl,
    timeStr,
    timezone,
    token,
    visible,
  ]);

  const handleApplySlot = (slot: SuggestedTimeSlotDTO) => {
    const start = new Date(slot.startAt);
    setDateStr(formatZonedDateStr(start, timezone));
    setTimeStr(formatZonedTimeStr(start, timezone));
  };

  const handleDurationTextChange = (raw: string) => {
    setDurationText(raw);
    const num = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(num) && num >= 5 && num <= 1440) {
      setDurationMinutes(num);
    }
  };

  const handleSubmit = async () => {
    if (!event) return;
    setError(null);
    const parsedDate = parseDateInTimezone(dateStr, timeStr, timezone);
    if (!parsedDate) {
      setError("Укажите корректную дату и время начала встречи");
      return;
    }
    const clampedDuration = Math.max(5, Math.min(1440, durationMinutes || 60));
    const notifyAttendees: ExchangeNotifyMode = notifyExchange ? "auto" : "none";

    try {
      if (event.isRecurring && scope === "occurrence") {
        const trimmedTitle = titleOverride.trim();
        await onRescheduleOccurrence(event.meetingId, {
          originalStartAt: event.originalStartAt,
          occurrenceIndex: event.occurrenceIndex,
          newStartAt: parsedDate.toISOString(),
          durationMinutes: clampedDuration,
          title: trimmedTitle && trimmedTitle !== event.meeting.title ? trimmedTitle : undefined,
          notifyAttendees,
        });
      } else {
        await onRescheduleSeries(event.meetingId, {
          scheduledAt: parsedDate.toISOString(),
          durationMinutes: clampedDuration,
          notifyAttendees,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось перенести встречу");
    }
  };

  const dateValue = useMemo(() => (dateStr ? parseDateOnly(dateStr) : new Date()), [dateStr]);
  const timeValue = useMemo(
    () => (dateStr ? parseTimeOnly(dateStr, timeStr) : new Date()),
    [dateStr, timeStr],
  );

  const isDirty = useMemo(() => {
    if (!event) return false;
    const tz = event.meeting.timezone || getLocalTimezone();
    const start = new Date(event.startAt);
    return (
      scope !== (event.isRecurring ? "occurrence" : "series") ||
      dateStr !== formatZonedDateStr(start, tz) ||
      timeStr !== formatZonedTimeStr(start, tz) ||
      durationText !== String(event.effectiveDurationMinutes) ||
      titleOverride !== event.effectiveTitle ||
      !notifyExchange
    );
  }, [event, scope, dateStr, timeStr, durationText, titleOverride, notifyExchange]);

  if (!event) return null;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      scrollable
      title="Перенести встречу"
      subtitle={event.effectiveTitle}
      testID="reschedule-meeting-modal"
      footer={({ requestClose }) => (
        <View style={s.footerRow}>
          <Btn label="Отмена" variant="outline" onPress={requestClose} style={s.flex1} />
          <Btn
            label="Сохранить перенос"
            icon="checkmark"
            loading={submitting}
            onPress={() => {
              void handleSubmit();
            }}
            style={s.flex1}
          />
        </View>
      )}
    >
      <View style={s.body}>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />

        {event.isRecurring ? (
          <View style={s.fieldBlock}>
            <Text style={s.fieldLabel}>Что перенести</Text>
            <SegmentedTabs
              value={scope}
              onChange={(v) => setScope(v === "series" ? "series" : "occurrence")}
              options={[
                { id: "occurrence", label: "Только эту встречу" },
                { id: "series", label: "Всю серию" },
              ]}
            />
          </View>
        ) : null}

        <View style={s.twoCols}>
          <View style={s.flex1}>
            <DateTimeField
              label="Дата"
              mode="date"
              value={dateValue}
              onChange={(d) => {
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, "0");
                const day = String(d.getDate()).padStart(2, "0");
                setDateStr(`${y}-${m}-${day}`);
              }}
            />
          </View>
          <View style={s.flex1}>
            <DateTimeField
              label="Время"
              mode="time"
              minuteInterval={5}
              value={timeValue}
              onChange={(d) => {
                const hh = String(d.getHours()).padStart(2, "0");
                const mm = String(d.getMinutes()).padStart(2, "0");
                setTimeStr(`${hh}:${mm}`);
              }}
            />
          </View>
        </View>

        <View style={s.fieldBlock}>
          <Text style={s.fieldLabel}>Длительность ({timezone})</Text>
          <View style={s.presetsRow}>
            {DURATION_PRESETS.map((preset) => {
              const active = durationMinutes === preset.minutes;
              return (
                <Pressable
                  key={preset.minutes}
                  onPress={() => {
                    setDurationMinutes(preset.minutes);
                    setDurationText(String(preset.minutes));
                  }}
                  style={[s.presetChip, active && s.presetChipActive]}
                >
                  <Text style={[s.presetText, TABULAR_NUMS, active && s.presetTextActive]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
            <TextInput
              value={durationText}
              onChangeText={handleDurationTextChange}
              keyboardType="number-pad"
              placeholder="мин"
              placeholderTextColor={colors.textDim}
              style={[s.customDurationInput, TABULAR_NUMS]}
            />
          </View>
        </View>

        {event.isRecurring && scope === "occurrence" ? (
          <FormField
            label="Название этого экземпляра"
            value={titleOverride}
            onChangeText={setTitleOverride}
            placeholder={event.meeting.title}
          />
        ) : null}

        <AvailabilityStatusStrip
          query={availabilityQuery}
          timezone={timezone}
          exchangeConnected={exchangeConnected}
          onApplySlot={handleApplySlot}
        />

        {exchangeConnected && event.meeting.exchangeSynced ? (
          <SwitchRow
            label="Уведомить участников в Exchange"
            subtitle="Отправить обновлённое приглашение на почту"
            value={notifyExchange}
            onValueChange={setNotifyExchange}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 14 },
  flex1: { flex: 1 },
  twoCols: { flexDirection: "row", gap: 10 },
  fieldBlock: { gap: 6 },
  fieldLabel: { color: colors.textDim, fontSize: 12, fontWeight: "700" },
  presetsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  presetChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  presetText: { color: colors.textMuted, fontSize: 12.5, fontWeight: "700" },
  presetTextActive: { color: colors.accent },
  customDurationInput: {
    width: 58,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    color: colors.text,
    fontSize: 12.5,
    fontWeight: "700",
    textAlign: "center",
  },
  footerRow: { flexDirection: "row", gap: 10 },
}));
