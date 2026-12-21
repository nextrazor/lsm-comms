import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ACCESS_POLICY_LABELS_RU,
  type ChatMessageDTO,
  type MeetingLinkArtifactsDTO,
  type RecordingDTO,
  type TranscriptExportFormat,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { buildAuthAssetUrl, mobileApi } from "../../api";
import { MobileWhiteboardModal } from "../../components/whiteboard/MobileWhiteboardModal";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { saveRemoteFileToDevice } from "../../lib/mobileFileShare";
import { formatShortDateTime, RADII, SPACING, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  SegmentedTabs,
} from "../../ui";
import { formatRecordingDuration } from "../meetingScheduleUi";

function LinkRecordingPlayer({ url, token }: { url: string; token: string }) {
  const s = useStyles();
  const player = useVideoPlayer({ uri: url, headers: { Authorization: `Bearer ${token}` } }, (p) =>
    p.play(),
  );
  return <VideoView player={player} nativeControls contentFit="contain" style={s.videoBox} />;
}

export interface MeetingLinkArtifactsScreenProps {
  serverUrl: string;
  slug: string;
  token: string | null;
  onBack: () => void;
  onLoginEmployee?: () => void;
}

export function MeetingLinkArtifactsScreen({
  serverUrl,
  slug,
  token,
  onBack,
  onLoginEmployee,
}: MeetingLinkArtifactsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [data, setData] = useState<MeetingLinkArtifactsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "recordings" | "transcript" | "whiteboards">("chat");
  const [openBoard, setOpenBoard] = useState<WhiteboardSummaryDTO | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [downloadKey, setDownloadKey] = useState<string | null>(null);

  useBackHandler(
    () => {
      onBack();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );

  const loadArtifacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mobileApi.getMeetingLinkArtifacts(serverUrl, slug, token);
      setData(res);
      if (!res.canAccessChat) {
        if (res.canAccessRecordings) setTab("recordings");
        else if (res.canAccessTranscript) setTab("transcript");
        else if ((res.whiteboards?.length ?? 0) > 0) setTab("whiteboards");
      }
    } catch (e) {
      setData(null);
      setError(e instanceof Error ? e.message : "Не удалось загрузить материалы встречи");
    } finally {
      setLoading(false);
    }
  }, [serverUrl, slug, token]);

  useEffect(() => {
    void loadArtifacts();
  }, [loadArtifacts]);

  const effectiveToken = data?.accessToken ?? token ?? "";

  const loadChat = useCallback(async () => {
    if (!data?.canAccessChat || !effectiveToken) return;
    setChatLoading(true);
    try {
      const res = await mobileApi.listMessages(
        serverUrl,
        effectiveToken,
        data.meeting.conversationId,
        {
          limit: 50,
        },
      );
      setMessages(res.messages);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить чат");
    } finally {
      setChatLoading(false);
    }
  }, [data?.canAccessChat, data?.meeting.conversationId, effectiveToken, serverUrl]);

  useEffect(() => {
    if (tab === "chat" && data?.canAccessChat) void loadChat();
  }, [tab, data?.canAccessChat, loadChat]);

  const handleSendChat = async () => {
    if (!data || data.isReadOnlyChat || !effectiveToken) return;
    const clean = chatInput.trim();
    if (!clean) return;
    setSendingMsg(true);
    try {
      await mobileApi.sendMessage(serverUrl, effectiveToken, data.meeting.conversationId, clean);
      setChatInput("");
      await loadChat();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить сообщение");
    } finally {
      setSendingMsg(false);
    }
  };

  const downloadAndShare = async (key: string, url: string, filename: string, errMsg: string) => {
    if (!effectiveToken) return;
    setDownloadKey(key);
    setError(null);
    try {
      const res = await saveRemoteFileToDevice(url, filename, {
        headers: { Authorization: `Bearer ${effectiveToken}` },
      });
      if (res.status === "saved") {
        Alert.alert("Файл сохранён", `${res.fileName} сохранён на устройство.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : errMsg);
    } finally {
      setDownloadKey(null);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={[s.root, s.center]} edges={["top", "bottom"]}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={s.mutedText}>Загрузка материалов встречи...</Text>
      </SafeAreaView>
    );
  }

  if (!data) {
    return (
      <SafeAreaView style={s.root} edges={["top", "bottom"]}>
        <EmptyState
          testID="meeting-link-artifacts-error"
          icon="lock-closed-outline"
          tone="amber"
          title="Материалы встречи недоступны"
          description={error ?? "Не удалось открыть материалы встречи"}
          primaryAction={
            !token && onLoginEmployee
              ? {
                  label: "Войти как сотрудник",
                  icon: "shield-checkmark-outline",
                  onPress: onLoginEmployee,
                }
              : {
                  label: "Повторить",
                  icon: "refresh-outline",
                  onPress: () => void loadArtifacts(),
                }
          }
          secondaryAction={{ label: "Закрыть", onPress: onBack }}
        />
      </SafeAreaView>
    );
  }

  const { meeting, recordings, transcripts, insights, talkTime, segments } = data;
  const hasInsights = Boolean(
    insights &&
      (insights.summary ||
        insights.decisions.length > 0 ||
        insights.actionItems.length > 0 ||
        insights.openQuestions.length > 0),
  );
  const transcriptCount =
    segments.length > 0 ? segments.length : hasInsights ? 1 : transcripts.length;

  return (
    <SafeAreaView style={s.root} edges={["top", "bottom"]} testID="meeting-link-artifacts-screen">
      <View style={s.header}>
        <Pressable onPress={onBack} style={s.iconBtn} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </Pressable>
        <View style={s.headerInfo}>
          <Text style={s.title} numberOfLines={2}>
            {meeting.title}
          </Text>
          <Text style={s.subtitle} numberOfLines={1}>
            {meeting.scheduledAt
              ? `${formatShortDateTime(meeting.scheduledAt)} · ${meeting.durationMinutes} мин`
              : "Завершённая встреча"}
          </Text>
        </View>
        {!token && onLoginEmployee ? (
          <Btn size="xs" variant="secondary" label="Войти" onPress={onLoginEmployee} />
        ) : null}
      </View>

      <ScrollView contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        <View style={s.badgesRow}>
          <Badge tone="neutral" label="Встреча завершена" />
          {data.isReadOnlyChat ? <Badge tone="accent" label="Только чтение" /> : null}
        </View>
        {meeting.description ? <Text style={s.description}>{meeting.description}</Text> : null}

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "chat", label: "Чат" },
            {
              id: "recordings",
              label: `Записи (${data.canAccessRecordings ? recordings.length : "—"})`,
            },
            {
              id: "transcript",
              label: `Итоги (${data.canAccessTranscript ? transcriptCount : "—"})`,
            },
            {
              id: "whiteboards",
              label: `Доски (${data.whiteboards?.length ?? 0})`,
            },
          ]}
        />

        {tab === "whiteboards" ? (
          (data.whiteboards?.length ?? 0) === 0 ? (
            <Text style={s.mutedText}>Во время встречи доски не создавались</Text>
          ) : (
            <View style={s.tabBody}>
              {(data.whiteboards ?? []).map((wb) => (
                <Pressable key={wb.id} onPress={() => setOpenBoard(wb)} style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.authorText}>{wb.title}</Text>
                    <Badge tone="neutral" label={`${wb.elementCount} эл.`} />
                  </View>
                  <Text style={s.mutedText}>Обновлена: {formatShortDateTime(wb.updatedAt)}</Text>
                </Pressable>
              ))}
            </View>
          )
        ) : tab === "chat" ? (
          !data.canAccessChat ? (
            <ErrorBanner
              tone="warn"
              message="История чата этой встречи доступна только её участникам."
            />
          ) : (
            <View style={s.tabBody}>
              {chatLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
              {messages.length === 0 && !chatLoading ? (
                <Text style={s.mutedText}>Сообщений в чате встречи нет</Text>
              ) : null}
              {messages.map((msg) => (
                <View key={msg.id} style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.authorText}>{msg.senderName}</Text>
                    <Text style={s.mutedText}>{formatShortDateTime(msg.createdAt)}</Text>
                  </View>
                  <Text style={s.bodyText}>{msg.content}</Text>
                </View>
              ))}
              {data.isReadOnlyChat ? (
                <Text style={s.readOnlyNote}>
                  Чат завершённой встречи доступен только для чтения
                </Text>
              ) : (
                <FormField
                  value={chatInput}
                  onChangeText={setChatInput}
                  placeholder="Написать в чат встречи..."
                  right={
                    <Btn
                      size="xs"
                      variant="primary"
                      icon="send"
                      label=""
                      loading={sendingMsg}
                      onPress={() => void handleSendChat()}
                    />
                  }
                />
              )}
            </View>
          )
        ) : tab === "recordings" ? (
          !data.canAccessRecordings ? (
            <ErrorBanner
              tone="warn"
              message={`Доступ к записям ограничен (${ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}).`}
            />
          ) : recordings.length === 0 ? (
            <Text style={s.mutedText}>Записей этой встречи нет</Text>
          ) : (
            <View style={s.tabBody}>
              {recordings.map((rec: RecordingDTO) => {
                const ext = rec.mode === "audio_only" ? "mp3" : "mp4";
                const url = buildAuthAssetUrl(serverUrl, rec.streamUrl, effectiveToken);
                const playing = activeRecId === rec.id;
                return (
                  <View key={rec.id} style={s.card}>
                    <View style={s.rowBetween}>
                      <Text style={s.authorText}>
                        {rec.mode === "audio_only" ? "Аудиозапись (MP3)" : "Видеозапись (MP4)"}
                      </Text>
                      <Badge
                        tone={rec.status === "completed" ? "success" : "warning"}
                        label={rec.status === "completed" ? "Готова" : rec.status}
                      />
                    </View>
                    <Text style={s.mutedText}>
                      {formatShortDateTime(rec.createdAt)} ·{" "}
                      {formatRecordingDuration(rec.durationSec)}
                    </Text>
                    {rec.status === "completed" ? (
                      <View style={s.actionsRow}>
                        <Btn
                          size="sm"
                          variant="secondary"
                          icon={playing ? "stop-outline" : "play-outline"}
                          label={playing ? "Скрыть" : "Воспроизвести"}
                          onPress={() => setActiveRecId(playing ? null : rec.id)}
                        />
                        <Btn
                          size="sm"
                          variant="ghost"
                          icon="download-outline"
                          label="Скачать"
                          loading={downloadKey === rec.id}
                          onPress={() =>
                            void downloadAndShare(
                              rec.id,
                              url,
                              `recording-${rec.id.slice(0, 8)}.${ext}`,
                              "Не удалось скачать запись",
                            )
                          }
                        />
                      </View>
                    ) : null}
                    {playing && url ? (
                      <LinkRecordingPlayer url={url} token={effectiveToken} />
                    ) : null}
                  </View>
                );
              })}
            </View>
          )
        ) : !data.canAccessTranscript ? (
          <ErrorBanner
            tone="warn"
            message={`Доступ к транскрибации ограничен (${ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}).`}
          />
        ) : !insights && transcripts.length === 0 && segments.length === 0 ? (
          <Text style={s.mutedText}>Транскрибаций и нейро-саммари пока нет</Text>
        ) : (
          <View style={s.tabBody}>
            {(segments.length > 0 || insights) && (
              <View style={s.actionsRow}>
                {(["md", "txt", "srt"] as TranscriptExportFormat[]).map((fmt) => (
                  <Btn
                    key={fmt}
                    size="xs"
                    variant="secondary"
                    icon="download-outline"
                    label={fmt.toUpperCase()}
                    loading={downloadKey === `export-${fmt}`}
                    onPress={() =>
                      void downloadAndShare(
                        `export-${fmt}`,
                        mobileApi.getMeetingTranscriptExportUrl(serverUrl, meeting.id, fmt),
                        `transcript-${meeting.id.slice(0, 8)}.${fmt}`,
                        "Не удалось экспортировать транскрипт",
                      )
                    }
                  />
                ))}
              </View>
            )}
            {insights ? (
              <View style={s.card}>
                <Text style={s.secTitle}>Итоги встречи (ИИ)</Text>
                {insights.summary ? <Text style={s.bodyText}>{insights.summary}</Text> : null}
                {insights.decisions.map((d) => (
                  <Text key={d} style={s.bodyText}>
                    • {d}
                  </Text>
                ))}
                {insights.actionItems.map((item) => (
                  <Text key={item.id} style={s.bodyText}>
                    ☐ {item.text}
                    {item.assigneeName ? ` (${item.assigneeName})` : ""}
                  </Text>
                ))}
              </View>
            ) : null}
            {talkTime.length > 0 ? (
              <View style={s.card}>
                <Text style={s.secTitle}>Время речи</Text>
                {talkTime.map((st) => (
                  <View key={st.speakerIdentity} style={s.rowBetween}>
                    <Text style={s.bodyText}>{st.speakerName}</Text>
                    <Text style={s.mutedText}>
                      {formatRecordingDuration(st.estimatedSeconds)} ({st.sharePct}%)
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            {!hasInsights
              ? transcripts.map((item) => (
                  <View key={item.id} style={s.card}>
                    <View style={s.rowBetween}>
                      <Text style={s.authorText}>{item.senderName}</Text>
                      <Text style={s.mutedText}>{formatShortDateTime(item.createdAt)}</Text>
                    </View>
                    <Text style={s.bodyText}>{item.content}</Text>
                  </View>
                ))
              : null}
            {segments.length > 0 ? (
              <View style={s.card}>
                <Text style={s.secTitle}>Стенограмма ({segments.length})</Text>
                {segments.map((seg) => (
                  <View key={seg.id} style={s.segRow}>
                    <Text style={s.authorText}>{seg.speakerName}</Text>
                    <Text style={s.bodyText}>{seg.text}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>
      <MobileWhiteboardModal
        embedded
        visible={Boolean(openBoard)}
        serverUrl={serverUrl}
        token={effectiveToken}
        board={openBoard}
        readonly={data.isReadOnlyChat}
        onClose={() => setOpenBoard(null)}
        onToast={setError}
      />
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: "center", justifyContent: "center", gap: 12 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  iconBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  headerInfo: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  subtitle: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  scrollContent: { padding: SPACING.md, gap: 12, paddingBottom: 36 },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  description: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  tabBody: { gap: 10 },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: RADII.lg,
    padding: 12,
    gap: 6,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  secTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  authorText: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  bodyText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  mutedText: { color: colors.textMuted, fontSize: 12 },
  readOnlyNote: { color: colors.textMuted, fontSize: 12, textAlign: "center", paddingVertical: 8 },
  segRow: { gap: 2, paddingTop: 4 },
  videoBox: { width: "100%", height: 220, borderRadius: RADII.md, backgroundColor: "#000" },
}));
