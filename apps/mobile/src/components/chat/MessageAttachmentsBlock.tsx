import { Ionicons } from "@expo/vector-icons";
import { type AttachmentDTO, buildAuthAssetUrl, type MessageMediaLayout } from "@lsm/shared/client";
import { useVideoPlayer, VideoView } from "expo-video";
import { memo, type ReactNode, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { formatFileSize } from "../../chatUtils";
import { computeCollageLayout, computeSingleImageDimensions } from "../../lib/chatMediaLayout";
import { saveRemoteFileToDevice } from "../../lib/mobileFileShare";
import { shareOrDownloadRemoteFile } from "../../screens/chatDetailHelpers";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles, type IoniconName } from "../../ui";
import { MobileVoicePlayer } from "../MobileVoicePlayer";

interface MessageAttachmentsBlockProps {
  attachments: AttachmentDTO[];
  layout?: MessageMediaLayout;
  serverUrl: string;
  token: string;
  isOwn: boolean;
  onOpenImage: (url: string, title: string) => void;
  overlayMeta?: ReactNode;
}

function formatVideoDuration(sec?: number | null): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
}

function resolveFileBadgeStyle(fileName: string): {
  icon: IoniconName;
  color: string;
  ext: string;
} {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase().slice(0, 5);
  if (ext === "apk") return { icon: "logo-android", color: "#16a34a", ext: "APK" };
  if (ext === "pdf") return { icon: "document-text-outline", color: "#dc2626", ext: "PDF" };
  if (["doc", "docx", "rtf", "odt"].includes(ext)) {
    return { icon: "document-text-outline", color: "#2563eb", ext: ext.toUpperCase() };
  }
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) {
    return { icon: "grid-outline", color: "#16a34a", ext: ext.toUpperCase() };
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) {
    return { icon: "archive-outline", color: "#d97706", ext: ext.toUpperCase() };
  }
  if (["mp3", "wav", "m4a", "ogg", "flac"].includes(ext)) {
    return { icon: "musical-notes-outline", color: "#7c3aed", ext: ext.toUpperCase() };
  }
  if (["ts", "tsx", "js", "jsx", "py", "json", "md", "sql", "sh"].includes(ext)) {
    return { icon: "code-slash-outline", color: "#0284c7", ext: ext.toUpperCase() };
  }
  return { icon: "document-outline", color: "#4f46e5", ext: ext ? ext.toUpperCase() : "FILE" };
}

function MountedVideoPlayer({
  url,
  width,
  height,
}: {
  url: string;
  width: number;
  height: number;
}) {
  const player = useVideoPlayer({ uri: url }, (p) => {
    p.loop = false;
    p.play();
  });
  return (
    <VideoView
      player={player}
      style={{ width, height, backgroundColor: "#000000" }}
      nativeControls
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
      surfaceType={Platform.OS === "android" ? "textureView" : undefined}
    />
  );
}

