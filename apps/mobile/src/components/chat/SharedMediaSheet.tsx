import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type ConversationAttachmentItemDTO,
  type ConversationLinkItemDTO,
} from "@lsm/shared/client";
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { mobileApi } from "../../api";
import { formatFileSize } from "../../chatUtils";
import type { LightboxMediaItem } from "../../lib/imageLightboxMath";
import { saveRemoteFileToDevice } from "../../lib/mobileFileShare";
import { shareOrDownloadRemoteFile } from "../../screens/chatDetailHelpers";
import { formatShortDateTime, useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  ModalSheet,
  SegmentedTabs,
} from "../../ui";
import { openMarkdownUrlSafe } from "../mobileMarkdownStyles";

type MediaTabKind = "media" | "files" | "links";
const PAGE_SIZE = 40;

interface SharedMediaContentProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
  onCloseParent?: () => void;
}

function SharedVideoModal({
  item,
  videoUrl,
  onClose,
  onJump,
}: {
  item: ConversationAttachmentItemDTO | null;
  videoUrl: string;
  onClose: () => void;
  onJump: () => void;
}) {
  const s = useStyles();
  const player = useVideoPlayer(videoUrl ? { uri: videoUrl } : null, (p) => {
    p.loop = false;
  });

  if (!item) return null;

  return (
    <ModalSheet
      visible
      onClose={onClose}
      title={item.fileName}
      subtitle={`${item.senderName} · ${formatShortDateTime(item.createdAt)}`}
      maxHeight="78%"
      footer={
        <View style={s.videoModalFooter}>
          <Btn
            label="Поделиться"
            variant="secondary"
            size="sm"
            onPress={() => {
              void shareOrDownloadRemoteFile(videoUrl, item.fileName);
            }}
          />
          <Btn label="К сообщению" variant="primary" size="sm" onPress={onJump} />
        </View>
      }
    >
      <View style={s.videoModalBox}>
        <VideoView
          player={player}
          style={s.videoModalPlayer}
          nativeControls
          contentFit="contain"
          fullscreenOptions={{ enable: true }}
          surfaceType={Platform.OS === "android" ? "textureView" : undefined}
        />
      </View>
    </ModalSheet>
  );
}

