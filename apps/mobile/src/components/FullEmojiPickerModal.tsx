import { Ionicons } from "@expo/vector-icons";
import {
  type EmojiCategoryId,
  type EmojiTuple,
  FULL_EMOJI_CATEGORIES,
  searchFullEmojiCatalog,
} from "@lsm/shared/emoji-catalog";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles, ModalSheet, SearchBar } from "../ui";
import { MobileEmojiGlyph } from "./MobileEmojiGlyph";

const RECENT_KEY = "lsm_comms_recent_emojis_v1";
const MAX_RECENT = 24;

let recentCache: string[] | null = null;

async function readRecentEmojis(): Promise<string[]> {
  if (recentCache) return recentCache;
  try {
    const raw = await SecureStore.getItemAsync(RECENT_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        recentCache = parsed.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT);
        return recentCache;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  recentCache = [];
  return recentCache;
}

async function saveRecentEmoji(emoji: string): Promise<string[]> {
  const current = await readRecentEmojis();
  const next = [emoji, ...current.filter((e) => e !== emoji)].slice(0, MAX_RECENT);
  recentCache = next;
  try {
    await SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write errors
  }
  return next;
}

async function wipeRecentEmojis(): Promise<void> {
  recentCache = [];
  try {
    await SecureStore.deleteItemAsync(RECENT_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface EmojiCatalogBodyProps {
  bodyHeight?: number;
  fill?: boolean;
  onSelect: (emoji: string) => void;
  onBackspace?: () => void;
}

export function EmojiCatalogBody({
  bodyHeight: bodyHeightProp,
  fill = false,
  onSelect,
  onBackspace,
}: EmojiCatalogBodyProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { height } = useWindowDimensions();
  const containerStyle = fill
    ? s.bodyFill
    : { height: bodyHeightProp ?? Math.min(460, Math.max(300, Math.round(height * 0.5))) };
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<string[]>(recentCache ?? []);
  const [activeCat, setActiveCat] = useState<"recent" | EmojiCategoryId>(
    (recentCache?.length ?? 0) > 0 ? "recent" : "smileys-emotion",
  );

  useEffect(() => {
    let active = true;
    void readRecentEmojis().then((loaded) => {
      if (!active) return;
      setRecent(loaded);
      if (loaded.length > 0) setActiveCat("recent");
    });
    return () => {
      active = false;
    };
  }, []);

  const items = useMemo<readonly EmojiTuple[]>(() => {
    const q = search.trim();
    if (q) return searchFullEmojiCatalog(q, 180);
    if (activeCat === "recent") {
      return recent.map((e): EmojiTuple => [e, e, e]);
    }
    const found = FULL_EMOJI_CATEGORIES.find((c) => c.id === activeCat);
    return found?.items ?? FULL_EMOJI_CATEGORIES[0]?.items ?? [];
  }, [activeCat, recent, search]);

  const handlePick = useCallback(
    (emoji: string) => {
      onSelect(emoji);
      void saveRecentEmoji(emoji).then(setRecent);
    },
    [onSelect],
  );

  const handleClearRecent = () => {
    void wipeRecentEmojis().then(() => {
      setRecent([]);
      if (activeCat === "recent") setActiveCat("smileys-emotion");
    });
  };

  return (
    <View style={[s.body, containerStyle]}>
      <View style={s.searchRow}>
        <View style={s.searchWrap}>
          <SearchBar value={search} onChangeText={setSearch} placeholder="Поиск эмодзи..." />
        </View>
        {onBackspace ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Удалить символ"
            onPress={onBackspace}
            style={s.backspaceBtn}
          >
            <Ionicons name="backspace-outline" size={20} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {!search.trim() ? (
        <ScrollView
          horizontal
          style={s.catsScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.catsRow}
        >
          {recent.length > 0 ? (
            <Pressable
              accessibilityRole="tab"
              accessibilityLabel="Недавние"
              accessibilityState={{ selected: activeCat === "recent" }}
              onPress={() => setActiveCat("recent")}
              style={[s.catPill, activeCat === "recent" && s.catPillActive]}
            >
              <Ionicons
                name="time-outline"
                size={17}
                color={activeCat === "recent" ? "#ffffff" : colors.textSecondary}
              />
            </Pressable>
          ) : null}
          {FULL_EMOJI_CATEGORIES.map((cat) => {
            const active = activeCat === cat.id;
            return (
              <Pressable
                key={cat.id}
                accessibilityRole="tab"
                accessibilityLabel={cat.label}
                accessibilityState={{ selected: active }}
                onPress={() => setActiveCat(cat.id)}
                style={[s.catPill, active && s.catPillActive]}
              >
                <MobileEmojiGlyph emoji={cat.icon} size={18} animated={false} />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {activeCat === "recent" && !search.trim() && recent.length > 0 ? (
        <View style={s.recentBar}>
          <Text style={s.recentHint}>Недавние</Text>
          <Pressable onPress={handleClearRecent}>
            <Text style={s.clearRecentTxt}>Очистить</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(item, idx) => `${item[0]}-${idx}`}
        numColumns={8}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={s.gridList}
        contentContainerStyle={s.gridContent}
        ListEmptyComponent={<Text style={s.emptyTxt}>Ничего не найдено</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item[1]}
            onPress={() => handlePick(item[0])}
            style={s.emojiCell}
          >
            <MobileEmojiGlyph emoji={item[0]} size={26} animated={false} />
          </Pressable>
        )}
      />
    </View>
  );
}

export interface FullEmojiPickerModalProps {
  visible: boolean;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

export function FullEmojiPickerModal({ visible, onSelect, onClose }: FullEmojiPickerModalProps) {
  return (
    <ModalSheet visible={visible} onClose={onClose} title="Выбор реакции" maxHeight="82%">
      <EmojiCatalogBody
        onSelect={(emoji) => {
          onSelect(emoji);
          onClose();
        }}
      />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: { gap: 8 },
  bodyFill: { flex: 1, minHeight: 0 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchWrap: { flex: 1 },
  backspaceBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  catsScroll: { flexGrow: 0, flexShrink: 0 },
  catsRow: { gap: 6, paddingVertical: 2, alignItems: "center" },
  catPill: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  catPillActive: { backgroundColor: c.primary, borderColor: c.primary },
  recentBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  recentHint: { fontSize: 12, fontWeight: "600", color: c.textMuted },
  clearRecentTxt: { fontSize: 12, fontWeight: "600", color: c.danger },
  gridList: { flex: 1 },
  gridContent: { paddingBottom: 12 },
  emojiCell: {
    flex: 1 / 8,
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  emojiChar: { fontSize: 25 },
  emptyTxt: { textAlign: "center", color: c.textMuted, paddingVertical: 32 },
}));
