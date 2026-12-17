import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationSummaryDTO,
  formatBotCountLabel,
  formatGroupPrivacyLabel,
  formatParticipantsCount,
} from "@lsm/shared/client";
import { Pressable, Text, View } from "react-native";
import { getConversationDisplayTitle } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { ConversationAvatar } from "./ConversationAvatar";

export interface ChatInfoHeroAndActionsProps {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  memberCount: number;
  canEdit: boolean;
  editing: boolean;
  isMuted: boolean;
  hasBotsButton: boolean;
  onToggleEdit: () => void;
  onUploadAvatar: () => void;
  onDeleteAvatar: () => void;
  onMuteChoice: () => void;
  onTogglePin: () => void;
  onOpenFolders: () => void;
  onOpenBots?: () => void;
  onOpenSearch: () => void;
}

export function ChatInfoHeroAndActions({
  serverUrl,
  token,
  conversation,
  memberCount,
  canEdit,
  editing,
  isMuted,
  hasBotsButton,
  onToggleEdit,
  onUploadAvatar,
  onDeleteAvatar,
  onMuteChoice,
  onTogglePin,
  onOpenFolders,
  onOpenBots,
  onOpenSearch,
}: ChatInfoHeroAndActionsProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const displayTitle = getConversationDisplayTitle(conversation);
  const subtitle =
    conversation.type === "dm"
      ? conversation.peerUser?.email || "Личный чат"
      : `${formatGroupPrivacyLabel(conversation.type === "channel" ? "channel" : "group", conversation.isPublic !== false)} · ${formatParticipantsCount(memberCount || conversation.memberCount || 0)}`;

  return (
    <>
      <View style={s.heroCard}>
        {canEdit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editing ? "Закрыть редактирование" : "Редактировать чат"}
            onPress={onToggleEdit}
            style={({ pressed }) => [s.editBtn, pressed && { opacity: 0.72 }]}
          >
            <Ionicons
              name={editing ? "close" : "create-outline"}
              size={18}
              color={colors.primary}
            />
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole={canEdit ? "button" : undefined}
          accessibilityLabel={canEdit ? "Изменить фото чата" : undefined}
          disabled={!canEdit}
          onPress={onUploadAvatar}
          style={({ pressed }) => [s.avatarWrap, pressed && canEdit && { opacity: 0.84 }]}
        >
          <ConversationAvatar
            conversation={conversation}
            serverUrl={serverUrl}
            token={token}
            size={74}
          />
          {canEdit ? (
            <View style={s.camBadge}>
              <Ionicons name="camera" size={13} color="#ffffff" />
            </View>
          ) : null}
        </Pressable>

        {canEdit && conversation.avatarUrl ? (
          <Pressable
            onPress={onDeleteAvatar}
            style={({ pressed }) => [s.delAvatarBtn, pressed && { opacity: 0.72 }]}
          >
            <Ionicons name="trash-outline" size={12} color={colors.dangerText} />
            <Text style={s.delAvatarTxt}>Удалить фото</Text>
          </Pressable>
        ) : null}

        <Text style={s.chatTitle}>{displayTitle}</Text>
        <Text style={s.chatSub}>{subtitle}</Text>

        {conversation.description && !editing ? (
          <Text style={s.chatDesc}>{conversation.description}</Text>
        ) : null}
        {conversation.tags?.length && !editing ? (
          <View style={s.tagsView}>
            {conversation.tags.map((t) => (
              <View key={t} style={s.tagReadChip}>
                <Text style={s.tagReadTxt}>#{t}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <View style={s.quickActions}>
        <Pressable
          accessibilityRole="button"
          onPress={onMuteChoice}
          style={({ pressed }) => [s.actionTile, pressed && { opacity: 0.76 }]}
        >
          <Ionicons
            name={isMuted ? "notifications-outline" : "notifications-off-outline"}
            size={19}
            color={colors.primary}
          />
          <Text style={s.actionTxt} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            {isMuted ? "Вкл. звук" : "Без звука"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onTogglePin}
          style={({ pressed }) => [s.actionTile, pressed && { opacity: 0.76 }]}
        >
          <Ionicons
            name={conversation.isPinned ? "pin" : "pin-outline"}
            size={19}
            color={colors.primary}
          />
          <Text style={s.actionTxt} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            {conversation.isPinned ? "Открепить" : "Закрепить"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onOpenFolders}
          style={({ pressed }) => [s.actionTile, pressed && { opacity: 0.76 }]}
        >
          <Ionicons name="folder-outline" size={19} color={colors.primary} />
          <Text style={s.actionTxt} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            Папки
          </Text>
        </Pressable>
        {hasBotsButton && onOpenBots ? (
          <Pressable
            accessibilityRole="button"
            onPress={onOpenBots}
            style={({ pressed }) => [s.actionTile, pressed && { opacity: 0.76 }]}
          >
            <Ionicons name="hardware-chip-outline" size={19} color={colors.primary} />
            <Text
              style={s.actionTxt}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
            >
              {conversation.botCount ? formatBotCountLabel(conversation.botCount) : "Боты"}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={onOpenSearch}
          style={({ pressed }) => [s.actionTile, pressed && { opacity: 0.76 }]}
        >
          <Ionicons name="search-outline" size={19} color={colors.primary} />
          <Text style={s.actionTxt} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            Поиск
          </Text>
        </Pressable>
      </View>
    </>
  );
}

const useStyles = createThemedStyles((c) => ({
  heroCard: {
    position: "relative",
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 4,
  },
  editBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarWrap: { position: "relative", marginBottom: 4 },
  camBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: c.primary,
    borderWidth: 2,
    borderColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  delAvatarBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: c.dangerSurface,
    marginBottom: 2,
  },
  delAvatarTxt: { fontSize: 11, fontWeight: "600", color: c.dangerText },
  chatTitle: { fontSize: 18, fontWeight: "700", color: c.text, textAlign: "center" },
  chatSub: { fontSize: 13, color: c.textSecondary, textAlign: "center" },
  chatDesc: {
    fontSize: 13,
    color: c.textSecondary,
    marginTop: 6,
    lineHeight: 18,
    textAlign: "center",
  },
  tagsView: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 5,
    marginTop: 6,
  },
  tagReadChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  tagReadTxt: { fontSize: 11, fontWeight: "600", color: c.primary },
  quickActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 12,
  },
  actionTile: {
    flexGrow: 1,
    flexBasis: "16%",
    minWidth: 56,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 3,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  actionTxt: { fontSize: 10.5, fontWeight: "600", color: c.text, textAlign: "center" },
}));
