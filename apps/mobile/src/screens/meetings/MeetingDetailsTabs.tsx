import {
  ACCESS_POLICY_LABELS_RU,
  type ChatMessageDTO,
  type MeetingInsightsResponseDTO,
  type MeetingSummary,
  type RecordingDTO,
  type TranscriptExportFormat,
  type TranscriptUtteranceDTO,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useVideoPlayer, VideoView } from "expo-video";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { buildAuthAssetUrl, mobileApi } from "../../api";
import { formatShortDateTime, RADII, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, ErrorBanner, FormField } from "../../ui";
import { formatRecordingDuration } from "../meetingScheduleUi";

function RecordingPlayerBox({ url, token }: { url: string; token: string }) {
  const s = useStyles();
  const player = useVideoPlayer({ uri: url, headers: { Authorization: `Bearer ${token}` } }, (p) =>
    p.play(),
  );
  return <VideoView player={player} nativeControls contentFit="contain" style={s.videoBox} />;
}

export function MeetingDetailsChatTab({
  messages,
  loading,
  sending,
  input,
  onChangeInput,
  onSend,
  onOpenFullChat,
}: {
  messages: ChatMessageDTO[];
  loading: boolean;
  sending: boolean;
  input: string;
  onChangeInput: (v: string) => void;
  onSend: () => void;
  onOpenFullChat: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View style={s.tabBody}>
      <View style={s.rowBetween}>
        <Text style={s.secTitle}>Чат встречи</Text>
        <Btn size="xs" variant="secondary" label="Открыть в Чатах →" onPress={onOpenFullChat} />
      </View>
      {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      {messages.length === 0 && !loading ? (
        <Text style={s.mutedText}>Сообщений пока нет</Text>
      ) : null}
      {messages.slice(-15).map((msg) => (
        <View key={msg.id} style={s.msgBubble}>
          <View style={s.rowBetween}>
            <Text style={s.msgAuthor}>{msg.senderName}</Text>
            <Text style={s.mutedText}>{formatShortDateTime(msg.createdAt)}</Text>
          </View>
          <Text style={s.msgText}>{msg.content}</Text>
        </View>
      ))}
      <FormField
        value={input}
        onChangeText={onChangeInput}
        placeholder="Написать в чат встречи..."
        right={
          <Btn
            size="xs"
            variant="primary"
            icon="send"
            label=""
            loading={sending}
            onPress={onSend}
          />
        }
      />
    </View>
  );
}

export function MeetingDetailsRecordingsTab({
  serverUrl,
  token,
  meeting,
  recordings,
  loading,
  activeRecId,
  downloadKey,
  transcribingRecId,
  onTogglePlay,
  onDownload,
  onTranscribe,
}: {
  serverUrl: string;
  token: string;
  meeting: MeetingSummary;
  recordings: RecordingDTO[];
  loading: boolean;
  activeRecId: string | null;
  downloadKey: string | null;
  transcribingRecId: string | null;
  onTogglePlay: (recId: string) => void;
  onDownload: (rec: RecordingDTO, url: string, ext: string) => void;
  onTranscribe: (recId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (!meeting.canAccessRecordings) {
    return (
      <ErrorBanner
        tone="warn"
        message={`Доступ к записям ограничен (${ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}).`}
      />
    );
  }
  if (loading) return <ActivityIndicator size="small" color={colors.accent} />;
  if (recordings.length === 0) return <Text style={s.mutedText}>Записей пока нет</Text>;

  return (
    <View style={s.tabBody}>
      {recordings.map((rec) => {
        const isPlaying = activeRecId === rec.id;
        const url = buildAuthAssetUrl(serverUrl, rec.streamUrl, token);
        const ext = rec.s3Key.endsWith(".ogg")
          ? "ogg"
          : rec.mode === "audio_only" || rec.s3Key.endsWith(".mp3")
            ? "mp3"
            : "mp4";
        return (
          <View key={rec.id} style={s.recCard}>
            <View style={s.rowBetween}>
              <View>
                <Text style={s.secTitle}>
                  {rec.mode === "audio_only" ? "Аудиозапись" : "Видеозапись"} ·{" "}
                  {formatRecordingDuration(rec.durationSec)}
                </Text>
                <Text style={s.mutedText}>{formatShortDateTime(rec.createdAt)}</Text>
              </View>
              <Badge
                tone={rec.status === "completed" ? "success" : "warning"}
                label={rec.status === "completed" ? "Готово" : rec.status}
              />
            </View>
            {isPlaying ? <RecordingPlayerBox url={url} token={token} /> : null}
            <View style={s.rowWrap}>
              <Btn
                size="sm"
                variant={isPlaying ? "secondary" : "primary"}
                icon={isPlaying ? "pause" : "play"}
                label={isPlaying ? "Скрыть плеер" : "Воспроизвести"}
                disabled={rec.status !== "completed"}
                onPress={() => onTogglePlay(rec.id)}
              />
              <Btn
                size="sm"
                variant="secondary"
                icon="download-outline"
                label="Скачать"
                disabled={rec.status !== "completed"}
                loading={downloadKey === rec.id}
                onPress={() => onDownload(rec, url, ext)}
              />
              <Btn
                size="sm"
                variant="secondary"
                icon="sparkles-outline"
                label="Транскрибировать"
                disabled={rec.status !== "completed"}
                loading={transcribingRecId === rec.id}
                onPress={() => onTranscribe(rec.id)}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function MeetingDetailsTranscriptTab({
  serverUrl,
  meeting,
  transcripts,
  segments,
  insightsData,
  loading,
  downloadKey,
  onExport,
}: {
  serverUrl: string;
  meeting: MeetingSummary;
  transcripts: ChatMessageDTO[];
  segments: TranscriptUtteranceDTO[];
  insightsData: MeetingInsightsResponseDTO | null;
  loading: boolean;
  downloadKey: string | null;
  onExport: (fmt: TranscriptExportFormat, url: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (!meeting.canAccessTranscript) {
    return (
      <ErrorBanner
        tone="warn"
        message={`Доступ к транскрибации ограничен (${ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}).`}
      />
    );
  }

  const ins = insightsData?.insights ?? null;
  const hasInsights = Boolean(
    ins &&
      (ins.summary ||
        ins.decisions.length > 0 ||
        ins.actionItems.length > 0 ||
        ins.openQuestions.length > 0),
  );
  const talkTime = insightsData?.talkTime ?? [];
  const hasAny = hasInsights || transcripts.length > 0 || segments.length > 0;

  return (
    <View style={s.tabBody}>
      {segments.length > 0 || hasInsights ? (
        <View style={s.rowWrap}>
          <Text style={[s.secTitle, { alignSelf: "center" }]}>Экспорт:</Text>
          {(["md", "txt", "srt"] as readonly TranscriptExportFormat[]).map((fmt) => (
            <Btn
              key={fmt}
              size="xs"
              variant="secondary"
              icon="share-outline"
              label={`.${fmt}`}
              loading={downloadKey === fmt}
              onPress={() =>
                onExport(fmt, mobileApi.getMeetingTranscriptExportUrl(serverUrl, meeting.id, fmt))
              }
            />
          ))}
        </View>
      ) : null}
      {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      {hasInsights && ins ? (
        <View style={s.insightsCard}>
          <Text style={s.secTitle}>Итоги встречи (ИИ)</Text>
          {ins.summary ? <Text style={s.descText}>{ins.summary}</Text> : null}
          {ins.decisions.length > 0 ? (
            <Text style={s.mutedText}>Решения: {ins.decisions.join("; ")}</Text>
          ) : null}
          {ins.actionItems.map((item) => (
            <Text key={item.id} style={s.msgText}>
              • {item.text} {item.assigneeName ? `(${item.assigneeName})` : ""}
            </Text>
          ))}
          {ins.openQuestions.length > 0 ? (
            <Text style={s.mutedText}>Вопросы: {ins.openQuestions.join("; ")}</Text>
          ) : null}
        </View>
      ) : null}
      {talkTime.length > 0 ? (
        <View style={s.msgBubble}>
          <Text style={s.secTitle}>Время речи</Text>
          {talkTime.map((st) => (
            <View key={st.speakerIdentity} style={s.rowBetween}>
              <Text style={s.msgText}>{st.speakerName}</Text>
              <Text style={s.mutedText}>
                {formatRecordingDuration(st.estimatedSeconds)} ({st.sharePct}%)
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {!hasInsights
        ? transcripts.map((tMsg) => (
            <View key={tMsg.id} style={s.msgBubble}>
              <View style={s.rowBetween}>
                <Text style={s.msgAuthor}>{tMsg.senderName}</Text>
                <Text style={s.mutedText}>{formatShortDateTime(tMsg.createdAt)}</Text>
              </View>
              <Text style={s.msgText}>{tMsg.content}</Text>
            </View>
          ))
        : null}
      {segments.length > 0 ? (
        <View style={s.msgBubble}>
          <Text style={s.secTitle}>Стенограмма ({segments.length})</Text>
          {segments.map((seg) => (
            <View key={seg.id} style={s.segRow}>
              <View style={s.rowBetween}>
                <Text style={s.msgAuthor}>{seg.speakerName}</Text>
                <Text style={s.mutedText}>{formatShortDateTime(seg.startedAt)}</Text>
              </View>
              <Text style={s.msgText}>{seg.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {!hasAny && !loading ? (
        <Text style={s.mutedText}>Реплики транскрибации пока отсутствуют</Text>
      ) : null}
    </View>
  );
}

export function MeetingDetailsWhiteboardsTab({
  whiteboards,
  loading,
  onSelectBoard,
}: {
  whiteboards: WhiteboardSummaryDTO[];
  loading: boolean;
  onSelectBoard: (board: WhiteboardSummaryDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View style={s.tabBody}>
      <Text style={s.secTitle}>Совместные доски встречи</Text>
      {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      {whiteboards.length === 0 && !loading ? (
        <Text style={s.mutedText}>Во время встречи доски не создавались</Text>
      ) : null}
      {whiteboards.map((wb) => (
        <Pressable key={wb.id} onPress={() => onSelectBoard(wb)} style={s.msgBubble}>
          <View style={s.rowBetween}>
            <Text style={s.msgAuthor}>{wb.title}</Text>
            <Badge tone="neutral" label={`${wb.elementCount} эл.`} />
          </View>
          <Text style={s.mutedText}>Обновлена: {formatShortDateTime(wb.updatedAt)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  tabBody: { gap: 10 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowWrap: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  mutedText: { color: colors.textMuted, fontSize: 11 },
  descText: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  msgBubble: {
    gap: 3,
    padding: 10,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  msgAuthor: { color: colors.text, fontSize: 12, fontWeight: "700" },
  msgText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  segRow: { gap: 2, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border },
  recCard: {
    gap: 8,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  videoBox: { width: "100%", height: 210, borderRadius: RADII.md, backgroundColor: "#000" },
  insightsCard: {
    gap: 6,
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
}));
