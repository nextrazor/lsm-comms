import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type CalendarEventDTO,
  type ChatMessageDTO,
  clampMeetingDuration,
  formatDurationRu,
  formatZonedDateStr,
  formatZonedHM,
  getZonedDayOffset,
  type MeetingInsightsResponseDTO,
  type MeetingSummary,
  type RecordingDTO,
  type TranscriptUtteranceDTO,
  type UserRole,
  type WhiteboardSummaryDTO,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileApi } from "../../api";
import { MobileWhiteboardModal } from "../../components/whiteboard/MobileWhiteboardModal";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { saveRemoteFileToDevice } from "../../lib/mobileFileShare";
import { SPACING, useAppTheme } from "../../theme";
import { createThemedStyles, ErrorBanner, SegmentedTabs } from "../../ui";
import { RescheduleMeetingModal } from "../calendar/RescheduleMeetingModal";
import { buildMeetingShareUrl, resolveMeetingCardSchedule } from "../meetingScheduleUi";
import { MeetingDetailsHeaderCard } from "./MeetingDetailsHeaderCard";
import {
  MeetingDetailsChatTab,
  MeetingDetailsRecordingsTab,
  MeetingDetailsTranscriptTab,
  MeetingDetailsWhiteboardsTab,
} from "./MeetingDetailsTabs";

interface MeetingDetailsScreenProps {
  serverUrl: string;
  token: string;
  meeting: MeetingSummary;
  currentUserRole?: UserRole;
  initialTab?: "chat" | "recordings" | "transcript" | "whiteboards";
  hideMeetingActions?: boolean;
  onBack: () => void;
  onOpenPreJoin: (meeting: MeetingSummary) => void;
  onOpenMeetingChat: (meeting: MeetingSummary) => void;
  onEditMeeting: (meeting: MeetingSummary) => void;
  onMeetingChanged: () => void;
}

