import {
  buildAuthAssetUrl,
  type MediaLibraryItemDTO,
  type MediaLibraryKind,
  type UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  emitMediaLibraryChanged,
  getMediaLibraryVersion,
  subscribeMediaLibraryChanged,
} from "../../lib/mediaLibraryEvents";
import { pickGalleryMedia } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  ModalSheet,
  SearchBar,
  SegmentedTabs,
} from "../../ui";
import { MobileEmojiWithPacksTab } from "./MobileEmojiWithPacksTab";

type PickerTab = "emoji" | "sticker" | "gif";

interface EmojiStickerGifSheetProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  currentUserRole: UserRole;
  onClose: () => void;
  onSelectEmoji: (emoji: string) => void;
  onBackspaceEmoji?: () => void;
  onSelectMedia: (kind: MediaLibraryKind, item: MediaLibraryItemDTO) => void;
}

export function EmojiStickerGifSheet({
  visible,
  serverUrl,
  token,
  currentUserRole,
  onClose,
  onSelectEmoji,
  onBackspaceEmoji,
  onSelectMedia,
}: EmojiStickerGifSheetProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isEmployee = currentUserRole !== "guest";

  const [tab, setTab] = useState<PickerTab>("emoji");
  const [search, setSearch] = useState("");
  const [stickers, setStickers] = useState<MediaLibraryItemDTO[]>([]);
  const [gifs, setGifs] = useState<MediaLibraryItemDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loadedVersionRef = useRef<number>(-1);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await mobileApi.listMediaLibrary(serverUrl, token);
      setStickers(res.stickers);
      setGifs(res.gifs);
      loadedVersionRef.current = getMediaLibraryVersion();
      setLoaded(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось загрузить медиатеку");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    if (
      visible &&
      tab !== "emoji" &&
      !loading &&
      (!loaded || loadedVersionRef.current !== getMediaLibraryVersion())
    ) {
      void loadLibrary();
    }
  }, [loadLibrary, loaded, loading, tab, visible]);

  useEffect(
    () =>
      subscribeMediaLibraryChanged(() => {
        if (visible && tab !== "emoji") {
          void loadLibrary();
        }
      }),
    [loadLibrary, tab, visible],
  );

  useEffect(() => {
    if (!visible) setSearch("");
  }, [visible]);

  const activeItems = useMemo(() => {
    const src = tab === "sticker" ? stickers : gifs;
    const q = search.trim().toLowerCase();
    if (!q) return src;
    return src.filter(
      (item) => item.title.toLowerCase().includes(q) || item.packName.toLowerCase().includes(q),
    );
  }, [gifs, search, stickers, tab]);

  const handleUpload = async () => {
    if (tab === "emoji") return;
    setErr(null);
    try {
      const picked = await pickGalleryMedia(false);
      const first = picked[0];
      if (!first) return;
      setUploading(true);
      const res = await mobileApi.uploadMediaLibraryItem(
        serverUrl,
        token,
        tab,
        first.name.replace(/\.[^.]+$/, "") || "Новый",
        { uri: first.uri, name: first.name, type: first.mimeType },
      );
      if (tab === "sticker") {
        setStickers((prev) => [res.item, ...prev]);
      } else {
        setGifs((prev) => [res.item, ...prev]);
      }
      emitMediaLibraryChanged();
      loadedVersionRef.current = getMediaLibraryVersion();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось загрузить файл");
    } finally {
      setUploading(false);
    }
  };

  const confirmRemoveSaved = (item: MediaLibraryItemDTO) => {
    if (item.isBuiltIn) return;
    const label = item.kind === "gif" ? "GIF" : "стикер";
    Alert.alert(`Убрать ${label}?`, `«${item.title}» будет убран из вашей коллекции.`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Убрать",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .unsaveMediaLibraryItem(serverUrl, token, item.id)
            .then(() => {
              if (item.kind === "sticker") {
                setStickers((prev) => prev.filter((x) => x.id !== item.id));
              } else {
                setGifs((prev) => prev.filter((x) => x.id !== item.id));
              }
              emitMediaLibraryChanged();
              loadedVersionRef.current = getMediaLibraryVersion();
            })
            .catch((e) => setErr(e instanceof Error ? e.message : "Не удалось убрать элемент"));
        },
      },
    ]);
  };

  return (
    <ModalSheet visible={visible} onClose={onClose} title="Эмодзи, стикеры и GIF" maxHeight="82%">
      <SegmentedTabs<PickerTab>
        options={[
          { id: "emoji", label: "Эмодзи" },
          { id: "sticker", label: "Стикеры" },
          { id: "gif", label: "GIF" },
        ]}
        value={tab}
        onChange={setTab}
        style={s.tabs}
      />

      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {tab === "emoji" ? (
        <MobileEmojiWithPacksTab
          visible={visible}
          serverUrl={serverUrl}
          token={token}
          onSelectEmoji={onSelectEmoji}
          onBackspaceEmoji={onBackspaceEmoji}
        />
      ) : (
        <View style={s.mediaBody}>
          <View style={s.mediaControls}>
            <View style={s.searchWrap}>
              <SearchBar
                value={search}
                onChangeText={setSearch}
                placeholder={tab === "sticker" ? "Поиск стикеров..." : "Поиск GIF..."}
              />
            </View>
            {isEmployee ? (
              <Btn
                label="Добавить"
                variant="secondary"
                size="sm"
                loading={uploading}
                onPress={() => {
                  void handleUpload();
                }}
              />
            ) : null}
          </View>

          {loading ? (
            <View style={s.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : activeItems.length === 0 ? (
            <EmptyState
              icon={tab === "sticker" ? "happy-outline" : "film-outline"}
              title={tab === "sticker" ? "Нет стикеров" : "Нет GIF"}
              description={
                isEmployee
                  ? "Нажмите «Добавить», чтобы загрузить свой стикер или GIF."
                  : "Подходящих элементов не найдено."
              }
            />
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.mediaGrid}>
              {activeItems.map((item) => {
                const uri = buildAuthAssetUrl(serverUrl, item.url, token);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={item.title}
                    onPress={() => {
                      onSelectMedia(tab, item);
                      onClose();
                    }}
                    onLongPress={item.isBuiltIn ? undefined : () => confirmRemoveSaved(item)}
                    style={[s.mediaTile, tab === "sticker" ? s.stickerTile : s.gifTile]}
                  >
                    <Image
                      source={{ uri }}
                      style={s.mediaImg}
                      resizeMode={tab === "sticker" ? "contain" : "cover"}
                    />
                    {tab === "gif" ? (
                      <View style={s.gifBadge}>
                        <Text style={s.gifBadgeTxt}>GIF</Text>
                      </View>
                    ) : null}
                    <Text style={s.mediaTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          <Text style={s.privacyHint}>
            {tab === "gif"
              ? "Загруженные и добавленные из чатов GIF видны только вам"
              : "Загруженные и добавленные из чатов стикеры видны только вам"}
          </Text>
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  tabs: { marginBottom: 10 },
  mediaBody: { height: 390, gap: 10 },
  mediaControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchWrap: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  mediaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingBottom: 16,
  },
  mediaTile: {
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    overflow: "hidden",
    padding: 6,
    alignItems: "center",
    gap: 4,
  },
  stickerTile: { width: "23%", aspectRatio: 0.9 },
  gifTile: { width: "31.5%", aspectRatio: 1.05 },
  mediaImg: { flex: 1, width: "100%", borderRadius: 8 },
  gifBadge: {
    position: "absolute",
    top: 8,
    left: 8,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    backgroundColor: "rgba(0,0,0,0.7)",
  },
  gifBadgeTxt: { color: "#ffffff", fontSize: 9, fontWeight: "800" },
  mediaTitle: { fontSize: 10, color: c.textMuted, fontWeight: "500" },
  privacyHint: { fontSize: 11, color: c.textMuted, textAlign: "center" },
}));
