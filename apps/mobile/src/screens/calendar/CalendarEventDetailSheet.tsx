import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarEventDTO,
  type CancelMeetingOccurrenceInput,
  type ExchangeExternalEventDTO,
  type ExchangeNotifyMode,
  formatDurationRu,
  formatLocalEquivalentTimeRange,
  formatRecurrenceSummary,
  formatZonedHM,
  getLocalTimezone,
  getZonedDayOffset,
  type MeetingRsvpStatus,
  type MeetingSummary,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, ModalSheet, SwitchRow } from "../../ui";
import {
  ExternalCalendarEventSheet,
  formatFullDateLabel,
  MeetingParticipantsSection,
} from "./CalendarEventDetailSections";

export interface CalendarEventDetailSheetProps {
  event: CalendarEventDTO | null;
  externalEvent: ExchangeExternalEventDTO | null;
  serverUrl: string;
  exchangeConnected?: boolean;
  copiedMeetingId: string | null;
  rsvpBusyMeetingId: string | null;
  deletingMeetingId: string | null;
  syncingMeetingId: string | null;
  onClose: () => void;
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onCopyLink: (meeting: MeetingSummary) => void;
  onDownloadIcs: (meeting: MeetingSummary) => void;
  onSyncToExchange: (meeting: MeetingSummary) => void;
  onUpdateRsvp: (meetingId: string, status: MeetingRsvpStatus) => void;
  onEditMeeting?: (meeting: MeetingSummary) => void;
  onOpenReschedule: (ev: CalendarEventDTO) => void;
  onCancelOccurrence: (meetingId: string, body: CancelMeetingOccurrenceInput) => Promise<void>;
  onDeleteMeeting: (meetingId: string, notify?: ExchangeNotifyMode) => Promise<void>;
  onOpenChat?: (conversationId: string) => void;
  onOpenRecordings?: (meetingId: string) => void;
  onOpenTranscripts?: (meetingId: string) => void;
}

const RSVP_ACTIONS: ReadonlyArray<{ status: MeetingRsvpStatus; label: string }> = [
  { status: "accepted", label: "Приду" },
  { status: "tentative", label: "Под вопросом" },
  { status: "declined", label: "Не смогу" },
];

