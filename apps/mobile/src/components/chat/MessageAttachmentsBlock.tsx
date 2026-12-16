import { Ionicons } from "@expo/vector-icons";
import { type AttachmentDTO, buildAuthAssetUrl, type MessageMediaLayout } from "@lsm/shared/client";
import { useVideoPlayer, VideoView } from "expo-video";
import { memo, useState } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { formatFileSize } from "../../chatUtils";
import { shareOrDownloadRemoteFile } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import { MobileVoicePlayer } from "../MobileVoicePlayer";

interface MessageAttachmentsBlockProps {
  attachments: AttachmentDTO[];
  layout?: MessageMediaLayout;
  serverUrl: string;
  token: string;
  isOwn: boolean;
  onOpenImage: (url: string, title: string) => void;
}

const InlineVideoAttachment = memo(function InlineVideoAttachment({
  url,
  fileName,
  sizeBytes,
  isOwn,
}: {
  url: string;
  fileName: string;
  sizeBytes: number;
  isOwn: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [sharing, setSharing] = useState(false);

  const player = useVideoPlayer({ uri: url }, (p) => {
    p.loop = false;
  });

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      await shareOrDownloadRemoteFile(url, fileName);
    } finally {
      setSharing(false);
    }
  };

  return (
    <View style={[s.videoWrap, isOwn && s.videoWrapOwn]}>
      <VideoView
        player={player}
        style={s.videoPlayer}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        surfaceType={Platform.OS === "android" ? "textureView" : undefined}
      />
      <View style={s.videoMetaRow}>
        <Text style={[s.videoTitle, isOwn && s.ownText]} numberOfLines={1}>
          {fileName}
        </Text>
        <Text style={[s.videoSize, isOwn && s.ownSubText]}>{formatFileSize(sizeBytes)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Поделиться видео"
          onPress={() => {
            void handleShare();
          }}
          style={s.iconBtn}
        >
          <Ionicons
            name={sharing ? "hourglass-outline" : "share-outline"}
            size={16}
            color={isOwn ? colors.outgoingText : colors.primary}
          />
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
}: MessageAttachmentsBlockProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (!attachments.length) return null;

  const images = attachments.filter((a) => a.kind === "image");
  const videos = attachments.filter((a) => a.kind === "video");
  const voices = attachments.filter((a) => a.kind === "audio");
  const files = attachments.filter((a) => a.kind === "file");

  const isGifAttachment = (a: AttachmentDTO) =>
    a.mimeType === "image/gif" || a.fileName.toLowerCase().endsWith(".gif");

  return (
    <View style={s.stack}>
      {images.length > 0 && (images.length === 1 || layout === "stack") ? (
        images.map((img) => {
          const url = buildAuthAssetUrl(serverUrl, img.url, token);
          return (
            <Pressable
              key={img.id}
              accessibilityRole="imagebutton"
              onPress={() => onOpenImage(url, img.fileName)}
              style={s.singleImgWrap}
            >
              <Image source={{ uri: url }} style={s.singleImg} resizeMode="cover" />
              {isGifAttachment(img) ? (
                <View style={s.gifBadge}>
                  <Text style={s.gifBadgeTxt}>GIF</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })
      ) : images.length > 1 ? (
        <View style={s.imgGrid}>
          {images.map((img) => {
            const url = buildAuthAssetUrl(serverUrl, img.url, token);
            return (
              <Pressable
                key={img.id}
                accessibilityRole="imagebutton"
                onPress={() => onOpenImage(url, img.fileName)}
                style={s.gridImgWrap}
              >
                <Image source={{ uri: url }} style={s.gridImg} resizeMode="cover" />
                {isGifAttachment(img) ? (
                  <View style={s.gifBadge}>
                    <Text style={s.gifBadgeTxt}>GIF</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {videos.map((vid) => (
        <InlineVideoAttachment
          key={vid.id}
          url={buildAuthAssetUrl(serverUrl, vid.url, token)}
          fileName={vid.fileName}
          sizeBytes={vid.sizeBytes}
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
        const dlUrl = buildAuthAssetUrl(serverUrl, file.url, token, true);
        return (
          <Pressable
            key={file.id}
            accessibilityRole="button"
            onPress={() => {
              void shareOrDownloadRemoteFile(dlUrl, file.fileName);
            }}
            style={[s.fileCard, isOwn && s.fileCardOwn]}
          >
            <View style={[s.fileIconBox, isOwn && s.fileIconBoxOwn]}>
              <Ionicons
                name="document-outline"
                size={18}
                color={isOwn ? colors.outgoingText : colors.primary}
              />
            </View>
            <View style={s.fileMeta}>
              <Text style={[s.fileName, isOwn && s.ownText]} numberOfLines={1}>
                {file.fileName}
              </Text>
              <Text style={[s.fileSize, isOwn && s.ownSubText]}>
                {formatFileSize(file.sizeBytes)}
              </Text>
            </View>
            <Ionicons
              name="download-outline"
              size={18}
              color={isOwn ? colors.outgoingTextMuted : colors.textSecondary}
            />
          </Pressable>
        );
      })}
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  stack: { gap: 6, marginTop: 2 },
  singleImgWrap: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
  },
  singleImg: {
    width: 240,
    height: 190,
    borderRadius: 12,
  },
  imgGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    width: 244,
  },
  gridImgWrap: {
    width: 120,
    height: 112,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
  },
  gridImg: {
    width: "100%",
    height: "100%",
  },
  gifBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(0,0,0,0.68)",
  },
  gifBadgeTxt: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  videoWrap: {
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    width: 248,
  },
  videoWrapOwn: {
    backgroundColor: "rgba(0,0,0,0.22)",
    borderColor: "rgba(255,255,255,0.18)",
  },
  videoPlayer: {
    width: 248,
    height: 165,
    backgroundColor: "#000000",
  },
  videoMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  videoTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: c.text,
  },
  videoSize: {
    fontSize: 11,
    color: c.textMuted,
  },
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
    minWidth: 200,
    maxWidth: 256,
  },
  fileCardOwn: {
    backgroundColor: "rgba(255,255,255,0.14)",
    borderColor: "rgba(255,255,255,0.2)",
  },
  fileIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  fileIconBoxOwn: {
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  fileMeta: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  fileName: { fontSize: 13, fontWeight: "600", color: c.text },
  fileSize: { fontSize: 11, color: c.textMuted, marginTop: 1 },
  ownText: { color: c.outgoingText },
  ownSubText: { color: c.outgoingTextMuted },
}));
