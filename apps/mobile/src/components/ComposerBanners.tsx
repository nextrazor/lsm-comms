import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, Text, View } from "react-native";
import { formatMobilePreview } from "../chatUtils";
import { extractReplyDeletedAt } from "../screens/chatDetailHelpers";
import { useAppTheme } from "../theme";
import type { ChatMessageDTO } from "../types";
import { createThemedStyles } from "../ui";

export function ComposerReplyEditBanner({
  editingMessage,
  replyTo,
  replyQuote,
  onCancelEdit,
  onClearReply,
}: {
  editingMessage: ChatMessageDTO | null;
  replyTo: ChatMessageDTO | null;
  replyQuote?: string | null;
  onCancelEdit: () => void;
  onClearReply: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (editingMessage) {
    return (
      <View style={s.editBanner}>
        <Ionicons name="pencil-outline" size={16} color={colors.warn} />
        <View style={s.bannerTextWrap}>
          <Text style={s.editBannerTitle}>Редактирование сообщения</Text>
          <Text style={s.bannerSub} numberOfLines={1}>
            {editingMessage.content}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Отменить редактирование"
          hitSlop={8}
          onPress={onCancelEdit}
        >
          <Ionicons name="close" size={18} color={colors.textMuted} />
        </Pressable>
      </View>
    );
  }

  if (replyTo) {
    const replyDel = extractReplyDeletedAt(replyTo);
    return (
      <View style={s.replyBanner}>
        <Ionicons
          name={replyQuote ? "chatbox-ellipses-outline" : "return-down-back-outline"}
          size={16}
          color={colors.primary}
        />
        <View style={s.bannerTextWrap}>
          <Text style={s.replyBannerTitle}>
            {replyQuote ? `Цитата · ${replyTo.senderName}` : `Ответ: ${replyTo.senderName}`}
          </Text>
          <Text style={s.bannerSub} numberOfLines={replyQuote ? 2 : 1}>
            {replyQuote
              ? `«${replyQuote}»`
              : formatMobilePreview(replyTo.type, replyTo.content, replyDel)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Отменить ответ"
          hitSlop={8}
          onPress={onClearReply}
        >
          <Ionicons name="close" size={18} color={colors.textMuted} />
        </Pressable>
      </View>
    );
  }

  return null;
}

const useStyles = createThemedStyles((c) => ({
  editBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.warnSurface,
    borderLeftWidth: 3,
    borderLeftColor: c.warn,
  },
  editBannerTitle: { fontSize: 12, fontWeight: "700", color: c.warnText },
  replyBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
  },
  replyBannerTitle: { fontSize: 12, fontWeight: "700", color: c.primary },
  bannerTextWrap: { flex: 1, minWidth: 0 },
  bannerSub: { fontSize: 12, color: c.textSecondary },
}));
