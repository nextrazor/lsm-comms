import Ionicons from "@expo/vector-icons/Ionicons";
import { type ConversationSummaryDTO, isPlushkinDm } from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import { KeyboardAvoidView } from "../ui";
import { useThreadSheetStyles as useStyles } from "./plushkinAiStyles";
import { shareThreadAsMarkdown } from "./plushkinMeetingUtils";

export function MobilePlushkinThreadsControl({
  serverUrl,
  token,
  activeConversation,
  conversations,
  onSelectThread,
  onThreadTitleSynced,
}: {
  serverUrl: string;
  token: string;
  activeConversation: ConversationSummaryDTO;
  conversations: ConversationSummaryDTO[];
  onSelectThread: (conv: ConversationSummaryDTO) => void;
  onThreadTitleSynced?: (conv: ConversationSummaryDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [renameBusy, setRenameBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [threads, setThreads] = useState<ConversationSummaryDTO[]>([]);
  const activeConvRef = useRef(activeConversation);
  activeConvRef.current = activeConversation;
  const syncCallbackRef = useRef(onThreadTitleSynced);
  syncCallbackRef.current = onThreadTitleSynced;

  const primaryIds = useMemo(
    () => new Set(conversations.filter(isPlushkinDm).map((c) => c.id)),
    [conversations],
  );

  const fetchThreads = useCallback(
    (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      let alive = true;
      void mobileApi
        .listPlushkinThreads(serverUrl, token)
        .then((res) => {
          if (!alive) return;
          setThreads(res.threads);
          const cur = activeConvRef.current;
          const match = res.threads.find((t) => t.id === cur.id);
          if (match && match.title !== cur.title) syncCallbackRef.current?.(match);
        })
        .catch(() => {})
        .finally(() => {
          if (alive && showSpinner) setLoading(false);
        });
      return () => {
        alive = false;
      };
    },
    [serverUrl, token],
  );

  useEffect(() => fetchThreads(false), [fetchThreads]);
  useEffect(() => (open ? fetchThreads(true) : undefined), [open, fetchThreads]);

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
    const next = renameDraft.trim().slice(0, 80);
    if (!next || renameBusy) {
      if (!next) setRenamingId(null);
      return;
    }
    setRenameBusy(true);
    try {
      const res = await mobileApi.renamePlushkinThread(serverUrl, token, id, next);
      setThreads((prev) => prev.map((t) => (t.id === id ? res.conversation : t)));
      if (activeConversation.id === id) {
        onSelectThread(res.conversation);
        onThreadTitleSynced?.(res.conversation);
      }
      setRenamingId(null);
    } catch (err) {
      Alert.alert("Ошибка", err instanceof Error ? err.message : "Не удалось переименовать диалог");
    } finally {
      setRenameBusy(false);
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
          void mobileApi
            .deletePlushkinThread(serverUrl, token, id)
            .then(() => {
              const rest = merged.filter((t) => t.id !== id);
              setThreads((prev) => prev.filter((t) => t.id !== id));
              if (activeConversation.id === id && rest[0]) onSelectThread(rest[0]);
            })
            .catch((err: unknown) =>
              Alert.alert(
                "Ошибка",
                err instanceof Error ? err.message : "Не удалось удалить диалог",
              ),
            );
        },
      },
    ]);
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await shareThreadAsMarkdown(serverUrl, token, activeConversation);
    } catch (err) {
      Alert.alert(
        "Ошибка",
        err instanceof Error ? err.message : "Не удалось экспортировать диалог",
      );
    } finally {
      setExporting(false);
    }
  };

  const triggerTitle =
    activeConversation.title && activeConversation.title !== "Плюшкин"
      ? activeConversation.title
      : "История диалогов";
  const threadCount = merged.length;

  return (
    <>
      <View style={s.triggerRow}>
        <Pressable
          testID="mobile-plushkin-threads-btn"
          hitSlop={6}
          style={({ pressed }) => [s.triggerBtn, pressed && { opacity: 0.78 }]}
          onPress={() => setOpen(true)}
        >
          <Ionicons name="time-outline" size={16} color={colors.primary} />
          <Text style={s.triggerTxt} numberOfLines={1}>
            {triggerTitle}
          </Text>
          {threadCount > 1 ? <Text style={s.triggerCount}>{threadCount}</Text> : null}
          <Ionicons name="chevron-down" size={14} color={colors.textMuted} />
        </Pressable>
        <Pressable
          disabled={creating}
          hitSlop={6}
          onPress={() => {
            void handleCreate();
          }}
          style={({ pressed }) => [s.quickNewBtn, pressed && { opacity: 0.78 }]}
        >
          <Ionicons name="add" size={14} color={colors.primary} />
          <Text style={s.quickNewTxt}>Новый</Text>
        </Pressable>
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidView style={s.backdrop}>
          <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <View style={s.sheetHeader}>
              <Text style={s.sheetTitle}>История Плюшкина</Text>
              <View style={s.headerRight}>
                <Pressable
                  disabled={exporting}
                  onPress={() => {
                    void handleExport();
                  }}
                  style={s.iconBtn}
                  accessibilityLabel="Экспортировать диалог в Markdown"
                >
                  {exporting ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons name="share-outline" size={18} color={colors.primary} />
                  )}
                </Pressable>
                <Pressable
                  disabled={creating}
                  onPress={() => {
                    void handleCreate();
                  }}
                  style={s.newBtn}
                >
                  <Ionicons name="add" size={14} color="#fff" />
                  <Text style={s.newBtnText}>Новый</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Закрыть историю диалогов"
                  onPress={() => setOpen(false)}
                  style={s.closeBtn}
                >
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>

            <View style={s.searchBox}>
              <Ionicons name="search-outline" size={15} color={colors.textDim} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Поиск по диалогам..."
                placeholderTextColor={colors.textDim}
                style={s.searchInput}
              />
              {search.length > 0 ? (
                <Pressable onPress={() => setSearch("")} hitSlop={8} accessibilityLabel="Очистить">
                  <Ionicons name="close-circle" size={16} color={colors.textDim} />
                </Pressable>
              ) : null}
            </View>

            {loading ? (
              <View style={s.center}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : merged.length === 0 ? (
              <View style={s.emptyBox}>
                <Ionicons name="search-outline" size={24} color={colors.textDim} />
                <Text style={s.emptyTxt}>
                  {search.trim()
                    ? `По запросу «${search.trim()}» ничего не найдено`
                    : "Пока нет сохранённых диалогов"}
                </Text>
              </View>
            ) : (
              <ScrollView style={s.list} keyboardShouldPersistTaps="handled">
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
                            maxLength={80}
                            editable={!renameBusy}
                            onSubmitEditing={() => {
                              void handleRename(t.id);
                            }}
                            autoFocus
                            style={s.renameInput}
                          />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Сохранить название"
                            disabled={renameBusy}
                            onPress={() => {
                              void handleRename(t.id);
                            }}
                            style={s.iconBtn}
                          >
                            {renameBusy ? (
                              <ActivityIndicator size="small" color={colors.success} />
                            ) : (
                              <Ionicons name="checkmark" size={17} color={colors.success} />
                            )}
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Отменить переименование"
                            disabled={renameBusy}
                            onPress={() => setRenamingId(null)}
                            style={s.iconBtn}
                          >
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
                            accessibilityRole="button"
                            accessibilityLabel="Переименовать диалог"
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
                              accessibilityRole="button"
                              accessibilityLabel="Удалить диалог"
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
        </KeyboardAvoidView>
      </Modal>
    </>
  );
}
