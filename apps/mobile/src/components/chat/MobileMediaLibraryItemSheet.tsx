import {
  buildAuthAssetUrl,
  extractMediaLibraryItemId,
  type MediaLibraryItemDTO,
  type MediaLibraryKind,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  emitMediaLibraryChanged,
  emitOpenMediaLibraryItem,
  type MobileOpenMediaLibraryItemTarget,
} from "../../lib/mediaLibraryEvents";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ErrorBanner, ModalSheet } from "../../ui";

export interface MobileMediaLibraryItemSheetProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  target: MobileOpenMediaLibraryItemTarget | null;
  onClose: () => void;
}

export function MobileMediaLibraryItemSheet({
  visible,
  serverUrl,
  token,
  target,
  onClose,
}: MobileMediaLibraryItemSheetProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [item, setItem] = useState<MediaLibraryItemDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !target?.itemId) {
      setItem(null);
      setErr(null);
      return;
    }
    let active = true;
    setLoading(true);
    setErr(null);
    void mobileApi
      .getMediaLibraryItemMeta(serverUrl, token, target.itemId)
      .then((res) => {
        if (active) setItem(res.item);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : "Не удалось загрузить информацию");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [serverUrl, target?.itemId, token, visible]);

  const kind: MediaLibraryKind = item?.kind ?? target?.kind ?? "gif";
  const isGif = kind === "gif";
  const rawUrl =
    item?.url ?? target?.url ?? (target ? `/api/v1/media-library/${target.itemId}` : "");
  const previewUri = rawUrl ? buildAuthAssetUrl(serverUrl, rawUrl, token) : "";
  const title = item?.title ?? target?.title ?? (isGif ? "GIF" : "Стикер");

  const handleToggleSave = async () => {
    if (!item) return;
    setBusy(true);
    setErr(null);
    try {
      if (item.isSaved) {
        await mobileApi.unsaveMediaLibraryItem(serverUrl, token, item.id);
        setItem({ ...item, isSaved: false });
      } else {
        const res = await mobileApi.saveMediaLibraryItem(serverUrl, token, item.id);
        setItem(res.item);
      }
      emitMediaLibraryChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось обновить коллекцию");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalSheet visible={visible} onClose={onClose} title={title} maxHeight="75%">
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}
      <View style={s.body}>
        {previewUri ? (
          <View style={s.previewBox}>
            <Image
              source={{ uri: previewUri }}
              style={isGif ? s.gifPreview : s.stickerPreview}
              resizeMode="contain"
            />
          </View>
        ) : null}

        {loading ? (
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : item ? (
          <>
            <View style={s.metaRow}>
              <Text style={s.metaTxt}>{isGif ? "GIF-анимация" : "Стикер"}</Text>
              {item.createdByName ? (
                <Text style={s.metaTxt} numberOfLines={1}>
                  Автор: {item.createdByName}
                </Text>
              ) : null}
            </View>
            <Text style={s.hint}>
              {isGif
                ? "Загруженные GIF видны только автору и тем, кто добавил их себе из чата."
                : "Загруженные стикеры видны только автору и тем, кто добавил их себе из чата."}
            </Text>
            <Btn
              label={
                item.isSaved
                  ? isGif
                    ? "Убрать из моих GIF"
                    : "Убрать из моих стикеров"
                  : isGif
                    ? "Добавить GIF себе"
                    : "Добавить стикер себе"
              }
              variant={item.isSaved ? "secondary" : "primary"}
              loading={busy}
              onPress={() => {
                void handleToggleSave();
              }}
            />
          </>
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: { gap: 12, paddingBottom: 8 },
  previewBox: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    padding: 16,
  },
  gifPreview: { width: "100%", height: 200, borderRadius: 12 },
  stickerPreview: { width: 160, height: 160 },
  center: { height: 56, alignItems: "center", justifyContent: "center" },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  metaTxt: { fontSize: 12, color: c.textMuted },
  hint: { fontSize: 12, color: c.textMuted, lineHeight: 17 },
}));

/** Opens opt-in save sheet for user-uploaded stickers/GIFs; falls back to image viewer for built-ins. */
export function openChatLibraryMediaOrViewer(params: {
  kind: MediaLibraryKind;
  rawUrl?: string;
  resolvedUrl: string;
  title?: string;
  onOpenImage: (url: string, title: string) => void;
}): void {
  const itemId = extractMediaLibraryItemId(params.rawUrl);
  if (itemId && params.rawUrl) {
    emitOpenMediaLibraryItem({
      itemId,
      kind: params.kind,
      url: params.rawUrl,
      title: params.title,
    });
    return;
  }
  params.onOpenImage(
    params.resolvedUrl,
    params.title || (params.kind === "gif" ? "GIF" : "Стикер"),
  );
}
