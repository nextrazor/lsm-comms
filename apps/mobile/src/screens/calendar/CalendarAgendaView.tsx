import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ACCESS_POLICY_LABELS_RU,
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  formatDurationRu,
  formatRecurrenceSummary,
  formatTimeHM,
  type MeetingSummary,
  toDateKey,
} from "@lsm/shared/client";
import { useMemo } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, EmptyState, PERF_FLATLIST_PROPS } from "../../ui";

type AgendaItem =
  | { kind: "lsm"; startMs: number; ev: CalendarEventDTO }
  | { kind: "outlook"; startMs: number; ext: ExchangeExternalEventDTO };

interface AgendaGroup {
  dateKey: string;
  date: Date;
  items: AgendaItem[];
}

export interface CalendarAgendaViewProps {
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  copiedMeetingId: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectEvent: (ev: CalendarEventDTO) => void;
  onSelectExternalEvent: (ext: ExchangeExternalEventDTO) => void;
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onCopyLink: (meeting: MeetingSummary) => void;
  onCreateMeeting: () => void;
}

export function CalendarAgendaView({
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  copiedMeetingId,
  refreshing,
  onRefresh,
  onSelectEvent,
  onSelectExternalEvent,
  onJoinMeeting,
  onCopyLink,
  onCreateMeeting,
}: CalendarAgendaViewProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const todayKey = toDateKey(new Date());

  const groups = useMemo<AgendaGroup[]>(() => {
    const byKey = new Map<string, AgendaItem[]>();
    for (const ev of events) {
      const d = new Date(ev.startAt);
      const k = toDateKey(d);
      byKey.set(k, [...(byKey.get(k) ?? []), { kind: "lsm", startMs: d.getTime(), ev }]);
    }
    for (const ext of externalEvents) {
      if (ext.isCancelled) continue;
      const d = new Date(ext.startAt);
      const k = toDateKey(d);
      byKey.set(k, [...(byKey.get(k) ?? []), { kind: "outlook", startMs: d.getTime(), ext }]);
    }
    return [...byKey.entries()]
      .map(([dateKey, items]) => {
        items.sort((a, b) => a.startMs - b.startMs);
        const [y, m, d] = dateKey.split("-").map(Number);
        return {
          dateKey,
          date: new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1),
          items,
        };
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [events, externalEvents]);

  return (
    <FlatList
      {...PERF_FLATLIST_PROPS}
      testID="calendar-agenda-list"
      data={groups}
      keyExtractor={(g) => g.dateKey}
      refreshing={refreshing}
      onRefresh={onRefresh}
      contentContainerStyle={groups.length === 0 ? s.emptyGrow : s.listContent}
      ListEmptyComponent={
        <View style={s.emptyOuter}>
          <EmptyState
            icon="calendar-outline"
            title="Нет запланированных встреч"
            description="Создайте встречу с расписанием, участниками и правилами доступа к записи и транскрибации."
            primaryAction={{
              label: "Запланировать встречу",
              icon: "add",
              onPress: onCreateMeeting,
            }}
          />
        </View>
      }
      renderItem={({ item: group }) => {
        const isToday = group.dateKey === todayKey;
        const dayTitle = group.date.toLocaleDateString("ru-RU", {
          weekday: "short",
          day: "2-digit",
          month: "long",
        });

        return (
          <View style={s.groupWrap}>
            <View style={s.dayHeader}>
              <View style={[s.dayPill, isToday && s.dayPillToday]}>
                <Text style={[s.dayPillText, isToday && s.dayPillTodayText]}>{dayTitle}</Text>
              </View>
              {isToday ? <Text style={s.todayLabel}>Сегодня</Text> : null}
            </View>

            <View style={s.cardsStack}>
              {group.items.map((item) => {
                if (item.kind === "outlook") {
                  const ext = item.ext;
                  const selected = selectedExternalEventId === ext.id;
                  return (
                    <Pressable
                      key={`ext-${ext.id}`}
                      onPress={() => onSelectExternalEvent(ext)}
                      style={[s.card, s.outlookCard, selected && s.outlookSelected]}
                    >
                      <View style={s.cardTopRow}>
                        <Text style={[s.outlookTime, TABULAR_NUMS]}>
                          {formatTimeHM(new Date(ext.startAt))} –{" "}
                          {formatTimeHM(new Date(ext.endAt))}
                        </Text>
                        <Badge size="xs" tone="cyan" label="Outlook / Exchange" />
                      </View>
                      <Text style={s.cardTitle}>{ext.subject}</Text>
                      {ext.location ? (
                        <View style={s.metaLine}>
                          <Ionicons name="location-outline" size={13} color={colors.cyanText} />
                          <Text style={s.metaText} numberOfLines={1}>
                            {ext.location}
                          </Text>
                        </View>
                      ) : null}
                      {ext.bodyText || ext.bodyPreview ? (
                        <Text style={s.previewText} numberOfLines={2}>
                          {ext.bodyText || ext.bodyPreview}
                        </Text>
                      ) : null}
                      {ext.attendees.length > 0 || ext.organizerName || ext.organizerEmail ? (
                        <View style={s.metaChips}>
                          {ext.attendees.length > 0 ? (
                            <View style={s.metaLine}>
                              <Ionicons name="people-outline" size={13} color={colors.cyanText} />
                              <Text style={s.metaText}>{ext.attendees.length} уч.</Text>
                            </View>
                          ) : null}
                          {ext.organizerName || ext.organizerEmail ? (
                            <Text style={s.metaText} numberOfLines={1}>
                              Организатор: {ext.organizerName || ext.organizerEmail}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                    </Pressable>
                  );
                }

                const ev = item.ev;
                const selected = selectedOccurrenceId === ev.occurrenceId;
                const copied = copiedMeetingId === ev.meeting.id;
                const participantCount = Math.max(
                  1,
                  ev.meeting.participants.length +
                    (ev.meeting.externalAttendeeEmails?.length ?? 0) +
                    (ev.meeting.optionalExternalAttendeeEmails?.length ?? 0),
                );
                const guestLabel = ev.meeting.allowExternalGuests
                  ? ev.meeting.lobbyEnabled
                    ? "Внешние (лобби)"
                    : "Внешние разрешены"
                  : "Только сотрудники";

                return (
                  <Pressable
                    key={ev.occurrenceId}
                    onPress={() => onSelectEvent(ev)}
                    style={[s.card, selected && s.cardSelected]}
                  >
                    <View style={s.cardTopRow}>
                      <Text style={[s.lsmTime, TABULAR_NUMS]}>
                        {formatTimeHM(new Date(ev.startAt))} – {formatTimeHM(new Date(ev.endAt))} ·{" "}
                        {formatDurationRu(ev.effectiveDurationMinutes)}
                      </Text>
                      <View style={s.badgesRow}>
                        {ev.isModifiedOccurrence ? (
                          <Badge size="xs" tone="warning" label="Перенесена" />
                        ) : null}
                        {ev.isRecurring ? (
                          <Badge
                            size="xs"
                            tone="accent"
                            icon="repeat"
                            label={formatRecurrenceSummary(
                              ev.meeting.recurrence,
                              ev.meeting.scheduledAt,
                            )}
                          />
                        ) : null}
                      </View>
                    </View>

                    <Text style={s.cardTitle}>{ev.effectiveTitle}</Text>

                    {ev.effectiveDescription ? (
                      <Text style={s.previewText} numberOfLines={2}>
                        {ev.effectiveDescription}
                      </Text>
                    ) : null}

                    <View style={s.metaChips}>
                      <View style={s.metaLine}>
                        <Ionicons name="people-outline" size={13} color={colors.textMuted} />
                        <Text style={s.metaText}>{participantCount} уч.</Text>
                      </View>
                      <View style={s.metaLine}>
                        <Ionicons
                          name={
                            ev.meeting.allowExternalGuests ? "globe-outline" : "lock-closed-outline"
                          }
                          size={13}
                          color={
                            ev.meeting.allowExternalGuests ? colors.successText : colors.warningText
                          }
                        />
                        <Text style={s.metaText}>{guestLabel}</Text>
                      </View>
                      <Text style={s.metaText}>
                        Запись: {ACCESS_POLICY_LABELS_RU[ev.meeting.recordingAccess]}
                      </Text>
                    </View>

                    <View style={s.actionsRow}>
                      <Btn
                        label="Войти"
                        icon="videocam"
                        size="sm"
                        onPress={() => onJoinMeeting(ev.meeting)}
                        style={s.flex1}
                      />
                      <Btn
                        label={copied ? "Скопировано" : "Ссылка"}
                        icon={copied ? "checkmark" : "copy-outline"}
                        variant="outline"
                        size="sm"
                        onPress={() => onCopyLink(ev.meeting)}
                      />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      }}
    />
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1 },
  listContent: { padding: 12, paddingBottom: 28, gap: 16 },
  emptyGrow: { flexGrow: 1 },
  emptyOuter: { flex: 1, justifyContent: "center", paddingHorizontal: 16 },
  groupWrap: { gap: 8 },
  dayHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  dayPill: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  dayPillToday: { backgroundColor: colors.accent, borderColor: colors.accent },
  dayPillText: { color: colors.text, fontSize: 12.5, fontWeight: "700" },
  dayPillTodayText: { color: "#ffffff" },
  todayLabel: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  cardsStack: { gap: 8 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 13,
    gap: 8,
  },
  cardSelected: { borderColor: colors.accent, backgroundColor: colors.surfaceElevated },
  outlookCard: {
    borderColor: colors.cyanBorder,
    backgroundColor: colors.surfaceSubtle,
  },
  outlookSelected: { borderColor: colors.cyan, backgroundColor: colors.cyanSurface },
  cardTopRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  lsmTime: { color: colors.primaryText, fontSize: 12, fontWeight: "700" },
  outlookTime: { color: colors.cyanText, fontSize: 12, fontWeight: "700" },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  previewText: { color: colors.textSecondary, fontSize: 12.5, lineHeight: 17 },
  metaChips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
  metaLine: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { color: colors.textMuted, fontSize: 11.5 },
  actionsRow: { flexDirection: "row", gap: 8, paddingTop: 2 },
}));
