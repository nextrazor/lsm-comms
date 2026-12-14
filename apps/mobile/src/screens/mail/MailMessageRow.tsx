import Ionicons from "@expo/vector-icons/Ionicons";
import { formatMailListDate, type MailThreadGroup } from "@lsm/shared/client";
import { useMemo, useRef } from "react";
import { Animated, PanResponder, Pressable, Text, View } from "react-native";
import type { MobileMailDensity } from "../../storage";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, createThemedStyles } from "../../ui";

export interface MailMessageRowProps {
  thread: MailThreadGroup;
  threadCount: number;
  selected: boolean;
  selectionMode: boolean;
  density: MobileMailDensity;
  searchHighlight?: string;
  isArchiveFolder: boolean;
  onPress: () => void;
  onToggleSelect: () => void;
  onToggleRead: () => void;
  onToggleFlag: () => void;
  onArchive: () => void;
}

const SWIPE_THRESHOLD = 68;

function HighlightedText({
  text,
  query,
  style,
  numberOfLines,
}: {
  text: string;
  query: string;
  style: object;
  numberOfLines?: number;
}) {
  const s = useStyles();
  const clean = query.trim();
  const parts = useMemo(() => {
    if (!clean || clean.includes(":")) return null;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const split = text.split(new RegExp(`(${escaped})`, "gi"));
    if (split.length <= 1) return null;
    let offset = 0;
    return split.map((part) => {
      const k = `${offset}:${part.slice(0, 8)}`;
      offset += part.length;
      return { k, part, hit: part.toLowerCase() === clean.toLowerCase() };
    });
  }, [clean, text]);

  if (!parts) {
    return (
      <Text style={style} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map(({ k, part, hit }) =>
        hit ? (
          <Text key={k} style={s.highlight}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

export function MailMessageRow({
  thread,
  threadCount,
  selected,
  selectionMode,
  density,
  searchHighlight = "",
  isArchiveFolder,
  onPress,
  onToggleSelect,
  onToggleRead,
  onToggleFlag,
  onArchive,
}: MailMessageRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const msg = thread.latest;
  const hasUnread = thread.unreadCount > 0;
  const compact = density === "compact";

  const translateX = useRef(new Animated.Value(0)).current;
  const callbacksRef = useRef({
    onToggleRead,
    onToggleFlag,
    onArchive,
    isArchiveFolder,
  });
  callbacksRef.current = { onToggleRead, onToggleFlag, onArchive, isArchiveFolder };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 14 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderMove: (_evt, gs) => {
        const clamped = Math.max(-108, Math.min(108, gs.dx));
        translateX.setValue(clamped);
      },
      onPanResponderRelease: (_evt, gs) => {
        const cb = callbacksRef.current;
        if (gs.dx >= SWIPE_THRESHOLD) {
          cb.onToggleRead();
        } else if (gs.dx <= -SWIPE_THRESHOLD) {
          if (cb.isArchiveFolder) cb.onToggleFlag();
          else cb.onArchive();
        }
        Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: true,
          bounciness: 4,
        }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  return (
    <View style={s.swipeTrack}>
      <View style={s.swipeBgLeft}>
        <Ionicons
          name={hasUnread ? "mail-open-outline" : "mail-unread-outline"}
          size={18}
          color={colors.accent}
        />
        <Text style={s.swipeLeftText}>{hasUnread ? "Прочитано" : "Не прочитано"}</Text>
      </View>

      <View style={s.swipeBgRight}>
        <Text style={s.swipeRightText}>{isArchiveFolder ? "Флажок" : "В архив"}</Text>
        <Ionicons
          name={isArchiveFolder ? "flag-outline" : "archive-outline"}
          size={18}
          color={colors.warningText}
        />
      </View>

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          s.rowCard,
          compact && s.rowCompact,
          selected && s.rowSelected,
          { transform: [{ translateX }] },
        ]}
      >
        <Pressable
          onPress={selectionMode ? onToggleSelect : onPress}
          onLongPress={onToggleSelect}
          style={s.rowInner}
        >
          {selectionMode ? (
            <Pressable onPress={onToggleSelect} hitSlop={8} style={s.checkBoxWrap}>
              <Ionicons
                name={selected ? "checkbox" : "square-outline"}
                size={20}
                color={selected ? colors.accent : colors.textDim}
              />
            </Pressable>
          ) : (
            <Pressable onPress={onToggleSelect} hitSlop={8} style={s.dotCol}>
              <View style={[s.unreadDot, !hasUnread && s.unreadDotHidden]} />
            </Pressable>
          )}

          <View style={s.flex1}>
            <View style={s.topLine}>
              <HighlightedText
                text={
                  thread.participantsSummary || msg.fromName || msg.fromEmail || "Без отправителя"
                }
                query={searchHighlight}
                style={[s.sender, hasUnread && s.senderUnread]}
                numberOfLines={1}
              />
              {threadCount > 1 ? (
                <View style={s.countPill}>
                  <Text style={[s.countText, TABULAR_NUMS]}>{threadCount}</Text>
                </View>
              ) : null}
              <Text style={[s.dateText, TABULAR_NUMS, hasUnread && s.dateUnread]}>
                {formatMailListDate(msg.receivedAt)}
              </Text>
            </View>

            <View style={s.subjectLine}>
              {thread.hasHighImportance ? (
                <Ionicons name="alert-circle" size={14} color={colors.danger} />
              ) : null}
              {msg.folder === "drafts" ? <Badge size="xs" tone="warning" label="Черновик" /> : null}
              <HighlightedText
                text={msg.subject || "(Без темы)"}
                query={searchHighlight}
                style={[s.subject, hasUnread && s.subjectUnread]}
                numberOfLines={1}
              />
            </View>

            {msg.bodyPreview ? (
              <HighlightedText
                text={msg.bodyPreview}
                query={searchHighlight}
                style={s.preview}
                numberOfLines={compact ? 1 : 2}
              />
            ) : null}

            {!compact && (msg.categories?.length ?? 0) > 0 ? (
              <View style={s.catsRow}>
                {msg.categories?.slice(0, 3).map((cat) => (
                  <Badge key={cat} size="xs" tone="accent" label={cat} />
                ))}
              </View>
            ) : null}
          </View>

          <View style={s.rightCol}>
            <Pressable onPress={onToggleFlag} hitSlop={8}>
              <Ionicons
                name={thread.isFlagged ? "flag" : "flag-outline"}
                size={16}
                color={thread.isFlagged ? colors.warning : colors.textDim}
              />
            </Pressable>
            {thread.hasAttachments ? (
              <Ionicons name="attach" size={15} color={colors.textDim} />
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  swipeTrack: { position: "relative", overflow: "hidden", backgroundColor: colors.bg },
  swipeBgLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 16,
    backgroundColor: colors.accentSoft,
    width: "50%",
  },
  swipeLeftText: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  swipeBgRight: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    paddingRight: 16,
    backgroundColor: colors.warningSurface,
    width: "50%",
  },
  swipeRightText: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  rowCard: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.rowSeparator,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  rowCompact: { paddingVertical: 8 },
  rowSelected: { backgroundColor: colors.accentSoft },
  rowInner: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  checkBoxWrap: { paddingTop: 2 },
  dotCol: { width: 14, paddingTop: 6, alignItems: "center" },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  unreadDotHidden: { backgroundColor: "transparent" },
  flex1: { flex: 1, minWidth: 0, gap: 2 },
  topLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  sender: { flex: 1, color: colors.textMuted, fontSize: 13.5, fontWeight: "600" },
  senderUnread: { color: colors.text, fontWeight: "800" },
  countPill: {
    borderRadius: 6,
    backgroundColor: colors.tintStrong,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  countText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "700" },
  dateText: { color: colors.textDim, fontSize: 11.5 },
  dateUnread: { color: colors.accent, fontWeight: "700" },
  subjectLine: { flexDirection: "row", alignItems: "center", gap: 5 },
  subject: { flex: 1, color: colors.textMuted, fontSize: 13, fontWeight: "500" },
  subjectUnread: { color: colors.text, fontWeight: "700" },
  preview: { color: colors.textDim, fontSize: 12, lineHeight: 16 },
  catsRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 3 },
  rightCol: { alignItems: "center", gap: 6, paddingTop: 2 },
  highlight: {
    backgroundColor: colors.warningSurface,
    color: colors.warningText,
    fontWeight: "700",
  },
}));
