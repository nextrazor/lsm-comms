import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { formatMobilePreview, isConversationMuted } from "../chatUtils";
import { usePresence, useTypingUsers } from "../realtimeStores";
import { formatShortTime, useAppTheme } from "../theme";
import type { ConversationSummaryDTO } from "../types";
import { createThemedStyles } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

export interface ConversationRowProps {
  item: ConversationSummaryDTO;
  serverUrl: string;
  currentUserId: string;
  draft?: string;
  onPress: (conv: ConversationSummaryDTO) => void;
  onLongPress: (conv: ConversationSummaryDTO) => void;
}

export const ConversationRow = memo(function ConversationRow({
  item,
  serverUrl,
  currentUserId,
  draft,
  onPress,
  onLongPress,
}: ConversationRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const peerUid = item.type === "dm" ? (item.peerUserId ?? item.peerUser?.id ?? null) : null;
  const peerPresence = usePresence(peerUid);
  const typingMap = useTypingUsers(item.id);
  const muted = isConversationMuted(item);
  const draftText = (draft ?? "").replace(/\s+/g, " ").trim();
  const typingNames = Object.entries(typingMap)
    .filter(([uid]) => uid !== currentUserId)
    .map(([, name]) => name);
  const hasUnread = item.unreadCount > 0 || Boolean(item.markedUnread);

  return (
    <Pressable
      testID={`chat-row-${item.id}`}
      style={({ pressed }) => [s.row, item.isPinned && s.rowPinned, pressed && { opacity: 0.72 }]}
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress(item)}
    >
      <View style={s.avatarWrap}>
        {item.type === "dm" && item.peerUser ? (
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={item.peerUser.displayName || item.title}
            avatarUrl={item.peerUser.avatarUrl}
            size={48}
            fontSize={16}
          />
        ) : item.avatarUrl ? (
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={item.title}
            avatarUrl={item.avatarUrl}
            size={48}
            fontSize={16}
          />
        ) : item.type === "channel" ? (
          <View style={[s.avatar, { backgroundColor: colors.primary }]}>
            <Ionicons name="megaphone" size={20} color="#fff" />
          </View>
        ) : item.type === "group" ? (
          <View style={[s.avatar, { backgroundColor: colors.violet }]}>
            <Ionicons name="people" size={20} color="#fff" />
          </View>
        ) : (
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={item.title}
            size={48}
            fontSize={16}
          />
        )}
        {item.type === "dm" &&
        (peerPresence?.status === "online" || peerPresence?.status === "in_call") ? (
          <View style={[s.dot, peerPresence.status === "in_call" ? s.dotCall : s.dotOnline]} />
        ) : null}
      </View>

      <View style={s.body}>
        <View style={s.topRow}>
          <View style={s.titleWrap}>
            {item.type === "channel" ? (
              <Ionicons
                name="megaphone-outline"
                size={13}
                color={colors.primary}
                style={{ marginRight: 4 }}
              />
            ) : null}
            {item.type === "group" ? (
              <Ionicons
                name="people-outline"
                size={13}
                color={colors.textMuted}
                style={{ marginRight: 4 }}
              />
            ) : null}
            <Text style={s.title} numberOfLines={1}>
              {item.title}
              {item.type === "dm" && item.peerUser?.statusEmoji
                ? ` ${item.peerUser.statusEmoji}`
                : ""}
            </Text>
            {muted ? (
              <Ionicons
                name="volume-mute-outline"
                size={13}
                color={colors.textDim}
                style={{ marginLeft: 5 }}
              />
            ) : null}
            {(item.hasExternalMember ?? item.hasExternalParticipants) ? (
              <View style={s.extBadge}>
                <Text style={s.extText}>Внеш.</Text>
              </View>
            ) : null}
          </View>
          <View style={s.timeWrap}>
            {item.isPinned ? (
              <View style={s.pinBadge}>
                <Ionicons name="pin" size={11} color={colors.primary} />
              </View>
            ) : null}
            <Text style={s.time}>
              {item.lastMessage ? formatShortTime(item.lastMessage.createdAt) : ""}
            </Text>
          </View>
        </View>

        <View style={s.bottomRow}>
          {typingNames.length > 0 ? (
            <Text style={s.typing} numberOfLines={1}>
              {item.type === "dm" ? "печатает..." : `${typingNames[0]} печатает...`}
            </Text>
          ) : draftText ? (
            <Text style={s.preview} numberOfLines={1}>
              <Text style={s.draftPrefix}>Черновик: </Text>
              {draftText}
            </Text>
          ) : (
            <Text style={s.preview} numberOfLines={1}>
              {item.lastMessage
                ? `${item.lastMessage.senderName}: ${formatMobilePreview(item.lastMessage.type, item.lastMessage.content)}`
                : "Нет сообщений"}
            </Text>
          )}
          {hasUnread ? (
            <View style={[s.unreadBadge, muted && s.unreadMuted]}>
              <Text style={s.unreadText}>
                {item.unreadCount > 0 ? (item.unreadCount > 99 ? "99+" : item.unreadCount) : "•"}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
});

const useStyles = createThemedStyles((colors) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  rowPinned: { backgroundColor: colors.surface },
  avatarWrap: { position: "relative" },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  dotOnline: { backgroundColor: colors.success },
  dotCall: { backgroundColor: colors.primary },
  body: { flex: 1, minWidth: 0, gap: 4 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  titleWrap: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  title: { color: colors.text, fontSize: 15, fontWeight: "700", flexShrink: 1 },
  extBadge: {
    marginLeft: 6,
    backgroundColor: colors.warnSurface,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  extText: { color: colors.warnText, fontSize: 10, fontWeight: "700" },
  timeWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
  pinBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  time: { color: colors.textDim, fontSize: 11.5 },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  preview: { flex: 1, color: colors.textMuted, fontSize: 13 },
  typing: { flex: 1, color: colors.primaryText, fontSize: 13, fontStyle: "italic" },
  draftPrefix: { color: colors.dangerText, fontWeight: "600" },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.primary,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadMuted: { backgroundColor: colors.textDim },
  unreadText: { color: "#fff", fontSize: 11, fontWeight: "700" },
}));
