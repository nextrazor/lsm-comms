import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { getAvatarColor, getInitials, useAppTheme } from "../theme";
import type { ConversationSummaryDTO, UserRole } from "../types";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";

interface MobileForwardModalProps {
  visible: boolean;
  conversations: ConversationSummaryDTO[];
  currentUserRole?: UserRole;
  busy: boolean;
  onClose: () => void;
  onForward: (targetConversationIds: string[]) => Promise<void>;
}

const TYPE_LABELS: Record<ConversationSummaryDTO["type"], string> = {
  dm: "Личный чат",
  channel: "Канал",
  group: "Группа",
  meeting: "Встреча",
};

export function MobileForwardModal({
  visible,
  conversations,
  currentUserRole,
  busy,
  onClose,
  onForward,
}: MobileForwardModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setQuery("");
      setSelectedIds([]);
      setLocalError(null);
    }
  }, [visible]);

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.type === "meeting" || c.myRole === "readonly") return false;
      if (c.myChatMutedUntil && Date.parse(c.myChatMutedUntil) > Date.now()) return false;
      if (
        c.type === "channel" &&
        c.isBroadcast &&
        c.myRole !== "owner" &&
        c.myRole !== "admin" &&
        currentUserRole !== "admin"
      )
        return false;
      return !q || c.title.toLowerCase().includes(q);
    });
  }, [conversations, currentUserRole, query]);

  const toggleTarget = (id: string) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 10 ? [...prev, id] : prev,
    );

  const handleSubmit = async () => {
    if (selectedIds.length === 0 || busy) return;
    setLocalError(null);
    try {
      await onForward(selectedIds);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Не удалось переслать сообщение");
    }
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Переслать в чат"
      footer={
        <Btn
          label={`Переслать${selectedIds.length > 0 ? ` (${selectedIds.length})` : ""}`}
          loading={busy}
          disabled={selectedIds.length === 0}
          onPress={() => void handleSubmit()}
        />
      }
    >
      <View style={s.content}>
        <ErrorBanner message={localError} onDismiss={() => setLocalError(null)} />
        <SearchBar value={query} onChangeText={setQuery} placeholder="Поиск чата..." />
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={candidates}
          keyExtractor={(c) => c.id}
          style={s.list}
          keyboardShouldPersistTaps="handled"
          getItemLayout={(_d, index) => ({ length: 54, offset: 54 * index, index })}
          ListEmptyComponent={
            <EmptyState icon="chatbubbles-outline" title="Нет доступных чатов для пересылки" />
          }
          renderItem={({ item }) => {
            const selected = selectedIds.includes(item.id);
            return (
              <Pressable
                onPress={() => toggleTarget(item.id)}
                style={({ pressed }) => [
                  s.row,
                  selected && s.rowSelected,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <View style={[s.avatar, { backgroundColor: getAvatarColor(item.title) }]}>
                  <Text style={s.avatarText}>{getInitials(item.title)}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.rowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={s.rowSub}>{TYPE_LABELS[item.type]}</Text>
                </View>
                <Ionicons
                  name={selected ? "checkbox" : "square-outline"}
                  size={21}
                  color={selected ? colors.primary : colors.textDim}
                />
              </Pressable>
            );
          }}
        />
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  content: { gap: 10 },
  list: { maxHeight: 310 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 11,
  },
  rowSelected: { backgroundColor: colors.primarySurface },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontSize: 12.5, fontWeight: "700" },
  rowTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  rowSub: { color: colors.textMuted, fontSize: 11.5 },
}));
