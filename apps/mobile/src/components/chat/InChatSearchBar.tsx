import { Ionicons } from "@expo/vector-icons";
import type { ChatMessageDTO } from "@lsm/shared/client";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { createThemedStyles, SearchBar } from "../../ui";

interface InChatSearchBarProps {
  query: string;
  results: ChatMessageDTO[];
  activeIdx: number;
  searching: boolean;
  onChangeQuery: (q: string) => void;
  onStep: (delta: -1 | 1) => void;
  onSelectResult: (msgId: string, index: number) => void;
  onClose: () => void;
}

function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const q = query.trim().toLowerCase();
  if (!q) {
    return (
      <Text style={s.snippetText} numberOfLines={2}>
        {text}
      </Text>
    );
  }
  const idx = text.toLowerCase().indexOf(q);
  if (idx < 0) {
    return (
      <Text style={s.snippetText} numberOfLines={2}>
        {text}
      </Text>
    );
  }
  const start = Math.max(0, idx - 28);
  const prefix = `${start > 0 ? "..." : ""}${text.slice(start, idx)}`;
  const match = text.slice(idx, idx + q.length);
  const suffix = text.slice(idx + q.length);
  return (
    <Text style={s.snippetText} numberOfLines={2}>
      {prefix}
      <Text
        style={{ backgroundColor: colors.primarySurface, color: colors.primary, fontWeight: "700" }}
      >
        {match}
      </Text>
      {suffix}
    </Text>
  );
}

export const InChatSearchBar = memo(function InChatSearchBar({
  query,
  results,
  activeIdx,
  searching,
  onChangeQuery,
  onStep,
  onSelectResult,
  onClose,
}: InChatSearchBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const countLabel = useMemo(() => {
    if (!query.trim()) return "Введите текст";
    if (searching) return "Поиск...";
    if (results.length === 0) return "0 результатов";
    return `${Math.min(activeIdx + 1, results.length)} / ${results.length} результатов`;
  }, [activeIdx, query, results.length, searching]);

  return (
    <View style={s.container}>
      <View style={s.topRow}>
        <View style={s.searchWrap}>
          <SearchBar
            value={query}
            onChangeText={onChangeQuery}
            onSubmitEditing={() => {
              if (results.length > 0) onStep(1);
            }}
            placeholder="Поиск по сообщениям..."
            autoFocus
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Предыдущее совпадение"
          disabled={results.length === 0}
          onPress={() => onStep(-1)}
          style={[s.stepBtn, results.length === 0 && s.stepBtnDisabled]}
        >
          <Ionicons name="chevron-up" size={18} color={colors.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Следующее совпадение"
          disabled={results.length === 0}
          onPress={() => onStep(1)}
          style={[s.stepBtn, results.length === 0 && s.stepBtnDisabled]}
        >
          <Ionicons name="chevron-down" size={18} color={colors.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Закрыть поиск"
          onPress={onClose}
          style={s.closeBtn}
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>

      <View style={s.metaRow}>
        <Text style={s.metaLabel}>{countLabel}</Text>
      </View>

      {query.trim().length > 0 && results.length > 0 ? (
        <ScrollView style={s.resultsScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {results.slice(0, 20).map((item, idx) => {
            const active = idx === activeIdx;
            return (
              <Pressable
                key={item.id}
                onPress={() => onSelectResult(item.id, idx)}
                style={[s.resultRow, active && s.resultRowActive]}
              >
                <View style={s.resultTop}>
                  <Text style={s.resultSender} numberOfLines={1}>
                    {item.senderName}
                  </Text>
                  <Text style={s.resultTime}>{formatShortDateTime(item.createdAt)}</Text>
                </View>
                <HighlightedSnippet text={item.content || "Вложение"} query={query} />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  container: {
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 6,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  searchWrap: {
    flex: 1,
  },
  stepBtn: {
    width: 34,
    height: 36,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  closeBtn: {
    width: 34,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  metaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  metaLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: c.textSecondary,
  },
  resultsScroll: {
    maxHeight: 170,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingTop: 4,
  },
  resultRow: {
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 8,
    marginBottom: 4,
    backgroundColor: c.surfaceAlt,
  },
  resultRowActive: {
    borderWidth: 1,
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  resultTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 2,
    gap: 8,
  },
  resultSender: {
    fontSize: 12,
    fontWeight: "700",
    color: c.text,
    flex: 1,
  },
  resultTime: {
    fontSize: 11,
    color: c.textMuted,
  },
  snippetText: {
    fontSize: 13,
    color: c.textSecondary,
    lineHeight: 18,
  },
}));
