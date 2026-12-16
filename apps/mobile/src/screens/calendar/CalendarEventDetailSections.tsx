import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeExternalEventDTO,
  formatTimeHM,
  type MeetingParticipantDTO,
  type MeetingRsvpStatus,
  RSVP_META,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { routeInAppLink } from "../../lib/inAppLinks";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, copyText, createThemedStyles, ModalSheet } from "../../ui";

const EXTERNAL_RSVP_LABELS: Record<string, string> = {
  accept: "Принято",
  accepted: "Принято",
  tentative: "Под вопросом",
  decline: "Отклонено",
  declined: "Отклонено",
  organizer: "Организатор",
  unknown: "Без ответа",
  noresponsereceived: "Без ответа",
};

function formatExternalRsvp(raw: string | null | undefined): string {
  if (!raw) return "Без ответа";
  return EXTERNAL_RSVP_LABELS[raw.trim().toLowerCase()] ?? raw;
}

export function formatFullDateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function rsvpTone(status: MeetingRsvpStatus): "success" | "warning" | "danger" | "neutral" {
  if (status === "accepted") return "success";
  if (status === "tentative") return "warning";
  if (status === "declined") return "danger";
  return "neutral";
}

export function ExternalCalendarEventSheet({
  externalEvent,
  serverUrl,
  onClose,
}: {
  externalEvent: ExchangeExternalEventDTO;
  serverUrl: string;
  onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [copiedLoc, setCopiedLoc] = useState(false);

  useEffect(() => {
    setCopiedLoc(false);
  }, []);

  const loc = externalEvent.location?.trim() ?? "";
  const isUrl = /^https?:\/\//i.test(loc);

  return (
    <ModalSheet
      visible
      onClose={onClose}
      title={externalEvent.subject}
      subtitle="Событие Outlook / Exchange"
      testID="calendar-external-event-sheet"
    >
      <View style={s.body}>
        <View style={s.badges}>
          <Badge size="xs" tone="cyan" icon="calendar-outline" label="Outlook / Exchange" />
          {externalEvent.isAllDay ? <Badge size="xs" tone="neutral" label="Весь день" /> : null}
          {externalEvent.isRecurring ? <Badge size="xs" tone="accent" label="Повтор" /> : null}
          {externalEvent.myResponseType ? (
            <Badge
              size="xs"
              tone="neutral"
              label={`Мой ответ: ${formatExternalRsvp(externalEvent.myResponseType)}`}
            />
          ) : null}
        </View>

        <View style={s.card}>
          <View style={s.row}>
            <Ionicons name="time-outline" size={16} color={colors.cyanText} />
            <View style={s.flex1}>
              <Text style={s.primary}>{formatFullDateLabel(externalEvent.startAt)}</Text>
              <Text style={[s.sub, TABULAR_NUMS]}>
                {externalEvent.isAllDay
                  ? "Весь день"
                  : `${formatTimeHM(new Date(externalEvent.startAt))} – ${formatTimeHM(new Date(externalEvent.endAt))}`}
              </Text>
            </View>
          </View>

          {externalEvent.organizerName || externalEvent.organizerEmail ? (
            <View style={s.row}>
              <Ionicons name="person-outline" size={16} color={colors.textMuted} />
              <Text style={s.sub} numberOfLines={2}>
                Организатор: {externalEvent.organizerName ?? externalEvent.organizerEmail}
                {externalEvent.organizerName && externalEvent.organizerEmail
                  ? ` (${externalEvent.organizerEmail})`
                  : ""}
              </Text>
            </View>
          ) : null}

          {loc ? (
            <Pressable
              onPress={() => {
                if (isUrl) {
                  if (routeInAppLink(loc)) return;
                  void Linking.openURL(loc).catch(() => {});
                  return;
                }
                void copyText(loc).then((ok) => {
                  if (ok) {
                    setCopiedLoc(true);
                    setTimeout(() => setCopiedLoc(false), 1500);
                  }
                });
              }}
              style={s.row}
            >
              <Ionicons
                name={isUrl ? "link-outline" : "location-outline"}
                size={16}
                color={colors.accent}
              />
              <Text style={[s.link, s.flex1]} numberOfLines={2}>
                {copiedLoc ? "Скопировано!" : loc}
              </Text>
              <Ionicons
                name={isUrl ? "open-outline" : "copy-outline"}
                size={14}
                color={colors.textDim}
              />
            </Pressable>
          ) : null}
        </View>

        {externalEvent.bodyPreview ? (
          <View style={s.card}>
            <Text style={s.label}>Описание</Text>
            <Text style={s.desc}>{externalEvent.bodyPreview}</Text>
          </View>
        ) : null}

        {externalEvent.attendees.length > 0 ? (
          <View style={s.card}>
            <Text style={s.label}>Участники ({externalEvent.attendees.length})</Text>
            <View style={s.stack}>
              {externalEvent.attendees.map((att) => (
                <View key={`${att.email}-${att.name}`} style={s.attRow}>
                  <MobileUserAvatar
                    serverUrl={serverUrl}
                    displayName={att.name || att.email}
                    size={28}
                    fontSize={11}
                  />
                  <View style={s.flex1}>
                    <Text style={s.attName} numberOfLines={1}>
                      {att.name || att.email}
                    </Text>
                    <Text style={s.attSub} numberOfLines={1}>
                      {att.email}
                    </Text>
                  </View>
                  <Badge size="xs" tone="neutral" label={formatExternalRsvp(att.responseType)} />
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <Text style={s.hint}>
          Событие синхронизировано из Exchange в режиме чтения. Редактирование доступно в Outlook.
        </Text>
      </View>
    </ModalSheet>
  );
}

export function MeetingParticipantsSection({
  serverUrl,
  participants,
  externalEmails,
}: {
  serverUrl: string;
  participants: MeetingParticipantDTO[];
  externalEmails: string[];
}) {
  const s = useStyles();
  return (
    <View style={s.card}>
      <Text style={s.label}>Участники ({participants.length + externalEmails.length})</Text>
      <View style={s.stack}>
        {participants.map((p) => (
          <View key={p.userId} style={s.attRow}>
            <MobileUserAvatar
              serverUrl={serverUrl}
              displayName={p.displayName}
              avatarUrl={p.avatarUrl}
              size={28}
              fontSize={11}
            />
            <View style={s.flex1}>
              <Text style={s.attName} numberOfLines={1}>
                {p.displayName}
                {p.role === "organizer"
                  ? " · Организатор"
                  : p.role === "moderator"
                    ? " · Модератор"
                    : ""}
              </Text>
              {p.email ? (
                <Text style={s.attSub} numberOfLines={1}>
                  {p.email}
                </Text>
              ) : null}
            </View>
            <Badge size="xs" tone={rsvpTone(p.rsvpStatus)} label={RSVP_META[p.rsvpStatus].label} />
          </View>
        ))}
        {externalEmails.map((email) => (
          <View key={email} style={s.attRow}>
            <MobileUserAvatar serverUrl={serverUrl} displayName={email} size={28} fontSize={11} />
            <Text style={[s.attName, s.flex1]} numberOfLines={1}>
              {email}
            </Text>
            <Badge size="xs" tone="cyan" label="Внешний" />
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 12 },
  flex1: { flex: 1 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 12,
    gap: 8,
  },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  primary: { color: colors.text, fontSize: 13.5, fontWeight: "700", textTransform: "capitalize" },
  sub: { color: colors.textMuted, fontSize: 12.5, lineHeight: 17 },
  link: { color: colors.accent, fontSize: 12.5, fontWeight: "600" },
  label: {
    color: colors.textDim,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  desc: { color: colors.text, fontSize: 13, lineHeight: 19 },
  stack: { gap: 8 },
  attRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  attName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  attSub: { color: colors.textDim, fontSize: 11.5 },
  hint: { color: colors.textDim, fontSize: 12, textAlign: "center", paddingTop: 4 },
}));
