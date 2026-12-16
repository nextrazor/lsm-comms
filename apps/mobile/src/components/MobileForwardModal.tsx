import { Ionicons } from "@expo/vector-icons";
import { type ChatMessageDTO, type ConversationSummaryDTO, isPlushkinDm } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../api";
import { formatMobilePreview } from "../chatUtils";
import { getConversationDisplayTitle } from "../screens/chatDetailHelpers";
import { useAppTheme } from "../theme";
import { Btn, createThemedStyles, EmptyState, ErrorBanner, ModalSheet, SearchBar } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

const MAX_TARGETS = 10;

interface MobileForwardModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  sourceConversationId: string;
  messages: ChatMessageDTO[];
  conversations: ConversationSummaryDTO[];
  onClose: () => void;
  onForwarded?: (targetIds: string[]) => void;
}

export function MobileForwardModal({
  visible,
  serverUrl,
  token,
  sourceConversationId,
  messages,
  conversations,
  onClose,
  onForwarded,
}: MobileForwardModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setSearch("");
    setSelectedIds([]);
    setErr(null);
  }, [visible]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.isArchived || c.type === "meeting") return false;
      if (!q) return true;
      return getConversationDisplayTitle(c).toLowerCase().includes(q);
    });
  }, [conversations, search]);

  const toggleTarget = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= MAX_TARGETS) return prev;
      return [...prev, id];
    });
  };

  const handleForward = async () => {
    if (messages.length === 0 || selectedIds.length === 0) return;
    setSending(true);
    setErr(null);
    try {
      await mobileApi.forwardMessages(serverUrl, token, sourceConversationId, {
        messageIds: messages.map((m) => m.id),
        targetConversationIds: selectedIds,
      });
      onForwarded?.(selectedIds);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось переслать сообщения");
    } finally {
      setSending(false);
    }
  };

  const firstMsg = messages[0];

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={selectedIds.length > 0}
      title={
        messages.length > 1 ? `Переслать сообщений: ${messages.length}` : "Переслать сообщение"
      }
      subtitle={`Выбрано чатов: ${selectedIds.length}/${MAX_TARGETS}`}
      maxHeight="85%"
      footer={({ requestClose }) => (
        <View style={s.footer}>
          <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
          <Btn
            label={`Переслать (${selectedIds.length})`}
            variant="primary"
            size="sm"
            loading={sending}
            disabled={selectedIds.length === 0 || messages.length === 0}
            onPress={() => {
              void handleForward();
            }}
          />
        </View>
      )}
    >
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {firstMsg ? (
        <View style={s.previewBox}>
          <Text style={s.previewTitle} numberOfLines={1}>
            {messages.length > 1
              ? `Пересылается сообщений: ${messages.length}`
              : firstMsg.senderName}
          </Text>
          <Text style={s.previewBody} numberOfLines={2}>
            {formatMobilePreview(firstMsg.type, firstMsg.content, firstMsg.deletedAt)}
          </Text>
        </View>
      ) : null}

      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Найти чат..."
        style={s.searchBar}
      />

      {filteredConversations.length === 0 ? (
        <EmptyState icon="chatbubbles-outline" title="Подходящих чатов нет" />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.list}>
          {filteredConversations.map((conv) => {
            const active = selectedIds.includes(conv.id);
            const title = getConversationDisplayTitle(conv);
            const isPlushkin = isPlushkinDm(conv);
            return (
              <Pressable
                key={conv.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                onPress={() => toggleTarget(conv.id)}
                style={[s.row, active && s.rowActive]}
              >
                {isPlushkin ? (
                  <View style={[s.typeIcon, { backgroundColor: colors.accentSoft }]}>
                    <Ionicons name="sparkles" size={16} color={colors.accent} />
                  </View>
                ) : conv.type === "dm" ? (
                  <MobileUserAvatar
                    serverUrl={serverUrl}
                    displayName={title}
                    avatarUrl={conv.peerUser?.avatarUrl}
                    size={36}
                  />
                ) : (
                  <View
                    style={[
                      s.typeIcon,
                      {
                        backgroundColor:
                          conv.type === "channel" ? colors.violetSurface : colors.primarySurface,
                      },
                    ]}
                  >
                    {conv.type === "channel" && conv.isPublic === false ? (
                      <Text style={[s.hashTxt, { color: colors.violet }]}>#</Text>
                    ) : (
                      <Ionicons
                        name={conv.type === "channel" ? "megaphone-outline" : "people-outline"}
                        size={17}
                        color={conv.type === "channel" ? colors.violet : colors.primary}
                      />
                    )}
                  </View>
                )}

                <View style={s.meta}>
                  <Text style={s.title} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={s.sub}>
                    {conv.type === "dm"
                      ? conv.peerUser?.role === "guest"
                        ? "Внешний"
                        : "Личный чат"
                      : conv.type === "channel"
                        ? "Канал"
                        : `Группа · ${conv.memberCount ?? 0} уч.`}
                  </Text>
                </View>

                <Ionicons
                  name={active ? "checkbox" : "square-outline"}
                  size={21}
                  color={active ? colors.primary : colors.textMuted}
                />
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  previewBox: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
    marginBottom: 10,
    gap: 2,
  },
  previewTitle: { fontSize: 12, fontWeight: "700", color: c.primary },
  previewBody: { fontSize: 13, color: c.textSecondary },
  searchBar: { marginBottom: 8 },
  list: { gap: 6, paddingBottom: 16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  rowActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  typeIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  hashTxt: { fontSize: 16, fontWeight: "800" },
  meta: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, fontWeight: "600", color: c.text },
  sub: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
