import {
  applyBotCommandInsert,
  applyDateFormat,
  applyLinkFormat,
  type ChatMessageDTO,
  type ComposerBotCommand,
  type ConversationSummaryDTO,
  clearTextFormatting,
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
  toggleBlockquoteFormat,
  toggleCodeBlockFormat,
  toggleExpandableQuoteFormat,
  toggleHeadingFormat,
  toggleInlineFormat,
  toggleListFormat,
  transformTextCase,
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

function buildDraftReplyMessage(
  convId: string,
  draft: ReturnType<typeof getChatDraftData>["replyTo"],
): ChatMessageDTO | null {
  if (!draft) return null;
  return {
    id: draft.id,
    conversationId: convId,
    senderId: null,
    senderName: draft.senderName,
    senderRole: "employee",
    type: "text",
    content: draft.preview,
    replyToId: null,
    pinnedAt: null,
    createdAt: new Date().toISOString(),
  };
}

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

  useEffect(() => {
    const d = getChatDraftData(draftKey);
    setText(d.text);
    setReplyTo(buildDraftReplyMessage(conversation.id, d.replyTo));
    setReplyQuote(d.replyTo?.quoteText ?? null);
    setEditingMessage(null);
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
      syncDraft(textRef.current, replyRef.current, replyQuoteRef.current);
      flushChatDrafts();
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    },
    [syncDraft],
  );

  const emitTyping = useCallback(
    (nextText: string) => {
      if (!socket?.connected || !nextText.trim()) return;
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
      syncDraft(next, replyRef.current, replyQuoteRef.current);
      emitTyping(next);
    },
    [emitTyping, syncDraft],
  );

  const handleSetReplyTo = useCallback(
    (msg: ChatMessageDTO | null, quoteText?: string | null) => {
      const q = msg && quoteText?.trim() ? quoteText.trim() : null;
      setReplyTo(msg);
      setReplyQuote(q);
      syncDraft(textRef.current, msg, q);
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
      syncDraft(res.text, replyRef.current);
      setSelection({ start: res.selectionStart, end: res.selectionEnd });
      setForcedSelection({ start: res.selectionStart, end: res.selectionEnd });
    },
    [syncDraft],
  );

  const handleApplyFormat = useCallback(
    (action: Exclude<TextFormatAction, "link" | "date">) => {
      const start = Math.min(selection.start, selection.end);
      const end = Math.max(selection.start, selection.end);
      if (action === "clear") return applyFormatResult(clearTextFormatting(text, start, end));
      if (action === "quote") return applyFormatResult(toggleBlockquoteFormat(text, start, end));
      if (action === "expandable_quote")
        return applyFormatResult(toggleExpandableQuoteFormat(text, start, end));
      if (action === "code_block")
        return applyFormatResult(toggleCodeBlockFormat(text, start, end));
      if (action === "heading") return applyFormatResult(toggleHeadingFormat(text, start, end, 2));
      if (action === "bullet_list")
        return applyFormatResult(toggleListFormat(text, start, end, "bullet"));
      if (action === "ordered_list")
        return applyFormatResult(toggleListFormat(text, start, end, "ordered"));
      if (action === "checklist")
        return applyFormatResult(toggleListFormat(text, start, end, "checklist"));
      if (action === "uppercase" || action === "lowercase" || action === "capitalize") {
        const mode =
          action === "uppercase" ? "upper" : action === "lowercase" ? "lower" : "capitalize";
        return applyFormatResult(transformTextCase(text, start, end, mode));
      }
      const markerMap = {
        bold: "**",
        italic: "*",
        underline: "__",
        strikethrough: "~~",
        spoiler: "||",
        monospace: "`",
      } as const;
      applyFormatResult(toggleInlineFormat(text, start, end, markerMap[action]));
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleInsertLink = useCallback(
    (url: string, label?: string) => {
      const s = Math.min(selection.start, selection.end);
      const e = Math.max(selection.start, selection.end);
      const res = applyLinkFormat(text, s, e, url, label);
      if (res) applyFormatResult(res);
    },
    [applyFormatResult, selection.end, selection.start, text],
  );

  const handleInsertDate = useCallback(
    (iso: string, label?: string) => {
      const s = Math.min(selection.start, selection.end);
      const e = Math.max(selection.start, selection.end);
      const res = applyDateFormat(text, s, e, iso, label);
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
    if (isPlushkinBotChat) {
      const next = text.trim() ? `${text.trimEnd()} /` : "/";
      applyFormatResult({ text: next, selectionStart: next.length, selectionEnd: next.length });
    } else {
      const needsSpace = text.length > 0 && !/\s$/.test(text);
      const next = `${text}${needsSpace ? " " : ""}@Плюшкин /`;
      applyFormatResult({ text: next, selectionStart: next.length, selectionEnd: next.length });
    }
    inputRef.current?.focus();
  }, [applyFormatResult, isPlushkinBotChat, text]);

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
            const res = await mobileApi.editMessage(
              serverUrl,
              token,
              conversation.id,
              editingMessage.id,
              content,
            );
            setMessages((p) => p.map((m) => (m.id === editingMessage.id ? res.message : m)));
            setEditingMessage(null);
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
            setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
            scheduleScrollEnd(60);
          }
          if (rawContent === undefined || formattingOverride !== undefined) {
            textRef.current = "";
            setText("");
            setReplyTo(null);
            setReplyQuote(null);
            syncDraft("", null, null);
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
      conversation.id,
      currentUserRole,
      editingMessage,
      isPlushkinBotChat,
      onError,
      scheduleScrollEnd,
      sending,
      serverUrl,
      setMessages,
      socket,
      syncDraft,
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
        setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
        handleSetReplyTo(null);
        scheduleScrollEnd(60);
      } catch (e) {
        onError(e instanceof Error ? e.message : "Не удалось отправить стикер/GIF");
      }
    },
    [
      conversation.id,
      handleSetReplyTo,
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
    setEditingMessage,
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
