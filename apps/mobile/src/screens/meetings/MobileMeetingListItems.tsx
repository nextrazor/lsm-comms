import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatCallDurationShort,
  formatMeetingCountdownLabel,
  formatMeetingRelativeDay,
  formatMeetingTimeHM,
  formatRecurrenceSummary,
  isRecurringMeeting,
  type MeetingListEntry,
  type MeetingSummary,
} from "@lsm/shared/client";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles } from "../../ui";

function getTotalParticipantsCount(m: MeetingSummary): number {
  return (
    m.participants.length +
    (m.externalAttendeeEmails?.length ?? 0) +
    (m.optionalExternalAttendeeEmails?.length ?? 0)
  );
}

function formatShortDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}м`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}ч ${m}м` : `${h}ч`;
}

function ArtifactBadges({ meeting }: { meeting: MeetingSummary }) {
  const s = useStyles();
  const art = meeting.artifactSummary;
  if (!art?.hasArtifacts) return null;
  return (
    <View style={s.artifactsRow}>
      {art.recordingCount > 0 ? (
        <Badge
          size="xs"
          tone="accent"
          icon="film-outline"
          label={art.recordingCount > 1 ? `${art.recordingCount} зап.` : "Запись"}
        />
      ) : null}
      {art.hasTranscript ? (
        <Badge size="xs" tone="violet" icon="document-text-outline" label="Итоги" />
      ) : null}
      {art.whiteboardCount > 0 ? (
        <Badge
          size="xs"
          tone="success"
          icon="easel-outline"
          label={art.whiteboardCount > 1 ? `${art.whiteboardCount} доски` : "Доска"}
        />
      ) : null}
      {art.chatMessageCount > 0 ? (
        <Badge
          size="xs"
          tone="neutral"
          icon="chatbubble-outline"
          label={String(art.chatMessageCount)}
        />
      ) : null}
    </View>
  );
}

export function MobileActiveNowRow({
  entry,
  timezone,
  onPress,
  onJoin,
}: {
  entry: MeetingListEntry;
  timezone: string;
  onPress: () => void;
  onJoin: () => void;
}) {
  const s = useStyles();
  const m = entry.meeting;
  const startedHM = formatMeetingTimeHM(m.createdAt, timezone);
  const partCount = getTotalParticipantsCount(m);
  return (
    <Pressable onPress={onPress} style={[s.card, s.activeCard]}>
      <View style={s.rowMain}>
        <View style={s.liveDot} />
        <View style={s.contentCol}>
          <Text style={s.title} numberOfLines={1}>
            {entry.effectiveTitle}
          </Text>
          <View style={s.subRow}>
            <Text style={s.liveSub} numberOfLines={1}>
              Идёт с {startedHM}
            </Text>
            {partCount > 0 ? <Text style={s.dimSub}>·</Text> : null}
            {partCount > 0 ? (
              <Text style={s.sub} numberOfLines={1}>
                {partCount} уч.
              </Text>
            ) : null}
          </View>
        </View>
        <Btn size="xs" variant="primary" icon="videocam" label="Войти" onPress={onJoin} />
      </View>
    </Pressable>
  );
}

