import Ionicons from "@expo/vector-icons/Ionicons";
import { type ConversationSummaryDTO, isPlushkinBotConversation } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

export function MobilePlushkinThreadsControl({
  serverUrl,
  token,
  activeConversation,
  conversations,
  onSelectThread,
}: {
  serverUrl: string;
  token: string;
  activeConversation: ConversationSummaryDTO;
  conversations: ConversationSummaryDTO[];
  onSelectThread: (conv: ConversationSummaryDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [threads, setThreads] = useState<ConversationSummaryDTO[]>([]);

  const primaryIds = useMemo(
    () => new Set(conversations.filter(isPlushkinBotConversation).map((c) => c.id)),
    [conversations],
  );

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    void mobileApi
      .listPlushkinThreads(serverUrl, token)
      .then((res) => {
        if (alive) setThreads(res.threads);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, serverUrl, token]);

  const merged = useMemo(() => {
    const byId = new Map<string, ConversationSummaryDTO>();
    byId.set(activeConversation.id, activeConversation);
    for (const t of threads) byId.set(t.id, t);
    const list = Array.from(byId.values()).sort(
      (a, b) =>
        Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
        Date.parse(a.lastMessage?.createdAt ?? a.createdAt),
    );
    const q = search.trim().toLowerCase();
    return q
      ? list.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            (t.lastMessage?.content ?? "").toLowerCase().includes(q),
        )
      : list;
  }, [activeConversation, threads, search]);

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const res = await mobileApi.createPlushkinThread(serverUrl, token);
      setThreads((prev) => [res.conversation, ...prev.filter((x) => x.id !== res.conversation.id)]);
      setOpen(false);
      onSelectThread(res.conversation);
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось создать диалог");
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (id: string) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    if (!next) return;
    try {
      const res = await mobileApi.renamePlushkinThread(serverUrl, token, id, next);
      setThreads((prev) => prev.map((t) => (t.id === id ? res.conversation : t)));
      if (activeConversation.id === id) onSelectThread(res.conversation);
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось переименовать диалог");
    }
  };

  const handleDelete = (id: string, title: string) => {
    if (primaryIds.has(id)) return;
    Alert.alert("Удалить диалог?", `«${title}» будет удалён без возможности восстановления.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await mobileApi.deletePlushkinThread(serverUrl, token, id);
              const rest = merged.filter((t) => t.id !== id);
              setThreads((prev) => prev.filter((t) => t.id !== id));
              if (activeConversation.id === id && rest[0]) onSelectThread(rest[0]);
            } catch (err) {
              Alert.alert(
                "Ошибка",
                err instanceof Error ? err.message : "Не удалось удалить диалог",
              );
            }
          })();
        },
      },
    ]);
  };

  const handleExportMarkdown = async () => {
    try {
      const res = await mobileApi.listMessages(serverUrl, token, activeConversation.id, {
        limit: 100,
      });
      const body = res.messages
        .filter((m) => !m.deletedAt)
        .map((m) => `### ${m.senderRole === "ai_agent" ? "Плюшкин" : m.senderName}\n\n${m.content}`)
        .join("\n\n---\n\n");
      await Share.share({
        title: activeConversation.title || "Диалог с Плюшкиным",
        message: `# ${activeConversation.title || "Диалог с Плюшкиным"}\n\n${body}`,
      });
    } catch (err) {
      Alert.alert(
        "Ошибка",
        err instanceof Error ? err.message : "Не удалось экспортировать диалог",
      );
    }
  };

  return (
    <>
      <Pressable
        testID="mobile-plushkin-threads-btn"
        hitSlop={8}
        style={s.triggerBtn}
        onPress={() => setOpen(true)}
      >
        <Ionicons name="time-outline" size={18} color={colors.primary} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={s.backdrop}>
          <View style={s.sheet}>
            <View style={s.sheetHeader}>
              <Text style={s.sheetTitle}>История Плюшкина</Text>
              <View style={s.headerRight}>
                <Pressable
                  onPress={() => void handleExportMarkdown()}
                  style={s.iconBtn}
                  accessibilityLabel="Экспортировать диалог в Markdown"
                >
                  <Ionicons name="share-outline" size={18} color={colors.primary} />
                </Pressable>
                <Pressable disabled={creating} onPress={() => void handleCreate()} style={s.newBtn}>
                  <Ionicons name="add" size={14} color="#fff" />
                  <Text style={s.newBtnText}>Новый</Text>
                </Pressable>
                <Pressable onPress={() => setOpen(false)} style={s.closeBtn}>
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>

            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Поиск по диалогам..."
              placeholderTextColor={colors.textDim}
              style={s.searchInput}
            />

            {loading ? (
              <View style={s.center}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : (
              <ScrollView style={s.list}>
                {merged.map((t) => {
                  const active = t.id === activeConversation.id;
                  const title =
                    t.title && t.title !== "Плюшкин" ? t.title : "Основной диалог с Плюшкиным";
                  const canDelete = !primaryIds.has(t.id);
                  return (
                    <View key={t.id} style={[s.row, active && s.rowActive]}>
                      {renamingId === t.id ? (
                        <View style={s.renameRow}>
                          <TextInput
                            value={renameDraft}
                            onChangeText={setRenameDraft}
                            onSubmitEditing={() => void handleRename(t.id)}
                            autoFocus
                            style={s.renameInput}
                          />
                          <Pressable onPress={() => void handleRename(t.id)} style={s.iconBtn}>
                            <Ionicons name="checkmark" size={17} color={colors.success} />
                          </Pressable>
                          <Pressable onPress={() => setRenamingId(null)} style={s.iconBtn}>
                            <Ionicons name="close" size={17} color={colors.textMuted} />
                          </Pressable>
                        </View>
                      ) : (
                        <>
                          <Pressable
                            style={s.rowMain}
                            onPress={() => {
                              setOpen(false);
                              onSelectThread(t);
                            }}
                          >
                            <Text style={s.rowTitle} numberOfLines={1}>
                              {title}
                            </Text>
                            {t.lastMessage?.content ? (
                              <Text style={s.rowSnippet} numberOfLines={1}>
                                {t.lastMessage.content.replace(/^#+\s*/, "").slice(0, 64)}
                              </Text>
                            ) : null}
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            style={s.iconBtn}
                            onPress={() => {
                              setRenamingId(t.id);
                              setRenameDraft(title);
                            }}
                          >
                            <Ionicons name="pencil-outline" size={15} color={colors.textMuted} />
                          </Pressable>
                          {canDelete ? (
                            <Pressable
                              hitSlop={6}
                              style={s.iconBtn}
                              onPress={() => handleDelete(t.id, title)}
                            >
                              <Ionicons name="trash-outline" size={15} color={colors.danger} />
                            </Pressable>
                          ) : null}
                        </>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  triggerBtn: { padding: 7, borderRadius: 10, backgroundColor: colors.primarySurface },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-end",
  },
  sheet: {
    maxHeight: "75%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    gap: 10,
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  newBtnText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  closeBtn: { padding: 4 },
  searchInput: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
  },
  center: { paddingVertical: 28, alignItems: "center" },
  list: { maxHeight: 380 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginBottom: 4,
  },
  rowActive: { backgroundColor: colors.primarySurface },
  rowMain: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 13.5, fontWeight: "600", color: colors.text },
  rowSnippet: { fontSize: 11.5, color: colors.textMuted, marginTop: 2 },
  iconBtn: { padding: 6 },
  renameRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  renameInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    color: colors.text,
    fontSize: 13,
  },
}));
