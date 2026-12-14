import type {
  AiMessageFeedback,
  ChatMessageDTO,
  ConversationAiProgressEventDTO,
  PlushkinRefinementKind,
  PlushkinResponseMode,
} from "@lsm/shared/client";
import { RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder } from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { mobileApi } from "../api";
import {
  bindMobileSocketEvents,
  connectMobileSocket,
  joinMobileConversationRoom,
  type MobileSocket,
} from "../socket";
import type { AiMessageMetaDTO, TranscriptUtteranceDTO } from "../types";
import { createThemedStyles } from "../ui";

export { exportTranscriptSegments, fmtDur, fmtTime, shareThreadAsMarkdown } from "./plushkinExport";

const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;
const isPlushkinMeetingMsg = (m: ChatMessageDTO) =>
  !m.deletedAt &&
  (m.senderRole === "ai_agent" || m.type === "ai_summary" || PLUSHKIN_MENTION_RE.test(m.content));
export const stripPlushkinMention = (content: string) =>
  content.replace(PLUSHKIN_MENTION_RE, "$1").trim() || content;
export const hasPlushkinMention = (content: string) => PLUSHKIN_MENTION_RE.test(content);

export function usePlushkinVoiceCapture({
  visible,
  serverSttAvailable,
  onSendAudioChunk,
  onError,
}: {
  visible: boolean;
  serverSttAvailable: boolean;
  onSendAudioChunk?: (chunk: {
    audioBase64: string;
    mimeType: string;
    startedAt: string;
    endedAt: string;
  }) => Promise<{
    utterance: TranscriptUtteranceDTO | null;
    ignored?: boolean;
    engine?: string;
    latencyMs?: number;
  }>;
  onError?: (msg: string) => void;
}) {
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [sttStatusText, setSttStatusText] = useState(() =>
    serverSttAvailable
      ? "Серверный STT готов — нажмите микрофон для голосовой реплики"
      : "Серверный STT отключён администратором",
  );
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const startedAtRef = useRef<string | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!recordingVoice && !transcribingVoice) {
      setSttStatusText(
        serverSttAvailable
          ? "Серверный STT готов — нажмите микрофон для голосовой реплики"
          : "Серверный STT отключён администратором",
      );
    }
  }, [recordingVoice, serverSttAvailable, transcribingVoice]);

  const stopAndTranscribe = useCallback(async () => {
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    setRecordingVoice(false);
    if (!onSendAudioChunk) return;
    const startedAt = startedAtRef.current ?? new Date().toISOString();
    startedAtRef.current = null;
    const endedAt = new Date().toISOString();
    setTranscribingVoice(true);
    setSttStatusText("Распознавание речи на сервере...");
    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri ?? null;
      if (!uri) return setSttStatusText("Не удалось получить аудиофайл записи");
      const file = new File(uri);
      const audioBase64 = await file.base64();
      try {
        if (file.exists) file.delete();
      } catch {
        /* ignore */
      }
      if (!audioBase64 || audioBase64.length < 100)
        return setSttStatusText("Фраза слишком короткая — попробуйте ещё раз");
      const res = await onSendAudioChunk({
        audioBase64,
        mimeType: "audio/m4a",
        startedAt,
        endedAt,
      });
      setSttStatusText(
        res.ignored || !res.utterance
          ? "Речь не обнаружена (тишина или шум)"
          : `Распознано (${res.engine || "server_stt"}${typeof res.latencyMs === "number" ? ` · ${res.latencyMs} мс` : ""})`,
      );
    } catch (e) {
      if (uri) {
        try {
          const f = new File(uri);
          if (f.exists) f.delete();
        } catch {
          /* ignore */
        }
      }
      const errMsg =
        e instanceof Error ? `Ошибка STT: ${e.message}` : "Ошибка распознавания на сервере";
      setSttStatusText(errMsg);
      onError?.(errMsg);
    } finally {
      setTranscribingVoice(false);
    }
  }, [onError, onSendAudioChunk, recorder]);

  const toggleVoiceCapture = useCallback(async () => {
    if (transcribingVoice || !onSendAudioChunk || !serverSttAvailable) return;
    if (recordingVoice) return void stopAndTranscribe();
    try {
      if (!(await requestRecordingPermissionsAsync()).granted) {
        setSttStatusText("Нет доступа к микрофону для записи реплики");
        return;
      }
      await recorder.prepareToRecordAsync();
      startedAtRef.current = new Date().toISOString();
      recorder.record();
      setRecordingVoice(true);
      setSttStatusText("Запись фразы (нажмите стоп, автостоп 10 с)...");
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      autoStopRef.current = setTimeout(() => {
        autoStopRef.current = null;
        void stopAndTranscribe();
      }, 10_000);
    } catch (e) {
      setRecordingVoice(false);
      setSttStatusText(
        e instanceof Error
          ? `Не удалось начать запись: ${e.message}`
          : "Не удалось захватить микрофон",
      );
    }
  }, [
    onSendAudioChunk,
    recorder,
    recordingVoice,
    serverSttAvailable,
    stopAndTranscribe,
    transcribingVoice,
  ]);

  useEffect(() => {
    if (!visible && recordingVoice) void stopAndTranscribe();
  }, [recordingVoice, stopAndTranscribe, visible]);
  useEffect(
    () => () => {
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      try {
        if (recorder.isRecording) void recorder.stop();
      } catch {
        /* ignore */
      }
    },
    [recorder],
  );

  return { recordingVoice, transcribingVoice, sttStatusText, toggleVoiceCapture };
}

