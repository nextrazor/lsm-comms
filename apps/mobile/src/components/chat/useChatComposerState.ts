import {
  applyBotCommandInsert,
  type ChatMessageDTO,
  type ComposerBotCommand,
  type ConversationSummaryDTO,
  createSingleFlightGuard,
  detectMentionOrSlashTrigger,
  extractSlashQuery,
  type FlattenedBotCommandItem,
  filterComposerBotCommands,
  isPlushkinDm,
  type MediaLibraryItemDTO,
  type MediaLibraryKind,
  type MessageFormatDTO,
  type PlushkinResponseMode,
  type PlushkinSlashCommandDef,
  type TextFormatAction,
  type UserRole,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TextInput } from "react-native";
import { mobileApi } from "../../api";
import {
  flushChatDrafts,
  formatMobilePreview,
  getChatDraftData,
  setChatDraftData,
} from "../../chatUtils";
import { buildComposerDraftKey } from "../../lib/mobileChatTelegramHelpers";
import { hasAiMentionTrigger } from "../../screens/chatDetailHelpers";
import type { MobileSocket } from "../../socket";
import {
  buildDraftReplyMessage,
  type ComposerDraftSnapshot,
  computeComposerDateResult,
  computeComposerFormatResult,
  computeComposerLinkResult,
  computeSlashButtonToggle,
  resolvePostEditComposerState,
} from "./composerFormattingHelpers";