export function CalendarEventDetailSheet({
  event,
  externalEvent,
  serverUrl,
  exchangeConnected,
  copiedMeetingId,
  rsvpBusyMeetingId,
  deletingMeetingId,
  syncingMeetingId,
  onClose,
  onJoinMeeting,
  onCopyLink,
  onDownloadIcs,
  onSyncToExchange,
  onUpdateRsvp,
  onEditMeeting,
  onOpenReschedule,
  onCancelOccurrence,
  onDeleteMeeting,
  onOpenChat,
  onOpenRecordings,
  onOpenTranscripts,
}: CalendarEventDetailSheetProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [confirmMode, setConfirmMode] = useState<"occurrence" | "series" | null>(null);
  const [notifyExchange, setNotifyExchange] = useState(true);

  const occurrenceId = event?.occurrenceId ?? null;
  useEffect(() => {
    if (occurrenceId !== undefined) {
      setConfirmMode(null);
      setNotifyExchange(true);
    }
  }, [occurrenceId]);

  if (externalEvent) {
    return (
      <ExternalCalendarEventSheet
        externalEvent={externalEvent}
        serverUrl={serverUrl}
        onClose={onClose}
      />
    );
  }
  if (!event) return null;

  const { meeting } = event;
  const copied = copiedMeetingId === meeting.id;
  const rsvpBusy = rsvpBusyMeetingId === meeting.id;
  const deleting = deletingMeetingId === meeting.id;
  const syncing = syncingMeetingId === meeting.id;
  const notifyMode: ExchangeNotifyMode = notifyExchange ? "auto" : "none";
  const recurrenceLabel = event.isRecurring
    ? formatRecurrenceSummary(meeting.recurrence, meeting.scheduledAt, meeting.timezone)
    : null;
  const guestAccessText = meeting.allowExternalGuests
    ? meeting.lobbyEnabled
      ? "Внешние гости (лобби)"
      : "Внешние гости без лобби"
    : "Только сотрудники";

  return (
    <ModalSheet
      visible
      onClose={onClose}
      scrollable
      title={event.effectiveTitle}
      subtitle={meeting.organizerName ? `Организатор: ${meeting.organizerName}` : undefined}
      testID="calendar-event-detail-sheet"
    >
      <View style={s.body}>
        <View style={s.badgesWrap}>
          {event.isModifiedOccurrence ? (
            <Badge size="xs" tone="warning" label="Перенесённый экземпляр" />
          ) : null}
          {recurrenceLabel ? (
            <Badge size="xs" tone="accent" icon="repeat" label={recurrenceLabel} />
          ) : null}
          {exchangeConnected ? (
            <Badge
              size="xs"
              tone={meeting.exchangeSynced ? "success" : "neutral"}
              icon={meeting.exchangeSynced ? "checkmark-circle" : "cloud-offline-outline"}
              label={meeting.exchangeSynced ? "Синхронизировано с Exchange" : "Только LSM"}
            />
          ) : null}
        </View>

        <View style={s.actionsRow}>
          <Btn
            label="Войти в ВКС"
            icon="videocam"
            size="sm"
            onPress={() => onJoinMeeting(meeting)}
            style={s.flex1}
          />
          <Btn
            label={copied ? "Скопировано" : "Ссылка"}
            icon={copied ? "checkmark" : "copy-outline"}
            variant="outline"
            size="sm"
            onPress={() => onCopyLink(meeting)}
          />
          <Btn
            label=".ics"
            icon="download-outline"
            variant="outline"
            size="sm"
            onPress={() => onDownloadIcs(meeting)}
          />
        </View>

        {exchangeConnected && !meeting.exchangeSynced ? (
          <Btn
            label="Отправить в Exchange"
            icon="cloud-upload-outline"
            variant="secondary"
            size="sm"
            loading={syncing}
            onPress={() => onSyncToExchange(meeting)}
            fullWidth
          />
        ) : null}

        <View style={s.card}>
          <View style={s.infoRow}>
            <Ionicons name="calendar-outline" size={16} color={colors.accent} />
            <View style={s.flex1}>
              <Text style={s.infoPrimary}>
                {formatFullDateLabel(event.startAt, meeting.timezone)}
              </Text>
              <Text style={[s.infoSecondary, TABULAR_NUMS]}>
                {formatZonedHM(event.startAt, meeting.timezone)} –{" "}
                {formatZonedHM(event.endAt, meeting.timezone)}
                {(() => {
                  const dayOff = getZonedDayOffset(event.startAt, event.endAt, meeting.timezone);
                  return dayOff > 0 ? ` (+${dayOff} д.)` : "";
                })()} · {formatDurationRu(event.effectiveDurationMinutes)} ({meeting.timezone})
              </Text>
              {(() => {
                const localTz = getLocalTimezone();
                const localEquiv = formatLocalEquivalentTimeRange(
                  event.startAt,
                  event.endAt,
                  meeting.timezone,
                  localTz,
                );
                return localEquiv ? (
                  <Text style={[s.infoSecondary, TABULAR_NUMS]}>
                    Ваше время: {localEquiv} ({localTz})
                  </Text>
                ) : null;
              })()}
            </View>
          </View>
        </View>

        {event.effectiveDescription ? (
          <View style={s.card}>
            <Text style={s.sectionLabel}>Описание</Text>
            <Text style={s.descriptionText}>{event.effectiveDescription}</Text>
          </View>
        ) : null}

        {meeting.isParticipant || !meeting.isOrganizer ? (
          <View style={s.card}>
            <Text style={s.sectionLabel}>Ваш ответ (RSVP)</Text>
            <View style={s.rsvpRow}>
              {RSVP_ACTIONS.map((act) => (
                <Btn
                  key={act.status}
                  label={act.label}
                  size="xs"
                  variant={meeting.myRsvpStatus === act.status ? "primary" : "outline"}
                  disabled={rsvpBusy}
                  onPress={() => onUpdateRsvp(meeting.id, act.status)}
                  style={s.flex1}
                />
              ))}
            </View>
          </View>
        ) : null}

        <View style={s.card}>
          <Text style={s.sectionLabel}>Доступ и политики</Text>
          <Text style={s.policyText}>Гости: {guestAccessText}</Text>
          <Text style={s.policyText}>
            Запись: {ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}
          </Text>
          <Text style={s.policyText}>
            Транскрипция: {ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}
          </Text>
        </View>

        <MeetingParticipantsSection
          serverUrl={serverUrl}
          participants={meeting.participants}
          externalEmails={meeting.externalAttendeeEmails}
          optionalExternalEmails={meeting.optionalExternalAttendeeEmails}
        />

        {onOpenChat ||
        (meeting.canAccessRecordings && onOpenRecordings) ||
        (meeting.canAccessTranscript && onOpenTranscripts) ? (
          <View style={s.card}>
            <Text style={s.sectionLabel}>Материалы встречи</Text>
            <View style={s.actionsRow}>
              {onOpenChat ? (
                <Btn
                  label="Чат"
                  icon="chatbubble-outline"
                  variant="outline"
                  size="xs"
                  onPress={() => {
                    onClose();
                    onOpenChat(meeting.conversationId);
                  }}
                />
              ) : null}
              {meeting.canAccessRecordings && onOpenRecordings ? (
                <Btn
                  label="Записи"
                  icon="recording-outline"
                  variant="outline"
                  size="xs"
                  onPress={() => {
                    onClose();
                    onOpenRecordings(meeting.id);
                  }}
                />
              ) : null}
              {meeting.canAccessTranscript && onOpenTranscripts ? (
                <Btn
                  label="Расшифровка"
                  icon="document-text-outline"
                  variant="outline"
                  size="xs"
                  onPress={() => {
                    onClose();
                    onOpenTranscripts(meeting.id);
                  }}
                />
              ) : null}
            </View>
          </View>
        ) : null}

        {meeting.isOrganizer ? (
          <View style={s.card}>
            <Text style={s.sectionLabel}>Управление организатора</Text>
            <View style={s.actionsRow}>
              {onEditMeeting ? (
                <Btn
                  label="Редактировать"
                  icon="create-outline"
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    onClose();
                    onEditMeeting(meeting);
                  }}
                  style={s.flex1}
                />
              ) : null}
              <Btn
                label="Перенести"
                icon="swap-horizontal-outline"
                variant="secondary"
                size="sm"
                onPress={() => onOpenReschedule(event)}
                style={s.flex1}
              />
            </View>

            <View style={s.actionsRow}>
              {event.isRecurring ? (
                <Btn
                  label="Отменить встречу"
                  icon="close-circle-outline"
                  variant="danger"
                  size="xs"
                  onPress={() => setConfirmMode("occurrence")}
                  style={s.flex1}
                />
              ) : null}
              <Btn
                label={event.isRecurring ? "Удалить всю серию" : "Удалить встречу"}
                icon="trash-outline"
                variant="danger"
                size="xs"
                onPress={() => setConfirmMode("series")}
                style={s.flex1}
              />
            </View>

            {confirmMode ? (
              <View style={s.confirmBox}>
                <Text style={s.confirmTitle}>
                  {confirmMode === "occurrence"
                    ? "Отменить только выбранный экземпляр серии?"
                    : event.isRecurring
                      ? "Удалить всю серию повторяющихся встреч?"
                      : "Удалить встречу безвозвратно?"}
                </Text>
                {exchangeConnected && meeting.exchangeSynced ? (
                  <SwitchRow
                    label="Уведомить участников в Exchange"
                    value={notifyExchange}
                    onValueChange={setNotifyExchange}
                  />
                ) : null}
                <View style={s.actionsRow}>
                  <Btn
                    label="Назад"
                    variant="outline"
                    size="xs"
                    onPress={() => setConfirmMode(null)}
                    style={s.flex1}
                  />
                  <Btn
                    label="Подтвердить"
                    variant="danger"
                    size="xs"
                    loading={deleting}
                    onPress={() => {
                      if (confirmMode === "occurrence") {
                        void onCancelOccurrence(meeting.id, {
                          originalStartAt: event.originalStartAt,
                          occurrenceIndex: event.occurrenceIndex,
                          notifyAttendees: notifyMode,
                        });
                      } else {
                        void onDeleteMeeting(meeting.id, notifyMode);
                      }
                    }}
                    style={s.flex1}
                  />
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 12 },
  flex1: { flex: 1 },
  badgesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 12,
    gap: 8,
  },
  infoRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  infoPrimary: {
    color: colors.text,
    fontSize: 13.5,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  infoSecondary: { color: colors.textMuted, fontSize: 12.5, lineHeight: 17 },
  sectionLabel: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  descriptionText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  rsvpRow: { flexDirection: "row", gap: 6 },
  policyText: { color: colors.textMuted, fontSize: 12.5 },
  confirmBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
    padding: 10,
    gap: 8,
  },
  confirmTitle: { color: colors.dangerText, fontSize: 12.5, fontWeight: "700" },
}));
