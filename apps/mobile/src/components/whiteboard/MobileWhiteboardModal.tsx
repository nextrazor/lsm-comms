import Ionicons from "@expo/vector-icons/Ionicons";
import {
  buildWhiteboardShareUrl,
  type ConversationSummaryDTO,
  type MeetingSummary,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileApi } from "../../api";
import { RADII, SPACING, useAppTheme } from "../../theme";
import { copyText, EmptyState, ModalSheet } from "../../ui";
import { MobileWhiteboardWebView } from "./MobileWhiteboardWebView";

export interface MobileWhiteboardModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  board: WhiteboardSummaryDTO | null;
  conversations?: ConversationSummaryDTO[];
  readonly?: boolean;
  embedded?: boolean;
  onClose: () => void;
  onJoinMeeting?: (meeting: MeetingSummary) => void;
  onToast?: (msg: string) => void;
}

export function MobileWhiteboardModal({
  visible,
  serverUrl,
  token,
  board,
  conversations = [],
  readonly = false,
  embedded = false,
  onClose,
  onJoinMeeting,
  onToast,
}: MobileWhiteboardModalProps) {
  const { colors } = useAppTheme();
  const [shareOpen, setShareOpen] = useState(false);
  const [busyShareId, setBusyShareId] = useState<string | null>(null);
  const [creatingMeeting, setCreatingMeeting] = useState(false);
  const [titleOverride, setTitleOverride] = useState<string | null>(null);

  if (!board) return null;

  const title = titleOverride ?? board.title;

  const handleCopyLink = () => {
    void copyText(buildWhiteboardShareUrl(serverUrl, board.slug));
    onToast?.("Ссылка на доску скопирована");
  };

  const handleShareToChat = async (conversationId: string) => {
    setBusyShareId(conversationId);
    try {
      await mobileApi.shareWhiteboardToChat(serverUrl, token, board.id, { conversationId });
      setShareOpen(false);
      onToast?.("Доска отправлена в чат");
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Не удалось отправить в чат");
    } finally {
      setBusyShareId(null);
    }
  };

  const handleStartMeeting = async () => {
    if (creatingMeeting || !onJoinMeeting) return;
    setCreatingMeeting(true);
    try {
      const res = await mobileApi.createMeetingFromWhiteboard(serverUrl, token, board.id, {});
      onClose();
      onJoinMeeting(res.meeting);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Не удалось создать встречу");
    } finally {
      setCreatingMeeting(false);
    }
  };

  const content = (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} edges={["top", "bottom"]}>
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surfaceSubtle, borderBottomColor: colors.border },
        ]}
      >
        <Pressable
          onPress={onClose}
          hitSlop={8}
          accessibilityLabel="Закрыть доску"
          style={[styles.iconBtn, { backgroundColor: colors.surfaceHover }]}
        >
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </Pressable>
        <View style={styles.titleWrap}>
          <Text numberOfLines={1} style={[styles.title, { color: colors.text }]}>
            {title}
          </Text>
        </View>
        <View style={styles.actions}>
          {!readonly && onJoinMeeting ? (
            <Pressable
              onPress={() => void handleStartMeeting()}
              accessibilityLabel="Встреча по доске"
              style={[styles.iconBtn, { backgroundColor: colors.primarySurface }]}
            >
              <Ionicons name="videocam-outline" size={18} color={colors.primary} />
            </Pressable>
          ) : null}
          {!readonly && conversations.length > 0 ? (
            <Pressable
              onPress={() => setShareOpen(true)}
              accessibilityLabel="Поделиться в чат"
              style={[styles.iconBtn, { backgroundColor: colors.surfaceHover }]}
            >
              <Ionicons name="share-social-outline" size={18} color={colors.text} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={handleCopyLink}
            accessibilityLabel="Скопировать ссылку"
            style={[styles.iconBtn, { backgroundColor: colors.surfaceHover }]}
          >
            <Ionicons name="link-outline" size={18} color={colors.text} />
          </Pressable>
        </View>
      </View>

      <MobileWhiteboardWebView
        serverUrl={serverUrl}
        token={token}
        boardId={board.id}
        readonly={readonly}
        onClose={onClose}
        onBoardChanged={(_id, nextTitle) => {
          if (nextTitle) setTitleOverride(nextTitle);
        }}
        onToast={onToast}
      />

      <ModalSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Отправить доску в чат"
        maxHeight="70%"
      >
        {conversations.length === 0 ? (
          <EmptyState
            icon="chatbubbles-outline"
            title="Нет доступных чатов"
            description="Откройте или создайте диалог, чтобы поделиться доской."
          />
        ) : (
          <FlatList
            data={conversations}
            keyExtractor={(c) => c.id}
            renderItem={({ item }) => (
              <Pressable
                disabled={busyShareId === item.id}
                onPress={() => void handleShareToChat(item.id)}
                style={[styles.chatRow, { borderBottomColor: colors.border }]}
              >
                <Ionicons name="chatbubble-outline" size={18} color={colors.accent} />
                <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.text }]}>
                  {item.title}
                </Text>
              </Pressable>
            )}
          />
        )}
      </ModalSheet>
    </SafeAreaView>
  );

  if (embedded) {
    return visible ? (
      <View style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>{content}</View>
    ) : null;
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderBottomWidth: 1,
    gap: 8,
  },
  titleWrap: { flex: 1, minWidth: 0 },
  title: { fontSize: 15, fontWeight: "700" },
  actions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
  },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chatTitle: { flex: 1, fontSize: 14, fontWeight: "500" },
});
