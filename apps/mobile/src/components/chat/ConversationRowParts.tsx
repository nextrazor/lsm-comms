import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatUnreadBadge,
  type PresenceStatus,
} from "@lsm/shared/client";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

export const ConversationRowAvatar = memo(function ConversationRowAvatar({
  serverUrl,
  item,
  title,
  isPlushkin,
  presenceStatus,
  liveCount = null,
}: {
  serverUrl: string;
  item: ConversationSummaryDTO;
  title: string;
  isPlushkin: boolean;
  presenceStatus?: PresenceStatus;
  liveCount?: number | null;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (isPlushkin) {
    return (
      <View style={[s.avatarBox, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name="sparkles" size={20} color={colors.accent} />
        <View
          style={[s.onlineDot, { backgroundColor: colors.success, borderColor: colors.surface }]}
        />
      </View>
    );
  }
  if (item.type === "dm") {
    return (
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={title}
        avatarUrl={item.peerUser?.avatarUrl}
        presenceStatus={presenceStatus}
        size={46}
      />
    );
  }
  const isChannel = item.type === "channel";
  const bg = isChannel ? colors.violetSurface : colors.primarySurface;
  const fg = isChannel ? colors.violet : colors.primary;
  return (
    <View style={[s.avatarBox, { backgroundColor: bg }]}>
      {isChannel && item.isPublic === false ? (
        <Text style={[s.hashGlyph, { color: fg }]}>#</Text>
      ) : (
        <Ionicons name={isChannel ? "megaphone-outline" : "people-outline"} size={21} color={fg} />
      )}
      {liveCount !== null ? (
        <View
          accessibilityLabel={`Видеочат в эфире, участников: ${liveCount}`}
          style={[s.liveBadge, { backgroundColor: colors.liveFill, borderColor: colors.bg }]}
        >
          <Ionicons
            name={item.activeVideoChat?.withVideo === false ? "mic" : "videocam"}
            size={9}
            color="#ffffff"
          />
          {liveCount > 0 ? (
            <Text style={s.liveBadgeTxt}>{formatUnreadBadge(liveCount)}</Text>
          ) : null}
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
            name={isMuted ? "volume-high-outline" : "volume-mute-outline"}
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
  avatarBox: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  onlineDot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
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
  hashGlyph: { fontSize: 20, fontWeight: "800" },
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
  swipeBtn: { width: 56, alignItems: "center", justifyContent: "center", gap: 2 },
  swipeTxt: { fontSize: 10, fontWeight: "700", color: "#ffffff" },
}));
