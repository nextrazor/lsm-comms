import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type EmojiPackDTO,
  formatCustomEmojiToken,
  parseAppLink,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { mobileApi } from "../../api";
import { emitOpenEmojiPack, subscribeEmojiPacksChanged } from "../../lib/emojiPackEvents";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { EmojiCatalogBody } from "../FullEmojiPickerModal";
import { MobileEmojiPackSheet } from "./MobileEmojiPackSheet";

export interface MobileEmojiWithPacksTabProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  onSelectEmoji: (emoji: string) => void;
  onBackspaceEmoji?: () => void;
}

export function MobileEmojiWithPacksTab({
  visible,
  serverUrl,
  token,
  onSelectEmoji,
  onBackspaceEmoji,
}: MobileEmojiWithPacksTabProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [packs, setPacks] = useState<EmojiPackDTO[]>([]);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkInput, setLinkInput] = useState("");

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

  const activePack = activePackId ? (packs.find((p) => p.id === activePackId) ?? null) : null;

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
    emitOpenEmojiPack({ slug });
  };

  return (
    <View style={s.wrap}>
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
              onPress={() => emitOpenEmojiPack({ slug: activePack.slug })}
              style={s.packManageBtn}
            >
              <Ionicons name="settings-outline" size={14} color={colors.textSecondary} />
              <Text style={s.packManageTxt}>Пак</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={s.packGrid} showsVerticalScrollIndicator={false}>
            {activePack.items.length === 0 ? (
              <Text style={s.emptyTxt}>В паке пока нет эмодзи</Text>
            ) : (
              activePack.items.map((item) => (
                <Pressable
                  key={item.id}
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
        <EmojiCatalogBody onSelect={onSelectEmoji} onBackspace={onBackspaceEmoji} />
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
          <Pressable onPress={handleOpenByLink} style={s.linkGoBtn}>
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
            onPress={() => setActivePackId(null)}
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
                  onPress={() => setActivePackId(p.id)}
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
          <Pressable onPress={() => setLinkOpen((v) => !v)} style={s.dockBtn}>
            <Ionicons name="link-outline" size={17} color={colors.textSecondary} />
          </Pressable>
          <Pressable onPress={() => setCreateOpen(true)} style={[s.dockBtn, s.dockAddBtn]}>
            <Ionicons name="add" size={18} color={colors.primary} />
          </Pressable>
        </View>
      </View>

      <MobileEmojiPackSheet
        visible={createOpen}
        mode="create"
        serverUrl={serverUrl}
        token={token}
        onClose={() => setCreateOpen(false)}
      />
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 6 },
  packBody: { height: 390, gap: 8 },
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
    width: 34,
    height: 34,
    borderRadius: 10,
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
