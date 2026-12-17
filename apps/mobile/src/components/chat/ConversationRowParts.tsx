import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatUnreadBadge,
  isBotApiUser,
  type PresenceStatus,
} from "@lsm/shared/client";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { ConversationAvatar } from "./ConversationAvatar";

export const ConversationRowAvatar = memo(function ConversationRowAvatar({
  serverUrl,
  item,
  isPlushkin,
  presenceStatus,
  liveCount = null,
}: {
  serverUrl: string;
  item: ConversationSummaryDTO;
  title?: string;
  isPlushkin: boolean;
  presenceStatus?: PresenceStatus;
  liveCount?: number | null;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isBotDm = item.type === "dm" && !isPlushkin && isBotApiUser(item.peerUser);

  return (
    <View style={s.wrap}>
      <ConversationAvatar
        conversation={item}
        serverUrl={serverUrl}
        size={50}
        presenceStatus={presenceStatus}
        showPresenceDot={item.type === "dm" && !isPlushkin && !isBotDm}
        ringColor={colors.bg}
      />
      {liveCount !== null && liveCount > 0 ? (
        <View
          accessibilityLabel={`Видеочат в эфире, участников: ${liveCount}`}
          style={[s.liveBadge, { backgroundColor: colors.liveFill, borderColor: colors.bg }]}
        >
          <Ionicons
            name={item.activeVideoChat?.withVideo === false ? "mic" : "videocam"}
            size={9}
            color="#ffffff"
          />
          <Text style={s.liveBadgeTxt}>{formatUnreadBadge(liveCount)}</Text>
        </View>
      ) : null}
    </View>
  );
});

export const ConversationSwipeBackdrop = memo(function ConversationSwipeBackdrop({
  isPinned,
  hasUnread,
  isMuted,
  isArchived,
  onPin,
  onRead,
  onMute,
  onArchive,
}: {
  isPinned: boolean;
  hasUnread: boolean;
  isMuted: boolean;
  isArchived: boolean;
  onPin: () => void;
  onRead: () => void;
  onMute: () => void;
  onArchive: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.backdrop}>
      <View style={s.sideRow}>
        <Pressable onPress={onPin} style={[s.swipeBtn, { backgroundColor: colors.primary }]}>
          <Ionicons name={isPinned ? "pin-outline" : "pin"} size={17} color="#ffffff" />
          <Text style={s.swipeTxt}>{isPinned ? "Откр." : "Закр."}</Text>
        </Pressable>
        <Pressable onPress={onRead} style={[s.swipeBtn, { backgroundColor: colors.success }]}>
          <Ionicons
            name={hasUnread ? "checkmark-done" : "mail-unread-outline"}
            size={17}
            color="#ffffff"
          />
          <Text style={s.swipeTxt}>{hasUnread ? "Проч." : "Непроч."}</Text>
        </Pressable>
      </View>
      <View style={s.sideRow}>
        <Pressable onPress={onMute} style={[s.swipeBtn, { backgroundColor: colors.warning }]}>
          <Ionicons
            name={isMuted ? "notifications-outline" : "notifications-off-outline"}
            size={17}
            color="#ffffff"
          />
          <Text style={s.swipeTxt}>{isMuted ? "Звук" : "Тихо"}</Text>
        </Pressable>
        <Pressable onPress={onArchive} style={[s.swipeBtn, { backgroundColor: colors.textDim }]}>
          <Ionicons name="archive-outline" size={17} color="#ffffff" />
          <Text style={s.swipeTxt}>{isArchived ? "Вернуть" : "Архив"}</Text>
        </Pressable>
      </View>
    </View>
  );
});

const useStyles = createThemedStyles(() => ({
  wrap: { position: "relative" },
  liveBadge: {
    position: "absolute",
    right: -3,
    bottom: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    borderWidth: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  liveBadgeTxt: { fontSize: 9, fontWeight: "700", color: "#ffffff" },
  backdrop: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  sideRow: { flexDirection: "row" },
  swipeBtn: { width: 68, alignItems: "center", justifyContent: "center", gap: 3 },
  swipeTxt: { fontSize: 10.5, fontWeight: "700", color: "#ffffff" },
}));