export function useMeetingPublicDialogue({
  serverUrl,
  token,
  conversationId,
  existingSocket,
  mode,
  onError,
}: {
  serverUrl?: string;
  token?: string | null;
  conversationId?: string | null;
  existingSocket?: MobileSocket | null;
  mode: PlushkinResponseMode;
  onError?: (msg: string) => void;
}) {
  const [publicMsgs, setPublicMsgs] = useState<ChatMessageDTO[]>([]);
  const [aiProgress, setAiProgress] = useState<ConversationAiProgressEventDTO | null>(null);

  useEffect(() => {
    if (!serverUrl || !token || !conversationId) return;
    void mobileApi
      .listMessages(serverUrl, token, conversationId, { limit: 40 })
      .then((res) => setPublicMsgs(res.messages.filter(isPlushkinMeetingMsg)))
      .catch(() => {});
  }, [serverUrl, token, conversationId]);

  useEffect(() => {
    if (!serverUrl || !token || !conversationId) return;
    const ownedSocket = existingSocket ? null : connectMobileSocket(serverUrl, token);
    const activeSocket = existingSocket ?? ownedSocket;
    if (!activeSocket) return;
    const leave = joinMobileConversationRoom(activeSocket, conversationId);
    const unbind = bindMobileSocketEvents(activeSocket, {
      "message:new": (msg) => {
        if (msg.conversationId !== conversationId || !isPlushkinMeetingMsg(msg)) return;
        setPublicMsgs((prev) => (prev.some((x) => x.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderRole === "ai_agent") setAiProgress(null);
      },
      "message:updated": (msg) => {
        if (msg.conversationId !== conversationId) return;
        setPublicMsgs((prev) => prev.map((x) => (x.id === msg.id ? msg : x)));
      },
      "conversation:ai_progress": (ev) => {
        if (ev.conversationId !== conversationId) return;
        if (ev.stage === "done" || ev.stage === "error") setAiProgress(null);
        else
          setAiProgress((prev) =>
            prev &&
            prev.requestId === ev.requestId &&
            typeof prev.seq === "number" &&
            typeof ev.seq === "number" &&
            ev.seq < prev.seq
              ? prev
              : ev,
          );
      },
    });
    return () => {
      unbind();
      leave();
      ownedSocket?.disconnect();
    };
  }, [serverUrl, token, conversationId, existingSocket]);

  const handleFeedback = async (msg: ChatMessageDTO, fb: AiMessageFeedback | null) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      const res = await mobileApi.sendPlushkinFeedback(
        serverUrl,
        token,
        conversationId,
        msg.id,
        fb,
      );
      setPublicMsgs((prev) => prev.map((x) => (x.id === res.message.id ? res.message : x)));
    } catch {
      /* ignore */
    }
  };
  const handleRegenerate = async (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      await mobileApi.regeneratePlushkinMessage(serverUrl, token, conversationId, msg.id, {
        mode: opts?.mode ?? mode,
        refinement: opts?.refinement,
      });
    } catch (err) {
      const m = err instanceof Error ? err.message : "Не удалось повторить ответ";
      if (onError) onError(m);
      else Alert.alert("Ошибка", m);
    }
  };
  const handleSwitchVersion = async (msg: ChatMessageDTO, versionIndex: number) => {
    if (!serverUrl || !token || !conversationId) return;
    try {
      const res = await mobileApi.switchPlushkinVersion(
        serverUrl,
        token,
        conversationId,
        msg.id,
        versionIndex,
      );
      setPublicMsgs((prev) => prev.map((x) => (x.id === res.message.id ? res.message : x)));
    } catch {
      /* ignore */
    }
  };
  const handleStopPublic = () => {
    if (!serverUrl || !token || !conversationId) return;
    void mobileApi
      .stopPlushkinGeneration(serverUrl, token, conversationId, aiProgress?.requestId)
      .catch(() => {});
    setAiProgress(null);
  };

  return {
    publicMsgs,
    aiProgress,
    handleFeedback,
    handleRegenerate,
    handleSwitchVersion,
    handleStopPublic,
  };
}

export interface PrivateDialogueEntry {
  id: string;
  prompt: string;
  answer: string;
  aiMeta?: AiMessageMetaDTO;
  createdAt: string;
}

const MAX_PRIVATE_PER_MEETING = 20;
const privateDialogueCache = new Map<string, PrivateDialogueEntry[]>();
const pendingPrivateCache = new Map<string, { prompt: string; seq: number } | null>();
const privateListeners = new Map<string, Set<() => void>>();

