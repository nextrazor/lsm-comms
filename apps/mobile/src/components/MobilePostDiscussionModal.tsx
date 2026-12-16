import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackScopeProvider, useBackScopeModalClose } from "../hooks/useBackHandler";
import { formatShortDateTime, useAppTheme } from "../theme";
import type { ChatMessageDTO } from "../types";
import { createThemedStyles } from "../ui";
import { MobileMarkdownText } from "./MobileMarkdownText";
import { SwipeBackContainer } from "./SwipeBackContainer";

const MarkdownTextCompat: ComponentType<
  ComponentProps<typeof MobileMarkdownText> & {
    currentUserName?: string;
    persistSeed?: string;
  }
> = MobileMarkdownText;

interface MobilePostDiscussionModalProps {
  visible: boolean;
  post: ChatMessageDTO | null;
  currentUserName?: string;
  onClose: () => void;
  renderThreadDetail: (post: ChatMessageDTO) => ReactNode;
  /** Left-edge swipe returns to the parent chat; off while the thread is in selection mode. */
  swipeBackEnabled?: boolean;
}

export function MobilePostDiscussionModal({
  visible,
  post,
  currentUserName,
  onClose,
  renderThreadDetail,
  swipeBackEnabled = true,
}: MobilePostDiscussionModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const { scopeId, handleRequestClose } = useBackScopeModalClose(onClose);
  const attCount = post?.attachments?.length ?? 0;

  return (
    <Modal
      visible={visible && Boolean(post)}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      <BackScopeProvider value={scopeId}>
        <SwipeBackContainer enabled={swipeBackEnabled} onBack={onClose}>
          <View
            style={[
              s.root,
              {
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
              },
            ]}
          >
            {post ? (
              <>
                <View style={s.header}>
                  <Pressable onPress={onClose} hitSlop={8} style={s.backBtn}>
                    <Ionicons name="arrow-back" size={22} color={colors.text} />
                  </Pressable>
                  <View style={s.headerMeta}>
                    <Text style={s.headerTitle}>Обсуждение публикации</Text>
                    <Text style={s.headerSub} numberOfLines={1}>
                      {post.senderName} · {formatShortDateTime(post.createdAt)}
                    </Text>
                  </View>
                </View>

                <View style={s.rootCard}>
                  <View style={s.rootTop}>
                    <Text style={s.rootAuthor} numberOfLines={1}>
                      {post.senderName}
                    </Text>
                    {attCount > 0 ? (
                      <View style={s.attBadge}>
                        <Ionicons name="attach" size={12} color={colors.primary} />
                        <Text style={s.attBadgeTxt}>Вложений: {attCount}</Text>
                      </View>
                    ) : null}
                  </View>
                  {post.content ? (
                    <MarkdownTextCompat
                      content={post.content}
                      sources={post.aiMeta?.sources}
                      currentUserName={currentUserName}
                      persistSeed={post.id}
                    />
                  ) : attCount > 0 ? (
                    <Text style={s.emptyMediaTxt}>Публикация с медиавложениями ({attCount})</Text>
                  ) : null}
                </View>

                <View style={s.chatWrap}>{renderThreadDetail(post)}</View>
              </>
            ) : null}
          </View>
        </SwipeBackContainer>
      </BackScopeProvider>
    </Modal>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  headerMeta: { flex: 1, minWidth: 0 },
  headerTitle: { fontSize: 16, fontWeight: "700", color: c.text },
  headerSub: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  rootCard: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: c.surfaceElevated,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    gap: 6,
    maxHeight: 200,
  },
  rootTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rootAuthor: { fontSize: 13, fontWeight: "700", color: c.primary, flex: 1 },
  attBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  attBadgeTxt: { fontSize: 11, fontWeight: "700", color: c.primary },
  emptyMediaTxt: { fontSize: 13, fontStyle: "italic", color: c.textSecondary },
  chatWrap: { flex: 1 },
}));
