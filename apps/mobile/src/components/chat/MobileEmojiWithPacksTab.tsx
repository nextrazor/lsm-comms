import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type EmojiPackDTO,
  formatCustomEmojiToken,
  parseAppLink,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { mobileApi } from "../../api";
import {
  emitOpenEmojiPackDeferred,
  type MobileOpenEmojiPackTarget,
  subscribeEmojiPacksChanged,
} from "../../lib/emojiPackEvents";
import { useAppTheme } from "../../theme";
import { createThemedStyles, SearchBar } from "../../ui";
import { EmojiCatalogBody } from "../FullEmojiPickerModal";

export interface MobileEmojiWithPacksTabProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  bodyHeight?: number;
  onSelectEmoji: (emoji: string) => void;
  onBackspaceEmoji?: () => void;
  onRequestCloseSheet?: () => void;
}

export function MobileEmojiWithPacksTab({
  visible,
  serverUrl,
  token,
  bodyHeight: bodyHeightProp,
  onSelectEmoji,
  onBackspaceEmoji,
  onRequestCloseSheet,
}: MobileEmojiWithPacksTabProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { height } = useWindowDimensions();
  const resolvedHeight = bodyHeightProp ?? Math.min(460, Math.max(300, Math.round(height * 0.5)));
  const [packs, setPacks] = useState<EmojiPackDTO[]>([]);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [packQuery, setPackQuery] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkInput, setLinkInput] = useState("");

  const openEmojiPackDeferred = useCallback(
    (target: MobileOpenEmojiPackTarget) => {
      onRequestCloseSheet?.();
      emitOpenEmojiPackDeferred(target, onRequestCloseSheet ? 180 : 0);
    },
    [onRequestCloseSheet],
  );

  const refreshPacks = useCallback(async () => {
    try {
      const res = await mobileApi.listMyEmojiPacks(serverUrl, token);
      setPacks(res.packs);
    } catch {
      /* ignore silent load errors */
    }
  }, [serverUrl, token]);

  useEffect(() => {
    if (visible) void refreshPacks();
  }, [refreshPacks, visible]);

  useEffect(() => subscribeEmojiPacksChanged(() => void refreshPacks()), [refreshPacks]);

  useEffect(() => {
    if (!visible) setPackQuery("");
  }, [visible]);

  const activePack = activePackId ? (packs.find((p) => p.id === activePackId) ?? null) : null;
  const filteredPackItems = useMemo(() => {
    if (!activePack) return [];
    const q = packQuery
      .trim()
      .toLowerCase()
      .replace(/^:+|:+$/g, "");
    if (!q) return activePack.items;
    return activePack.items.filter(
      (item) => item.shortcode.toLowerCase().includes(q) || item.fallbackEmoji.includes(q),
    );
  }, [activePack, packQuery]);

  const handleOpenByLink = () => {
    const raw = linkInput.trim();
    if (!raw) return;
    const parsed = parseAppLink(raw);
    const slug =
      parsed?.kind === "emoji_pack"
        ? parsed.slug
        : raw
            .replace(/^.*\/emoji-pack\//i, "")
            .replace(/[/?#].*$/, "")
            .trim();
    if (!slug) return;
    setLinkInput("");
    setLinkOpen(false);
    openEmojiPackDeferred({ slug });
  };

  return (
    <View style={[s.wrap, { height: resolvedHeight }]}>
      {activePack ? (
        <View style={s.packBody}>
          <View style={s.packHeader}>
            <View style={s.packHeaderMeta}>
              <Text style={s.packTitle} numberOfLines={1}>
                {activePack.title}
              </Text>
              <Text style={s.packSub}>
                {activePack.itemCount} эмодзи · {activePack.createdByName}
              </Text>
            </View>
            <Pressable
              onPress={() => openEmojiPackDeferred({ slug: activePack.slug })}
              style={s.packManageBtn}
            >
              <Ionicons name="settings-outline" size={14} color={colors.textSecondary} />
              <Text style={s.packManageTxt}>Пак</Text>
            </Pressable>
          </View>
          {activePack.items.length > 0 ? (
            <SearchBar
              value={packQuery}
              onChangeText={setPackQuery}
              placeholder="Поиск по :shortcode:..."
            />
          ) : null}
          <ScrollView contentContainerStyle={s.packGrid} showsVerticalScrollIndicator={false}>
            {activePack.items.length === 0 ? (
              <Text style={s.emptyTxt}>В паке пока нет эмодзи</Text>
            ) : filteredPackItems.length === 0 ? (
              <Text style={s.emptyTxt}>По запросу ничего не найдено</Text>
            ) : (
              filteredPackItems.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`:${item.shortcode}:`}
                  onPress={() => onSelectEmoji(formatCustomEmojiToken(item.id, item.fallbackEmoji))}
                  style={s.packTile}
                >
                  <Image
                    source={{ uri: buildAuthAssetUrl(serverUrl, item.url, token) }}
                    style={s.packTileImg}
                    resizeMode="contain"
                  />
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      ) : (
        <EmojiCatalogBody fill onSelect={onSelectEmoji} onBackspace={onBackspaceEmoji} />
      )}

      {linkOpen ? (
        <View style={s.linkBar}>
          <TextInput
            value={linkInput}
            onChangeText={setLinkInput}
            onSubmitEditing={handleOpenByLink}
            placeholder="Вставьте ссылку или код пака..."
            placeholderTextColor={colors.textMuted}
            style={s.linkInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Открыть пак по ссылке"
            onPress={handleOpenByLink}
            style={s.linkGoBtn}
          >
            <Text style={s.linkGoTxt}>Открыть</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={s.dock}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.dockScroll}
        >
          <Pressable
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Стандартные эмодзи"
            onPress={() => {
              setPackQuery("");
              setActivePackId(null);
            }}
            style={[s.dockBtn, activePackId === null && s.dockBtnActive]}
          >
            <Ionicons
              name="happy-outline"
              size={18}
              color={activePackId === null ? "#ffffff" : colors.textSecondary}
            />
          </Pressable>
          {packs
            .filter((p) => p.isInstalled || p.isOwner)
            .map((p) => {
              const cover = p.items[0];
              const isSelected = activePackId === p.id;
              return (
                <Pressable
                  key={p.id}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`Эмодзи-пак ${p.title}`}
                  onPress={() => {
                    setPackQuery("");
                    setActivePackId(p.id);
                  }}
                  style={[s.dockBtn, isSelected && s.dockBtnActive]}
                >
                  {cover ? (
                    <Image
                      source={{ uri: buildAuthAssetUrl(serverUrl, cover.url, token) }}
                      style={s.dockThumb}
                      resizeMode="contain"
                    />
                  ) : (
                    <Text style={[s.dockLetters, isSelected && s.dockLettersActive]}>
                      {p.title.slice(0, 2).toUpperCase()}
                    </Text>
                  )}
                </Pressable>
              );
            })}
        </ScrollView>
        <View style={s.dockActions}>
          <Pressable
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Добавить пак по ссылке"
            onPress={() => setLinkOpen((v) => !v)}
            style={s.dockBtn}
          >
            <Ionicons name="link-outline" size={18} color={colors.textSecondary} />
          </Pressable>
          <Pressable
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Создать эмодзи-пак"
            onPress={() => openEmojiPackDeferred({ mode: "create" })}
            style={[s.dockBtn, s.dockAddBtn]}
          >
            <Ionicons name="add" size={20} color={colors.primary} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 6 },
  packBody: { flex: 1, minHeight: 0, gap: 8 },
  packHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  packHeaderMeta: { flex: 1, marginRight: 8 },
  packTitle: { fontSize: 14, fontWeight: "700", color: c.text },
  packSub: { fontSize: 11, color: c.textMuted },
  packManageBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  packManageTxt: { fontSize: 12, fontWeight: "600", color: c.textSecondary },
  packGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 12 },
  packTile: {
    width: 50,
    height: 50,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  packTileImg: { width: 38, height: 38 },
  emptyTxt: { width: "100%", textAlign: "center", color: c.textMuted, paddingVertical: 32 },
  linkBar: { flexDirection: "row", alignItems: "center", gap: 6 },
  linkInput: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    color: c.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
  },
  linkGoBtn: {
    borderRadius: 10,
    backgroundColor: c.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  linkGoTxt: { color: "#ffffff", fontSize: 12, fontWeight: "600" },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingTop: 6,
    gap: 6,
  },
  dockScroll: { gap: 6, alignItems: "center" },
  dockActions: { flexDirection: "row", gap: 6 },
  dockBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  dockBtnActive: { backgroundColor: c.primary },
  dockAddBtn: { borderWidth: 1, borderColor: c.primary },
  dockThumb: { width: 24, height: 24 },
  dockLetters: { fontSize: 11, fontWeight: "700", color: c.textSecondary },
  dockLettersActive: { color: "#ffffff" },
}));
