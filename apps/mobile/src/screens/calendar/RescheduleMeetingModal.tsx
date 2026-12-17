import {
  type CalendarEventDTO,
  clampMeetingDuration,
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  computeRescheduledSeriesStartIso,
  type ExchangeNotifyMode,
  formatZonedDateStr,
  formatZonedTimeStr,
  getLocalTimezone,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
  type UpdateMeetingOccurrenceInput,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { DurationPickerRow } from "../../components/meeting/DurationPickerRow";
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
import { toLocalDateNoon, toLocalTimeSafe } from "../meetingScheduleUi";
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
  const s = useStyles();

  const timezone = event?.meeting.timezone || getLocalTimezone();
  const [scope, setScope] = useState<"occurrence" | "series">("occurrence");
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("09:00");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [titleOverride, setTitleOverride] = useState("");
  const [notifyExchange, setNotifyExchange] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !event) return;
    const tz = event.meeting.timezone || getLocalTimezone();
    const start = new Date(event.startAt);
    const initDur = clampMeetingDuration(event.effectiveDurationMinutes);
    setScope(event.isRecurring ? "occurrence" : "series");
    setDateStr(formatZonedDateStr(start, tz));
    setTimeStr(formatZonedTimeStr(start, tz));
    setDurationMinutes(initDur);
    setTitleOverride(event.effectiveTitle);
    setNotifyExchange(true);
    setError(null);
  }, [event, visible]);

  const participantUserIds = useMemo(
    () => (event ? event.meeting.participants.map((p) => p.userId) : []),
    [event],
  );
  const externalEmails = useMemo(
    () =>
      Array.from(
        new Set([
          ...(event?.meeting.externalAttendeeEmails ?? []),
          ...(event?.meeting.optionalExternalAttendeeEmails ?? []),
        ]),
      ),
    [event],
  );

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

  const handleSubmit = async () => {
    if (!event) return;
    setError(null);
    const parsedDate = parseDateInTimezone(dateStr, timeStr, timezone);
    if (!parsedDate) {
      setError("Укажите корректную дату и время начала встречи");
      return;
    }
    const resolvedDuration = clampMeetingDuration(durationMinutes);
    setDurationMinutes(resolvedDuration);
    const notifyAttendees: ExchangeNotifyMode = notifyExchange ? "auto" : "none";

    try {
      if (event.isRecurring && scope === "occurrence") {
        const trimmedTitle = titleOverride.trim();
        await onRescheduleOccurrence(event.meetingId, {
          originalStartAt: event.originalStartAt,
          occurrenceIndex: event.occurrenceIndex,
          newStartAt: parsedDate.toISOString(),
          durationMinutes: resolvedDuration,
          title: trimmedTitle && trimmedTitle !== event.meeting.title ? trimmedTitle : undefined,
          notifyAttendees,
        });
      } else {
        const nextSeriesScheduledAt = computeRescheduledSeriesStartIso(
          event.startAt,
          event.meeting.scheduledAt,
          parsedDate.toISOString(),
          event.isRecurring,
          timezone,
        );
        await onRescheduleSeries(event.meetingId, {
          scheduledAt: nextSeriesScheduledAt,
          durationMinutes: resolvedDuration,
          notifyAttendees,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось перенести встречу");
    }
  };

  const effectiveDuration = clampMeetingDuration(durationMinutes);
  const endInfo = useMemo(
    () => computeEndTimeFromDuration(timeStr, effectiveDuration, { dateStr, timeZone: timezone }),
    [dateStr, effectiveDuration, timeStr, timezone],
  );
  const dateValue = useMemo(() => (dateStr ? toLocalDateNoon(dateStr) : new Date()), [dateStr]);
  const timeValue = useMemo(() => toLocalTimeSafe(timeStr), [timeStr]);
  const endTimeValue = useMemo(() => toLocalTimeSafe(endInfo.endTimeStr), [endInfo.endTimeStr]);

  const isDirty = useMemo(() => {
    if (!event) return false;
    const tz = event.meeting.timezone || getLocalTimezone();
    const start = new Date(event.startAt);
    return (
      scope !== (event.isRecurring ? "occurrence" : "series") ||
      dateStr !== formatZonedDateStr(start, tz) ||
      timeStr !== formatZonedTimeStr(start, tz) ||
      effectiveDuration !== event.effectiveDurationMinutes ||
      titleOverride !== event.effectiveTitle ||
      !notifyExchange
    );
  }, [event, scope, dateStr, timeStr, effectiveDuration, titleOverride, notifyExchange]);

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

        <View style={s.fieldBlock}>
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
        <View style={s.twoCols}>
          <View style={s.flex1}>
            <DateTimeField
              label="Начало"
              mode="time"
              value={timeValue}
              onChange={(d) => {
                const hh = String(d.getHours()).padStart(2, "0");
                const mm = String(d.getMinutes()).padStart(2, "0");
                setTimeStr(`${hh}:${mm}`);
              }}
            />
          </View>
          <View style={s.flex1}>
            <DateTimeField
              label={endInfo.dayOffset > 0 ? `Конец (+${endInfo.dayOffset} д.)` : "Конец"}
              mode="time"
              value={endTimeValue}
              onChange={(d) => {
                const hh = String(d.getHours()).padStart(2, "0");
                const mm = String(d.getMinutes()).padStart(2, "0");
                const nextDur = computeDurationFromStartEnd(timeStr, `${hh}:${mm}`, {
                  dateStr,
                  timeZone: timezone,
                });
                setDurationMinutes(nextDur);
              }}
            />
          </View>
        </View>

        <DurationPickerRow
          label={`Длительность (${timezone})`}
          durationMinutes={durationMinutes}
          onChangeDuration={(m) => setDurationMinutes(clampMeetingDuration(m))}
        />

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
  footerRow: { flexDirection: "row", gap: 10 },
}));
