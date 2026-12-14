import { Ionicons } from "@expo/vector-icons";
import { memo } from "react";
import { Image, Pressable, Text, View } from "react-native";
import type { MobileQueuedUploadMessage } from "../../chatUploadQueue";
import { formatFileSize, formatMobilePreview } from "../../chatUtils";
import { formatShortTime, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

interface MobileUploadQueueBarProps {
  jobs: MobileQueuedUploadMessage[];
  currentConversationId: string;
  onCancelAll: () => void;
}

export const MobileUploadQueueBar = memo(function MobileUploadQueueBar({
  jobs,
  currentConversationId,
  onCancelAll,
}: MobileUploadQueueBarProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const activeJobs = jobs.filter((j) => j.status !== "error");
  if (activeJobs.length === 0) return null;

  const otherChatsCount = activeJobs.filter(
    (j) => j.conversationId !== currentConversationId,
  ).length;
  const allFiles = activeJobs.flatMap((j) => j.files);
  const avgProgress =
    allFiles.length > 0
      ? Math.round(allFiles.reduce((sum, f) => sum + f.progress, 0) / allFiles.length)
      : 0;

  return (
    <View style={s.queueBar}>
      <Ionicons name="cloud-upload-outline" size={16} color={colors.primary} />
      <View style={s.queueInfo}>
        <Text style={s.queueTitle} numberOfLines={1}>
          Загрузка файлов ({allFiles.length}) · {avgProgress}%
          {otherChatsCount > 0 ? ` · ещё чатов: ${otherChatsCount}` : ""}
        </Text>
        <View style={s.queueTrack}>
          <View style={[s.queueFill, { width: `${avgProgress}%` }]} />
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Отменить все загрузки"
        onPress={onCancelAll}
        style={s.queueCancelBtn}
      >
        <Text style={s.queueCancelTxt}>Отменить</Text>
      </Pressable>
    </View>
  );
});

interface MobileUploadingMessageRowProps {
  job: MobileQueuedUploadMessage;
  onCancelJob: (jobId: string) => void;
  onCancelFile: (jobId: string, fileId: string) => void;
  onRetryJob: (jobId: string) => void;
}

export const MobileUploadingMessageRow = memo(function MobileUploadingMessageRow({
  job,
  onCancelJob,
  onCancelFile,
  onRetryJob,
}: MobileUploadingMessageRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isErr = job.status === "error";

  const statusText = isErr
    ? job.error || "Ошибка отправки"
    : job.status === "committing"
      ? "Сохранение сообщения..."
      : job.status === "queued"
        ? "В очереди..."
        : "Отправка файлов...";

  return (
    <View style={s.rowWrap}>
      <View style={[s.bubble, isErr && s.bubbleErr]}>
        {job.replyTo ? (
          <View style={[s.replyBox, isErr && s.replyBoxErr]}>
            <Text style={[s.replySender, isErr && s.errTitle]} numberOfLines={1}>
              {job.replyTo.senderName}
            </Text>
            <Text style={[s.replyText, isErr && s.errSub]} numberOfLines={1}>
              {formatMobilePreview(job.replyTo.type, job.replyTo.content)}
            </Text>
          </View>
        ) : null}

        <View style={s.filesStack}>
          {job.files.map((file) => {
            const fileErr = file.status === "error";
            return (
              <View key={file.id} style={[s.fileItem, isErr && s.fileItemErr]}>
                {file.previewUrl && file.isImage ? (
                  <Image source={{ uri: file.previewUrl }} style={s.thumb} resizeMode="cover" />
                ) : (
                  <View style={s.iconBox}>
                    <Ionicons
                      name={file.isVideo ? "videocam-outline" : "document-outline"}
                      size={18}
                      color={isErr ? colors.danger : colors.outgoingText}
                    />
                  </View>
                )}
                <View style={s.fileInfo}>
                  <Text style={[s.fileName, isErr && s.errTitle]} numberOfLines={1}>
                    {file.fileName}
                  </Text>
                  <Text style={[s.fileSub, isErr && s.errSub]}>
                    {formatFileSize(file.sizeBytes)} ·{" "}
                    {fileErr ? file.error || "Ошибка" : `${Math.round(file.progress)}%`}
                  </Text>
                  <View style={[s.fileTrack, isErr && s.fileTrackErr]}>
                    <View
                      style={[
                        s.fileFill,
                        isErr && s.fileFillErr,
                        { width: `${Math.max(4, Math.min(100, file.progress))}%` },
                      ]}
                    />
                  </View>
                </View>
                {job.files.length > 1 && file.status !== "uploaded" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Убрать ${file.fileName}`}
                    onPress={() => onCancelFile(job.id, file.id)}
                    hitSlop={6}
                  >
                    <Ionicons
                      name="close-circle"
                      size={18}
                      color={isErr ? colors.danger : colors.outgoingTextMuted}
                    />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>

        {job.caption ? <Text style={[s.caption, isErr && s.errTitle]}>{job.caption}</Text> : null}

        <View style={s.footerRow}>
          <Text style={[s.statusTxt, isErr && s.errSub]} numberOfLines={1}>
            {statusText}
          </Text>
          <View style={s.footerRight}>
            <Text style={[s.timeTxt, isErr && s.errSub]}>{formatShortTime(job.createdAt)}</Text>
            {isErr ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Повторить отправку"
                onPress={() => onRetryJob(job.id)}
                style={s.actionChip}
              >
                <Ionicons name="refresh" size={14} color={colors.danger} />
                <Text style={s.retryTxt}>Повторить</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Отменить отправку"
              onPress={() => onCancelJob(job.id)}
              hitSlop={6}
            >
              <Ionicons
                name="close"
                size={16}
                color={isErr ? colors.danger : colors.outgoingTextMuted}
              />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
});

const useStyles = createThemedStyles((c) => ({
  queueBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
  },
  queueInfo: { flex: 1, gap: 4 },
  queueTitle: { fontSize: 12, fontWeight: "600", color: c.text },
  queueTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: c.surfaceBorder,
    overflow: "hidden",
  },
  queueFill: {
    height: 3,
    backgroundColor: c.primary,
  },
  queueCancelBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.dangerSurface,
  },
  queueCancelTxt: { fontSize: 12, fontWeight: "600", color: c.danger },
  rowWrap: {
    alignItems: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  bubble: {
    maxWidth: "82%",
    minWidth: 220,
    padding: 10,
    borderRadius: 16,
    borderBottomRightRadius: 4,
    backgroundColor: c.outgoingBubble,
    gap: 8,
    opacity: 0.94,
  },
  bubbleErr: {
    backgroundColor: c.dangerSurface,
    borderWidth: 1,
    borderColor: c.danger,
    opacity: 1,
  },
  replyBox: {
    borderLeftWidth: 2,
    borderLeftColor: c.outgoingText,
    paddingLeft: 8,
    paddingVertical: 2,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 6,
  },
  replyBoxErr: {
    borderLeftColor: c.danger,
    backgroundColor: "rgba(239,68,68,0.08)",
  },
  replySender: { fontSize: 12, fontWeight: "700", color: c.outgoingText },
  replyText: { fontSize: 12, color: c.outgoingTextMuted },
  filesStack: { gap: 6 },
  fileItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 6,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  fileItemErr: {
    backgroundColor: "rgba(239,68,68,0.1)",
  },
  thumb: { width: 38, height: 38, borderRadius: 8 },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  fileInfo: { flex: 1, minWidth: 0, gap: 3 },
  fileName: { fontSize: 13, fontWeight: "600", color: c.outgoingText },
  fileSub: { fontSize: 11, color: c.outgoingTextMuted },
  fileTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.22)",
    overflow: "hidden",
  },
  fileTrackErr: { backgroundColor: "rgba(239,68,68,0.25)" },
  fileFill: { height: 3, backgroundColor: c.outgoingText },
  fileFillErr: { backgroundColor: c.danger },
  caption: { fontSize: 14, color: c.outgoingText, lineHeight: 19 },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  statusTxt: { fontSize: 11, color: c.outgoingTextMuted, flex: 1 },
  footerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  timeTxt: { fontSize: 11, color: c.outgoingTextMuted },
  actionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: c.surface,
  },
  retryTxt: { fontSize: 11, fontWeight: "700", color: c.danger },
  errTitle: { color: c.dangerText },
  errSub: { color: c.danger },
}));