export function MobileTodayMeetingRow({
  entry,
  isNewHighlighted,
  timezone,
  onPress,
  onJoin,
}: {
  entry: MeetingListEntry;
  isNewHighlighted: boolean;
  timezone: string;
  onPress: () => void;
  onJoin: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const m = entry.meeting;
  const startHM = formatMeetingTimeHM(entry.effectiveStartAt, timezone);
  const countdown = formatMeetingCountdownLabel(entry);
  const recurring = isRecurringMeeting(m);
  const partCount = getTotalParticipantsCount(m);
  const accentColor = entry.isLiveNow
    ? colors.success
    : entry.isOpenForJoin
      ? colors.accent
      : colors.borderStrong;

  return (
    <Pressable
      onPress={onPress}
      style={[s.card, isNewHighlighted && { borderColor: colors.warningBorder, borderWidth: 1.5 }]}
    >
      <View style={s.rowMain}>
        <View style={s.timeCol}>
          <Text
            style={[
              s.timeText,
              entry.isLiveNow
                ? { color: colors.successText }
                : entry.isOpenForJoin
                  ? { color: colors.accent }
                  : null,
            ]}
          >
            {startHM}
          </Text>
          <Text style={s.durText}>{formatShortDuration(entry.effectiveDurationMinutes)}</Text>
        </View>
        <View style={[s.railBar, { backgroundColor: accentColor }]} />
        <View style={s.contentCol}>
          <View style={s.titleLine}>
            <Text style={s.title} numberOfLines={1}>
              {entry.effectiveTitle}
            </Text>
            {recurring ? <Ionicons name="repeat" size={13} color={colors.textMuted} /> : null}
            {!m.allowExternalGuests ? (
              <Ionicons name="lock-closed-outline" size={12} color={colors.textMuted} />
            ) : null}
            {isNewHighlighted ? <Badge size="xs" tone="warning" label="Новая" /> : null}
          </View>
          <View style={s.subRow}>
            {entry.isLiveNow ? (
              <View style={s.liveInline}>
                <View style={s.liveInlineDot} />
                <Text style={s.liveSub} numberOfLines={1}>
                  Идёт
                </Text>
              </View>
            ) : countdown ? (
              <Text
                numberOfLines={1}
                style={[
                  s.sub,
                  { flexShrink: 0 },
                  entry.isOpenForJoin && { color: colors.accent, fontWeight: "600" },
                ]}
              >
                {countdown}
              </Text>
            ) : null}
            {(entry.isLiveNow || countdown) && partCount > 0 ? (
              <Text style={s.dimSub}>·</Text>
            ) : null}
            {partCount > 0 ? (
              <Text style={s.sub} numberOfLines={1}>
                {partCount} уч.
              </Text>
            ) : null}
          </View>
        </View>
        {entry.isOpenForJoin ? (
          <Btn
            size="xs"
            variant={entry.isLiveNow ? "primary" : "secondary"}
            label="Войти"
            onPress={onJoin}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

export function MobileUpcomingMeetingRow({
  entry,
  isNewHighlighted,
  nowMs,
  timezone,
  onPress,
}: {
  entry: MeetingListEntry;
  isNewHighlighted: boolean;
  nowMs: number;
  timezone: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const m = entry.meeting;
  const day = formatMeetingRelativeDay(entry.effectiveStartAt, nowMs, timezone);
  const startHM = formatMeetingTimeHM(entry.effectiveStartAt, timezone);
  const recurring = isRecurringMeeting(m);
  const partCount = getTotalParticipantsCount(m);

  return (
    <Pressable
      onPress={onPress}
      style={[s.card, isNewHighlighted && { borderColor: colors.warningBorder, borderWidth: 1.5 }]}
    >
      <View style={s.rowMain}>
        <View style={s.upcomingDateCol}>
          <Text style={s.upcomingDay} numberOfLines={1}>
            {day}
          </Text>
          <Text style={s.upcomingTime}>{startHM}</Text>
        </View>
        <View style={s.contentCol}>
          <View style={s.titleLine}>
            <Text style={s.title} numberOfLines={1}>
              {entry.effectiveTitle}
            </Text>
            {recurring ? <Ionicons name="repeat" size={13} color={colors.textMuted} /> : null}
            {isNewHighlighted ? <Badge size="xs" tone="warning" label="Новая" /> : null}
          </View>
          <Text style={s.sub} numberOfLines={1}>
            {formatShortDuration(entry.effectiveDurationMinutes)}
            {partCount > 0 ? ` · ${partCount} уч.` : ""}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
      </View>
    </Pressable>
  );
}

export function MobileRecurringPoolRow({
  entry,
  canEdit,
  nowMs,
  timezone,
  onPress,
  onEdit,
}: {
  entry: MeetingListEntry;
  canEdit: boolean;
  nowMs: number;
  timezone: string;
  onPress: () => void;
  onEdit: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const m = entry.meeting;
  const cadence = formatRecurrenceSummary(m.recurrence, m.scheduledAt, m.timezone || timezone);
  const nextDay = entry.effectiveStartAt
    ? formatMeetingRelativeDay(entry.effectiveStartAt, nowMs, timezone)
    : null;
  const nextHM = entry.effectiveStartAt
    ? formatMeetingTimeHM(entry.effectiveStartAt, timezone)
    : null;
  const subMeta = [cadence, nextDay && nextHM ? `След.: ${nextDay}, ${nextHM}` : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={s.recurringRow}>
      <Pressable onPress={onPress} style={s.recurringMainPress}>
        <Text style={s.title} numberOfLines={1}>
          {m.title}
        </Text>
        <Text style={s.sub} numberOfLines={1}>
          {subMeta}
        </Text>
      </Pressable>
      {canEdit ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Редактировать ${m.title}`}
          hitSlop={8}
          onPress={onEdit}
          style={s.editBtn}
        >
          <Ionicons name="create-outline" size={18} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function MobilePastMeetingRow({
  entry,
  nowMs,
  timezone,
  onPress,
}: {
  entry: MeetingListEntry;
  nowMs: number;
  timezone: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const m = entry.meeting;
  const refIso = m.scheduledAt ?? m.createdAt;
  const day = formatMeetingRelativeDay(refIso, nowMs, timezone);
  const hm = formatMeetingTimeHM(refIso, timezone);
  const isOneOnOne = m.callKind === "direct_call" || Boolean(m.isOneOnOne);
  const partCount = getTotalParticipantsCount(m);
  const directDurationSec =
    isOneOnOne && m.endedAt
      ? Math.max(0, Math.round((Date.parse(m.endedAt) - Date.parse(refIso)) / 1000))
      : null;
  const directDurationLabel =
    directDurationSec !== null && directDurationSec >= 5
      ? formatCallDurationShort(directDurationSec)
      : null;
  const metaParts = [
    `${day}, ${hm}`,
    isOneOnOne
      ? directDurationLabel
        ? `${directDurationLabel} · 1-на-1`
        : "1-на-1"
      : m.scheduledAt
        ? formatShortDuration(entry.effectiveDurationMinutes)
        : null,
    !isOneOnOne && partCount > 0 ? `${partCount} уч.` : null,
  ].filter(Boolean);

  return (
    <Pressable onPress={onPress} style={s.pastCard}>
      <View style={s.titleLine}>
        {isOneOnOne ? <Ionicons name="call-outline" size={13} color={colors.textMuted} /> : null}
        <Text style={s.pastTitle} numberOfLines={1}>
          {entry.effectiveTitle}
        </Text>
      </View>
      <Text style={s.dimSub} numberOfLines={1}>
        {metaParts.join(" · ")}
      </Text>
      <ArtifactBadges meeting={m} />
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  activeCard: {
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
  },
  pastCard: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  rowMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  liveDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.success,
  },
  liveInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  liveInlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.success,
  },
  timeCol: {
    width: 46,
    alignItems: "flex-start",
  },
  timeText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  durText: {
    color: colors.textMuted,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  railBar: {
    width: 2.5,
    alignSelf: "stretch",
    borderRadius: 2,
    minHeight: 28,
  },
  upcomingDateCol: {
    width: 58,
  },
  upcomingDay: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: "600",
  },
  upcomingTime: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  contentCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  title: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  pastTitle: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  sub: {
    color: colors.textSecondary,
    fontSize: 12,
    flexShrink: 1,
  },
  liveSub: {
    color: colors.successText,
    fontSize: 12,
    fontWeight: "600",
  },
  dimSub: {
    color: colors.textMuted,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  artifactsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 2,
  },
  recurringRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: RADII.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  recurringMainPress: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  editBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceHover,
  },
}));
