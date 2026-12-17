import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ConversationSummaryDTO,
  type MeetingSummary,
  WHITEBOARD_TEMPLATES_META,
  type WhiteboardSummaryDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { mobileApi } from "../api";
import { MobileWhiteboardModal } from "../components/whiteboard/MobileWhiteboardModal";
import { usePendingWhiteboardSlug } from "../hooks/mobileWhiteboardNav";
import { formatShortDateTime, RADII, SPACING, useAppTheme } from "../theme";
import {
  Badge,
  Btn,
  createThemedStyles,
  EmptyState,
  FormField,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
  SegmentedTabs,
} from "../ui";

export interface WhiteboardsScreenProps {
  serverUrl: string;
  token: string;
  conversations: ConversationSummaryDTO[];
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onToast?: (msg: string) => void;
}

export function WhiteboardsScreen({
  serverUrl,
  token,
  conversations,
  onJoinMeeting,
  onToast,
}: WhiteboardsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [boards, setBoards] = useState<WhiteboardSummaryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"all" | "standalone" | "meeting">("all");
  const [activeBoard, setActiveBoard] = useState<WhiteboardSummaryDTO | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTemplate, setNewTemplate] = useState<WhiteboardTemplateId>("blank");
  const [creating, setCreating] = useState(false);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const loadRequestIdRef = useRef(0);

  const loadBoards = useCallback(
    async (silent = false) => {
      if (!token) return;
      const requestId = ++loadRequestIdRef.current;
      if (!silent) setLoading(true);
      try {
        const res = await mobileApi.listWhiteboards(serverUrl, token, {
          scope,
          q: search.trim() || undefined,
        });
        if (requestId !== loadRequestIdRef.current) return;
        setBoards(res.whiteboards);
      } catch (e) {
        if (requestId !== loadRequestIdRef.current) return;
        onToastRef.current?.(e instanceof Error ? e.message : "Не удалось загрузить доски");
      } finally {
        if (requestId === loadRequestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [serverUrl, token, scope, search],
  );

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  const handleOpenSlug = useCallback(
    (slug: string) => {
      if (!token) return;
      void mobileApi
        .getWhiteboardBySlug(serverUrl, token, slug)
        .then((res) => {
          setActiveBoard(res.whiteboard);
          void loadBoards(true);
        })
        .catch((e) => {
          onToastRef.current?.(e instanceof Error ? e.message : "Доска не найдена");
        });
    },
    [serverUrl, token, loadBoards],
  );

  usePendingWhiteboardSlug(handleOpenSlug);

  const handleCreate = async (tpl?: WhiteboardTemplateId, presetTitle?: string) => {
    if (creating) return;
    setCreating(true);
    try {
      const templateId = tpl ?? newTemplate;
      const res = await mobileApi.createWhiteboard(serverUrl, token, {
        title: (presetTitle ?? newTitle).trim() || undefined,
        templateId,
      });
      setBoards((prev) => [res.whiteboard, ...prev]);
      setActiveBoard(res.whiteboard);
      setCreateOpen(false);
      setNewTitle("");
      setNewTemplate("blank");
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : "Не удалось создать доску");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = (b: WhiteboardSummaryDTO) => {
    Alert.alert("Удалить доску?", `«${b.title}» будет удалена безвозвратно.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .deleteWhiteboard(serverUrl, token, b.id)
            .then(() => {
              setBoards((prev) => prev.filter((x) => x.id !== b.id));
              onToast?.("Доска удалена");
            })
            .catch((e) => {
              onToast?.(e instanceof Error ? e.message : "Не удалось удалить доску");
            });
        },
      },
    ]);
  };

  return (
    <View style={s.root} testID="mobile-whiteboards-screen">
      <View style={s.toolbar}>
        <View style={s.topRow}>
          <Text style={s.heading}>Доски</Text>
          <Btn
            size="sm"
            variant="primary"
            icon="add"
            label="Новая доска"
            onPress={() => setCreateOpen(true)}
          />
        </View>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Поиск досок..."
          onClear={() => setSearch("")}
        />
        <SegmentedTabs
          value={scope}
          onChange={setScope}
          options={[
            { id: "all", label: "Все" },
            { id: "standalone", label: "Отдельные" },
            { id: "meeting", label: "Из встреч" },
          ]}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.tplRow}
        >
          {WHITEBOARD_TEMPLATES_META.map((tpl) => (
            <Pressable
              key={tpl.id}
              onPress={() => void handleCreate(tpl.id, tpl.title)}
              style={[
                s.tplChip,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={s.tplChipTxt}>+ {tpl.title}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={boards}
        keyExtractor={(b) => b.id}
        contentContainerStyle={s.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadBoards(true);
            }}
            tintColor={colors.accent}
          />
        }
        ListEmptyComponent={
          loading ? null : (
            <EmptyState
              icon="easel-outline"
              tone="emerald"
              title="Досок пока нет"
              description="Создайте новую доску или выберите шаблон выше."
              primaryAction={{
                label: "Создать доску",
                icon: "add",
                onPress: () => setCreateOpen(true),
              }}
            />
          )
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => setActiveBoard(item)}
            style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }]}
          >
            <View style={s.cardTop}>
              <Text numberOfLines={1} style={s.cardTitle}>
                {item.title}
              </Text>
              <Badge
                tone={item.scope === "meeting" ? "accent" : "neutral"}
                label={item.scope === "meeting" ? "Встреча" : "Доска"}
              />
            </View>
            <View style={s.cardBottom}>
              <Text style={s.metaTxt}>
                {item.elementCount} эл. · {formatShortDateTime(item.updatedAt)}
              </Text>
              {item.permissions.canDelete ? (
                <Pressable onPress={() => handleDelete(item)} hitSlop={8}>
                  <Ionicons name="trash-outline" size={16} color={colors.textDim} />
                </Pressable>
              ) : null}
            </View>
          </Pressable>
        )}
      />

      <ModalSheet
        visible={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Новая доска"
        maxHeight="70%"
      >
        <View style={s.modalBody}>
          <FormField
            label="Название"
            value={newTitle}
            onChangeText={setNewTitle}
            placeholder="Например: Архитектура релиза"
          />
          <Text style={s.tplLabel}>Шаблон</Text>
          <View style={s.tplGrid}>
            {WHITEBOARD_TEMPLATES_META.map((tpl) => {
              const sel = newTemplate === tpl.id;
              return (
                <Pressable
                  key={tpl.id}
                  onPress={() => setNewTemplate(tpl.id)}
                  style={[
                    s.tplOption,
                    {
                      borderColor: sel ? colors.primary : colors.border,
                      backgroundColor: sel ? colors.primarySurface : colors.surfaceSubtle,
                    },
                  ]}
                >
                  <Text style={[s.tplOptionTitle, { color: sel ? colors.primary : colors.text }]}>
                    {tpl.title}
                  </Text>
                  <Text style={s.metaTxt}>{tpl.description}</Text>
                </Pressable>
              );
            })}
          </View>
          <Btn
            variant="primary"
            label="Создать доску"
            loading={creating}
            onPress={() => void handleCreate()}
          />
        </View>
      </ModalSheet>

      <MobileWhiteboardModal
        visible={Boolean(activeBoard)}
        serverUrl={serverUrl}
        token={token}
        board={activeBoard}
        conversations={conversations}
        onClose={() => {
          setActiveBoard(null);
          void loadBoards(true);
        }}
        onJoinMeeting={onJoinMeeting}
        onToast={onToast}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  toolbar: {
    padding: SPACING.md,
    gap: SPACING.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  heading: { fontSize: 18, fontWeight: "700", color: colors.text },
  tplRow: { flexDirection: "row", gap: 6, paddingTop: 4 },
  tplChip: { borderWidth: 1, borderRadius: RADII.md, paddingHorizontal: 10, paddingVertical: 5 },
  tplChipTxt: { fontSize: 11, fontWeight: "600", color: colors.textSecondary },
  list: { padding: SPACING.md, gap: SPACING.xs, flexGrow: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 8,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.text },
  cardBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  metaTxt: { fontSize: 12, color: colors.textMuted },
  modalBody: { gap: 12, paddingBottom: 16 },
  tplLabel: { fontSize: 13, fontWeight: "600", color: colors.text },
  tplGrid: { gap: 8 },
  tplOption: { borderWidth: 1, borderRadius: RADII.md, padding: 10, gap: 2 },
  tplOptionTitle: { fontSize: 13, fontWeight: "600" },
}));
