import {
  type ChatMessageDTO,
  type CleanMessagesInput,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  type MessageFormatDTO,
  messageBelongsToTopic,
  type PinScope,
  type UserRole,
} from "@lsm/shared/client";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { mobileApi } from "../../api";
import { isMobileCallAudioActive } from "../../callAudioState";
import { type MobileQueuedUploadMessage, mobileChatUploadQueue } from "../../chatUploadQueue";
import { downsampleWaveform } from "../../chatUtils";
import type { BulkDeleteMode } from "../../lib/mobileChatTelegramHelpers";
import {
  captureCameraMedia,
  pickDocumentFiles,
  pickGalleryMedia,
  type StagedMediaFile,
} from "../../screens/chatDetailHelpers";
import { pauseActiveMobileVoicePlayer } from "../MobileVoicePlayer";

const VOICE_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
};

export function useChatMediaAndActions({
  serverUrl,
  token,
  conversation,
  currentUserId,
  currentUserRole,
  threadRootPost,
  activeTopic = null,
  messages,
  setMessages,
  replyRef,
  replyQuoteRef,
  setSending,
  handleSetReplyTo,
  refreshPinned,
  scheduleScrollEnd,
  onError,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  currentUserId: string;
  currentUserRole?: UserRole;
  threadRootPost?: ChatMessageDTO;
  activeTopic?: Pick<ConversationTopicDTO, "id" | "isGeneral"> | null;
  messages: ChatMessageDTO[];
  setMessages: Dispatch<SetStateAction<ChatMessageDTO[]>>;
  replyRef: { current: ChatMessageDTO | null };
  replyQuoteRef?: { current: string | null };
  setSending: Dispatch<SetStateAction<boolean>>;
  handleSetReplyTo: (msg: ChatMessageDTO | null) => void;
  refreshPinned: (convId?: string) => Promise<void>;
  scheduleScrollEnd: (ms?: number, animated?: boolean) => void;
  onError: (msg: string) => void;
}) {
  const [uploadJobs, setUploadJobs] = useState<MobileQueuedUploadMessage[]>(() =>
    mobileChatUploadQueue.getSnapshot(),
  );
  const [compressImages, setCompressImages] = useState(true);
  const [stagedFiles, setStagedFiles] = useState<StagedMediaFile[]>([]);
  const stagedFilesRef = useRef<StagedMediaFile[]>(stagedFiles);
  stagedFilesRef.current = stagedFiles;
  const [attachmentComposerOpen, setAttachmentComposerOpen] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [votingPollId, setVotingPollId] = useState<string | null>(null);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const recorder = useAudioRecorder(VOICE_OPTIONS);
  const voiceSamplesRef = useRef<number[]>([]);
  const voiceStartMsRef = useRef(0);

  const resetScopeKey = `${conversation.id}:${threadRootPost?.id ?? ""}`;
  useEffect(() => {
    if (!resetScopeKey) return;
    setSelectedIds([]);
    setMultiSelectMode(false);
  }, [resetScopeKey]);

  useEffect(() => {
    setUploadJobs(mobileChatUploadQueue.getSnapshot());
    const unsubSnap = mobileChatUploadQueue.subscribe(() => {
      setUploadJobs(mobileChatUploadQueue.getSnapshot());
    });
    const unsubCommit = mobileChatUploadQueue.subscribeCommitted((convId, msg) => {
      if (
        convId === conversation.id &&
        (threadRootPost ? msg.threadRootId === threadRootPost.id : !msg.threadRootId) &&
        messageBelongsToTopic(msg, activeTopic)
      ) {
        setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg]));
        scheduleScrollEnd(60);
      }
    });
    return () => {
      unsubSnap();
      unsubCommit();
    };
  }, [activeTopic, conversation.id, scheduleScrollEnd, setMessages, threadRootPost]);

  const pickFilesOnly = useCallback(
    async (source: "gallery" | "camera" | "files"): Promise<StagedMediaFile[]> => {
      try {
        return source === "gallery"
          ? await pickGalleryMedia(compressImages)
          : source === "camera"
            ? await captureCameraMedia(compressImages)
            : await pickDocumentFiles();
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось выбрать вложение");
        return [];
      }
    },
    [compressImages, onError],
  );

  const stagePickedFiles = useCallback(
    async (source: "gallery" | "camera" | "files") => {
      const picked = await pickFilesOnly(source);
      if (picked.length === 0) return;
      setStagedFiles((prev) => [...prev, ...picked].slice(0, 10));
      setAttachmentComposerOpen(true);
    },
    [pickFilesOnly],
  );

  const sendStagedFiles = useCallback(
    (caption: string, formatting?: MessageFormatDTO | null, filesOverride?: StagedMediaFile[]) => {
      const filesToSend = filesOverride ?? stagedFilesRef.current;
      if (filesToSend.length === 0) return;
      stagedFilesRef.current = [];
      const activeQuote = replyQuoteRef?.current ?? null;
      mobileChatUploadQueue.enqueue({
        serverUrl,
        token,
        conversationId: conversation.id,
        files: filesToSend.map((f) => ({
          uri: f.uri,
          name: f.name,
          size: f.sizeBytes ?? null,
          mimeType: f.mimeType,
        })),
        caption: caption || undefined,
        formatting: formatting ?? undefined,
        replyTo: replyRef.current
          ? {
              id: replyRef.current.id,
              senderName: replyRef.current.senderName,
              content: replyRef.current.content,
              type: replyRef.current.type,
              ...(activeQuote ? { quoteText: activeQuote } : {}),
            }
          : undefined,
        threadRootId: threadRootPost?.id,
        topicId: activeTopic?.id,
      });
      setStagedFiles([]);
      setAttachmentComposerOpen(false);
      handleSetReplyTo(null);
      scheduleScrollEnd(80);
    },
    [
      activeTopic?.id,
      conversation.id,
      handleSetReplyTo,
      replyQuoteRef,
      replyRef,
      scheduleScrollEnd,
      serverUrl,
      threadRootPost?.id,
      token,
    ],
  );

  const startVoiceRecording = useCallback(async () => {
    pauseActiveMobileVoicePlayer();
    try {
      if (!(await requestRecordingPermissionsAsync()).granted) {
        onError("Нет доступа к микрофону для записи голосового сообщения");
        return;
      }
      if (!isMobileCallAudioActive()) {
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
          shouldRouteThroughEarpiece: false,
        });
      }
      await recorder.prepareToRecordAsync();
      voiceSamplesRef.current = [];
      voiceStartMsRef.current = Date.now();
      recorder.record();
      setRecordingVoice(true);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось начать запись");
      setRecordingVoice(false);
    }
  }, [onError, recorder]);

  const cancelVoiceRecording = useCallback(async () => {
    setRecordingVoice(false);
    try {
      await recorder.stop();
      if (!isMobileCallAudioActive()) {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
          () => {},
        );
      }
    } catch {
      // Ignore cleanup errors
    }
  }, [recorder]);

  const sendVoiceRecording = useCallback(async () => {
    setRecordingVoice(false);
    setSending(true);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!isMobileCallAudioActive()) {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
          () => {},
        );
      }
      if (!uri) throw new Error("Не удалось сохранить запись");
      const durationSec = Math.max(1, Math.round((Date.now() - voiceStartMsRef.current) / 1000));
      const res = await mobileApi.uploadVoiceAttachment(
        serverUrl,
        token,
        conversation.id,
        { uri, name: `voice-${Date.now()}.m4a`, type: "audio/mp4" },
        {
          durationSec,
          waveform: downsampleWaveform(voiceSamplesRef.current, 28),
          replyToId: replyRef.current?.id,
          threadRootId: threadRootPost?.id,
          ...(threadRootPost?.id ? {} : activeTopic?.id ? { topicId: activeTopic.id } : {}),
        },
      );
      setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
      handleSetReplyTo(null);
      scheduleScrollEnd(60);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось отправить голосовое сообщение");
    } finally {
      setSending(false);
    }
  }, [
    activeTopic?.id,
    conversation.id,
    handleSetReplyTo,
    onError,
    recorder,
    replyRef,
    scheduleScrollEnd,
    serverUrl,
    setMessages,
    setSending,
    threadRootPost?.id,
    token,
  ]);

  const handleToggleReaction = useCallback(
    async (msgId: string, emoji: string) => {
      if (currentUserRole === "guest") return;
      try {
        const res = await mobileApi.toggleReaction(serverUrl, token, conversation.id, msgId, emoji);
        const norm = res.reactions.map((r) => ({
          ...r,
          reactedByMe: Array.isArray(r.userIds) ? r.userIds.includes(currentUserId) : r.reactedByMe,
        }));
        setMessages((p) => p.map((m) => (m.id === msgId ? { ...m, reactions: norm } : m)));
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось поставить реакцию");
      }
    },
    [conversation.id, currentUserId, currentUserRole, onError, serverUrl, setMessages, token],
  );

  const handleVotePoll = useCallback(
    async (pollId: string, optionId: string, currentlyVoted: boolean, allowMulti: boolean) => {
      if (votingPollId || currentUserRole === "guest") return;
      setVotingPollId(pollId);
      try {
        const msg = messages.find((m) => m.poll?.id === pollId);
        const curIds = msg?.poll?.options.filter((o) => o.votedByMe).map((o) => o.id) ?? [];
        const nextIds = allowMulti
          ? currentlyVoted
            ? curIds.filter((id) => id !== optionId)
            : [...curIds, optionId]
          : currentlyVoted
            ? []
            : [optionId];
        const res = await mobileApi.votePoll(serverUrl, token, pollId, nextIds, "replace");
        if (res.poll) {
          const updatedPoll = res.poll;
          setMessages((p) =>
            p.map((m) => (m.poll?.id === pollId ? { ...m, poll: updatedPoll } : m)),
          );
        }
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось проголосовать");
      } finally {
        setVotingPollId(null);
      }
    },
    [currentUserRole, messages, onError, serverUrl, setMessages, token, votingPollId],
  );

  const handlePinMessage = useCallback(
    async (msgId: string, scope: PinScope, unpin: boolean) => {
      try {
        await mobileApi.pinMessage(serverUrl, token, conversation.id, msgId, !unpin, scope);
        await refreshPinned(conversation.id);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось изменить закрепление");
      }
    },
    [conversation.id, onError, refreshPinned, serverUrl, token],
  );

  const handleDeleteMessage = useCallback(
    async (msgId: string) => {
      try {
        const res = await mobileApi.deleteMessage(serverUrl, token, conversation.id, msgId);
        setMessages((p) =>
          p.map((m) => (m.id === msgId ? { ...m, content: "", deletedAt: res.deletedAt } : m)),
        );
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось удалить сообщение");
      }
    },
    [conversation.id, onError, setMessages, serverUrl, token],
  );

  const handleCleanMessages = useCallback(
    async (payload: Omit<CleanMessagesInput, "threadRootId">) => {
      const res = await mobileApi.cleanConversationMessages(serverUrl, token, conversation.id, {
        ...payload,
        threadRootId: threadRootPost?.id ?? null,
      });
      const idSet = new Set(res.messageIds);
      setMessages((p) =>
        p.map((m) => (idSet.has(m.id) ? { ...m, content: "", deletedAt: res.deletedAt } : m)),
      );
      setSelectedIds([]);
      setMultiSelectMode(false);
    },
    [conversation.id, serverUrl, setMessages, threadRootPost?.id, token],
  );

  /** Multi-select delete (Web parity): moderators batch-clean, members delete own one-by-one. */
  const handleDeleteSelected = useCallback(
    async (mode: BulkDeleteMode, messageIds: string[]) => {
      if (messageIds.length === 0) return;
      try {
        if (mode === "clean") {
          await handleCleanMessages({ mode: "selected", messageIds });
          return;
        }
        const results = await Promise.all(
          messageIds.map((id) => mobileApi.deleteMessage(serverUrl, token, conversation.id, id)),
        );
        const deletedAt = results[0]?.deletedAt ?? new Date().toISOString();
        const idSet = new Set(messageIds);
        setMessages((p) => p.map((m) => (idSet.has(m.id) ? { ...m, content: "", deletedAt } : m)));
        setSelectedIds([]);
        setMultiSelectMode(false);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось удалить сообщения");
      }
    },
    [conversation.id, handleCleanMessages, onError, serverUrl, setMessages, token],
  );

  return {
    uploadJobs,
    compressImages,
    setCompressImages,
    stagedFiles,
    setStagedFiles,
    attachmentComposerOpen,
    setAttachmentComposerOpen,
    recordingVoice,
    recorder,
    voiceStartMsRef,
    voiceSamplesRef,
    votingPollId,
    multiSelectMode,
    setMultiSelectMode,
    selectedIds,
    setSelectedIds,
    stagePickedFiles,
    pickFilesOnly,
    sendStagedFiles,
    startVoiceRecording,
    cancelVoiceRecording,
    sendVoiceRecording,
    handleToggleReaction,
    handleVotePoll,
    handlePinMessage,
    handleDeleteMessage,
    handleCleanMessages,
    handleDeleteSelected,
  };
}