export function SharedMediaContent({
  serverUrl,
  token,
  conversationId,
  onJumpToMessage,
  onOpenImage,
  onCloseParent,
}: SharedMediaContentProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [kind, setKind] = useState<MediaTabKind>("media");
  const [mediaItems, setMediaItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [fileItems, setFileItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [linkItems, setLinkItems] = useState<ConversationLinkItemDTO[]>([]);
  const [hasMore, setHasMore] = useState<Record<MediaTabKind, boolean>>({
    media: false,
    files: false,
    links: false,
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [activeVideo, setActiveVideo] = useState<ConversationAttachmentItemDTO | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);

  const fetchTab = useCallback(
    async (tab: MediaTabKind, before?: string) => {
      if (before) setLoadingMore(true);
      else setLoading(true);
      setErr(null);
      try {
        const res = await mobileApi.listConversationAttachments(serverUrl, token, conversationId, {
          kind: tab,
          limit: PAGE_SIZE,
          before,
        });
        const more = res.items.length === PAGE_SIZE;
        setHasMore((prev) => ({ ...prev, [tab]: more }));
        if (res.kind === "media") {
          setMediaItems((prev) => (before ? [...prev, ...res.items] : res.items));
        } else if (res.kind === "files") {
          setFileItems((prev) => (before ? [...prev, ...res.items] : res.items));
        } else if (res.kind === "links") {
          const items = res.items;
          setLinkItems((prev) => (before ? [...prev, ...items] : items));
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Не удалось загрузить материалы");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [conversationId, serverUrl, token],
  );

  useEffect(() => {
    void fetchTab(kind);
  }, [fetchTab, kind]);

  const handleSaveFile = async (item: ConversationAttachmentItemDTO) => {
    if (downloadingId === item.id) return;
    setDownloadingId(item.id);
    setDownloadPercent(null);
    try {
      const dlUrl = buildAuthAssetUrl(serverUrl, item.url, token, true);
      const result = await saveRemoteFileToDevice(dlUrl, item.fileName, {
        mimeType: item.mimeType,
        onProgress: ({ percent }) => setDownloadPercent(percent),
      });
      if (result.status === "saved") {
        Alert.alert("Файл сохранён", `${result.fileName} сохранён на устройство.`);
      }
    } catch (e) {
      Alert.alert("Ошибка загрузки", e instanceof Error ? e.message : "Не удалось сохранить файл");
    } finally {
      setDownloadingId(null);
      setDownloadPercent(null);
    }
  };

  const jump = (messageId: string) => {
    onCloseParent?.();
    onJumpToMessage(messageId);
  };

  const handleLoadMore = () => {
    const list = kind === "media" ? mediaItems : kind === "files" ? fileItems : linkItems;
    const last = list[list.length - 1];
    if (!last || loadingMore) return;
    const cursor = last.id ? `${last.createdAt}|${last.id}` : last.createdAt;
    void fetchTab(kind, cursor);
  };

  const activeItemsCount =
    kind === "media" ? mediaItems.length : kind === "files" ? fileItems.length : linkItems.length;

  return (
    <View style={s.container}>
      <SegmentedTabs<MediaTabKind>
        options={[
          { id: "media", label: "Медиа" },
          { id: "files", label: "Файлы" },
          { id: "links", label: "Ссылки" },
        ]}
        value={kind}
        onChange={setKind}
        style={s.tabs}
      />

      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {loading && activeItemsCount === 0 ? (
        <View style={s.loadingBox}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : activeItemsCount === 0 ? (
        <EmptyState
          icon={
            kind === "media"
              ? "images-outline"
              : kind === "files"
                ? "document-outline"
                : "link-outline"
          }
          title="Пусто"
          description="В этом чате пока нет материалов в выбранном разделе."
        />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.scrollContent}>
          {kind === "media" ? (
            <View style={s.grid}>
              {mediaItems.map((item) => {
                const url = buildAuthAssetUrl(serverUrl, item.url, token);
                const isVideo = item.kind === "video";
                return (
                  <View key={item.id} style={s.gridCell}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        if (isVideo) {
                          setActiveVideo(item);
                        } else {
                          const gallery = mediaItems
                            .filter((m) => m.kind !== "video")
                            .map((m) => ({
                              url: buildAuthAssetUrl(serverUrl, m.url, token),
                              title: m.fileName,
                              senderName: m.senderName,
                              createdAt: m.createdAt,
                            }));
                          onOpenImage(url, item.fileName, gallery);
                        }
                      }}
                      style={s.gridThumbPress}
                    >
                      {isVideo ? (
                        <View style={s.videoTile}>
                          <Ionicons name="play-circle" size={32} color="#ffffff" />
                          <Text style={s.videoTileName} numberOfLines={1}>
                            {item.fileName}
                          </Text>
                        </View>
                      ) : (
                        <Image source={{ uri: url }} style={s.gridImg} resizeMode="cover" />
                      )}
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Перейти к сообщению"
                      onPress={() => jump(item.messageId)}
                      style={s.jumpOverlayBtn}
                    >
                      <Ionicons name="arrow-up-outline" size={12} color="#ffffff" />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}

          {kind === "files" ? (
            <View style={s.list}>
              {fileItems.map((item) => {
                const isDownloading = downloadingId === item.id;
                return (
                  <View key={item.id} style={s.rowCard}>
                    <Pressable
                      disabled={isDownloading}
                      onPress={() => void handleSaveFile(item)}
                      style={s.rowMain}
                    >
                      <View style={s.rowIcon}>
                        {isDownloading ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Ionicons
                            name={
                              item.kind === "audio" ? "musical-notes-outline" : "document-outline"
                            }
                            size={19}
                            color={colors.primary}
                          />
                        )}
                      </View>
                      <View style={s.rowMeta}>
                        <Text style={s.rowTitle} numberOfLines={1}>
                          {item.fileName}
                        </Text>
                        <Text style={s.rowSub} numberOfLines={1}>
                          {isDownloading && downloadPercent !== null
                            ? `Сохранение ${downloadPercent}% · ${formatFileSize(item.sizeBytes)}`
                            : `${formatFileSize(item.sizeBytes)} · ${item.senderName} · ${formatShortDateTime(item.createdAt)}`}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable onPress={() => jump(item.messageId)} style={s.jumpChip}>
                      <Ionicons name="locate-outline" size={16} color={colors.primary} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : null}

          {kind === "links" ? (
            <View style={s.list}>
              {linkItems.map((item) => (
                <View key={item.id} style={s.linkCard}>
                  <View style={s.linkTop}>
                    <Text style={s.linkMeta} numberOfLines={1}>
                      {item.senderName} · {formatShortDateTime(item.createdAt)}
                    </Text>
                    <Pressable onPress={() => jump(item.messageId)} style={s.jumpChip}>
                      <Ionicons name="locate-outline" size={15} color={colors.primary} />
                    </Pressable>
                  </View>
                  <View style={s.urlsStack}>
                    {item.urls.map((rawUrl) => {
                      const preview = item.linkPreviews.find((lp) => lp.url === rawUrl);
                      return (
                        <Pressable
                          key={`${item.id}-${rawUrl}`}
                          onPress={() => {
                            openMarkdownUrlSafe(rawUrl);
                          }}
                          style={s.urlItem}
                        >
                          <Ionicons name="link-outline" size={14} color={colors.primary} />
                          <View style={s.urlTextWrap}>
                            {preview?.title ? (
                              <Text style={s.urlTitle} numberOfLines={1}>
                                {preview.title}
                              </Text>
                            ) : null}
                            <Text style={s.urlHref} numberOfLines={1}>
                              {rawUrl}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {hasMore[kind] ? (
            <Btn
              label="Загрузить ещё"
              variant="secondary"
              size="sm"
              loading={loadingMore}
              onPress={handleLoadMore}
              style={s.loadMoreBtn}
            />
          ) : null}
        </ScrollView>
      )}

      <SharedVideoModal
        item={activeVideo}
        videoUrl={activeVideo ? buildAuthAssetUrl(serverUrl, activeVideo.url, token) : ""}
        onClose={() => setActiveVideo(null)}
        onJump={() => {
          const targetId = activeVideo?.messageId;
          setActiveVideo(null);
          if (targetId) jump(targetId);
        }}
      />
    </View>
  );
}

interface SharedMediaSheetProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  conversationId: string;
  onClose: () => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
}

export function SharedMediaSheet({
  visible,
  serverUrl,
  token,
  conversationId,
  onClose,
  onJumpToMessage,
  onOpenImage,
}: SharedMediaSheetProps) {
  return (
    <ModalSheet visible={visible} onClose={onClose} title="Медиа, файлы и ссылки" maxHeight="88%">
      <SharedMediaContent
        serverUrl={serverUrl}
        token={token}
        conversationId={conversationId}
        onJumpToMessage={onJumpToMessage}
        onOpenImage={onOpenImage}
        onCloseParent={onClose}
      />
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  container: { flex: 1, minHeight: 280 },
  tabs: { marginBottom: 10 },
  loadingBox: { paddingVertical: 48, alignItems: "center" },
  scrollContent: { paddingBottom: 18, gap: 10 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  gridCell: {
    width: "31.8%",
    aspectRatio: 1,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
  },
  gridThumbPress: { width: "100%", height: "100%" },
  gridImg: { width: "100%", height: "100%" },
  videoTile: {
    flex: 1,
    backgroundColor: "#111827",
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    gap: 4,
  },
  videoTileName: { fontSize: 10, color: "#e5e7eb", fontWeight: "600" },
  jumpOverlayBtn: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.62)",
    alignItems: "center",
    justifyContent: "center",
  },
  list: { gap: 8 },
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  rowMeta: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 14, fontWeight: "600", color: c.text },
  rowSub: { fontSize: 12, color: c.textMuted, marginTop: 2 },
  jumpChip: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  linkCard: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 6,
  },
  linkTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  linkMeta: { fontSize: 12, fontWeight: "600", color: c.textSecondary, flex: 1 },
  urlsStack: { gap: 6 },
  urlItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: c.surfaceAlt,
  },
  urlTextWrap: { flex: 1, minWidth: 0 },
  urlTitle: { fontSize: 13, fontWeight: "600", color: c.text },
  urlHref: { fontSize: 12, color: c.primary },
  loadMoreBtn: { marginTop: 6 },
  videoModalBox: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#000000",
  },
  videoModalPlayer: { width: "100%", height: 240 },
  videoModalFooter: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
