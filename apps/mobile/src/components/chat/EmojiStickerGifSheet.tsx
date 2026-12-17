import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type MediaLibraryItemDTO,
  type MediaLibraryKind,
  type UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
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
  const { height } = useWindowDimensions();
  const mediaBodyHeight = Math.min(460, Math.max(300, Math.round(height * 0.5)));
  const isEmployee = currentUserRole !== "guest";

  const [tab, setTab] = useState<PickerTab>("emoji");
  const [search, setSearch] = useState("");
  const [stickers, setStickers] = useState<MediaLibraryItemDTO[]>([]);
  const [gifs, setGifs] = useState<MediaLibraryItemDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [failedIds, setFailedIds] = useState<Record<string, true>>({});
  const loadedVersionRef = useRef<number>(-1);
  const attemptedRef = useRef(false);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setErr(null);
    setFailedIds({});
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
    if (!visible) {
      attemptedRef.current = false;
      return;
    }
    const needsVersionReload = loaded && loadedVersionRef.current !== getMediaLibraryVersion();
    if (tab !== "emoji" && !loading && (needsVersionReload || (!loaded && !attemptedRef.current))) {
      attemptedRef.current = true;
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
    if (!visible) {
      setSearch("");
      setFailedIds({});
    }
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
    <ModalSheet
      visible={visible}
      onClose={onClose}
      headerLeft={
        <SegmentedTabs<PickerTab>
          options={[
            { id: "emoji", label: "Эмодзи" },
            { id: "sticker", label: "Стикеры" },
            { id: "gif", label: "GIF" },
          ]}
          value={tab}
          onChange={setTab}
          style={s.headerTabs}
        />
      }
      maxHeight="82%"
    >
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {tab === "emoji" ? (
        <MobileEmojiWithPacksTab
          visible={visible}
          serverUrl={serverUrl}
          token={token}
          bodyHeight={mediaBodyHeight}
          onSelectEmoji={onSelectEmoji}
          onBackspaceEmoji={onBackspaceEmoji}
          onRequestCloseSheet={onClose}
        />
      ) : (
        <View style={[s.mediaBody, { height: mediaBodyHeight }]}>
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
            <>
              {activeItems.every((x) => failedIds[x.id]) ? (
                <View style={s.retryBanner}>
                  <Text style={s.retryTxt}>Превью недоступны — нажмите «Обновить»</Text>
                  <Pressable onPress={() => void loadLibrary()} style={s.retryBtn}>
                    <Text style={s.retryBtnTxt}>Обновить</Text>
                  </Pressable>
                </View>
              ) : null}
              <FlatList
                key={tab}
                data={activeItems}
                keyExtractor={(item) => item.id}
                numColumns={tab === "sticker" ? 4 : 3}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={s.mediaListContent}
                columnWrapperStyle={tab === "sticker" ? s.stickerRow : s.gifRow}
                renderItem={({ item }) => {
                  const uri = buildAuthAssetUrl(serverUrl, item.url, token);
                  const isFailed = Boolean(failedIds[item.id]);
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={item.title}
                      onPress={() => {
                        onSelectMedia(tab, item);
                        onClose();
                      }}
                      onLongPress={item.isBuiltIn ? undefined : () => confirmRemoveSaved(item)}
                      style={({ pressed }) => [
                        tab === "sticker" ? s.stickerTile : s.gifTile,
                        pressed && { opacity: 0.72 },
                      ]}
                    >
                      {isFailed ? (
                        <View style={s.fallbackInner}>
                          <Ionicons
                            name={tab === "sticker" ? "happy-outline" : "film-outline"}
                            size={20}
                            color={colors.textMuted}
                          />
                          <Text
                            style={s.fallbackTitle}
                            numberOfLines={2}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                          >
                            {item.title}
                          </Text>
                        </View>
                      ) : (
                        <Image
                          source={{ uri }}
                          style={tab === "sticker" ? s.stickerImg : s.gifImg}
                          resizeMode={tab === "sticker" ? "contain" : "cover"}
                          onError={() =>
                            setFailedIds((prev) =>
                              prev[item.id] ? prev : { ...prev, [item.id]: true },
                            )
                          }
                        />
                      )}
                      {tab === "gif" ? (
                        <View style={s.gifBadge}>
                          <Text style={s.gifBadgeTxt}>GIF</Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                }}
              />
            </>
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
  headerTabs: { flex: 1 },
  mediaBody: { gap: 10 },
  mediaControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchWrap: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  mediaListContent: { paddingBottom: 12, gap: 6 },
  stickerRow: { gap: 8 },
  gifRow: { gap: 4 },
  stickerTile: {
    flex: 1 / 4,
    aspectRatio: 1,
    padding: 6,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  stickerImg: { width: "100%", height: "100%" },
  gifTile: {
    flex: 1 / 3,
    aspectRatio: 1,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    overflow: "hidden",
  },
  fallbackInner: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    gap: 3,
  },
  fallbackTitle: {
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: "600",
    color: c.textSecondary,
    textAlign: "center",
  },
  retryBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  retryTxt: { flex: 1, fontSize: 11.5, color: c.textSecondary },
  retryBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  retryBtnTxt: { fontSize: 11.5, fontWeight: "700", color: c.primary },
  gifImg: { width: "100%", height: "100%" },
  gifBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    backgroundColor: "rgba(0,0,0,0.68)",
  },
  gifBadgeTxt: { color: "#ffffff", fontSize: 9, fontWeight: "800" },
  privacyHint: { fontSize: 11, color: c.textMuted, textAlign: "center" },
}));
