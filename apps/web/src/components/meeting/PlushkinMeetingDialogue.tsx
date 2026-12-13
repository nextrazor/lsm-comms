import {
  type AiMessageFeedback,
  type AiMessageMetaDTO,
  type ChatMessageDTO,
  PLUSHKIN_MEETING_QUICK_PROMPTS,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import {
  Check,
  Copy,
  CornerDownRight,
  History,
  Loader2,
  Lock,
  Share2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useConversationMessages } from "../../lib/useConversationMessages";
import { useConversationAiProgress } from "../../lib/workspaceLiveStore";
import { formatTimeHHMM } from "../chat/chatUtils";
import { MarkdownMessage } from "../chat/MarkdownMessage";
import {
  PlushkinAiFooterActions,
  PlushkinAiHeaderMeta,
  PlushkinAiProgressBubble,
} from "../chat/PlushkinAiBlocks";

const PLUSHKIN_MENTION_RE = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu;

export interface PrivatePlushkinEntry {
  id: string;
  prompt: string;
  answer: string;
  aiMeta?: AiMessageMetaDTO;
  createdAt: string;
}

export function PlushkinMeetingDialogue({
  conversationId,
  authToken,
  canManageInsights,
  aiMode,
  privateEntries = [],
  privatePendingPrompt = null,
  onCancelPrivate,
  onSharePrivateToChat,
  onSelectQuickPrompt,
  onRequestCatchUp,
  catchUpLoading,
}: {
  conversationId?: string;
  authToken: string;
  canManageInsights: boolean;
  aiMode: PlushkinResponseMode;
  privateEntries?: PrivatePlushkinEntry[];
  privatePendingPrompt?: string | null;
  onCancelPrivate?: () => void;
  onSharePrivateToChat?: (entry: PrivatePlushkinEntry) => Promise<void>;
  onSelectQuickPrompt: (prompt: string, mode?: PlushkinResponseMode) => void;
  onRequestCatchUp: () => void;
  catchUpLoading: boolean;
}) {
  const { messages, setMessages } = useConversationMessages({
    conversationId: conversationId ?? "",
    token: authToken,
    enabled: Boolean(conversationId && authToken),
  });
  const aiProgress = useConversationAiProgress(conversationId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [dialogueError, setDialogueError] = useState<string | null>(null);
  const [copiedPrivateId, setCopiedPrivateId] = useState<string | null>(null);
  const [sharingPrivateId, setSharingPrivateId] = useState<string | null>(null);

  const dialogueMessages = useMemo(
    () =>
      messages.filter(
        (m) =>
          !m.deletedAt &&
          (m.senderRole === "ai_agent" ||
            m.type === "ai_summary" ||
            PLUSHKIN_MENTION_RE.test(m.content)),
      ),
    [messages],
  );

  const timeline = useMemo(() => {
    const items: Array<
      | { kind: "public"; sortMs: number; msg: ChatMessageDTO }
      | { kind: "private"; sortMs: number; entry: PrivatePlushkinEntry }
    > = [
      ...dialogueMessages.slice(-30).map((msg) => ({
        kind: "public" as const,
        sortMs: Date.parse(msg.createdAt) || 0,
        msg,
      })),
      ...privateEntries.map((entry) => ({
        kind: "private" as const,
        sortMs: Date.parse(entry.createdAt) || 0,
        entry,
      })),
    ];
    items.sort((a, b) => a.sortMs - b.sortMs);
    return items;
  }, [dialogueMessages, privateEntries]);

  const latestAiId = useMemo(() => {
    for (let i = dialogueMessages.length - 1; i >= 0; i -= 1) {
      const m = dialogueMessages[i];
      if (m && (m.senderRole === "ai_agent" || m.type === "ai_summary")) return m.id;
    }
    return null;
  }, [dialogueMessages]);

  const scrollTrigger = `${dialogueMessages.length}:${privateEntries.length}:${privatePendingPrompt ?? ""}:${aiProgress?.updatedAt ?? ""}`;
  useEffect(() => {
    if (!scrollTrigger) return;
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [scrollTrigger]);

  const handleFeedback = async (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => {
    if (!conversationId) return;
    setDialogueError(null);
    try {
      const res = await api.sendPlushkinFeedback(authToken, conversationId, msg.id, feedback);
      setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
    } catch (err) {
      setDialogueError(err instanceof Error ? err.message : "Не удалось сохранить оценку");
    }
  };

  const handleRegenerate = async (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => {
    if (!conversationId) return;
    setDialogueError(null);
    try {
      await api.regeneratePlushkinMessage(authToken, conversationId, msg.id, {
        mode: opts?.mode ?? aiMode,
        refinement: opts?.refinement,
      });
    } catch (err) {
      setDialogueError(err instanceof Error ? err.message : "Не удалось перегенерировать ответ");
    }
  };

  const handleStop = async () => {
    if (!conversationId) return;
    setDialogueError(null);
    try {
      await api.stopPlushkinGeneration(authToken, conversationId, aiProgress?.requestId);
    } catch (err) {
      setDialogueError(err instanceof Error ? err.message : "Не удалось остановить генерацию");
    }
  };

  const handleSwitchVersion = async (msg: ChatMessageDTO, versionIndex: number) => {
    if (!conversationId) return;
    setDialogueError(null);
    try {
      const res = await api.switchPlushkinVersion(authToken, conversationId, msg.id, versionIndex);
      setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
    } catch (err) {
      setDialogueError(err instanceof Error ? err.message : "Не удалось переключить версию");
    }
  };

  const handleCopyPrivate = async (entry: PrivatePlushkinEntry) => {
    try {
      await navigator.clipboard.writeText(entry.answer);
      setCopiedPrivateId(entry.id);
      window.setTimeout(() => setCopiedPrivateId((cur) => (cur === entry.id ? null : cur)), 1800);
    } catch {
      setDialogueError("Не удалось скопировать ответ в буфер обмена");
    }
  };

  const handleSharePrivate = async (entry: PrivatePlushkinEntry) => {
    if (!onSharePrivateToChat || sharingPrivateId) return;
    setSharingPrivateId(entry.id);
    setDialogueError(null);
    try {
      await onSharePrivateToChat(entry);
    } catch (err) {
      setDialogueError(err instanceof Error ? err.message : "Не удалось отправить в чат встречи");
    } finally {
      setSharingPrivateId(null);
    }
  };

  return (
    <div data-testid="plushkin-dialogue-panel" className="flex flex-1 flex-col space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Sparkles className="h-3.5 w-3.5 text-blue-400" />
            <span>Интерактивный диалог</span>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            Транскрипт учтён · синхронизировано с чатом встречи.
          </p>
        </div>
        <button
          type="button"
          data-testid="plushkin-dialogue-catchup-btn"
          disabled={!canManageInsights || catchUpLoading || !authToken}
          onClick={onRequestCatchUp}
          title="Приватная сводка «Что я пропустил?» (видна только вам)"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-2 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-45 transition cursor-pointer"
        >
          {catchUpLoading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <History className="h-3 w-3" />
          )}
          <Lock className="h-2.5 w-2.5 opacity-80" />
          <span>Сводка</span>
        </button>
      </div>

      {dialogueError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-200">
          <span className="truncate">{dialogueError}</span>
          <button
            type="button"
            aria-label="Скрыть ошибку"
            onClick={() => setDialogueError(null)}
            className="shrink-0 text-rose-300 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {dialogueMessages.length === 0 &&
      privateEntries.length === 0 &&
      !privatePendingPrompt &&
      !aiProgress ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] px-4 py-7 text-center space-y-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600/90 to-indigo-600/90 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-semibold text-zinc-100">Задайте вопрос Плюшкину</div>
            <p className="text-[11px] leading-relaxed text-zinc-400">
              Ответы с таблицами, источниками и задачами появятся прямо здесь.
            </p>
          </div>
          <div className="grid w-full grid-cols-2 gap-1.5 pt-1">
            {PLUSHKIN_MEETING_QUICK_PROMPTS.map((qp) => (
              <button
                key={qp.id}
                type="button"
                data-testid={`plushkin-quick-prompt-${qp.id}`}
                onClick={() => onSelectQuickPrompt(qp.prompt, qp.mode)}
                className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-2 text-left text-[11px] font-medium text-zinc-200 hover:border-blue-400/40 hover:bg-blue-500/15 hover:text-white transition cursor-pointer"
              >
                {qp.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 min-w-0">
          {timeline.map((item) => {
            if (item.kind === "public") {
              const { msg } = item;
              const isAi = msg.senderRole === "ai_agent" || msg.type === "ai_summary";
              const cleanedPrompt = isAi
                ? msg.content
                : msg.content.replace(PLUSHKIN_MENTION_RE, "$1").trim() || msg.content;
              return (
                <div
                  key={msg.id}
                  data-testid={isAi ? "plushkin-dialogue-ai-msg" : "plushkin-dialogue-user-msg"}
                  className={`rounded-xl px-3 py-2.5 text-xs min-w-0 ${
                    isAi
                      ? "border border-white/[0.09] bg-white/[0.04] text-zinc-100"
                      : "ml-6 border border-blue-400/25 bg-blue-500/15 text-blue-50"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                    <span className="inline-flex items-center gap-1 font-semibold text-zinc-200">
                      {isAi && <Sparkles className="h-3 w-3 text-blue-400" />}
                      <span>{isAi ? "Плюшкин" : msg.senderName}</span>
                    </span>
                    <span className="font-mono">{formatTimeHHMM(msg.createdAt)}</span>
                  </div>
                  {isAi && <PlushkinAiHeaderMeta aiMeta={msg.aiMeta} />}
                  <MarkdownMessage
                    content={cleanedPrompt}
                    sources={msg.aiMeta?.sources}
                    isOutgoing={!isAi}
                  />
                  {isAi && (
                    <PlushkinAiFooterActions
                      content={msg.content}
                      aiMeta={msg.aiMeta}
                      authToken={authToken}
                      canInteract={canManageInsights}
                      isLatestAi={msg.id === latestAiId}
                      compact
                      onSendFollowUp={(p) => onSelectQuickPrompt(p)}
                      onRegenerate={(o) => void handleRegenerate(msg, o)}
                      onFeedback={(fb) => void handleFeedback(msg, fb)}
                      onSwitchVersion={(idx) => void handleSwitchVersion(msg, idx)}
                    />
                  )}
                </div>
              );
            }
            const { entry } = item;
            return (
              <div
                key={entry.id}
                data-testid="plushkin-dialogue-private-entry"
                className="space-y-1.5"
              >
                <div className="ml-6 rounded-xl border border-indigo-400/30 bg-indigo-500/15 px-3 py-2 text-xs text-indigo-50">
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-indigo-200/80">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Lock className="h-2.5 w-2.5" />
                      <span>Вы · только вам</span>
                    </span>
                    <span className="font-mono">{formatTimeHHMM(entry.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-relaxed">{entry.prompt}</p>
                </div>
                <div className="rounded-xl border border-indigo-400/30 bg-indigo-500/[0.09] px-3 py-2.5 text-xs text-zinc-100">
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-indigo-200/90">
                    <span className="inline-flex items-center gap-1 font-semibold text-white">
                      <Sparkles className="h-3 w-3 text-indigo-300" />
                      <span>Плюшкин</span>
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-indigo-400/35 bg-indigo-500/20 px-1.5 py-0.2 text-[9.5px] font-medium text-indigo-200">
                        <Lock className="h-2.5 w-2.5" />
                        <span>Только вам</span>
                      </span>
                    </span>
                    <span className="font-mono text-zinc-400">
                      {formatTimeHHMM(entry.createdAt)}
                    </span>
                  </div>
                  <PlushkinAiHeaderMeta aiMeta={entry.aiMeta} />
                  <MarkdownMessage content={entry.answer} sources={entry.aiMeta?.sources} />
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-indigo-400/20 pt-2">
                    <button
                      type="button"
                      data-testid="plushkin-private-copy-btn"
                      onClick={() => void handleCopyPrivate(entry)}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 text-[10.5px] font-medium text-zinc-200 hover:bg-white/10 transition cursor-pointer"
                    >
                      {copiedPrivateId === entry.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span>Скопировано</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Копировать</span>
                        </>
                      )}
                    </button>
                    {onSharePrivateToChat && canManageInsights && (
                      <button
                        type="button"
                        data-testid="plushkin-private-share-btn"
                        disabled={sharingPrivateId === entry.id}
                        onClick={() => void handleSharePrivate(entry)}
                        title="Опубликовать этот ответ в общий чат встречи"
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-indigo-400/35 bg-indigo-500/20 px-2 text-[10.5px] font-medium text-indigo-100 hover:bg-indigo-500/30 disabled:opacity-45 transition cursor-pointer"
                      >
                        {sharingPrivateId === entry.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Share2 className="h-3 w-3" />
                        )}
                        <span>В чат встречи</span>
                      </button>
                    )}
                  </div>
                  {entry.aiMeta?.followUps && entry.aiMeta.followUps.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {entry.aiMeta.followUps.slice(0, 3).map((fu) => (
                        <button
                          key={fu}
                          type="button"
                          onClick={() => onSelectQuickPrompt(fu)}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-zinc-300 hover:border-indigo-400/45 hover:text-white transition cursor-pointer"
                        >
                          <CornerDownRight className="h-2.5 w-2.5 shrink-0 text-indigo-300" />
                          <span className="truncate">{fu}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {privatePendingPrompt && (
            <div
              data-testid="plushkin-private-pending"
              className="animate-lsm-msg-in rounded-xl border border-indigo-400/30 bg-indigo-500/[0.1] px-3 py-2.5 text-xs text-indigo-100"
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-300" />
                  <span>Плюшкин готовит приватный ответ…</span>
                </span>
                {onCancelPrivate && (
                  <button
                    type="button"
                    data-testid="plushkin-private-stop-btn"
                    onClick={onCancelPrivate}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-indigo-300/35 bg-indigo-500/20 px-2 text-[10.5px] font-medium text-indigo-100 hover:bg-indigo-500/35 transition cursor-pointer"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>Стоп</span>
                  </button>
                )}
              </div>
              <p className="mt-1 truncate text-[11px] text-indigo-200/75">{privatePendingPrompt}</p>
            </div>
          )}
          {aiProgress && (
            <PlushkinAiProgressBubble progress={aiProgress} onStop={() => void handleStop()} />
          )}
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
