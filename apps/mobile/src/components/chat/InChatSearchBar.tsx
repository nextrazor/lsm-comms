import { Ionicons } from "@expo/vector-icons";
import type { ChatMessageDTO, GlobalSearchMessageDTO } from "@lsm/shared/client";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, Text, View } from "react-native";
import { formatMobilePreview } from "../../chatUtils";
import { formatShortDateTime, TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles, SearchBar } from "../../ui";

interface InChatSearchBarProps {
  query: string;
  results: ChatMessageDTO[];
  globalResults?: GlobalSearchMessageDTO[];
  attachmentsOnly?: boolean;
  onlyCurrentChat?: boolean;
  canSearchAllChats?: boolean;
  activeIdx: number;
  searching: boolean;
  error?: string | null;
  onChangeQuery: (q: string) => void;
  onToggleAttachmentsOnly?: () => void;
  onToggleOnlyCurrentChat?: () => void;
  onStep: (delta: -1 | 1) => void;
  onSelectResult: (msgId: string, index: number) => void;
  onSelectGlobalResult?: (conversationId: string, msgId: string) => void;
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
  globalResults = [],
  attachmentsOnly = false,
  onlyCurrentChat = true,
  canSearchAllChats = false,
  activeIdx,
  searching,
  error = null,
  onChangeQuery,
  onToggleAttachmentsOnly,
  onToggleOnlyCurrentChat,
  onStep,
  onSelectResult,
  onSelectGlobalResult,
  onClose,
}: InChatSearchBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [resultsOpen, setResultsOpen] = useState(true);
  const usingGlobal = Boolean(attachmentsOnly || !onlyCurrentChat);
  const hasFilterOrQuery = Boolean(query.trim() || attachmentsOnly);
  const hitCount = usingGlobal ? globalResults.length : results.length;
  const canStep = onlyCurrentChat && hitCount > 0;
  const lastCompletedBatchRef = useRef<unknown>(null);

  useEffect(() => {
    const batch = usingGlobal ? globalResults : results;
    if (searching) return;
    if (!hasFilterOrQuery) {
      lastCompletedBatchRef.current = null;
      return;
    }
    if ((hitCount > 0 || Boolean(error)) && lastCompletedBatchRef.current !== batch) {
      lastCompletedBatchRef.current = batch;
      setResultsOpen(true);
    }
  }, [error, globalResults, hasFilterOrQuery, hitCount, results, searching, usingGlobal]);

  const countLabel = useMemo(() => {
    if (!hasFilterOrQuery) return "Поиск";
    if (searching) return "…";
    if (error) return "!";
    if (hitCount === 0) return "0";
    if (!onlyCurrentChat) return `${hitCount}`;
    return `${Math.min(activeIdx + 1, hitCount)}/${hitCount}`;
  }, [activeIdx, error, hasFilterOrQuery, hitCount, onlyCurrentChat, searching]);

  return (
    <View style={s.container}>
      <View style={s.topRow}>
        <View style={s.searchWrap}>
          <SearchBar
            value={query}
            onChangeText={onChangeQuery}
            onSubmitEditing={() => {
              if (canStep) onStep(1);
            }}
            placeholder={onlyCurrentChat ? "Поиск в чате..." : "Поиск по всем чатам..."}
            autoFocus
          />
        </View>
        <Pressable
          disabled={hitCount === 0}
          onPress={() => setResultsOpen((v) => !v)}
          style={[s.countPill, hitCount === 0 && s.stepBtnDisabled]}
        >
          <Text style={[s.countLabel, TABULAR_NUMS]}>{countLabel}</Text>
          {hitCount > 0 ? (
            <Ionicons
              name={resultsOpen ? "chevron-up" : "chevron-down"}
              size={12}
              color={colors.primary}
            />
          ) : null}
        </Pressable>
        {onlyCurrentChat ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Предыдущее совпадение"
              disabled={!canStep}
              onPress={() => onStep(-1)}
              style={[s.stepBtn, !canStep && s.stepBtnDisabled]}
            >
              <Ionicons name="chevron-up" size={17} color={colors.text} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Следующее совпадение"
              disabled={!canStep}
              onPress={() => onStep(1)}
              style={[s.stepBtn, !canStep && s.stepBtnDisabled]}
            >
              <Ionicons name="chevron-down" size={17} color={colors.text} />
            </Pressable>
          </>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Закрыть поиск"
          onPress={onClose}
          style={s.closeBtn}
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>

      {onToggleAttachmentsOnly || (canSearchAllChats && onToggleOnlyCurrentChat) ? (
        <View style={s.filterRow}>
          {onToggleAttachmentsOnly ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: attachmentsOnly }}
              onPress={onToggleAttachmentsOnly}
              style={[s.filterChip, attachmentsOnly && s.filterChipActive]}
            >
              <Ionicons
                name="attach-outline"
                size={13}
                color={attachmentsOnly ? "#ffffff" : colors.textSecondary}
              />
              <Text style={[s.filterChipTxt, attachmentsOnly && s.filterChipTxtActive]}>
                Только с вложениями
              </Text>
            </Pressable>
          ) : null}
          {canSearchAllChats && onToggleOnlyCurrentChat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: onlyCurrentChat }}
              onPress={onToggleOnlyCurrentChat}
              style={[s.filterChip, onlyCurrentChat && s.filterChipActive]}
            >
              <Ionicons
                name="chatbubble-outline"
                size={12}
                color={onlyCurrentChat ? "#ffffff" : colors.textSecondary}
              />
              <Text style={[s.filterChipTxt, onlyCurrentChat && s.filterChipTxtActive]}>
                Только в текущем чате
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {resultsOpen && hasFilterOrQuery && !searching && error ? (
        <Text style={[s.emptyTxt, { color: colors.danger }]}>{error}</Text>
      ) : resultsOpen && hasFilterOrQuery && !searching && hitCount === 0 ? (
        <Text style={s.emptyTxt}>По вашему запросу ничего не найдено</Text>
      ) : null}

      {resultsOpen && hasFilterOrQuery && hitCount > 0 ? (
        <ScrollView style={s.resultsScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {usingGlobal
            ? globalResults.slice(0, 25).map((item, idx) => {
                const active = onlyCurrentChat && idx === activeIdx;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setResultsOpen(false);
                      Keyboard.dismiss();
                      if (onlyCurrentChat) onSelectResult(item.id, idx);
                      else if (onSelectGlobalResult)
                        onSelectGlobalResult(item.conversationId, item.id);
                      else onSelectResult(item.id, idx);
                    }}
                    style={[s.resultRow, active && s.resultRowActive]}
                  >
                    {!onlyCurrentChat ? (
                      <Text style={s.resultConv} numberOfLines={1}>
                        {item.conversationTitle}
                      </Text>
                    ) : null}
                    <View style={s.resultTop}>
                      <Text style={s.resultSender} numberOfLines={1}>
                        {item.senderName}
                      </Text>
                      <Text style={s.resultTime}>{formatShortDateTime(item.createdAt)}</Text>
                    </View>
                    <HighlightedSnippet
                      text={formatMobilePreview(item.type, item.content, null) || "Вложение"}
                      query={query}
                    />
                    {item.attachments && item.attachments.length > 0 ? (
                      <View style={s.attRow}>
                        {item.attachments.slice(0, 2).map((att) => (
                          <View key={att.id} style={s.attBadge}>
                            <Ionicons name="attach-outline" size={11} color={colors.accent} />
                            <Text style={s.attBadgeTxt} numberOfLines={1}>
                              {att.fileName}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            : results.slice(0, 20).map((item, idx) => {
                const active = idx === activeIdx;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setResultsOpen(false);
                      Keyboard.dismiss();
                      onSelectResult(item.id, idx);
                    }}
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
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  searchWrap: { flex: 1 },
  countPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    height: 34,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  countLabel: { fontSize: 11.5, fontWeight: "700", color: c.primary },
  stepBtn: {
    width: 32,
    height: 34,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnDisabled: { opacity: 0.4 },
  closeBtn: {
    width: 32,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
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
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  filterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
  },
  filterChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primary,
  },
  filterChipTxt: { fontSize: 11.5, fontWeight: "600", color: c.textSecondary },
  filterChipTxtActive: { color: "#ffffff" },
  emptyTxt: { fontSize: 12, color: c.textMuted, textAlign: "center", paddingVertical: 8 },
  resultConv: { fontSize: 11.5, fontWeight: "700", color: c.primary, marginBottom: 2 },
  attRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  attBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
    maxWidth: 170,
  },
  attBadgeTxt: { fontSize: 10.5, color: c.textSecondary },
}));
