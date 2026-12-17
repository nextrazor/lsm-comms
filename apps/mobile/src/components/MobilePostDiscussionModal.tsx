import { Ionicons } from "@expo/vector-icons";
import {
  type ComponentProps,
  type ComponentType,
  type MutableRefObject,
  type ReactNode,
  useRef,
} from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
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

export interface ThreadHeaderActionsHandle {
  openSearch: () => void;
  openClean: () => void;
}

interface MobilePostDiscussionModalProps {
  visible: boolean;
  post: ChatMessageDTO | null;
  currentUserName?: string;
  canModerate?: boolean;
  onClose: () => void;
  renderThreadDetail: (
    post: ChatMessageDTO,
    actionsRef: MutableRefObject<ThreadHeaderActionsHandle | null>,
  ) => ReactNode;
  /** Left-edge swipe returns to the parent chat; off while the thread is in selection mode. */
  swipeBackEnabled?: boolean;
}

export function MobilePostDiscussionModal({
  visible,
  post,
  currentUserName,
  canModerate = false,
  onClose,
  renderThreadDetail,
  swipeBackEnabled = true,
}: MobilePostDiscussionModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const { scopeId, handleRequestClose } = useBackScopeModalClose(onClose);
  const actionsRef = useRef<ThreadHeaderActionsHandle | null>(null);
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Назад"
                    onPress={onClose}
                    hitSlop={8}
                    style={s.backBtn}
                  >
                    <Ionicons name="arrow-back" size={22} color={colors.text} />
                  </Pressable>
                  <View style={s.headerMeta}>
                    <Text style={s.headerTitle}>Обсуждение публикации</Text>
                    <Text style={s.headerSub} numberOfLines={1}>
                      {post.senderName} · {formatShortDateTime(post.createdAt)}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Поиск в обсуждении"
                    onPress={() => actionsRef.current?.openSearch()}
                    hitSlop={8}
                    style={({ pressed }) => [s.headerIconBtn, pressed && { opacity: 0.72 }]}
                  >
                    <Ionicons name="search-outline" size={20} color={colors.text} />
                  </Pressable>
                  {canModerate ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Очистить комментарии"
                      onPress={() => actionsRef.current?.openClean()}
                      hitSlop={8}
                      style={({ pressed }) => [s.headerIconBtn, pressed && { opacity: 0.72 }]}
                    >
                      <Ionicons name="trash-outline" size={19} color={colors.textMuted} />
                    </Pressable>
                  ) : null}
                </View>

                {post.deletedAt ? (
                  <View style={s.deletedBanner}>
                    <Ionicons name="alert-circle-outline" size={15} color={colors.dangerText} />
                    <Text style={s.deletedBannerTxt}>
                      Исходная публикация удалена · новые комментарии отключены
                    </Text>
                  </View>
                ) : (
                  <ScrollView
                    style={s.rootCard}
                    contentContainerStyle={s.rootCardInner}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={false}
                  >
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
                  </ScrollView>
                )}

                <View style={s.chatWrap}>{renderThreadDetail(post, actionsRef)}</View>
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
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  deletedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: c.dangerSurface,
    borderBottomWidth: 1,
    borderBottomColor: c.dangerBorder,
  },
  deletedBannerTxt: { flex: 1, fontSize: 12.5, fontWeight: "600", color: c.dangerText },
  rootCard: {
    backgroundColor: c.surfaceElevated,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    maxHeight: 190,
  },
  rootCardInner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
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
