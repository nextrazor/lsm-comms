import React, { useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as SecureStore from "expo-secure-store";
import {
  FULL_EMOJI_CATEGORIES,
  searchFullEmojiCatalog,
  type EmojiCategoryId,
  type EmojiTuple,
} from "../emojiCatalog";
import { useAppTheme, type ThemePalette } from "../theme";

const RECENT_KEY = "lsm_recent_emojis_v1";
const MAX_RECENT = 24;

let recentCache: string[] = [];

async function loadRecentMobileEmojis(): Promise<string[]> {
  if (recentCache.length > 0) return recentCache;
  try {
    const raw = await SecureStore.getItemAsync(RECENT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      recentCache = parsed
        .filter((x): x is string => typeof x === "string" && x.length > 0)
        .slice(0, MAX_RECENT);
      return recentCache;
    }
  } catch {
    // ignore
  }
  return [];
}

export function recordRecentMobileEmoji(emoji: string): void {
  recentCache = [emoji, ...recentCache.filter((e) => e !== emoji)].slice(0, MAX_RECENT);
  void SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(recentCache)).catch(() => {});
}

export interface FullEmojiPickerModalProps {
  visible: boolean;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

type ActiveTab = "recent" | EmojiCategoryId;

export function FullEmojiPickerModal({
  visible,
  onSelect,
  onClose,
}: FullEmojiPickerModalProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [recent, setRecent] = useState<string[]>(recentCache);
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    recentCache.length > 0 ? "recent" : FULL_EMOJI_CATEGORIES[0].id,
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
      if (list.length === 0 && activeTab === "recent") {
        setActiveTab(FULL_EMOJI_CATEGORIES[0].id);
      }
    });
    return () => {
      mounted = false;
    };
  }, [visible]);

  const trimmed = search.trim();

  const items = useMemo<readonly EmojiTuple[]>(() => {
    if (trimmed) {
      return searchFullEmojiCatalog(trimmed, 200);
    }
    if (activeTab === "recent" && recent.length > 0) {
      return recent.map((emoji) => [emoji, emoji, ""] as const);
    }
    const cat =
      FULL_EMOJI_CATEGORIES.find((c) => c.id === activeTab) ?? FULL_EMOJI_CATEGORIES[0];
    return cat.items;
  }, [trimmed, activeTab, recent]);

  const activeCategoryLabel = useMemo(() => {
    if (trimmed) return `Результаты (${items.length})`;
    if (activeTab === "recent" && recent.length > 0) return "Недавние";
    return (
      FULL_EMOJI_CATEGORIES.find((c) => c.id === activeTab)?.label ??
      FULL_EMOJI_CATEGORIES[0].label
    );
  }, [trimmed, items.length, activeTab, recent.length]);

  const handlePick = (emoji: string) => {
    recordRecentMobileEmoji(emoji);
    setRecent(recentCache);
    onSelect(emoji);
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <Text style={styles.title}>Все эмодзи</Text>
            <Pressable
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          <View style={styles.searchRow}>
            <Ionicons name="search" size={16} color={colors.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Поиск эмодзи..."
              placeholderTextColor={colors.textDim}
              style={styles.searchInput}
              returnKeyType="search"
              autoCorrect={false}
            />
            {search.length > 0 && (
              <Pressable hitSlop={6} onPress={() => setSearch("")}>
                <Ionicons name="close-circle" size={16} color={colors.textMuted} />
              </Pressable>
            )}
          </View>

          {!trimmed && (
            <View style={styles.tabsRow}>
              {recent.length > 0 && (
                <Pressable
                  onPress={() => setActiveTab("recent")}
                  style={[styles.tabBtn, activeTab === "recent" && styles.tabBtnActive]}
                >
                  <Ionicons
                    name="time-outline"
                    size={16}
                    color={activeTab === "recent" ? colors.primary : colors.textMuted}
                  />
                </Pressable>
              )}
              {FULL_EMOJI_CATEGORIES.map((cat) => (
                <Pressable
                  key={cat.id}
                  onPress={() => setActiveTab(cat.id)}
                  style={[styles.tabBtn, activeTab === cat.id && styles.tabBtnActive]}
                >
                  <Text style={styles.tabIcon}>{cat.icon}</Text>
                </Pressable>
              ))}
            </View>
          )}

          <Text style={styles.sectionLabel}>{activeCategoryLabel}</Text>

          <FlatList
            data={items}
            keyExtractor={(item, idx) => `${item[0]}-${idx}`}
            numColumns={8}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={48}
            maxToRenderPerBatch={48}
            windowSize={5}
            contentContainerStyle={styles.gridContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>Эмодзи не найдены</Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.emojiCell, pressed && styles.emojiCellPressed]}
                onPress={() => handlePick(item[0])}
              >
                <Text style={styles.emojiText}>{item[0]}</Text>
              </Pressable>
            )}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function createStyles(colors: ThemePalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: colors.surfaceBorder,
      paddingTop: 14,
      paddingHorizontal: 14,
      paddingBottom: 24,
      height: "72%",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 10,
    },
    title: {
      color: colors.text,
      fontSize: 16,
      fontWeight: "700",
    },
    closeBtn: {
      padding: 4,
    },
    searchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
      marginBottom: 10,
    },
    searchInput: {
      flex: 1,
      color: colors.text,
      fontSize: 14,
      padding: 0,
    },
    tabsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingBottom: 8,
      marginBottom: 6,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    tabBtn: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    tabBtnActive: {
      backgroundColor: colors.primarySurface,
    },
    tabIcon: {
      fontSize: 16,
    },
    sectionLabel: {
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "600",
      textTransform: "uppercase",
      marginBottom: 6,
      paddingHorizontal: 2,
    },
    gridContent: {
      paddingBottom: 16,
    },
    emojiCell: {
      width: "12.5%",
      aspectRatio: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 8,
    },
    emojiCellPressed: {
      backgroundColor: colors.chipBg,
    },
    emojiText: {
      fontSize: 22,
    },
    emptyBox: {
      paddingVertical: 40,
      alignItems: "center",
    },
    emptyText: {
      color: colors.textMuted,
      fontSize: 13,
    },
  });
}