export function MeetingDetailsScreen({
  serverUrl,
  token,
  meeting: initialMeeting,
  currentUserRole,
  initialTab,
  hideMeetingActions = false,
  onBack,
  onOpenPreJoin,
  onOpenMeetingChat,
  onEditMeeting,
  onMeetingChanged,
}: MeetingDetailsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [meeting, setMeeting] = useState<MeetingSummary>(initialMeeting);
  const [tab, setTab] = useState<"chat" | "recordings" | "transcript" | "whiteboards">(() => {
    if (initialTab) return initialTab;
    if (initialMeeting.callKind === "direct_call") {
      const art = initialMeeting.artifactSummary;
      if (art?.recordingCount) return "recordings";
      if (art?.hasTranscript) return "transcript";
      if (art?.whiteboardCount) return "whiteboards";
      return "recordings";
    }
    return "chat";
  });
  const [whiteboards, setWhiteboards] = useState<WhiteboardSummaryDTO[]>([]);
  const [wbLoading, setWbLoading] = useState(false);
  const [openBoard, setOpenBoard] = useState<WhiteboardSummaryDTO | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleSaving, setRescheduleSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [recordings, setRecordings] = useState<RecordingDTO[]>([]);
  const [recLoading, setRecLoading] = useState(false);
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [downloadKey, setDownloadKey] = useState<string | null>(null);
  const [transcribingRecId, setTranscribingRecId] = useState<string | null>(null);

  const handleTranscribeRecording = useCallback(
    async (recordingId: string) => {
      setTranscribingRecId(recordingId);
      try {
        await mobileApi.transcribeRecording(serverUrl, token, meeting.id, recordingId);
        Alert.alert(
          "Транскрибация запущена",
          "Плюшкин обрабатывает запись. Расшифровка и нейро-саммари появятся во вкладке «Транскрипт» и в чате встречи.",
        );
      } catch (err) {
        Alert.alert(
          "Ошибка",
          err instanceof Error ? err.message : "Не удалось запустить транскрибацию записи",
        );
      } finally {
        setTranscribingRecId(null);
      }
    },
    [meeting.id, serverUrl, token],
  );
  const [transcripts, setTranscripts] = useState<ChatMessageDTO[]>([]);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptUtteranceDTO[]>([]);
  const [insightsData, setInsightsData] = useState<MeetingInsightsResponseDTO | null>(null);
  const [trLoading, setTrLoading] = useState(false);

  const sched = resolveMeetingCardSchedule(meeting);
  const canManage = Boolean(
    meeting.isOrganizer || currentUserRole === "admin" || meeting.canModerate,
  );
  const canEdit = Boolean(meeting.isOrganizer || currentUserRole === "admin");
  const rescheduleEvent = useMemo<CalendarEventDTO | null>(() => {
    if (!meeting.scheduledAt) return null;
    const dur = clampMeetingDuration(meeting.durationMinutes || 60);
    return {
      occurrenceId: `${meeting.id}:0`,
      meetingId: meeting.id,
      originalStartAt: meeting.scheduledAt,
      startAt: meeting.scheduledAt,
      endAt: new Date(Date.parse(meeting.scheduledAt) + dur * 60_000).toISOString(),
      occurrenceIndex: 0,
      isRecurring: Boolean(meeting.recurrence && meeting.recurrence.frequency !== "none"),
      isScheduled: true,
      isModifiedOccurrence: false,
      effectiveTitle: meeting.title,
      effectiveDescription: meeting.description ?? null,
      effectiveDurationMinutes: dur,
      meeting,
    };
  }, [meeting]);
  const shareUrl = buildMeetingShareUrl(serverUrl, meeting.inviteSlug);
  const meetingLifecycleKey = `${meeting.id}:${meeting.status}:${meeting.activeRecordingId ?? ""}`;
  const prevMeetingLifecycleKeyRef = useRef(meetingLifecycleKey);

  useBackHandler(
    () => {
      onBack();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );

  useEffect(() => {
    setMeeting(initialMeeting);
  }, [initialMeeting]);

  const refreshDetails = useCallback(async () => {
    try {
      const res = await mobileApi.getMeeting(serverUrl, token, meeting.id);
      setMeeting(res.meeting);
    } catch {
      // Keep cached summary when offline
    }
  }, [meeting.id, serverUrl, token]);

  useEffect(() => {
    void refreshDetails();
  }, [refreshDetails]);

  const loadChat = useCallback(async () => {
    setChatLoading(true);
    try {
      const res = await mobileApi.listMessages(serverUrl, token, meeting.conversationId, {
        limit: 40,
      });
      setMessages(res.messages);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить чат");
    } finally {
      setChatLoading(false);
    }
  }, [meeting.conversationId, serverUrl, token]);

  const loadTabData = useCallback(async () => {
    setError(null);
    if (tab === "chat") return loadChat();
    if (tab === "whiteboards") {
      setWbLoading(true);
      try {
        const res = await mobileApi.listMeetingWhiteboards(serverUrl, token, meeting.id);
        setWhiteboards(res.whiteboards);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось загрузить доски");
      } finally {
        setWbLoading(false);
      }
      return;
    }
    if (tab === "recordings" && meeting.canAccessRecordings) {
      setRecLoading(true);
      try {
        const res = await mobileApi.listRecordings(serverUrl, token, meeting.id);
        setRecordings(res.recordings);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось загрузить записи");
      } finally {
        setRecLoading(false);
      }
      return;
    }
    if (tab === "transcript" && meeting.canAccessTranscript) {
      setTrLoading(true);
      try {
        const trRes = await mobileApi.listTranscripts(serverUrl, token, meeting.id);
        setTranscripts(trRes.transcripts ?? []);
        setTranscriptSegments(trRes.segments ?? []);
        if (trRes.insights !== undefined) {
          setInsightsData({ insights: trRes.insights, talkTime: trRes.talkTime ?? [] });
        } else {
          const insRes = await mobileApi
            .getMeetingInsights(serverUrl, token, meeting.id)
            .catch(() => null);
          setInsightsData(insRes);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось загрузить транскрибацию");
      } finally {
        setTrLoading(false);
      }
    }
  }, [
    loadChat,
    meeting.canAccessRecordings,
    meeting.canAccessTranscript,
    meeting.id,
    serverUrl,
    tab,
    token,
  ]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  useEffect(() => {
    if (prevMeetingLifecycleKeyRef.current === meetingLifecycleKey) return;
    prevMeetingLifecycleKeyRef.current = meetingLifecycleKey;
    if (tab !== "chat") void loadTabData();
  }, [loadTabData, meetingLifecycleKey, tab]);

  const downloadAndShare = async (key: string, url: string, filename: string, errMsg: string) => {
    setDownloadKey(key);
    setError(null);
    try {
      const res = await saveRemoteFileToDevice(url, filename, {
        headers: { Authorization: `Bearer ${token}` },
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

  const confirmAndRun = (title: string, msg: string, okText: string, fn: () => Promise<void>) => {
    Alert.alert(title, msg, [
      { text: "Отмена", style: "cancel" },
      {
        text: okText,
        style: "destructive",
        onPress: () => {
          setBusyAction(true);
          void fn()
            .catch((e) => setError(e instanceof Error ? e.message : "Ошибка выполнения"))
            .finally(() => setBusyAction(false));
        },
      },
    ]);
  };

  const handleSendChat = async () => {
    const clean = chatInput.trim();
    if (!clean) return;
    setSendingMsg(true);
    try {
      await mobileApi.sendMessage(serverUrl, token, meeting.conversationId, clean);
      setChatInput("");
      await loadChat();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить сообщение");
    } finally {
      setSendingMsg(false);
    }
  };

  return (
    <SafeAreaView style={s.root} edges={["top"]}>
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
              ? (() => {
                  const tz = meeting.timezone || "Europe/Moscow";
                  const endIso = new Date(
                    Date.parse(meeting.scheduledAt) + Math.max(5, meeting.durationMinutes) * 60_000,
                  ).toISOString();
                  const dayOff = getZonedDayOffset(meeting.scheduledAt, endIso, tz);
                  return `${formatZonedDateStr(new Date(meeting.scheduledAt), tz)} ${formatZonedHM(meeting.scheduledAt, tz)}–${formatZonedHM(endIso, tz)}${dayOff > 0 ? ` (+${dayOff} д.)` : ""} · ${formatDurationRu(meeting.durationMinutes)} · ${tz}`;
                })()
              : meeting.callKind === "direct_call"
                ? `Звонок 1-на-1 · ${new Date(meeting.createdAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`
                : `Мгновенная встреча · ${meeting.timezone}`}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        <MeetingDetailsHeaderCard
          meeting={meeting}
          shareUrl={shareUrl}
          copied={copied}
          onCopied={() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          isEnded={sched.isEnded}
          isTooEarly={sched.isTooEarly}
          statusText={sched.statusText}
          canManage={canManage}
          canEdit={canEdit}
          busyAction={busyAction}
          hideMeetingActions={hideMeetingActions}
          onOpenPreJoin={onOpenPreJoin}
          onOpenMeetingChat={onOpenMeetingChat}
          onEditMeeting={onEditMeeting}
          onOpenReschedule={() => setRescheduleOpen(true)}
          onEndMeeting={() =>
            confirmAndRun(
              "Завершить встречу?",
              "Сессия звонка будет закрыта.",
              "Завершить",
              async () => {
                await mobileApi.endMeeting(serverUrl, token, meeting.id);
                onMeetingChanged();
                await refreshDetails();
              },
            )
          }
          onDeleteMeeting={() =>
            confirmAndRun(
              "Удалить встречу?",
              "Встреча и расписание будут удалены.",
              "Удалить",
              async () => {
                await mobileApi.deleteMeeting(
                  serverUrl,
                  token,
                  meeting.id,
                  meeting.exchangeSynced ? "all" : undefined,
                );
                onMeetingChanged();
                onBack();
              },
            )
          }
        />

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "chat", label: "Чат", icon: "chatbubble-outline" },
            { id: "recordings", label: "Записи", icon: "recording-outline" },
            { id: "transcript", label: "Транскрипт", icon: "document-text-outline" },
            { id: "whiteboards", label: "Доски", icon: "easel-outline" },
          ]}
        />

        {tab === "whiteboards" ? (
          <MeetingDetailsWhiteboardsTab
            whiteboards={whiteboards}
            loading={wbLoading}
            onSelectBoard={setOpenBoard}
          />
        ) : tab === "chat" ? (
          <MeetingDetailsChatTab
            messages={messages}
            loading={chatLoading}
            sending={sendingMsg}
            input={chatInput}
            onChangeInput={setChatInput}
            onSend={() => void handleSendChat()}
            onOpenFullChat={() => onOpenMeetingChat(meeting)}
          />
        ) : tab === "recordings" ? (
          <MeetingDetailsRecordingsTab
            serverUrl={serverUrl}
            token={token}
            meeting={meeting}
            recordings={recordings}
            loading={recLoading}
            activeRecId={activeRecId}
            downloadKey={downloadKey}
            transcribingRecId={transcribingRecId}
            onTogglePlay={(id) => setActiveRecId((cur) => (cur === id ? null : id))}
            onDownload={(rec, url, ext) =>
              void downloadAndShare(
                rec.id,
                url,
                `recording-${rec.id.slice(0, 8)}.${ext}`,
                "Не удалось скачать запись",
              )
            }
            onTranscribe={(recId) => void handleTranscribeRecording(recId)}
          />
        ) : (
          <MeetingDetailsTranscriptTab
            serverUrl={serverUrl}
            meeting={meeting}
            transcripts={transcripts}
            segments={transcriptSegments}
            insightsData={insightsData}
            loading={trLoading}
            downloadKey={downloadKey}
            onExport={(fmt, url) =>
              void downloadAndShare(
                fmt,
                url,
                `transcript-${meeting.id.slice(0, 8)}.${fmt}`,
                "Не удалось экспортировать транскрипт",
              )
            }
          />
        )}
      </ScrollView>
      <MobileWhiteboardModal
        embedded
        visible={Boolean(openBoard)}
        serverUrl={serverUrl}
        token={token}
        board={openBoard}
        readonly={meeting.status === "ended"}
        onClose={() => setOpenBoard(null)}
        onToast={setError}
      />
      <RescheduleMeetingModal
        visible={rescheduleOpen && Boolean(rescheduleEvent)}
        event={rescheduleEvent}
        serverUrl={serverUrl}
        token={token}
        exchangeConnected={Boolean(meeting.exchangeSynced)}
        submitting={rescheduleSaving}
        onClose={() => setRescheduleOpen(false)}
        onRescheduleOccurrence={async (meetingId, body) => {
          setRescheduleSaving(true);
          try {
            await mobileApi.updateMeetingOccurrence(serverUrl, token, meetingId, body);
            onMeetingChanged();
            await refreshDetails();
          } finally {
            setRescheduleSaving(false);
          }
        }}
        onRescheduleSeries={async (meetingId, body) => {
          setRescheduleSaving(true);
          try {
            await mobileApi.updateMeeting(serverUrl, token, meetingId, body);
            onMeetingChanged();
            await refreshDetails();
          } finally {
            setRescheduleSaving(false);
          }
        }}
      />
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceHover,
  },
  headerInfo: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  subtitle: { color: colors.textSecondary, fontSize: 12 },
  scrollContent: { padding: SPACING.md, gap: SPACING.md, paddingBottom: 32 },
}));
