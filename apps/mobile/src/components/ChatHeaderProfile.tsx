import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatGroupHeaderSubtitle,
  formatGroupPrivacyLabel,
  getLiveVideoChat,
  isBotApiUser,
  isPlushkinDm,
  type PresenceStatus,
  pluralRu,
} from "@lsm/shared/client";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLastSeenLabel, isConversationMuted } from "../chatUtils";
import { formatTypingSummary, getConversationDisplayTitle } from "../screens/chatDetailHelpers";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import { ConversationAvatar } from "./chat/ConversationAvatar";
import { StatusEmojiBadge } from "./MobileUserAvatar";

export interface ChatHeaderProfileProps {
  serverUrl: string;
  conversation: ConversationSummaryDTO;
  topicTitle?: string;
  topicIconEmoji?: string;
  topicIconColor?: string | null;
  topicClosed?: boolean;
  topicMuted?: boolean;
  presenceStatus?: PresenceStatus;
  lastSeenAt?: string | null;
  typingNames: string[];
  isThread?: boolean;
  onBack: () => void;
  onPressProfile: () => void;
  onAudioCall?: () => void;
  onVideoCall?: () => void;
  onOpenMenu: () => void;
}

function formatSubscribersCount(count: number): string {
  return `${count} ${pluralRu(count, "подписчик", "подписчика", "подписчиков")}`;
}