export function useChatComposerState({
  serverUrl,
  token,
  conversation,
  socket,
  currentUserRole,
  threadRootPost,
  topicId,
  botCommands,
  aiMode,
  setMessages,
  refreshScheduled,
  scheduleScrollEnd,
  hasNewerRef,
  jumpToLatest,
  onError,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  socket: MobileSocket | null;
  currentUserRole?: UserRole;
  threadRootPost?: ChatMessageDTO;
  /** Active forum topic; messages, media and scheduled posts are scoped to it. */
  topicId?: string;
  /** Group/channel bots or the bot DM peer powering the `/command` autocomplete. */
  botCommands: readonly ComposerBotCommand[];
  aiMode: PlushkinResponseMode;
  setMessages: Dispatch<SetStateAction<ChatMessageDTO[]>>;
  refreshScheduled: (convId?: string) => Promise<void>;
  scheduleScrollEnd: (ms?: number, animated?: boolean) => void;
  hasNewerRef?: { current: boolean };
  jumpToLatest?: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const isPlushkinBotChat = isPlushkinDm(conversation);
  const draftKey = buildComposerDraftKey(conversation.id, {
    threadRootId: threadRootPost?.id,
    topicId,
  });
  const initialDraft = getChatDraftData(draftKey);

  const [text, setText] = useState(initialDraft.text);
  const [replyTo, setReplyTo] = useState<ChatMessageDTO | null>(() =>
    buildDraftReplyMessage(conversation.id, initialDraft.replyTo),
  );
  const [replyQuote, setReplyQuote] = useState<string | null>(
    () => initialDraft.replyTo?.quoteText ?? null,
  );
  const [editingMessage, setEditingMessage] = useState<ChatMessageDTO | null>(null);
  const [sending, setSending] = useState(false);
  const [selection, setSelection] = useState({
    start: initialDraft.text.length,
    end: initialDraft.text.length,
  });
  const [forcedSelection, setForcedSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);

  const inputRef = useRef<TextInput>(null);
  const sendGuardRef = useRef(createSingleFlightGuard());
  const typingEmitLastRef = useRef(0);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const replyRef = useRef(replyTo);
  replyRef.current = replyTo;
  const replyQuoteRef = useRef(replyQuote);
  replyQuoteRef.current = replyQuote;
  const editingRef = useRef(editingMessage);
  editingRef.current = editingMessage;
  const preEditDraftRef = useRef<ComposerDraftSnapshot | null>(null);

  useEffect(() => {
    const d = getChatDraftData(draftKey);
    setText(d.text);
    setReplyTo(buildDraftReplyMessage(conversation.id, d.replyTo));
    setReplyQuote(d.replyTo?.quoteText ?? null);
    setEditingMessage(null);
    preEditDraftRef.current = null;
    setSelection({ start: d.text.length, end: d.text.length });
  }, [conversation.id, draftKey]);

  const syncDraft = useCallback(
    (nextText: string, nextReply: ChatMessageDTO | null, nextQuote?: string | null) => {
      setChatDraftData(
        draftKey,
        {
          text: nextText,
          replyTo: nextReply
            ? {
                id: nextReply.id,
                senderName: nextReply.senderName,
                preview: formatMobilePreview(
                  nextReply.type,
                  nextReply.content,
                  nextReply.deletedAt,
                ),
                ...(nextQuote ? { quoteText: nextQuote } : {}),
              }
            : null,
        },
        { isPlushkinBot: isPlushkinBotChat },
      );
    },
    [draftKey, isPlushkinBotChat],
  );

  useEffect(
    () => () => {
      if (editingRef.current) {
        const restored = resolvePostEditComposerState(preEditDraftRef.current);
        syncDraft(restored.text, restored.replyTo, restored.replyQuote);
      } else {
        syncDraft(textRef.current, replyRef.current, replyQuoteRef.current);
      }
      flushChatDrafts();
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    },
    [syncDraft],
  );

  const emitTyping = useCallback(
    (nextText: string) => {
      if (editingRef.current || !socket?.connected || !nextText.trim()) return;
      const now = Date.now();
      if (now - typingEmitLastRef.current > 2400) {
        typingEmitLastRef.current = now;
        socket.emit("typing:start", { conversationId: conversation.id });
      }
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        if (socket.connected) socket.emit("typing:stop", { conversationId: conversation.id });
      }, 3000);
    },
    [conversation.id, socket],
  );

  const handleChangeText = useCallback(
    (next: string) => {
      setText(next);
      if (!editingRef.current) syncDraft(next, replyRef.current, replyQuoteRef.current);
      emitTyping(next);
    },
    [emitTyping, syncDraft],
  );

  const handleSetReplyTo = useCallback(
    (msg: ChatMessageDTO | null, quoteText?: string | null) => {
      const q = msg && quoteText?.trim() ? quoteText.trim() : null;
      setReplyTo(msg);
      setReplyQuote(q);
      if (!editingRef.current) syncDraft(textRef.current, msg, q);
    },
    [syncDraft],
  );

  const autocompleteTrigger = useMemo(
    () =>
      detectMentionOrSlashTrigger(
        text,
        Math.max(selection.start, selection.end),
        isPlushkinBotChat,
      ),
    [isPlushkinBotChat, selection.end, selection.start, text],
  );

  const applyFormatResult = useCallback(
    (res: { text: string; selectionStart: number; selectionEnd: number }) => {
      setText(res.text);
      if (!editingRef.current) syncDraft(res.text, replyRef.current, replyQuoteRef.current);
      setSelection({ start: res.selectionStart, end: res.selectionEnd });
      setForcedSelection({ start: res.selectionStart, end: res.selectionEnd });
    },
    [syncDraft],
  );

  const startEdit = useCallback(
    (msg: ChatMessageDTO) => {
      if (!editingRef.current) {
        preEditDraftRef.current = {
          text: textRef.current,
          replyTo: replyRef.current,
          replyQuote: replyQuoteRef.current,
        };
      }
      editingRef.current = msg;
      setEditingMessage(msg);
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (socket?.connected) socket.emit("typing:stop", { conversationId: conversation.id });
      setReplyTo(null);
      setReplyQuote(null);
      setText(msg.content);
      setSelection({ start: msg.content.length, end: msg.content.length });
      setForcedSelection({ start: msg.content.length, end: msg.content.length });
      inputRef.current?.focus();
    },
    [conversation.id, socket],
  );

  const cancelEdit = useCallback(() => {
    const prev = resolvePostEditComposerState(preEditDraftRef.current);
    preEditDraftRef.current = null;
    editingRef.current = null;
    setEditingMessage(null);
    textRef.current = prev.text;
    replyRef.current = prev.replyTo;
    replyQuoteRef.current = prev.replyQuote;
    setText(prev.text);
    setReplyTo(prev.replyTo);
    setReplyQuote(prev.replyQuote);
    setSelection({ start: prev.text.length, end: prev.text.length });
    setForcedSelection({ start: prev.text.length, end: prev.text.length });
    syncDraft(prev.text, prev.replyTo, prev.replyQuote);
  }, [syncDraft]);

  const clearComposerAfterSend = useCallback(() => {
    textRef.current = "";
    setText("");
    setReplyTo(null);
    setReplyQuote(null);
    syncDraft("", null, null);
  }, [syncDraft]);

  const clearIfTargetDeleted = useCallback(
    (ids: Set<string>) => {
      if (replyRef.current && ids.has(replyRef.current.id)) {
        handleSetReplyTo(null);
      }
      if (editingRef.current && ids.has(editingRef.current.id)) {
        cancelEdit();
      }
    },
    [cancelEdit, handleSetReplyTo],
  );

  const dismissSlashTrigger = useCallback(() => {
    if (!autocompleteTrigger) return;
    const next = `${text.slice(0, autocompleteTrigger.startIndex)}${text.slice(autocompleteTrigger.endIndex)}`;
    const pos = autocompleteTrigger.startIndex;
    applyFormatResult({ text: next, selectionStart: pos, selectionEnd: pos });
  }, [applyFormatResult, autocompleteTrigger, text]);

  const handleApplyFormat = useCallback(
    (action: Exclude<TextFormatAction, "link" | "date">) => {
      applyFormatResult(computeComposerFormatResult(action, text, selection.start, selection.end));
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleInsertLink = useCallback(
    (url: string, label?: string) => {
      const res = computeComposerLinkResult(text, selection.start, selection.end, url, label);
      if (res) applyFormatResult(res);
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleInsertDate = useCallback(
    (iso: string, label?: string) => {
      const res = computeComposerDateResult(text, selection.start, selection.end, iso, label);
      if (res) applyFormatResult(res);
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleInsertEmoji = useCallback(
    (emoji: string) => {
      const s = Math.min(selection.start, selection.end);
      const e = Math.max(selection.start, selection.end);
      const pos = s + emoji.length;
      applyFormatResult({
        text: `${text.slice(0, s)}${emoji}${text.slice(e)}`,
        selectionStart: pos,
        selectionEnd: pos,
      });
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleBackspaceEmoji = useCallback(() => {
    const pos = Math.min(selection.start, selection.end);
    if (pos <= 0) return;
    const before = Array.from(text.slice(0, pos));
    before.pop();
    const prefix = before.join("");
    const end = Math.max(selection.start, selection.end);
    applyFormatResult({
      text: `${prefix}${text.slice(end)}`,
      selectionStart: prefix.length,
      selectionEnd: prefix.length,
    });
  }, [applyFormatResult, selection.end, selection.start, text]);

  const handleSelectMention = useCallback(
    (insertToken: string) => {
      if (!autocompleteTrigger) return;
      const next = `${text.slice(0, autocompleteTrigger.startIndex)}${insertToken}${text.slice(autocompleteTrigger.endIndex)}`;
      const pos = autocompleteTrigger.startIndex + insertToken.length;
      applyFormatResult({ text: next, selectionStart: pos, selectionEnd: pos });
    },
    [applyFormatResult, autocompleteTrigger, text],
  );

  const botCommandItems = useMemo(() => {
    if (isPlushkinBotChat || editingMessage || botCommands.length === 0) return [];
    const query = extractSlashQuery(text, Math.max(selection.start, selection.end));
    return query === null ? [] : filterComposerBotCommands(botCommands, query);
  }, [botCommands, editingMessage, isPlushkinBotChat, selection.end, selection.start, text]);

  const handleApplyBotText = useCallback(
    (next: string) => {
      applyFormatResult({ text: next, selectionStart: next.length, selectionEnd: next.length });
      inputRef.current?.focus();
    },
    [applyFormatResult],
  );

  const handleOpenBotCommands = useCallback(() => {
    handleApplyBotText("/");
  }, [handleApplyBotText]);

  const handleSelectBotCommand = useCallback(
    (item: FlattenedBotCommandItem) => {
      const next = applyBotCommandInsert(text, item);
      const pos = item.insertText.length;
      applyFormatResult({ text: next, selectionStart: pos, selectionEnd: pos });
      inputRef.current?.focus();
    },
    [applyFormatResult, text],
  );

  const handleSelectSlash = useCallback(
    (cmd: PlushkinSlashCommandDef) => {
      if (!autocompleteTrigger) return;
      const insert = `${cmd.command} `;
      const next = `${text.slice(0, autocompleteTrigger.startIndex)}${insert}${text.slice(autocompleteTrigger.endIndex)}`;
      const pos = autocompleteTrigger.startIndex + insert.length;
      applyFormatResult({ text: next, selectionStart: pos, selectionEnd: pos });
    },
    [applyFormatResult, autocompleteTrigger, text],
  );

  const handleOpenSlashButton = useCallback(() => {
    const res = computeSlashButtonToggle({
      text,
      isPlushkinBotChat,
      slashTrigger: autocompleteTrigger?.kind === "slash" ? autocompleteTrigger : null,
    });
    applyFormatResult({
      text: res.text,
      selectionStart: res.selectionStart,
      selectionEnd: res.selectionEnd,
    });
    if (res.focus) inputRef.current?.focus();
  }, [applyFormatResult, autocompleteTrigger, isPlushkinBotChat, text]);

  const sendTextMessage = useCallback(
    async (
      rawContent?: string,
      modeOverride?: PlushkinResponseMode,
      formattingOverride?: MessageFormatDTO | null,
    ) => {
      const content = (rawContent ?? textRef.current).trim();
      if (!content || sending || sendGuardRef.current.active) return;
      await sendGuardRef.current.run(async () => {
        setSending(true);
        try {
          if (editingMessage) {
            const res =
              isPlushkinBotChat && !threadRootPost?.id && editingMessage.type === "text"
                ? await mobileApi.editAndResendToPlushkin(
                    serverUrl,
                    token,
                    conversation.id,
                    editingMessage.id,
                    content,
                    aiMode,
                  )
                : await mobileApi.editMessage(
                    serverUrl,
                    token,
                    conversation.id,
                    editingMessage.id,
                    content,
                  );
            setMessages((p) => p.map((m) => (m.id === editingMessage.id ? res.message : m)));
            cancelEdit();
          } else {
            const useAi =
              currentUserRole !== "guest" && (isPlushkinBotChat || hasAiMentionTrigger(content));
            const res = await mobileApi.sendMessage(serverUrl, token, conversation.id, {
              content,
              replyToId: replyRef.current?.id,
              ...(replyRef.current?.id && replyQuoteRef.current
                ? { replyQuote: replyQuoteRef.current }
                : {}),
              ...(formattingOverride ? { formatting: formattingOverride } : {}),
              threadRootId: threadRootPost?.id,
              topicId,
              ...(useAi ? { aiMode: modeOverride ?? aiMode } : {}),
            });
            if (hasNewerRef?.current && jumpToLatest) {
              await jumpToLatest();
            } else {
              setMessages((p) =>
                p.some((m) => m.id === res.message.id) ? p : [...p, res.message],
              );
              scheduleScrollEnd(60);
            }
            if (rawContent === undefined || formattingOverride !== undefined) {
              clearComposerAfterSend();
            }
          }
          if (socket?.connected) socket.emit("typing:stop", { conversationId: conversation.id });
        } catch (e) {
          onError(e instanceof Error ? e.message : "Не удалось отправить сообщение");
        } finally {
          setSending(false);
        }
      });
    },
    [
      aiMode,
      cancelEdit,
      clearComposerAfterSend,
      conversation.id,
      currentUserRole,
      editingMessage,
      hasNewerRef,
      isPlushkinBotChat,
      jumpToLatest,
      onError,
      scheduleScrollEnd,
      sending,
      serverUrl,
      setMessages,
      socket,
      threadRootPost?.id,
      token,
      topicId,
    ],
  );

  const sendMediaItem = useCallback(
    async (kind: MediaLibraryKind, item: MediaLibraryItemDTO) => {
      try {
        const res = await mobileApi.sendMessage(serverUrl, token, conversation.id, {
          type: kind,
          content: JSON.stringify({ url: item.url, title: item.title }),
          replyToId: replyRef.current?.id,
          threadRootId: threadRootPost?.id,
          topicId,
        });
        if (hasNewerRef?.current && jumpToLatest) {
          await jumpToLatest();
        } else {
          setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
          scheduleScrollEnd(60);
        }
        handleSetReplyTo(null);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось отправить стикер/GIF");
      }
    },
    [
      conversation.id,
      handleSetReplyTo,
      hasNewerRef,
      jumpToLatest,
      onError,
      scheduleScrollEnd,
      serverUrl,
      setMessages,
      threadRootPost?.id,
      token,
      topicId,
    ],
  );

  const handleScheduleMessage = useCallback(
    async (scheduledFor: Date) => {
      const content = textRef.current.trim();
      if (!content) return;
      await mobileApi.createScheduledMessage(serverUrl, token, conversation.id, {
        content,
        scheduledFor: scheduledFor.toISOString(),
        replyToId: replyRef.current?.id,
        ...(replyRef.current?.id && replyQuoteRef.current
          ? { replyQuote: replyQuoteRef.current }
          : {}),
        topicId,
      });
      setText("");
      handleSetReplyTo(null);
      syncDraft("", null);
      await refreshScheduled(conversation.id);
    },
    [conversation.id, handleSetReplyTo, refreshScheduled, serverUrl, syncDraft, token, topicId],
  );

  return {
    text,
    setText,
    replyTo,
    replyQuote,
    replyRef,
    replyQuoteRef,
    editingMessage,
    startEdit,
    cancelEdit,
    clearComposerAfterSend,
    clearIfTargetDeleted,
    dismissSlashTrigger,
    sending,
    setSending,
    selection,
    setSelection,
    forcedSelection,
    clearForcedSelection: () => setForcedSelection(undefined),
    inputRef,
    autocompleteTrigger,
    handleChangeText,
    handleSetReplyTo,
    handleApplyFormat,
    handleInsertLink,
    handleInsertDate,
    handleInsertEmoji,
    handleBackspaceEmoji,
    handleSelectMention,
    handleSelectSlash,
    botCommandItems,
    handleSelectBotCommand,
    handleApplyBotText,
    handleOpenBotCommands,
    handleOpenSlashButton,
    sendTextMessage,
    sendMediaItem,
    handleScheduleMessage,
  };
}
