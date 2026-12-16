import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatGroupHeaderSubtitle,
  formatGroupPrivacyLabel,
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
import { MobileUserAvatar } from "./MobileUserAvatar";

export interface ChatHeaderProfileProps {
  serverUrl: string;
  conversation: ConversationSummaryDTO;
  /** Formatted `${iconEmoji} ${title}` when viewing a topic inside a forum group. */
  topicTitle?: string;
  topicClosed?: boolean;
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
  topicClosed = false,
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
  const isMuted = isConversationMuted(conversation);
  const title = getConversationDisplayTitle(conversation);

  const subtitle = (() => {
    if (typingNames.length > 0) return formatTypingSummary(typingNames);
    if (!isThread && topicTitle) return title;
    if (isPlushkin) return "Ваш ИИ-ассистент в сети";
    if (conversation.type === "dm") {
      const peer = conversation.peerUser;
      const presenceLabel = formatLastSeenLabel(presenceStatus, lastSeenAt);
      if (peer?.statusText) {
        return `${peer.statusEmoji ? `${peer.statusEmoji} ` : ""}${peer.statusText}`;
      }
      return presenceLabel || (peer?.role === "guest" ? "Внешний собеседник" : "Личный чат");
    }
    if (conversation.type === "channel") {
      return `${formatGroupPrivacyLabel("channel", conversation.isPublic !== false)} · ${formatSubscribersCount(conversation.memberCount ?? 0)}`;
    }
    return formatGroupHeaderSubtitle(conversation.memberCount ?? 0, conversation.botCount ?? 0);
  })();

  const renderAvatar = () => {
    if (isPlushkin) {
      return (
        <View style={[s.avatarBox, { backgroundColor: colors.accentSoft }]}>
          <Ionicons name="sparkles" size={18} color={colors.accent} />
          <View
            style={[s.onlineDot, { backgroundColor: colors.success, borderColor: colors.surface }]}
          />
        </View>
      );
    }
    if (conversation.type === "dm") {
      return (
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={title}
          avatarUrl={conversation.peerUser?.avatarUrl}
          presenceStatus={presenceStatus}
          size={36}
        />
      );
    }
    const isChannel = conversation.type === "channel";
    const bg = isChannel ? colors.violetSurface : colors.primarySurface;
    const fg = isChannel ? colors.violet : colors.primary;
    return (
      <View style={[s.avatarBox, { backgroundColor: bg }]}>
        {isChannel && conversation.isPublic === false ? (
          <Text style={[s.hashGlyph, { color: fg }]}>#</Text>
        ) : (
          <Ionicons
            name={isChannel ? "megaphone-outline" : "people-outline"}
            size={18}
            color={fg}
          />
        )}
      </View>
    );
  };

  const canCall =
    !isThread &&
    !isPlushkin &&
    (conversation.type === "dm" || conversation.type === "group") &&
    Boolean(onAudioCall && onVideoCall);

  return (
    <View style={s.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Назад"
        hitSlop={8}
        onPress={onBack}
        style={s.iconBtn}
      >
        <Ionicons name="arrow-back" size={22} color={colors.text} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={conversation.type === "dm" ? "Открыть профиль" : "Информация о чате"}
        onPress={onPressProfile}
        style={s.profileBtn}
      >
        {renderAvatar()}
        <View style={s.meta}>
          <View style={s.titleRow}>
            <Text style={s.title} numberOfLines={1}>
              {isThread ? "Обсуждение" : (topicTitle ?? title)}
            </Text>
            {!isThread && topicTitle && topicClosed ? (
              <Ionicons name="lock-closed" size={12} color={colors.textMuted} />
            ) : null}
            {isPlushkin ? (
              <View style={[s.badge, { backgroundColor: colors.accentSoft }]}>
                <Text style={[s.badgeTxt, { color: colors.accent }]}>AI</Text>
              </View>
            ) : null}
            {conversation.peerUser?.role === "guest" ? (
              <View style={[s.badge, { backgroundColor: colors.warnSurface }]}>
                <Text style={[s.badgeTxt, { color: colors.warnText }]}>Внешний</Text>
              </View>
            ) : null}
            {isMuted ? <Ionicons name="volume-mute" size={13} color={colors.textMuted} /> : null}
          </View>
          <Text
            style={[s.subtitle, typingNames.length > 0 && { color: colors.primary }]}
            numberOfLines={1}
          >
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
            style={s.iconBtn}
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
            style={s.iconBtn}
          >
            <Ionicons name="videocam-outline" size={21} color={colors.text} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Действия с чатом"
          hitSlop={6}
          onPress={onOpenMenu}
          style={s.iconBtn}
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
    paddingHorizontal: 8,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    gap: 6,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  profileBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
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
