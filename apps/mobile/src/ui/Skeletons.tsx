import { useEffect, useRef } from "react";
import { Animated, type DimensionValue, type StyleProp, View, type ViewStyle } from "react-native";
import { RADII, useAppTheme } from "../theme";
import { createThemedStyles } from "./styles";

function usePulseOpacity(): Animated.Value {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 750,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [opacity]);

  return opacity;
}

function SkeletonBlock({
  pulse,
  width,
  height,
  borderRadius = RADII.sm,
  style,
}: {
  pulse: Animated.Value;
  width?: DimensionValue;
  height: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: colors.skeletonHighlight,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

function createIds(prefix: string, count: number): string[] {
  const safe = Math.max(1, count);
  const out: string[] = [];
  for (let i = 1; i <= safe; i += 1) out.push(`${prefix}-${i}`);
  return out;
}

const CHAT_LIST_WIDTHS: ReadonlyArray<{ title: DimensionValue; preview: DimensionValue }> = [
  { title: 130, preview: "78%" },
  { title: 108, preview: "64%" },
  { title: 152, preview: "86%" },
  { title: 118, preview: "70%" },
  { title: 140, preview: "58%" },
  { title: 124, preview: "82%" },
  { title: 96, preview: "66%" },
];

export function ChatListSkeleton({
  count = 7,
  style,
}: {
  count?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulseOpacity();
  const s = useStyles();
  const ids = createIds("chat-list-skel", count);

  return (
    <View
      testID="chat-list-skeleton"
      accessibilityLabel="Загрузка чатов..."
      style={[s.listWrap, style]}
    >
      {ids.map((id, idx) => {
        const w = CHAT_LIST_WIDTHS[idx % CHAT_LIST_WIDTHS.length]!;
        return (
          <View key={id} style={s.chatRow}>
            <SkeletonBlock pulse={pulse} width={46} height={46} borderRadius={23} />
            <View style={s.rowMain}>
              <View style={s.rowBetween}>
                <SkeletonBlock pulse={pulse} width={w.title} height={13} />
                <SkeletonBlock pulse={pulse} width={34} height={10} />
              </View>
              <View style={s.rowBetween}>
                <SkeletonBlock pulse={pulse} width={w.preview} height={11} />
                {idx % 3 === 0 ? (
                  <SkeletonBlock pulse={pulse} width={20} height={16} borderRadius={8} />
                ) : null}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const CHAT_MSG_ROWS = [
  { id: "msg-in-1", outgoing: false, w1: 184, w2: 124, avatar: true },
  { id: "msg-in-2", outgoing: false, w1: 224, w2: 162, avatar: false },
  { id: "msg-out-1", outgoing: true, w1: 196, w2: 110, avatar: false },
  { id: "msg-in-3", outgoing: false, w1: 156, w2: null, avatar: true },
  { id: "msg-out-2", outgoing: true, w1: 214, w2: 138, avatar: false },
  { id: "msg-in-4", outgoing: false, w1: 192, w2: 96, avatar: true },
] as const;

export function ChatMessagesSkeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const pulse = usePulseOpacity();
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View
      testID="chat-messages-skeleton"
      accessibilityLabel="Загрузка сообщений..."
      style={[s.msgList, style]}
    >
      <View style={s.datePillWrap}>
        <SkeletonBlock pulse={pulse} width={88} height={22} borderRadius={11} />
      </View>
      {CHAT_MSG_ROWS.map((row) => (
        <View key={row.id} style={[s.msgRow, row.outgoing ? s.msgRowOut : s.msgRowIn]}>
          {!row.outgoing ? (
            row.avatar ? (
              <SkeletonBlock pulse={pulse} width={32} height={32} borderRadius={16} />
            ) : (
              <View style={s.avatarSpacer} />
            )
          ) : null}
          <View
            style={[
              s.msgBubble,
              row.outgoing
                ? {
                    backgroundColor: colors.accentSoft,
                    borderColor: colors.infoBorder,
                    borderBottomRightRadius: 4,
                  }
                : {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    borderBottomLeftRadius: 4,
                  },
            ]}
          >
            <SkeletonBlock pulse={pulse} width={row.w1} height={11} />
            {row.w2 ? <SkeletonBlock pulse={pulse} width={row.w2} height={11} /> : null}
            <View style={s.msgTime}>
              <SkeletonBlock pulse={pulse} width={32} height={8} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

export function ContactsListSkeleton({
  count = 6,
  style,
}: {
  count?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulseOpacity();
  const s = useStyles();
  const ids = createIds("contact-skel", count);

  return (
    <View
      testID="contacts-list-skeleton"
      accessibilityLabel="Загрузка контактов..."
      style={[s.cardList, style]}
    >
      {ids.map((id) => (
        <View key={id} style={s.card}>
          <View style={s.contactHead}>
            <SkeletonBlock pulse={pulse} width={44} height={44} borderRadius={22} />
            <View style={s.rowMain}>
              <SkeletonBlock pulse={pulse} width={132} height={13} />
              <SkeletonBlock pulse={pulse} width={168} height={10} />
            </View>
          </View>
          <View style={s.tagRow}>
            <SkeletonBlock pulse={pulse} width={64} height={20} borderRadius={10} />
            <SkeletonBlock pulse={pulse} width={82} height={20} borderRadius={10} />
          </View>
          <View style={s.actionRow}>
            <SkeletonBlock pulse={pulse} height={32} borderRadius={10} style={s.flex1} />
            <SkeletonBlock pulse={pulse} width={36} height={32} borderRadius={10} />
          </View>
        </View>
      ))}
    </View>
  );
}

const MAIL_SUBJECT_WIDTHS: ReadonlyArray<DimensionValue> = ["75%", "66%", "84%", "56%", "88%"];

export function MailListSkeleton({
  count = 6,
  style,
}: {
  count?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulseOpacity();
  const s = useStyles();
  const ids = createIds("mail-skel", count);

  return (
    <View
      testID="mail-list-skeleton"
      accessibilityLabel="Загрузка писем..."
      style={[s.listWrap, style]}
    >
      {ids.map((id, idx) => (
        <View key={id} style={s.mailRow}>
          <SkeletonBlock pulse={pulse} width={10} height={10} borderRadius={5} style={s.mailDot} />
          <View style={s.rowMain}>
            <View style={s.rowBetween}>
              <SkeletonBlock pulse={pulse} width={138} height={13} />
              <SkeletonBlock pulse={pulse} width={44} height={10} />
            </View>
            <SkeletonBlock
              pulse={pulse}
              width={MAIL_SUBJECT_WIDTHS[idx % MAIL_SUBJECT_WIDTHS.length] ?? "75%"}
              height={13}
            />
            <SkeletonBlock pulse={pulse} width="92%" height={10} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function CalendarSkeleton({
  count = 4,
  style,
}: {
  count?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulseOpacity();
  const { colors } = useAppTheme();
  const s = useStyles();
  const ids = createIds("cal-skel", count);

  return (
    <View
      testID="calendar-skeleton"
      accessibilityLabel="Загрузка календаря..."
      style={[s.cardList, style]}
    >
      <SkeletonBlock pulse={pulse} width="100%" height={36} borderRadius={11} />
      {ids.map((id) => (
        <View key={id} style={[s.card, s.calRow]}>
          <View style={[s.calStripe, { backgroundColor: colors.accent }]} />
          <View style={s.rowMain}>
            <View style={s.rowBetween}>
              <SkeletonBlock pulse={pulse} width={86} height={18} borderRadius={9} />
              <SkeletonBlock pulse={pulse} width={54} height={11} />
            </View>
            <SkeletonBlock pulse={pulse} width="72%" height={14} />
            <SkeletonBlock pulse={pulse} width="48%" height={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function AdminSkeleton({
  rows = 5,
  style,
}: {
  rows?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = usePulseOpacity();
  const s = useStyles();
  const ids = createIds("admin-skel", rows);

  return (
    <View
      testID="admin-skeleton"
      accessibilityLabel="Загрузка панели администратора..."
      style={[s.cardList, style]}
    >
      <View style={s.statsRow}>
        <SkeletonBlock pulse={pulse} height={62} borderRadius={14} style={s.flex1} />
        <SkeletonBlock pulse={pulse} height={62} borderRadius={14} style={s.flex1} />
      </View>
      <View style={s.tableCard}>
        {ids.map((id, idx) => (
          <View key={id} style={[s.tableRow, idx > 0 && s.tableRowSep]}>
            <SkeletonBlock pulse={pulse} width={34} height={34} borderRadius={17} />
            <View style={s.rowMain}>
              <SkeletonBlock pulse={pulse} width={126} height={12} />
              <SkeletonBlock pulse={pulse} width={88} height={10} />
            </View>
            <SkeletonBlock pulse={pulse} width={58} height={22} borderRadius={11} />
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  listWrap: { gap: 2 },
  cardList: { gap: 10 },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  rowMain: { flex: 1, gap: 7, minWidth: 0 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  msgList: { gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  datePillWrap: { alignItems: "center", paddingBottom: 4 },
  msgRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  msgRowIn: { justifyContent: "flex-start" },
  msgRowOut: { justifyContent: "flex-end" },
  avatarSpacer: { width: 32 },
  msgBubble: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 6,
  },
  msgTime: { alignItems: "flex-end", paddingTop: 2 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 11,
  },
  contactHead: { flexDirection: "row", alignItems: "center", gap: 11 },
  tagRow: { flexDirection: "row", gap: 6 },
  actionRow: { flexDirection: "row", gap: 8, paddingTop: 2 },
  flex1: { flex: 1 },
  mailRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.rowSeparator,
  },
  mailDot: { marginTop: 5 },
  calRow: { flexDirection: "row", alignItems: "stretch", gap: 11 },
  calStripe: { width: 3.5, borderRadius: 2 },
  statsRow: { flexDirection: "row", gap: 10 },
  tableCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  tableRow: { flexDirection: "row", alignItems: "center", gap: 11, padding: 12 },
  tableRowSep: { borderTopWidth: 1, borderTopColor: colors.rowSeparator },
}));