export const ChatHeaderProfile = memo(function ChatHeaderProfile({
  serverUrl,
  conversation,
  topicTitle,
  topicIconEmoji,
  topicIconColor,
  topicClosed = false,
  topicMuted = false,
  presenceStatus,
  lastSeenAt,
  typingNames,
  isThread = false,
  onBack,
  onPressProfile,
  onAudioCall,
  onVideoCall,
  onOpenMenu,
}: ChatHeaderProfileProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const isPlushkin = isPlushkinDm(conversation);
  const isBotDm = conversation.type === "dm" && !isPlushkin && isBotApiUser(conversation.peerUser);
  const hasLiveVideoChat = Boolean(getLiveVideoChat(conversation.activeVideoChat));
  const isMuted = isConversationMuted(conversation);
  const rawTitle = getConversationDisplayTitle(conversation);
  const title = isPlushkin && !topicTitle ? "Плюшкин" : rawTitle;
  const isOnline = presenceStatus === "online" || presenceStatus === "in_call";

  const subtitle = (() => {
    if (typingNames.length > 0) return formatTypingSummary(typingNames);
    if (!isThread && topicTitle) return rawTitle;
    if (isPlushkin) return "ИИ-ассистент · в сети";
    if (conversation.type === "dm") {
      if (isBotDm) return "бот";
      const peer = conversation.peerUser;
      const presenceLabel = formatLastSeenLabel(presenceStatus, lastSeenAt);
      if (peer?.statusText) {
        return presenceLabel ? `${peer.statusText} · ${presenceLabel}` : peer.statusText;
      }
      return presenceLabel || (peer?.role === "guest" ? "Внешний собеседник" : "Личный чат");
    }
    if (conversation.type === "channel") {
      return `${formatGroupPrivacyLabel("channel", conversation.isPublic !== false)} · ${formatSubscribersCount(conversation.memberCount ?? 0)}`;
    }
    return formatGroupHeaderSubtitle(conversation.memberCount ?? 0, conversation.botCount ?? 0);
  })();

  const canCall =
    !isThread &&
    !isPlushkin &&
    !isBotDm &&
    (conversation.type === "dm" || conversation.type === "group") &&
    Boolean(onAudioCall && onVideoCall);

  const subtitleColor =
    typingNames.length > 0
      ? colors.primary
      : hasLiveVideoChat || (conversation.type === "dm" && (isOnline || isPlushkin))
        ? colors.emerald
        : colors.textSecondary;

  return (
    <View style={s.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Назад"
        hitSlop={8}
        onPress={onBack}
        style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.68 }]}
      >
        <Ionicons name="arrow-back" size={22} color={colors.text} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={conversation.type === "dm" ? "Открыть профиль" : "Информация о чате"}
        onPress={onPressProfile}
        style={({ pressed }) => [s.profileBtn, pressed && { opacity: 0.78 }]}
      >
        {!isThread && topicTitle && topicIconEmoji ? (
          <View
            style={[
              s.topicAvatarBadge,
              topicIconColor
                ? { backgroundColor: `${topicIconColor}22`, borderColor: topicIconColor }
                : null,
            ]}
          >
            <Text style={s.topicAvatarGlyph}>{topicIconEmoji}</Text>
          </View>
        ) : (
          <ConversationAvatar
            conversation={conversation}
            serverUrl={serverUrl}
            size={36}
            presenceStatus={presenceStatus}
            showPresenceDot={conversation.type === "dm" && !isPlushkin && !isBotDm}
            ringColor={colors.surface}
          />
        )}
        <View style={s.meta}>
          <View style={s.titleRow}>
            <Text style={s.title} numberOfLines={1}>
              {isThread ? "Обсуждение" : (topicTitle ?? title)}
            </Text>
            {conversation.type === "dm" && !isPlushkin && conversation.peerUser?.statusEmoji ? (
              <StatusEmojiBadge emoji={conversation.peerUser.statusEmoji} size={13} />
            ) : null}
            {!isThread && topicTitle && topicClosed ? (
              <Ionicons name="lock-closed" size={12} color={colors.textMuted} />
            ) : null}
            {isPlushkin ? (
              <View style={[s.badge, { backgroundColor: colors.accentSoft }]}>
                <Text style={[s.badgeTxt, { color: colors.accent }]}>AI</Text>
              </View>
            ) : isBotDm ? (
              <View style={[s.badge, { backgroundColor: colors.botBadgeBg }]}>
                <Text style={[s.badgeTxt, { color: colors.botBadgeText }]}>бот</Text>
              </View>
            ) : null}
            {conversation.peerUser?.role === "guest" ? (
              <View style={[s.badge, { backgroundColor: colors.warnSurface }]}>
                <Text style={[s.badgeTxt, { color: colors.warnText }]}>Внешний</Text>
              </View>
            ) : null}
            {isMuted || (!isThread && Boolean(topicTitle) && topicMuted) ? (
              <Ionicons name="notifications-off" size={13} color={colors.textMuted} />
            ) : null}
          </View>
          <Text style={[s.subtitle, { color: subtitleColor }]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </Pressable>

      <View style={s.actions}>
        {canCall && onAudioCall ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={conversation.type === "group" ? "Голосовой чат" : "Аудиозвонок"}
            hitSlop={6}
            onPress={onAudioCall}
            style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.68 }]}
          >
            <Ionicons name="call-outline" size={20} color={colors.text} />
          </Pressable>
        ) : null}
        {canCall && onVideoCall ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={conversation.type === "group" ? "Видеочат" : "Видеозвонок"}
            hitSlop={6}
            onPress={onVideoCall}
            style={({ pressed }) => [
              s.iconBtn,
              hasLiveVideoChat && s.liveVideoBtn,
              pressed && { opacity: 0.68 },
            ]}
          >
            <Ionicons
              name={hasLiveVideoChat ? "videocam" : "videocam-outline"}
              size={21}
              color={hasLiveVideoChat ? colors.liveFill : colors.text}
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Действия с чатом"
          hitSlop={6}
          onPress={onOpenMenu}
          style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.68 }]}
        >
          <Ionicons name="ellipsis-vertical" size={19} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    gap: 4,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  topicAvatarBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: c.primarySurface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  topicAvatarGlyph: { fontSize: 18 },
  liveVideoBtn: { backgroundColor: c.successSurface },
  profileBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  avatarBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  onlineDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  },
  hashGlyph: { fontSize: 17, fontWeight: "800" },
  meta: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  title: { fontSize: 16, fontWeight: "700", color: c.text, flexShrink: 1 },
  badge: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 5 },
  badgeTxt: { fontSize: 10, fontWeight: "700" },
  subtitle: { fontSize: 12, color: c.textSecondary, marginTop: 1 },
  actions: { flexDirection: "row", alignItems: "center" },
}));
