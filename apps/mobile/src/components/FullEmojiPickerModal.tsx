import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type EmojiCategoryId,
  type EmojiTuple,
  FULL_EMOJI_CATEGORIES,
  searchFullEmojiCatalog,
} from "@lsm/shared/emoji-catalog";
import * as SecureStore from "expo-secure-store";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles, EmptyState, ModalSheet, PERF_FLATLIST_PROPS, SearchBar } from "../ui";

const RECENT_KEY = "lsm_recent_emojis_v1";
const MAX_RECENT = 24;
let recentCache: string[] = [];

async function loadRecentMobileEmojis(): Promise<string[]> {
  if (recentCache.length > 0) return recentCache;
  try {
    const raw = await SecureStore.getItemAsync(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      recentCache = parsed
        .filter((x): x is string => typeof x === "string" && x.length > 0)
        .slice(0, MAX_RECENT);
      return recentCache;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function recordRecentMobileEmoji(emoji: string): void {
  recentCache = [emoji, ...recentCache.filter((e) => e !== emoji)].slice(0, MAX_RECENT);
  void SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(recentCache)).catch(() => {});
}

export interface FullEmojiPickerModalProps {
  visible: boolean;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}
type ActiveTab = "recent" | EmojiCategoryId;

const DEFAULT_EMOJI_CATEGORY = FULL_EMOJI_CATEGORIES[0];
const DEFAULT_EMOJI_TAB: ActiveTab = DEFAULT_EMOJI_CATEGORY?.id ?? "recent";

export function FullEmojiPickerModal({ visible, onSelect, onClose }: FullEmojiPickerModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { width: winW } = useWindowDimensions();
  const cellH = Math.max(36, Math.floor((winW - 32) / 7));
  const [recent, setRecent] = useState<string[]>(recentCache);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    recentCache.length > 0 ? "recent" : DEFAULT_EMOJI_TAB,
  );
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!visible) {
      setSearch("");
      return;
    }
    let mounted = true;
    void loadRecentMobileEmojis().then((list) => {
      if (!mounted) return;
      setRecent(list);
      if (list.length === 0) setActiveTab((prev) => (prev === "recent" ? DEFAULT_EMOJI_TAB : prev));
    });
    return () => {
      mounted = false;
    };
  }, [visible]);

  const trimmed = search.trim();
  const items = useMemo<readonly EmojiTuple[]>(() => {
    if (trimmed) return searchFullEmojiCatalog(trimmed, 200);
    if (activeTab === "recent" && recent.length > 0)
      return recent.map((emoji) => [emoji, emoji, ""] as const);
    return (
      (FULL_EMOJI_CATEGORIES.find((c) => c.id === activeTab) ?? DEFAULT_EMOJI_CATEGORY)?.items ?? []
    );
  }, [trimmed, activeTab, recent]);

  const activeCategoryLabel = trimmed
    ? `Результаты (${items.length})`
    : activeTab === "recent" && recent.length > 0
      ? "Недавние"
      : (FULL_EMOJI_CATEGORIES.find((c) => c.id === activeTab)?.label ??
        DEFAULT_EMOJI_CATEGORY?.label ??
        "");

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Все эмодзи"
      maxHeight="78%"
      contentStyle={s.body}
    >
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Поиск эмодзи (улыбка, огонь, heart...)"
      />
      {!trimmed ? (
        <View style={s.tabsRow}>
          {recent.length > 0 ? (
            <Pressable
              onPress={() => setActiveTab("recent")}
              style={[s.tabBtn, activeTab === "recent" && s.tabActive]}
            >
              <Ionicons
                name="time-outline"
                size={16}
                color={activeTab === "recent" ? colors.primaryText : colors.textMuted}
              />
            </Pressable>
          ) : null}
          {FULL_EMOJI_CATEGORIES.map((cat) => (
            <Pressable
              key={cat.id}
              onPress={() => setActiveTab(cat.id)}
              style={[s.tabBtn, activeTab === cat.id && s.tabActive]}
            >
              <Text style={s.tabIcon}>{cat.icon}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Text style={s.secLabel}>{activeCategoryLabel}</Text>
      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={items as EmojiTuple[]}
        keyExtractor={(it, idx) => `${it[0]}-${idx}`}
        numColumns={7}
        keyboardShouldPersistTaps="handled"
        getItemLayout={(_d, index) => ({ length: cellH, offset: cellH * index, index })}
        style={s.grid}
        contentContainerStyle={s.gridContent}
        ListEmptyComponent={<EmptyState icon="happy-outline" title="Эмодзи не найдены" />}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => {
              recordRecentMobileEmoji(item[0]);
              setRecent(recentCache);
              onSelect(item[0]);
            }}
            style={({ pressed }) => [s.cell, pressed && s.cellPressed]}
          >
            <Text style={s.emoji}>{item[0]}</Text>
          </Pressable>
        )}
      />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  body: { gap: 8, paddingBottom: 18 },
  tabsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  tabBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  tabActive: { backgroundColor: colors.primarySurface },
  tabIcon: { fontSize: 16 },
  secLabel: {
    color: colors.textMuted,
    fontSize: 11.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  grid: { maxHeight: 330 },
  gridContent: { paddingBottom: 8 },
  cell: {
    flex: 1 / 7,
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  cellPressed: { backgroundColor: colors.primarySurface },
  emoji: { fontSize: 24 },
}));
