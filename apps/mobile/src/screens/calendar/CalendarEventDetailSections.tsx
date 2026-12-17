import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeCalendarAttendeeDTO,
  type ExchangeExternalEventDTO,
  formatExternalRsvpStatus,
  formatTimeHM,
  getLocalTimezone,
  getZonedDayOffset,
  groupExternalAttendees,
  type MeetingParticipantDTO,
  type MeetingRsvpStatus,
  RSVP_META,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { routeInAppLink } from "../../lib/inAppLinks";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, copyText, createThemedStyles, ModalSheet } from "../../ui";
import { EmailHtmlWebView } from "../mail/EmailHtmlWebView";

export function formatFullDateLabel(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleDateString("ru-RU", {
    ...(timeZone ? { timeZone } : {}),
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

function ExternalAttendeeGroup({
  title,
  attendees,
  organizerEmail,
  serverUrl,
  showHeading,
}: {
  title: string;
  attendees: ExchangeCalendarAttendeeDTO[];
  organizerEmail: string | null;
  serverUrl: string;
  showHeading: boolean;
}) {
  const s = useStyles();
  if (attendees.length === 0) return null;
  const normOrg = organizerEmail?.trim().toLowerCase() ?? "";
  const seen = new Map<string, number>();

  return (
    <View style={s.groupSection}>
      {showHeading ? (
        <Text style={s.subGroupLabel}>
          {title} ({attendees.length})
        </Text>
      ) : null}
      <View style={s.stack}>
        {attendees.map((att) => {
          const base = `${att.email || att.name || "attendee"}-${att.type ?? ""}-${att.responseType ?? ""}`;
          const count = seen.get(base) ?? 0;
          seen.set(base, count + 1);
          const displayLabel = att.name || att.email;
          const rsvp = formatExternalRsvpStatus(att.responseType);
          const isOrganizer =
            (Boolean(normOrg) && att.email.trim().toLowerCase() === normOrg) ||
            att.responseType?.trim().toLowerCase() === "organizer";
          return (
            <View key={`${base}#${count}`} style={s.attRow}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={displayLabel}
                size={28}
                fontSize={11}
              />
              <View style={s.flex1}>
                <Text style={s.attName} numberOfLines={1}>
                  {displayLabel}
                  {isOrganizer ? " · Организатор" : ""}
                </Text>
                {att.email && att.name && att.name !== att.email ? (
                  <Text style={s.attSub} numberOfLines={1}>
                    {att.email}
                  </Text>
                ) : null}
              </View>
              {att.responseType && !isOrganizer ? (
                <Badge size="xs" tone={rsvp.tone} label={rsvp.label} />
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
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
  const [copiedEmails, setCopiedEmails] = useState(false);
  const [plainOnly, setPlainOnly] = useState(false);

  const eventId = externalEvent.id;
  useEffect(() => {
    if (!eventId) return;
    setCopiedLoc(false);
    setCopiedEmails(false);
    setPlainOnly(false);
  }, [eventId]);

  const grouped = useMemo(
    () => groupExternalAttendees(externalEvent.attendees),
    [externalEvent.attendees],
  );
  const hasMultipleGroups =
    [grouped.required.length > 0, grouped.optional.length > 0, grouped.resources.length > 0].filter(
      Boolean,
    ).length > 1;
  const loc = externalEvent.location?.trim() ?? "";
  const isUrl = /^https?:\/\//i.test(loc);
  const myRsvp = externalEvent.myResponseType
    ? formatExternalRsvpStatus(externalEvent.myResponseType)
    : null;
  const hasHtml = Boolean(externalEvent.bodyHtml?.trim());
  const hasBody = Boolean(
    externalEvent.bodyHtml?.trim() ||
      externalEvent.bodyText?.trim() ||
      externalEvent.bodyPreview?.trim(),
  );

  return (
    <ModalSheet
      visible
      onClose={onClose}
      scrollable
      title={externalEvent.subject}
      subtitle="Событие Outlook / Exchange"
      testID="calendar-external-event-sheet"
    >
      <View style={s.body}>
        <View style={s.badges}>
          <Badge size="xs" tone="cyan" icon="calendar-outline" label="Outlook / Exchange" />
          {externalEvent.isAllDay ? <Badge size="xs" tone="neutral" label="Весь день" /> : null}
          {externalEvent.isRecurring ? <Badge size="xs" tone="accent" label="Повтор" /> : null}
          {myRsvp ? (
            <Badge size="xs" tone={myRsvp.tone} label={`Мой ответ: ${myRsvp.label}`} />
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
                  : `${formatTimeHM(new Date(externalEvent.startAt))} – ${formatTimeHM(new Date(externalEvent.endAt))}${(() => {
                      const dayOff = getZonedDayOffset(
                        externalEvent.startAt,
                        externalEvent.endAt,
                        getLocalTimezone(),
                      );
                      return dayOff > 0 ? ` (+${dayOff} д.)` : "";
                    })()}`}
              </Text>
            </View>
          </View>

          {externalEvent.organizerName || externalEvent.organizerEmail ? (
            <View style={s.row}>
              <Ionicons name="person-outline" size={16} color={colors.textMuted} />
              <Text style={[s.sub, s.flex1]} numberOfLines={2}>
                Организатор: {externalEvent.organizerName ?? externalEvent.organizerEmail}
                {externalEvent.organizerName &&
                externalEvent.organizerEmail &&
                externalEvent.organizerName !== externalEvent.organizerEmail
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

        <View style={s.card} testID="calendar-external-event-body">
          <View style={s.sectionHeaderRow}>
            <Text style={s.label}>Текст письма</Text>
            {hasHtml ? (
              <Pressable onPress={() => setPlainOnly((v) => !v)} style={s.miniToggle}>
                <Text style={s.miniToggleText}>{plainOnly ? "HTML" : "Текст"}</Text>
              </Pressable>
            ) : null}
          </View>
          {hasBody ? (
            <EmailHtmlWebView
              key={`${externalEvent.id}-${plainOnly ? "text" : "html"}`}
              serverUrl={serverUrl}
              token=""
              messageId={`cal-ext-${externalEvent.id}`}
              bodyHtml={plainOnly ? null : (externalEvent.bodyHtml ?? null)}
              bodyText={externalEvent.bodyText ?? null}
              bodyPreview={externalEvent.bodyPreview}
              fromEmail={externalEvent.organizerEmail}
              autoLoadExternalImages={false}
              readerTheme="auto"
              collapseQuotedText={true}
            />
          ) : (
            <Text style={s.emptyNote}>В приглашении нет текста письма</Text>
          )}
        </View>

        <View style={s.card} testID="calendar-external-event-attendees">
          <View style={s.sectionHeaderRow}>
            <Text style={s.label}>Участники ({grouped.total})</Text>
            {grouped.allEmails.length > 0 ? (
              <Pressable
                onPress={() => {
                  void copyText(grouped.allEmails.join("; ")).then((ok) => {
                    if (ok) {
                      setCopiedEmails(true);
                      setTimeout(() => setCopiedEmails(false), 1500);
                    }
                  });
                }}
                style={s.miniToggle}
              >
                <Text style={s.miniToggleText}>
                  {copiedEmails ? "Скопировано" : `Email (${grouped.allEmails.length})`}
                </Text>
              </Pressable>
            ) : null}
          </View>
          {grouped.total > 0 ? (
            <View style={s.groupsWrap}>
              <ExternalAttendeeGroup
                title="Обязательные"
                attendees={grouped.required}
                organizerEmail={externalEvent.organizerEmail}
                serverUrl={serverUrl}
                showHeading={hasMultipleGroups}
              />
              <ExternalAttendeeGroup
                title="Необязательные"
                attendees={grouped.optional}
                organizerEmail={externalEvent.organizerEmail}
                serverUrl={serverUrl}
                showHeading={true}
              />
              <ExternalAttendeeGroup
                title="Переговорные и ресурсы"
                attendees={grouped.resources}
                organizerEmail={externalEvent.organizerEmail}
                serverUrl={serverUrl}
                showHeading={true}
              />
            </View>
          ) : (
            <Text style={s.emptyNote}>Список участников не указан</Text>
          )}
        </View>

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
  optionalExternalEmails = [],
}: {
  serverUrl: string;
  participants: MeetingParticipantDTO[];
  externalEmails: string[];
  optionalExternalEmails?: string[];
}) {
  const s = useStyles();
  const sortedParticipants = [...participants].sort(
    (a, b) => Number(Boolean(a.isOptional)) - Number(Boolean(b.isOptional)),
  );
  const totalCount = participants.length + externalEmails.length + optionalExternalEmails.length;
  return (
    <View style={s.card}>
      <Text style={s.label}>Участники ({totalCount})</Text>
      <View style={s.stack}>
        {sortedParticipants.map((p) => (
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
                {p.isOptional ? " · Необязательный" : ""}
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
        {optionalExternalEmails.map((email) => (
          <View key={`opt-${email}`} style={s.attRow}>
            <MobileUserAvatar serverUrl={serverUrl} displayName={email} size={28} fontSize={11} />
            <Text style={[s.attName, s.flex1]} numberOfLines={1}>
              {email}
            </Text>
            <Badge size="xs" tone="warning" label="Необяз." />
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
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  miniToggle: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  miniToggleText: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
  emptyNote: { color: colors.textDim, fontSize: 12.5 },
  groupsWrap: { gap: 12 },
  groupSection: { gap: 6 },
  subGroupLabel: {
    color: colors.textMuted,
    fontSize: 10.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  stack: { gap: 8 },
  attRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  attName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  attSub: { color: colors.textDim, fontSize: 11.5 },
  hint: { color: colors.textDim, fontSize: 12, textAlign: "center", paddingTop: 4 },
}));