const LazyVideoAttachment = memo(function LazyVideoAttachment({
  url,
  fileName,
  sizeBytes,
  durationSec,
  mediaWidth,
  isOwn,
}: {
  url: string;
  fileName: string;
  sizeBytes: number;
  durationSec?: number | null;
  mediaWidth: number;
  isOwn: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [activated, setActivated] = useState(false);
  const [sharing, setSharing] = useState(false);
  const playerHeight = Math.round(mediaWidth * 0.62);
  const durationLabel = formatVideoDuration(durationSec);

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      await shareOrDownloadRemoteFile(url, fileName);
    } catch (e) {
      Alert.alert("Ошибка загрузки", e instanceof Error ? e.message : "Не удалось скачать видео");
    } finally {
      setSharing(false);
    }
  };

  return (
    <View style={[s.videoWrap, { width: mediaWidth }, isOwn && s.videoWrapOwn]}>
      {activated ? (
        <MountedVideoPlayer url={url} width={mediaWidth} height={playerHeight} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Воспроизвести видео ${fileName}`}
          onPress={() => setActivated(true)}
          style={[s.videoPoster, { width: mediaWidth, height: playerHeight }]}
        >
          <View style={s.playCircle}>
            <Ionicons name="play" size={24} color="#ffffff" style={{ marginLeft: 2 }} />
          </View>
          <View style={s.videoBadges}>
            {durationLabel ? (
              <Text style={[s.videoBadgeTxt, TABULAR_NUMS]}>{durationLabel}</Text>
            ) : null}
            <Text style={s.videoBadgeTxt}>{formatFileSize(sizeBytes)}</Text>
          </View>
        </Pressable>
      )}
      <View style={s.videoMetaRow}>
        <Text style={[s.videoTitle, isOwn && s.ownText]} numberOfLines={1}>
          {fileName}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Поделиться видео"
          onPress={() => void handleShare()}
          style={s.iconBtn}
        >
          {sharing ? (
            <ActivityIndicator size="small" color={isOwn ? colors.outgoingText : colors.primary} />
          ) : (
            <Ionicons
              name="share-outline"
              size={16}
              color={isOwn ? colors.outgoingText : colors.primary}
            />
          )}
        </Pressable>
      </View>
    </View>
  );
});

export const MessageAttachmentsBlock = memo(function MessageAttachmentsBlock({
  attachments,
  layout = "auto",
  serverUrl,
  token,
  isOwn,
  onOpenImage,
  overlayMeta,
}: MessageAttachmentsBlockProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { width: winW } = useWindowDimensions();
  const [naturalSizes, setNaturalSizes] = useState<Record<string, { w: number; h: number }>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);

  if (!attachments.length) return null;

  const mediaWidth = Math.min(296, Math.max(210, Math.round(winW * 0.74)));
  const images = attachments.filter((a) => a.kind === "image");
  const videos = attachments.filter((a) => a.kind === "video");
  const voices = attachments.filter((a) => a.kind === "audio");
  const files = attachments.filter((a) => a.kind === "file");

  const isGifAttachment = (a: AttachmentDTO) =>
    a.mimeType === "image/gif" || a.fileName.toLowerCase().endsWith(".gif");

  const collageRows =
    images.length > 1 && layout !== "stack" ? computeCollageLayout(images.length, mediaWidth) : [];

  const handleDownloadFile = async (file: AttachmentDTO) => {
    if (downloadingId === file.id) return;
    setDownloadingId(file.id);
    setDownloadPercent(null);
    try {
      const dlUrl = buildAuthAssetUrl(serverUrl, file.url, token, true);
      const result = await saveRemoteFileToDevice(dlUrl, file.fileName, {
        mimeType: file.mimeType,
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

  return (
    <View style={s.stack}>
      {images.length > 0 && (images.length === 1 || layout === "stack") ? (
        images.map((img, idx) => {
          const url = buildAuthAssetUrl(serverUrl, img.url, token);
          const nat = naturalSizes[img.id];
          const box = computeSingleImageDimensions(nat?.w, nat?.h, mediaWidth);
          const isTallCropped = Boolean(nat && nat.w > 0 && nat.h / nat.w > 1.85);
          const isLastImage = idx === images.length - 1;
          return (
            <Pressable
              key={img.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={`Открыть изображение ${img.fileName}`}
              onPress={() => onOpenImage(url, img.fileName)}
              style={[s.singleImgWrap, { width: box.width, height: box.height }]}
            >
              <Image
                source={{ uri: url }}
                style={{ width: box.width, height: box.height }}
                resizeMode="cover"
                onLoad={(e) => {
                  const src = e.nativeEvent.source;
                  if (src?.width > 0 && src?.height > 0 && !naturalSizes[img.id]) {
                    setNaturalSizes((prev) => ({
                      ...prev,
                      [img.id]: { w: src.width, h: src.height },
                    }));
                  }
                }}
              />
              {isTallCropped ? (
                <View style={s.expandCuePill}>
                  <Ionicons name="expand-outline" size={11} color="#ffffff" />
                  <Text style={s.expandCueTxt}>Полностью</Text>
                </View>
              ) : null}
              {isGifAttachment(img) ? (
                <View style={s.gifBadge}>
                  <Text style={s.gifBadgeTxt}>GIF</Text>
                </View>
              ) : null}
              {isLastImage ? overlayMeta : null}
            </Pressable>
          );
        })
      ) : images.length > 1 ? (
        <View style={[s.collageContainer, { width: mediaWidth }]}>
          {collageRows.map((row, rIdx) => (
            <View
              key={row.tiles.map((t) => images[t.index]?.id ?? String(t.index)).join("-")}
              style={s.collageRow}
            >
              {row.tiles.map((tile) => {
                const img = images[tile.index];
                if (!img) return null;
                const url = buildAuthAssetUrl(serverUrl, img.url, token);
                const radiusStyle = {
                  borderTopLeftRadius: tile.topLeftRadius,
                  borderTopRightRadius: tile.topRightRadius,
                  borderBottomLeftRadius: tile.bottomLeftRadius,
                  borderBottomRightRadius: tile.bottomRightRadius,
                };
                const isLastVisible =
                  rIdx === collageRows.length - 1 && tile === row.tiles[row.tiles.length - 1];
                return (
                  <Pressable
                    key={img.id}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={`Открыть изображение ${img.fileName}`}
                    onPress={() => onOpenImage(url, img.fileName)}
                    style={[s.collageTile, radiusStyle, { width: tile.width, height: tile.height }]}
                  >
                    <Image
                      source={{ uri: url }}
                      style={{ width: tile.width, height: tile.height }}
                      resizeMode="cover"
                    />
                    {isGifAttachment(img) ? (
                      <View style={s.gifBadge}>
                        <Text style={s.gifBadgeTxt}>GIF</Text>
                      </View>
                    ) : null}
                    {tile.overflowCount > 0 ? (
                      <View style={s.overflowScrim}>
                        <Text style={s.overflowTxt}>+{tile.overflowCount}</Text>
                      </View>
                    ) : null}
                    {isLastVisible ? overlayMeta : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}

      {videos.map((vid) => (
        <LazyVideoAttachment
          key={vid.id}
          url={buildAuthAssetUrl(serverUrl, vid.url, token)}
          fileName={vid.fileName}
          sizeBytes={vid.sizeBytes}
          durationSec={vid.durationSec}
          mediaWidth={mediaWidth}
          isOwn={isOwn}
        />
      ))}

      {voices.map((voice) => (
        <MobileVoicePlayer
          key={voice.id}
          src={buildAuthAssetUrl(serverUrl, voice.url, token)}
          durationSec={voice.durationSec}
          waveform={voice.waveform}
          isOutgoing={isOwn}
          attachmentId={voice.id}
          serverUrl={serverUrl}
          token={token}
          transcript={voice.transcript}
          transcriptStatus={voice.transcriptStatus}
          transcriptError={voice.transcriptError}
          transcriptUpdatedAt={voice.transcriptUpdatedAt}
        />
      ))}

      {files.map((file) => {
        const badge = resolveFileBadgeStyle(file.fileName);
        const isDownloading = downloadingId === file.id;
        return (
          <Pressable
            key={file.id}
            accessibilityRole="button"
            disabled={isDownloading}
            onPress={() => void handleDownloadFile(file)}
            style={({ pressed }) => [
              s.fileCard,
              isOwn && s.fileCardOwn,
              pressed && { opacity: 0.78 },
            ]}
          >
            <View style={[s.fileIconBox, { backgroundColor: badge.color }]}>
              <Ionicons name={badge.icon} size={17} color="#ffffff" />
            </View>
            <View style={s.fileMeta}>
              <Text style={[s.fileName, isOwn && s.ownText]} numberOfLines={1}>
                {file.fileName}
              </Text>
              <Text style={[s.fileSize, isOwn && s.ownSubText]}>
                {isDownloading && downloadPercent !== null
                  ? `Сохранение ${downloadPercent}% · ${formatFileSize(file.sizeBytes)}`
                  : `${badge.ext} · ${formatFileSize(file.sizeBytes)}`}
              </Text>
            </View>
            {isDownloading ? (
              <ActivityIndicator
                size="small"
                color={isOwn ? colors.outgoingText : colors.primary}
              />
            ) : (
              <Ionicons
                name="download-outline"
                size={18}
                color={isOwn ? colors.outgoingTextMuted : colors.textSecondary}
              />
            )}
          </Pressable>
        );
      })}
    </View>
  );
});

const useStyles = createThemedStyles((c, isDark) => ({
  stack: { gap: 4 },
  singleImgWrap: {
    position: "relative",
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
  },
  collageContainer: { gap: 2 },
  collageRow: { flexDirection: "row", gap: 2 },
  collageTile: {
    position: "relative",
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
  },
  overflowScrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(15, 23, 42, 0.56)",
    alignItems: "center",
    justifyContent: "center",
  },
  overflowTxt: { fontSize: 22, fontWeight: "800", color: "#ffffff" },
  gifBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
  },
  gifBadgeTxt: { color: "#ffffff", fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  expandCuePill: {
    position: "absolute",
    bottom: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
  },
  expandCueTxt: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
  videoWrap: {
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  videoWrapOwn: {
    backgroundColor: isDark ? "rgba(0,0,0,0.22)" : "rgba(37, 99, 235, 0.08)",
    borderColor: isDark ? "rgba(255,255,255,0.16)" : "rgba(37, 99, 235, 0.22)",
  },
  videoPoster: {
    backgroundColor: "#0f172a",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  playCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
    borderWidth: 1.5,
    borderColor: "rgba(255, 255, 255, 0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  videoBadges: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    gap: 5,
    backgroundColor: "rgba(15, 23, 42, 0.7)",
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  videoBadgeTxt: { color: "#ffffff", fontSize: 11, fontWeight: "700" },
  videoMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  videoTitle: { flex: 1, fontSize: 12, fontWeight: "600", color: c.text },
  iconBtn: { padding: 4 },
  fileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 9,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    minWidth: 204,
    maxWidth: 276,
  },
  fileCardOwn: {
    backgroundColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(37, 99, 235, 0.09)",
    borderColor: isDark ? "rgba(255,255,255,0.18)" : "rgba(37, 99, 235, 0.2)",
  },
  fileIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  fileMeta: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  fileName: { fontSize: 13.5, fontWeight: "600", color: c.text },
  fileSize: { fontSize: 11, color: c.textMuted, marginTop: 1 },
  ownText: { color: c.outgoingText },
  ownSubText: { color: c.outgoingTextMuted },
}));
