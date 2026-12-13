import Ionicons from "@expo/vector-icons/Ionicons";
import { isPlushkinBotConversation } from "@lsm/shared/client";
import { memo, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLastSeenLabel } from "../chatUtils";
import { usePresence, useTypingUsers } from "../realtimeStores";
import { getAvatarColor, getInitials, useAppTheme } from "../theme";
import type { ConversationSummaryDTO } from "../types";
import { createThemedStyles } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

export const ChatHeaderProfile = memo(function ChatHeaderProfile({
  serverUrl,
  currentUserId,
  conversation,
  onOpenInfo,
}: {
  serverUrl: string;
  currentUserId: string;
  conversation: ConversationSummaryDTO;
  onOpenInfo: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isPlushkinBot = isPlushkinBotConversation(conversation);
  const peerUid = conversation.peerUserId ?? conversation.peerUser?.id ?? null;
  const peerPresence = usePresence(conversation.type === "dm" && !isPlushkinBot ? peerUid : null);
  const typingMap = useTypingUsers(conversation.id);
  const typingNames = useMemo(
    () =>
      Object.entries(typingMap)
        .filter(([uid]) => uid !== currentUserId)
        .map(([, name]) => name),
    [typingMap, currentUserId],
  );
  const headerSub = useMemo(() => {
    if (typingNames.length > 0)
      return {
        text:
          typingNames.length === 1
            ? `${typingNames[0]} печатает...`
            : `${typingNames[0]} и ещё ${typingNames.length - 1} печатают...`,
        accent: true,
      };
    if (isPlushkinBot) {
      return { text: "ИИ-ассистент · Всегда онлайн", accent: true };
    }
    if (conversation.type === "dm") {
      const l = formatLastSeenLabel(peerPresence?.status, peerPresence?.lastSeenAt);
      if (l) {
        return {
          text: l,
          accent: peerPresence?.status === "online" || peerPresence?.status === "in_call",
        };
      }
      return {
        text:
          (conversation.hasExternalMember ?? conversation.hasExternalParticipants)
            ? "Внешний собеседник"
            : "Личный чат",
        accent: false,
      };
    }
    if (conversation.type === "meeting") return { text: "Чат встречи", accent: false };
    if (conversation.type === "channel")
      return {
        text: `Канал · ${conversation.memberCount} участн.${conversation.hasExternalMember ? " · Внеш." : ""}`,
        accent: false,
      };
    return { text: `${conversation.memberCount} участн.`, accent: false };
  }, [
    typingNames,
    isPlushkinBot,
    conversation.type,
    conversation.memberCount,
    conversation.hasExternalMember,
    conversation.hasExternalParticipants,
    peerPresence?.status,
    peerPresence?.lastSeenAt,
  ]);

  return (
    <Pressable
      style={({ pressed }) => [s.hdrProfile, pressed && { opacity: 0.72 }]}
      onPress={onOpenInfo}
    >
      <View style={{ position: "relative" }}>
        {isPlushkinBot ? (
          <View style={[s.avatar, { backgroundColor: colors.primary }]}>
            <Ionicons name="sparkles" size={18} color="#fff" />
          </View>
        ) : conversation.type === "dm" && conversation.peerUser ? (
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={conversation.peerUser.displayName || conversation.title}
            avatarUrl={conversation.peerUser.avatarUrl}
            size={38}
            fontSize={14}
          />
        ) : conversation.avatarUrl ? (
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={conversation.title}
            avatarUrl={conversation.avatarUrl}
            size={38}
            fontSize={14}
          />
        ) : (
          <View style={[s.avatar, { backgroundColor: getAvatarColor(conversation.title) }]}>
            <Text style={s.avatarText}>{getInitials(conversation.title)}</Text>
          </View>
        )}
        {isPlushkinBot ? (
          <View style={[s.dot, { backgroundColor: colors.success }]} />
        ) : conversation.type === "dm" &&
          (peerPresence?.status === "online" || peerPresence?.status === "in_call") ? (
          <View
            style={[
              s.dot,
              {
                backgroundColor:
                  peerPresence.status === "in_call" ? colors.primary : colors.success,
              },
            ]}
          />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={s.titleRow}>
          <Text style={s.title} numberOfLines={1}>
            {conversation.title}
            {conversation.type === "dm" && conversation.peerUser?.statusEmoji
              ? ` ${conversation.peerUser.statusEmoji}`
              : ""}
          </Text>
          {isPlushkinBot ? (
            <View style={s.aiBadge}>
              <Text style={s.aiBadgeText}>AI</Text>
            </View>
          ) : null}
        </View>
        <Text
          style={[
            s.sub,
            headerSub.accent && {
              color:
                (isPlushkinBot || peerPresence?.status === "online") && !typingNames.length
                  ? colors.success
                  : colors.primary,
              fontWeight: "600",
            },
          ]}
          numberOfLines={1}
        >
          {headerSub.text}
        </Text>
      </View>
    </Pressable>
  );
});

const useStyles = createThemedStyles((colors) => ({
  hdrProfile: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  dot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { color: colors.text, fontSize: 15.5, fontWeight: "700", flexShrink: 1 },
  aiBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.primarySurface,
  },
  aiBadgeText: { color: colors.primary, fontSize: 10, fontWeight: "700" },
  sub: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
}));
