import Ionicons from "@expo/vector-icons/Ionicons";
import { createSingleFlightGuard } from "@lsm/shared/client";
import { useRef, useState } from "react";
import { FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackScopeProvider, useBackScopeModalClose } from "../../hooks/useBackHandler";
import { ChatDetailScreen } from "../../screens/ChatDetailScreen";
import type { MobileSocket } from "../../socket";
import { formatShortTime, RADII, useAppTheme } from "../../theme";
import type { BreakoutRoomChatMessage, ConversationSummaryDTO, UserRole } from "../../types";
import {
  createThemedStyles,
  KeyboardAvoidView,
  PERF_FLATLIST_PROPS,
  SegmentedTabs,
} from "../../ui";

export function MeetingChatModal({
  visible,
  onClose,
  serverUrl,
  token,
  currentUserId,
  currentUserRole,
  socket,
  meetingConv,
  activeBreakoutRoomId,
  activeBreakoutRoomName,
  chatModalTab,
  onChangeChatModalTab,
  breakoutMessages,
  mainChatUnread,
  breakoutChatUnread,
  onSendBreakoutChat,
}: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  socket: MobileSocket | null;
  meetingConv: ConversationSummaryDTO;
  activeBreakoutRoomId: string | null;
  activeBreakoutRoomName: string | null;
  chatModalTab: "main" | "room";
  onChangeChatModalTab: (tab: "main" | "room") => void;
  breakoutMessages: BreakoutRoomChatMessage[];
  mainChatUnread: number;
  breakoutChatUnread: number;
  onSendBreakoutChat: (text: string) => Promise<void>;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { scopeId, handleRequestClose } = useBackScopeModalClose(onClose);
  const [roomDraft, setRoomDraft] = useState("");
  const [sending, setSending] = useState(false);
  const sendGuardRef = useRef(createSingleFlightGuard());

  const sendRoom = async () => {
    const clean = roomDraft.trim();
    if (!clean || sending || sendGuardRef.current.active) return;
    await sendGuardRef.current.run(async () => {
      setSending(true);
      try {
        await onSendBreakoutChat(clean);
        setRoomDraft("");
      } finally {
        setSending(false);
      }
    });
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleRequestClose}>
      <BackScopeProvider value={scopeId}>
        <SafeAreaView style={s.root} edges={["top", "bottom"]}>
          <View style={s.topBar}>
            <Pressable onPress={onClose} style={s.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
            <Text style={s.title} numberOfLines={1}>
              Чат встречи
            </Text>
            {activeBreakoutRoomId ? (
              <View style={{ flex: 1 }}>
                <SegmentedTabs
                  value={chatModalTab}
                  onChange={onChangeChatModalTab}
                  options={[
                    { id: "main", label: "Общий", badge: mainChatUnread || undefined },
                    {
                      id: "room",
                      label: activeBreakoutRoomName || "Зал",
                      badge: breakoutChatUnread || undefined,
                    },
                  ]}
                />
              </View>
            ) : null}
          </View>

          {activeBreakoutRoomId && chatModalTab === "room" ? (
            <KeyboardAvoidView style={s.flex1}>
              <FlatList
                {...PERF_FLATLIST_PROPS}
                data={breakoutMessages}
                keyExtractor={(m) => m.id}
                contentContainerStyle={s.roomList}
                ListEmptyComponent={
                  <Text style={s.emptyText}>
                    Эфемерный чат сессионного зала. Сообщений пока нет.
                  </Text>
                }
                renderItem={({ item }) => (
                  <View style={s.msgCard}>
                    <View style={s.msgHeader}>
                      <Text style={s.msgAuthor}>{item.senderName}</Text>
                      <Text style={s.msgTime}>{formatShortTime(item.sentAt)}</Text>
                    </View>
                    <Text style={s.msgBody}>{item.text}</Text>
                  </View>
                )}
              />
              <View style={s.composer}>
                <TextInput
                  value={roomDraft}
                  onChangeText={setRoomDraft}
                  placeholder="Сообщение участникам зала..."
                  placeholderTextColor={colors.textDim}
                  style={s.input}
                  returnKeyType="send"
                  submitBehavior="submit"
                  enablesReturnKeyAutomatically
                  onSubmitEditing={() => void sendRoom()}
                />
                <Pressable
                  onPress={() => void sendRoom()}
                  disabled={!roomDraft.trim() || sending}
                  style={[s.sendBtn, (!roomDraft.trim() || sending) && { opacity: 0.45 }]}
                >
                  <Ionicons name="send" size={18} color="#ffffff" />
                </Pressable>
              </View>
            </KeyboardAvoidView>
          ) : (
            <View style={s.flex1}>
              <ChatDetailScreen
                serverUrl={serverUrl}
                token={token}
                currentUserId={currentUserId}
                currentUserRole={currentUserRole}
                conversation={meetingConv}
                socket={socket}
                onBack={onClose}
              />
            </View>
          )}
        </SafeAreaView>
      </BackScopeProvider>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  flex1: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 15, fontWeight: "700" },
  roomList: { padding: 14, gap: 8, flexGrow: 1 },
  emptyText: { color: colors.textDim, fontSize: 12, textAlign: "center", marginTop: 28 },
  msgCard: {
    padding: 10,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  msgHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  msgAuthor: { color: colors.text, fontSize: 12, fontWeight: "700" },
  msgTime: { color: colors.textDim, fontSize: 11 },
  msgBody: { color: colors.textSecondary, fontSize: 13 },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 14,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
}));
