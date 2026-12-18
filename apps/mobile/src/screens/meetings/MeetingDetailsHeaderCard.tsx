import { formatRecurrenceSummary, type MeetingSummary } from "@lsm/shared/client";
import { Share, Text, View } from "react-native";
import { Badge, Btn, copyText, createThemedStyles } from "../../ui";
import { getMeetingParticipantCountLabel } from "../meetingScheduleUi";

interface MeetingDetailsHeaderCardProps {
  meeting: MeetingSummary;
  shareUrl: string;
  copied: boolean;
  onCopied: () => void;
  isEnded: boolean;
  isTooEarly: boolean;
  statusText: string;
  canManage: boolean;
  canEdit: boolean;
  busyAction: boolean;
  hideMeetingActions: boolean;
  onOpenPreJoin: (meeting: MeetingSummary) => void;
  onOpenMeetingChat: (meeting: MeetingSummary) => void;
  onEditMeeting: (meeting: MeetingSummary) => void;
  onOpenReschedule: () => void;
  onEndMeeting: () => void;
  onDeleteMeeting: () => void;
}

export function MeetingDetailsHeaderCard({
  meeting,
  shareUrl,
  copied,
  onCopied,
  isEnded,
  isTooEarly,
  statusText,
  canManage,
  canEdit,
  busyAction,
  hideMeetingActions,
  onOpenPreJoin,
  onOpenMeetingChat,
  onEditMeeting,
  onOpenReschedule,
  onEndMeeting,
  onDeleteMeeting,
}: MeetingDetailsHeaderCardProps) {
  const s = useStyles();

  return (
    <>
      <View style={s.badgesRow}>
        {meeting.callKind === "direct_call" ? (
          <Badge tone="success" icon="call-outline" label="Звонок 1-на-1" />
        ) : null}
        <Badge
          tone={isEnded ? "neutral" : isTooEarly ? "warning" : "success"}
          label={meeting.callKind === "direct_call" && isEnded ? "Звонок завершён" : statusText}
        />
        {!meeting.allowExternalGuests && meeting.callKind !== "direct_call" ? (
          <Badge tone="accent" label="Внутр." />
        ) : null}
        {meeting.lobbyEnabled && meeting.callKind !== "direct_call" ? (
          <Badge tone="warning" label="Лобби" />
        ) : null}
        {meeting.recurrence && meeting.recurrence.frequency !== "none" ? (
          <Badge
            tone="violet"
            icon="repeat"
            label={formatRecurrenceSummary(
              meeting.recurrence,
              meeting.scheduledAt,
              meeting.timezone,
            )}
          />
        ) : null}
        <Badge
          tone="neutral"
          icon="people-outline"
          label={getMeetingParticipantCountLabel(meeting)}
        />
      </View>

      {meeting.description ? <Text style={s.descText}>{meeting.description}</Text> : null}

      {meeting.callKind === "direct_call" ? (
        !hideMeetingActions ? (
          <View style={s.primaryActions}>
            <Btn
              variant="secondary"
              icon="chatbubble-outline"
              label="Перейти в чат"
              onPress={() => onOpenMeetingChat(meeting)}
              style={{ flex: 1 }}
            />
          </View>
        ) : null
      ) : !hideMeetingActions ? (
        <View style={s.primaryActions}>
          <Btn
            variant="primary"
            icon="videocam"
            label="Войти в ВКС"
            disabled={isEnded}
            onPress={() => onOpenPreJoin(meeting)}
            style={{ flex: 2 }}
          />
          <Btn
            variant="secondary"
            icon={copied ? "checkmark" : "copy-outline"}
            label={copied ? "Готово" : "Ссылка"}
            onPress={() =>
              void copyText(shareUrl).then((ok) => {
                if (ok) onCopied();
              })
            }
            style={{ flex: 1 }}
          />
          <Btn
            variant="secondary"
            icon="share-outline"
            label="Подел."
            onPress={() =>
              void Share.share({
                title: meeting.title,
                message: `${meeting.title}\n${shareUrl}`,
              })
            }
          />
        </View>
      ) : null}

      {canManage && meeting.callKind !== "direct_call" && !hideMeetingActions ? (
        <View style={s.manageRow}>
          {canEdit ? (
            <Btn
              size="sm"
              variant="secondary"
              icon="settings-outline"
              label="Настройки"
              onPress={() => onEditMeeting(meeting)}
            />
          ) : null}
          {meeting.scheduledAt ? (
            <Btn
              size="sm"
              variant="secondary"
              icon="calendar-outline"
              label="Перенести"
              onPress={onOpenReschedule}
            />
          ) : null}
          {meeting.status !== "ended" ? (
            <Btn
              size="sm"
              variant="danger"
              label="Завершить"
              loading={busyAction}
              onPress={onEndMeeting}
            />
          ) : null}
          {canEdit ? (
            <Btn
              size="sm"
              variant="ghost"
              icon="trash-outline"
              label="Удалить"
              loading={busyAction}
              onPress={onDeleteMeeting}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  descText: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  primaryActions: { flexDirection: "row", gap: 8 },
  manageRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
}));