function notifyPrivate(meetingId: string): void {
  privateListeners.get(meetingId)?.forEach((cb) => {
    try {
      cb();
    } catch {
      /* ignore */
    }
  });
}
export function subscribePrivateDialogue(meetingId: string, cb: () => void): () => void {
  let set = privateListeners.get(meetingId);
  if (!set) {
    set = new Set();
    privateListeners.set(meetingId, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set?.size === 0) privateListeners.delete(meetingId);
  };
}
export const getCachedPrivateEntries = (meetingId?: string | null): PrivateDialogueEntry[] =>
  meetingId ? (privateDialogueCache.get(meetingId) ?? []) : [];
export const getPendingPrivatePrompt = (
  meetingId?: string | null,
): { prompt: string; seq: number } | null =>
  meetingId ? (pendingPrivateCache.get(meetingId) ?? null) : null;

export async function submitPrivateMeetingQuestion({
  serverUrl,
  token,
  meetingId,
  prompt,
  mode,
}: {
  serverUrl: string;
  token: string;
  meetingId: string;
  prompt: string;
  mode: PlushkinResponseMode;
}): Promise<void> {
  const prevEntries = privateDialogueCache.get(meetingId) ?? [];
  const nextSeq = (pendingPrivateCache.get(meetingId)?.seq ?? 0) + 1;
  pendingPrivateCache.set(meetingId, { prompt, seq: nextSeq });
  notifyPrivate(meetingId);
  try {
    const history = prevEntries.slice(-6).flatMap((e) => [
      { role: "user" as const, content: e.prompt },
      { role: "assistant" as const, content: e.answer },
    ]);
    const res = await mobileApi.askPlushkinPrivateInMeeting(
      serverUrl,
      token,
      meetingId,
      prompt,
      mode,
      history,
    );
    const active = pendingPrivateCache.get(meetingId);
    if (active && active.seq !== nextSeq) return;
    const latest = privateDialogueCache.get(meetingId) ?? [];
    privateDialogueCache.set(
      meetingId,
      [
        ...latest,
        {
          id: `p-${Date.now()}-${nextSeq}`,
          prompt,
          answer: res.answer,
          aiMeta: res.aiMeta,
          createdAt: res.createdAt,
        },
      ].slice(-MAX_PRIVATE_PER_MEETING),
    );
  } finally {
    const active = pendingPrivateCache.get(meetingId);
    if (!active || active.seq === nextSeq) pendingPrivateCache.set(meetingId, null);
    notifyPrivate(meetingId);
  }
}

export function cancelPendingPrivateQuestion(meetingId: string): void {
  pendingPrivateCache.set(meetingId, null);
  notifyPrivate(meetingId);
}

export const usePlushkinTabStyles = createThemedStyles((colors) => ({
  body: { padding: 14, gap: 12, paddingBottom: 20 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surface,
    padding: 12,
    gap: 8,
  },
  secTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  cardText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  linkText: { color: colors.primary, fontSize: 12, fontWeight: "600" },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipActive: { borderColor: colors.violetBorder, backgroundColor: colors.violetSurface },
  warnChip: {
    borderRadius: 999,
    backgroundColor: colors.warningSurface,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  dangerChip: {
    borderRadius: 999,
    backgroundColor: colors.dangerSurface,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: colors.text, fontSize: 12, fontWeight: "700" },
  modeBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
    padding: 10,
    gap: 2,
  },
  modeBtnPrimary: { borderColor: colors.violetBorder, backgroundColor: colors.violetSurface },
  modeTitle: { color: colors.text, fontSize: 12.5, fontWeight: "700" },
  modeDesc: { color: colors.textMuted, fontSize: 11 },
  sttBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  sttText: { flex: 1, color: colors.textMuted, fontSize: 12 },
  voiceBox: { borderRadius: 10, backgroundColor: colors.surfaceAlt, padding: 9, gap: 6 },
  toolProv: { color: colors.primary, fontSize: 11, fontWeight: "700" },
  toolItem: { borderTopWidth: 1, borderTopColor: colors.surfaceBorder, paddingTop: 8, gap: 3 },
  catchUpCard: {
    borderRadius: 10,
    backgroundColor: colors.infoSurface,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    padding: 10,
    gap: 6,
  },
  catchUpTitle: { color: colors.infoText, fontSize: 12, fontWeight: "700" },
  miniSeg: { color: colors.text, fontSize: 12, lineHeight: 17 },
  actionItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  checkBtn: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.surfaceBorderStrong,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  metaText: { color: colors.textMuted, fontSize: 11 },
  jiraBadge: {
    backgroundColor: colors.infoSurface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  jiraText: { color: colors.infoText, fontSize: 11, fontWeight: "700" },
  searchWrap: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  exportRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  exportBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primarySurface,
  },
  exportTxt: { color: colors.primary, fontSize: 11.5, fontWeight: "700" },
  talkName: { color: colors.text, fontSize: 12.5, fontWeight: "600", flex: 1 },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.surfaceAlt, overflow: "hidden" },
  fill: { height: 7, borderRadius: 4 },
  segItem: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
    padding: 9,
    gap: 3,
  },
  segSpeaker: { color: colors.primary, fontSize: 12, fontWeight: "700", flex: 1 },
  segMeta: { color: colors.textDim, fontSize: 10.5 },
}));
