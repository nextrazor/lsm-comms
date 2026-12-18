import { Ionicons } from "@expo/vector-icons";
import {
  buildAuthAssetUrl,
  type ConversationAttachmentItemDTO,
  type ConversationLinkItemDTO,
  type MeetingSummary,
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
import { Btn, EmptyState, ErrorBanner, ModalSheet, SegmentedTabs } from "../../ui";
import { openMarkdownUrlSafe } from "../mobileMarkdownStyles";
import {
  type MobileCallArtifactTab,
  MobileConversationCallsSection,
} from "./MobileConversationCallsSection";
import { useSharedMediaSheetStyles as useStyles } from "./sharedMediaSheetStyles";

export type MediaTabKind = "media" | "files" | "links" | "calls";
const PAGE_SIZE = 40;

interface SharedMediaContentProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  showCallsTab?: boolean;
  initialTab?: MediaTabKind;
  onTabChange?: (tab: MediaTabKind) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
  onCloseParent?: () => void;
  onStartCall?: () => void;
  onOpenCallArtifacts?: (meeting: MeetingSummary, tab: MobileCallArtifactTab) => void;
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
  conversationType,
  showCallsTab = false,
  initialTab = "media",
  onTabChange,
  onJumpToMessage,
  onOpenImage,
  onCloseParent,
  onStartCall,
  onOpenCallArtifacts,
}: SharedMediaContentProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [kind, setKind] = useState<MediaTabKind>(
    initialTab === "calls" && !showCallsTab ? "media" : initialTab,
  );
  useEffect(() => {
    setKind(initialTab === "calls" && !showCallsTab ? "media" : initialTab);
  }, [initialTab, showCallsTab]);
  const [mediaItems, setMediaItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [fileItems, setFileItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [linkItems, setLinkItems] = useState<ConversationLinkItemDTO[]>([]);
  const [hasMore, setHasMore] = useState<Record<"media" | "files" | "links", boolean>>({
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
    async (tab: "media" | "files" | "links", before?: string) => {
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
    if (kind === "calls") return;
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
    if (kind === "calls") return;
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
          ...(showCallsTab ? [{ id: "calls" as const, label: "Звонки" }] : []),
        ]}
        value={kind}
        onChange={(next) => {
          setKind(next);
          onTabChange?.(next);
        }}
        style={s.tabs}
      />

      {kind === "calls" ? (
        <MobileConversationCallsSection
          serverUrl={serverUrl}
          token={token}
          conversationId={conversationId}
          conversationType={conversationType}
          onStartCall={onStartCall}
          onOpenCallArtifacts={onOpenCallArtifacts}
        />
      ) : (
        <>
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
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={s.scrollContent}
            >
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
                                  item.kind === "audio"
                                    ? "musical-notes-outline"
                                    : "document-outline"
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
        </>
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
  conversationType?: "dm" | "group" | "channel" | "meeting";
  showCallsTab?: boolean;
  initialTab?: MediaTabKind;
  onClose: () => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
  onStartCall?: () => void;
  onOpenCallArtifacts?: (meeting: MeetingSummary, tab: MobileCallArtifactTab) => void;
}

export function SharedMediaSheet({
  visible,
  serverUrl,
  token,
  conversationId,
  conversationType,
  showCallsTab = false,
  initialTab = "media",
  onClose,
  onJumpToMessage,
  onOpenImage,
  onStartCall,
  onOpenCallArtifacts,
}: SharedMediaSheetProps) {
  const [activeTab, setActiveTab] = useState<MediaTabKind>(initialTab);
  useEffect(() => {
    if (visible) setActiveTab(initialTab === "calls" && !showCallsTab ? "media" : initialTab);
  }, [visible, initialTab, showCallsTab]);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title={activeTab === "calls" ? "История звонков" : "Материалы чата"}
      maxHeight="88%"
    >
      {visible ? (
        <SharedMediaContent
          serverUrl={serverUrl}
          token={token}
          conversationId={conversationId}
          conversationType={conversationType}
          showCallsTab={showCallsTab}
          initialTab={initialTab}
          onTabChange={setActiveTab}
          onJumpToMessage={onJumpToMessage}
          onOpenImage={onOpenImage}
          onCloseParent={onClose}
          onStartCall={onStartCall}
          onOpenCallArtifacts={onOpenCallArtifacts}
        />
      ) : null}
    </ModalSheet>
  );
}
