import {
  type AiMessageFeedback,
  type ChatMessageDTO,
  type ConversationAiProgressEventDTO,
  type ConversationSummaryDTO,
  isPlushkinDm,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { mobileApi } from "../api";
import { aiProgressStore, useConversationAiProgress } from "../realtimeStores";
import { bindMobileSocketEvents, type MobileSocket } from "../socket";

export function useMobilePlushkinChat({
  serverUrl,
  token,
  conversation,
  socket,
  onPatchMessage,
  onAppendMessage,
  onError,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  socket: MobileSocket | null;
  onPatchMessage: (updated: ChatMessageDTO) => void;
  onAppendMessage?: (msg: ChatMessageDTO) => void;
  onError: (msg: string) => void;
}) {
  const isPlushkinBotChat = isPlushkinDm(conversation);
  const [aiMode, setAiMode] = useState<PlushkinResponseMode>("fast");
  const [localProgress, setLocalProgress] = useState<ConversationAiProgressEventDTO | null>(null);
  const [resettingContext, setResettingContext] = useState(false);
  const storeProgress = useConversationAiProgress(conversation.id);
  const aiProgress = storeProgress ?? localProgress;

  useEffect(() => {
    setLocalProgress(null);
    if (!socket) return;
    return bindMobileSocketEvents(socket, {
      "conversation:ai_progress": (ev) => {
        if (ev.conversationId !== conversation.id) return;
        aiProgressStore.upsert(ev);
        if (ev.stage === "done" || ev.stage === "error") {
          setLocalProgress(null);
          return;
        }
        setLocalProgress((prev) => {
          if (
            prev &&
            prev.requestId === ev.requestId &&
            typeof prev.seq === "number" &&
            typeof ev.seq === "number" &&
            ev.seq < prev.seq
          ) {
            return prev;
          }
          return ev;
        });
      },
      "message:new": (msg) => {
        if (msg.conversationId === conversation.id && msg.senderRole === "ai_agent") {
          aiProgressStore.clearConversation(conversation.id);
          setLocalProgress(null);
        }
      },
    });
  }, [conversation.id, socket]);

  const handleFeedback = useCallback(
    async (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => {
      try {
        const res = await mobileApi.sendPlushkinFeedback(
          serverUrl,
          token,
          conversation.id,
          msg.id,
          feedback,
        );
        onPatchMessage(res.message);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось сохранить оценку");
      }
    },
    [conversation.id, onError, onPatchMessage, serverUrl, token],
  );

  const handleRegenerate = useCallback(
    async (
      msg: ChatMessageDTO,
      opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
    ) => {
      try {
        await mobileApi.regeneratePlushkinMessage(serverUrl, token, conversation.id, msg.id, {
          mode: opts?.mode ?? aiMode,
          refinement: opts?.refinement,
        });
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось повторить ответ");
      }
    },
    [aiMode, conversation.id, onError, serverUrl, token],
  );

  const handleResetContext = useCallback(async () => {
    if (resettingContext) return;
    setResettingContext(true);
    try {
      const res = await mobileApi.resetPlushkinContext(serverUrl, token, conversation.id);
      if (res.message) onAppendMessage?.(res.message);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось сбросить контекст");
    } finally {
      setResettingContext(false);
    }
  }, [conversation.id, onAppendMessage, onError, resettingContext, serverUrl, token]);

  const handleStop = useCallback(async () => {
    const requestId = aiProgress?.requestId;
    try {
      await mobileApi.stopPlushkinGeneration(serverUrl, token, conversation.id, requestId);
      aiProgressStore.clearConversation(conversation.id);
      setLocalProgress(null);
    } catch {
      /* ignore stop error */
    }
  }, [aiProgress?.requestId, conversation.id, serverUrl, token]);

  const handleSwitchVersion = useCallback(
    async (msg: ChatMessageDTO, versionIndex: number) => {
      try {
        const res = await mobileApi.switchPlushkinVersion(
          serverUrl,
          token,
          conversation.id,
          msg.id,
          versionIndex,
        );
        onPatchMessage(res.message);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось переключить версию ответа");
      }
    },
    [conversation.id, onError, onPatchMessage, serverUrl, token],
  );

  return {
    isPlushkinBotChat,
    aiMode,
    setAiMode,
    aiProgress,
    resettingContext,
    handleFeedback,
    handleRegenerate,
    handleResetContext,
    handleStop,
    handleSwitchVersion,
  };
}
