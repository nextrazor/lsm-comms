import {
  type ChatMessageDTO,
  type ComposerBotCommand,
  type ConversationMemberDTO,
  createSingleFlightGuard,
  type MediaLibraryItemDTO,
  type PlushkinResponseMode,
  type PlushkinSlashCommandDef,
  type ReplyPreviewDTO,
} from "@lsm/shared/client";
import {
  CalendarClock,
  ChartBar,
  Check,
  Clock,
  Loader2,
  Lock,
  Mic,
  Paperclip,
  Plus,
  Send,
  Smile,
  Type,
} from "lucide-react";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  forwardRef,
  type KeyboardEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushChatDraft, loadChatDraft, saveChatDraft } from "../../lib/chatDrafts";
import { handleComposerTextareaKeyDown, useTextareaEnterSubmit } from "../../lib/mobileInput";
import { acquireSharedSocket } from "../../lib/sharedSocket";
import { useBotCommandAutocomplete } from "./BotCommandAutocomplete";
import {
  filterSlashCommands,
  PlushkinModeBar,
  PlushkinSlashMenu,
} from "./PlushkinComposerControls";
import { SelectionFormatBar, useRichTextareaFormatting } from "./TextFormattingMenu";
import {
  ComposerMentionDropdown,
  type ComposerMentionOption,
  ComposerReplyEditBanner,
  useVoiceRecorder,
  VoiceRecordingBar,
} from "./VoiceRecordingBar";

const EmojiStickerGifPicker = lazy(() =>
  import("../EmojiStickerGifPicker").then((m) => ({ default: m.EmojiStickerGifPicker })),
);

export interface MessageComposerHandle {
  focus: () => void;
  clearAfterSend: () => void;
  getText: () => string;
}
export interface MessageComposerProps {
  conversationId: string;
  draftKey?: string;
  token: string;
  isEmployee: boolean;
  canPost: boolean;
  readOnlyReason?: string;
  allowPolls?: boolean;
  allowSchedule?: boolean;
  inCall?: boolean;
  isPlushkinBotChat?: boolean;
  hasMessages?: boolean;
  aiMode?: PlushkinResponseMode;
  onChangeAiMode?: (mode: PlushkinResponseMode) => void;
  onResetPlushkinContext?: () => void;
  resettingContext?: boolean;
  members?: ConversationMemberDTO[];
  replyTo: ReplyPreviewDTO | null;
  editingMessage: ChatMessageDTO | null;
  sending: boolean;
  uploading: boolean;
  uploadProgress: number;
  scheduling: boolean;
  scheduledCount: number;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSendMessage: (text: string) => Promise<boolean>;
  onSaveEdit: (messageId: string, text: string) => Promise<boolean>;
  onSelectMediaItem: (kind: "sticker" | "gif", item: MediaLibraryItemDTO) => Promise<boolean>;
  onSendVoice: (voiceFile: File, durationSec: number, waveform: number[]) => Promise<void>;
  onQueueFiles: (files: File[], currentText: string) => void;
  onOpenScheduleModal: (currentText: string) => void;
  onOpenScheduledDrawer: () => void;
  onOpenPollModal: () => void;
  onRequestEditLastOwn: () => void;
  onComposerError: (message: string | null) => void;
  loadMediaLibrary: () => Promise<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>;
  onUploadMediaLibraryItem?: (
    kind: "sticker" | "gif",
    title: string,
    file: File,
  ) => Promise<MediaLibraryItemDTO>;
  botCommands?: ComposerBotCommand[];
}

export const MessageComposer = forwardRef<MessageComposerHandle, MessageComposerProps>(
  function MessageComposer(
    {
      conversationId,
      draftKey,
      token,
      isEmployee,
      canPost,
      readOnlyReason,
      allowPolls = true,
      allowSchedule = true,
      inCall = false,
      isPlushkinBotChat = false,
      hasMessages = true,
      aiMode = "fast",
      onChangeAiMode,
      onResetPlushkinContext,
      resettingContext = false,
      members,
      replyTo,
      editingMessage,
      sending,
      uploading,
      uploadProgress,
      scheduling,
      scheduledCount,
      onCancelReply,
      onCancelEdit,
      onSendMessage,
      onSaveEdit,
      onSelectMediaItem,
      onSendVoice,
      onQueueFiles,
      onOpenScheduleModal,
      onOpenScheduledDrawer,
      onOpenPollModal,
      onRequestEditLastOwn,
      onComposerError,
      loadMediaLibrary,
      onUploadMediaLibraryItem,
      botCommands,
    },
    ref,
  ) {
    const effectiveDraftKey = draftKey ?? conversationId;
    const effectiveDraftKeyRef = useRef(effectiveDraftKey);
    effectiveDraftKeyRef.current = effectiveDraftKey;

    const [draftState, setDraftState] = useState<{ draftKey: string; text: string }>(() => ({
      draftKey: effectiveDraftKey,
      text: loadChatDraft(effectiveDraftKey).text,
    }));
    const text =
      draftState.draftKey === effectiveDraftKey
        ? draftState.text
        : editingMessage
          ? editingMessage.content
          : "";
    const setText = useCallback(
      (nextText: string) =>
        setDraftState({ draftKey: effectiveDraftKeyRef.current, text: nextText }),
      [],
    );
    const [cursorPos, setCursorPos] = useState(() => draftState.text.length);
    const [mentionIndex, setMentionIndex] = useState(0);
    const [slashIndex, setSlashIndex] = useState(0);
    const [slashDismissed, setSlashDismissed] = useState(false);
    const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
    const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
    const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
    const {
      isRecordingVoice,
      recordingSeconds,
      liveWaveform,
      start: handleStartVoiceRecording,
      stop: handleStopVoiceRecording,
    } = useVoiceRecorder({
      conversationId,
      canPost,
      disabled: uploading || sending,
      onBeforeStart: () => setMediaPickerOpen(false),
      onError: onComposerError,
      onSendVoice,
    });

    const textInputRef = useRef<HTMLTextAreaElement>(null);
    const submitGuardRef = useRef(createSingleFlightGuard());
    const fileInputRef = useRef<HTMLInputElement>(null);
    const mediaPickerWrapRef = useRef<HTMLDivElement>(null);
    const typingIdleTimerRef = useRef<number | null>(null);
    const lastTypingStartAtRef = useRef(0);
    const isTypingActiveRef = useRef(false);
    const prevDraftKeyRef = useRef(effectiveDraftKey);
    const prevEditingIdRef = useRef<string | null>(null);
    const wasMultilineRef = useRef(false);
    const textRef = useRef(text);
    textRef.current = text;

    const emitTypingStop = useCallback(() => {
      if (typingIdleTimerRef.current !== null) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }
      if (!isTypingActiveRef.current) return;
      isTypingActiveRef.current = false;
      lastTypingStartAtRef.current = 0;
      const { socket, release } = acquireSharedSocket(token);
      if (socket.connected) socket.emit("typing:stop", { conversationId });
      release();
    }, [conversationId, token]);

    const emitTypingStart = useCallback(() => {
      if (!canPost) return;
      const now = Date.now();
      if (now - lastTypingStartAtRef.current >= 1200) {
        lastTypingStartAtRef.current = now;
        isTypingActiveRef.current = true;
        const { socket, release } = acquireSharedSocket(token);
        if (socket.connected) socket.emit("typing:start", { conversationId });
        release();
      }
      if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = window.setTimeout(() => emitTypingStop(), 3000);
    }, [canPost, conversationId, emitTypingStop, token]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => textInputRef.current?.focus(),
        clearAfterSend: () => {
          const k = effectiveDraftKeyRef.current;
          setText("");
          setCursorPos(0);
          saveChatDraft(k, { text: "", replyTo: null });
          flushChatDraft(k);
          emitTypingStop();
        },
        getText: () => textRef.current,
      }),
      [emitTypingStop, setText],
    );

    useLayoutEffect(() => {
      if (prevDraftKeyRef.current !== effectiveDraftKey) {
        prevDraftKeyRef.current = effectiveDraftKey;
        const draft = loadChatDraft(effectiveDraftKey);
        setText(draft.text);
        setCursorPos(draft.text.length);
        setMediaPickerOpen(false);
        setDismissedMentionKey(null);
        setMentionIndex(0);
      }
    }, [effectiveDraftKey, setText]);

    useEffect(() => {
      const nextEditId = editingMessage?.id ?? null;
      if (prevEditingIdRef.current === nextEditId) return;
      prevEditingIdRef.current = nextEditId;
      if (editingMessage) {
        setText(editingMessage.content);
        setCursorPos(editingMessage.content.length);
        setMediaPickerOpen(false);
        requestAnimationFrame(() => {
          const ta = textInputRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(editingMessage.content.length, editingMessage.content.length);
          }
        });
      } else {
        const draft = loadChatDraft(effectiveDraftKey);
        setText(draft.text);
        setCursorPos(draft.text.length);
      }
    }, [editingMessage, effectiveDraftKey, setText]);

    useEffect(() => {
      if (draftState.draftKey !== effectiveDraftKey) return;
      const draftToPersist =
        isPlushkinBotChat && draftState.text.trim() === "/" ? "" : draftState.text;
      if (!editingMessage) saveChatDraft(effectiveDraftKey, { text: draftToPersist, replyTo });
      const ta = textInputRef.current;
      if (!ta) return;
      if (!draftState.text) {
        if (ta.style.height) ta.style.height = "";
        wasMultilineRef.current = false;
        return;
      }
      if (
        !wasMultilineRef.current &&
        !draftState.text.includes("\n") &&
        draftState.text.length <= 28
      ) {
        if (ta.style.height) ta.style.height = "";
        return;
      }
      ta.style.height = "auto";
      if (ta.scrollHeight > 0) {
        const nextH = Math.max(36, Math.min(ta.scrollHeight, 128));
        wasMultilineRef.current = nextH > 44;
        ta.style.height = `${nextH}px`;
      }
    }, [effectiveDraftKey, draftState, replyTo, editingMessage, isPlushkinBotChat]);

    useEffect(() => () => flushChatDraft(effectiveDraftKey), [effectiveDraftKey]);

    useEffect(() => {
      if (!canPost) setMediaPickerOpen(false);
    }, [canPost]);

    useEffect(
      () => () => {
        if (typingIdleTimerRef.current !== null) {
          window.clearTimeout(typingIdleTimerRef.current);
          typingIdleTimerRef.current = null;
        }
        if (isTypingActiveRef.current) {
          isTypingActiveRef.current = false;
          const { socket, release } = acquireSharedSocket(token);
          if (socket.connected) socket.emit("typing:stop", { conversationId });
          release();
        }
      },
      [conversationId, token],
    );

    useEffect(() => {
      if (!mediaPickerOpen) return;
      const onMouseDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (
          mediaPickerWrapRef.current &&
          target &&
          !mediaPickerWrapRef.current.contains(target) &&
          !target.closest('[data-testid="chat-media-picker-btn"]')
        )
          setMediaPickerOpen(false);
      };
      document.addEventListener("mousedown", onMouseDown);
      return () => document.removeEventListener("mousedown", onMouseDown);
    }, [mediaPickerOpen]);

    const activeMentionMatch = useMemo(() => {
      if (!canPost) return null;
      const safePos = Math.max(0, Math.min(cursorPos, text.length));
      const match = text.slice(0, safePos).match(/(^|\s)@([^\s]*)$/);
      if (!match) return null;
      const query = match[2] ?? "";
      const atStart = (match.index ?? 0) + (match[1] ?? "").length;
      return { atStart, endPos: safePos, query, key: `${atStart}:${query}` };
    }, [canPost, text, cursorPos]);

    const mentionSuggestions = useMemo<ComposerMentionOption[]>(() => {
      if (!activeMentionMatch || !canPost) return [];
      const query = activeMentionMatch.query.toLowerCase();
      const items: ComposerMentionOption[] = [];
      if (!query || "all".startsWith(query) || "все участники".includes(query))
        items.push({ id: "__all__", insertName: "all", label: "@all", sublabel: "Все участники" });
      const hasPlushkinMember = (members ?? []).some(
        (m) => m.displayName.trim().toLowerCase() === "плюшкин",
      );
      if (
        isEmployee &&
        !hasPlushkinMember &&
        (!query ||
          "плюшкин".startsWith(query) ||
          "plushkin".startsWith(query) ||
          "плюшкин".includes(query))
      ) {
        items.push({
          id: "__plushkin__",
          insertName: "Плюшкин",
          label: "@Плюшкин",
          sublabel: "ИИ-ассистент",
          isAi: true,
        });
      }
      for (const member of members ?? []) {
        if (!query || member.displayName.toLowerCase().includes(query)) {
          items.push({
            id: member.userId,
            insertName: member.displayName,
            label: `@${member.displayName}`,
            sublabel: member.isExternal ? "Внешний" : (member.email ?? undefined),
            isAi: member.userRole === "ai_agent",
          });
        }
      }
      return items.slice(0, 8);
    }, [activeMentionMatch, canPost, isEmployee, members]);

    const showMentionDropdown =
      mentionSuggestions.length > 0 &&
      activeMentionMatch !== null &&
      dismissedMentionKey !== activeMentionMatch.key;
    const activeMentionKey = activeMentionMatch?.key ?? null;
    const prevMentionKeyRef = useRef<string | null>(null);
    useEffect(() => {
      if (prevMentionKeyRef.current !== activeMentionKey) {
        prevMentionKeyRef.current = activeMentionKey;
        setMentionIndex(0);
      }
    }, [activeMentionKey]);

    const {
      hasSelection,
      isMenuOpen: formatMenuOpen,
      syncSelectionFromTextarea,
      handleTextareaContextMenu,
      handleFormattingKeyDown,
      openMenuNearButton,
      applyFormatAction,
      formattingOverlays,
    } = useRichTextareaFormatting({
      textareaRef: textInputRef,
      value: text,
      enabled: canPost && !isRecordingVoice && !uploading && !sending,
      onApplyText: (result) => {
        setText(result.text);
        setCursorPos(result.selectionEnd);
        if (dismissedMentionKey) setDismissedMentionKey(null);
        if (!editingMessage && result.text.trim().length > 0) emitTypingStart();
      },
    });

    const updateCursorFromTarget = (ta: HTMLTextAreaElement) => {
      setCursorPos(ta.selectionStart ?? ta.value.length);
      syncSelectionFromTextarea(ta);
    };
    const focusWithSelection = (pos: number) =>
      requestAnimationFrame(() => {
        const ta = textInputRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(pos, pos);
        }
      });

    function handleSelectMention(insertName: string) {
      if (!activeMentionMatch) return;
      const before = text.slice(0, activeMentionMatch.atStart);
      const inserted = `@${insertName} `;
      const nextCursor = before.length + inserted.length;
      setText(`${before}${inserted}${text.slice(activeMentionMatch.endPos)}`);
      setCursorPos(nextCursor);
      setDismissedMentionKey(null);
      setMentionIndex(0);
      focusWithSelection(nextCursor);
    }

    function handleSelectEmoji(emoji: string) {
      if (!canPost) return;
      const ta = textInputRef.current;
      const safeStart = Math.max(
        0,
        Math.min(ta?.selectionStart ?? cursorPos ?? text.length, text.length),
      );
      const safeEnd = Math.max(safeStart, Math.min(ta?.selectionEnd ?? safeStart, text.length));
      const nextPos = safeStart + emoji.length;
      setText(`${text.slice(0, safeStart)}${emoji}${text.slice(safeEnd)}`);
      setCursorPos(nextPos);
      if (!editingMessage) emitTypingStart();
      focusWithSelection(nextPos);
    }

    async function handleSubmitForm(e?: FormEvent) {
      e?.preventDefault();
      const trimmed = text.trim();
      if (!canPost || !trimmed || sending || uploading || submitGuardRef.current.active) return;
      await submitGuardRef.current.run(async () => {
        emitTypingStop();
        if (editingMessage) {
          if (await onSaveEdit(editingMessage.id, trimmed)) {
            const draft = loadChatDraft(effectiveDraftKey);
            setText(draft.text);
            setCursorPos(draft.text.length);
          }
          return;
        }
        if (await onSendMessage(trimmed)) {
          setText("");
          setCursorPos(0);
          saveChatDraft(effectiveDraftKey, { text: "", replyTo: null });
        }
      });
    }

    const hasPlushkinMention = /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu.test(
      text,
    );
    const showAiModeBar =
      canPost &&
      isEmployee &&
      !editingMessage &&
      !isRecordingVoice &&
      (isPlushkinBotChat || hasPlushkinMention) &&
      Boolean(onChangeAiMode);
    const activeSlashMatch = useMemo(() => {
      if (!canPost || !isEmployee || editingMessage || !isPlushkinBotChat) {
        if (!canPost || !isEmployee || editingMessage || !hasPlushkinMention) return null;
      }
      const m = /^(?:@(?:плюшкин|plushkin)\s+)?(\/[^\s]*)$/iu.exec(text.slice(0, cursorPos));
      return m ? { query: m[1] ?? "/", start: text.slice(0, cursorPos).lastIndexOf("/") } : null;
    }, [
      canPost,
      cursorPos,
      editingMessage,
      hasPlushkinMention,
      isEmployee,
      isPlushkinBotChat,
      text,
    ]);
    const slashSuggestions = useMemo(
      () => (activeSlashMatch ? filterSlashCommands(activeSlashMatch.query) : []),
      [activeSlashMatch],
    );
    const showSlashDropdown = Boolean(
      activeSlashMatch && slashSuggestions.length > 0 && !slashDismissed && !showMentionDropdown,
    );

    function handleSelectSlashCommand(cmd: PlushkinSlashCommandDef) {
      if (cmd.mode && onChangeAiMode) onChangeAiMode(cmd.mode);
      const prefix =
        activeSlashMatch && activeSlashMatch.start > 0 ? text.slice(0, activeSlashMatch.start) : "";
      const next = `${prefix}${cmd.command} `;
      setText(next);
      setCursorPos(next.length);
      setSlashDismissed(false);
      setSlashIndex(0);
      focusWithSelection(next.length);
    }

    const botAc = useBotCommandAutocomplete({
      botCommands,
      text,
      cursorPos,
      enabled: !editingMessage && !isPlushkinBotChat && !showSlashDropdown && !showMentionDropdown,
      setText,
      setCursorPos,
      textareaRef: textInputRef,
    });

    function handleEnterAction() {
      if (botAc.pickActive()) return;
      if (showSlashDropdown) {
        const picked =
          slashSuggestions[slashIndex % slashSuggestions.length] ?? slashSuggestions[0];
        if (picked) handleSelectSlashCommand(picked);
        return;
      }
      if (showMentionDropdown) {
        const picked =
          mentionSuggestions[mentionIndex % mentionSuggestions.length] ?? mentionSuggestions[0];
        if (picked) handleSelectMention(picked.insertName);
        return;
      }
      void handleSubmitForm();
    }

    useTextareaEnterSubmit(textInputRef, handleEnterAction, canPost && !isRecordingVoice);

    function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
      if (handleFormattingKeyDown(e) || botAc.handleKeyDown(e)) return;
      handleComposerTextareaKeyDown(e, {
        showSlashDropdown,
        slashCount: slashSuggestions.length,
        onStepSlash: (delta) =>
          setSlashIndex((p) => (p + delta + slashSuggestions.length) % slashSuggestions.length),
        onDismissSlash: () => setSlashDismissed(true),
        showMentionDropdown,
        mentionCount: mentionSuggestions.length,
        onStepMention: (delta) =>
          setMentionIndex(
            (p) => (p + delta + mentionSuggestions.length) % mentionSuggestions.length,
          ),
        onDismissMention: () => {
          if (activeMentionMatch) setDismissedMentionKey(activeMentionMatch.key);
        },
        editingMessage: Boolean(editingMessage),
        isTextEmpty: text === "",
        onCancelEdit,
        onRequestEditLastOwn,
        onEnterAction: handleEnterAction,
      });
    }

    function handleTextChange(e: ChangeEvent<HTMLTextAreaElement>) {
      const next = e.target.value;
      setText(next);
      setCursorPos(e.target.selectionStart ?? next.length);
      if (dismissedMentionKey) setDismissedMentionKey(null);
      if (slashDismissed) setSlashDismissed(false);
      if (!editingMessage) {
        if (next.trim().length > 0) emitTypingStart();
        else emitTypingStop();
      }
    }

    function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
      if (!canPost || !e.clipboardData?.items) return;
      const files = Array.from(e.clipboardData.items)
        .map((it) => (it.kind === "file" ? it.getAsFile() : null))
        .filter((f): f is File => Boolean(f));
      if (files.length > 0) {
        e.preventDefault();
        onQueueFiles(files, text);
      }
    }

    if (!canPost) {
      return (
        <div
          data-testid="chat-readonly-notice"
          className="flex items-center justify-center gap-2 border-t border-white/[0.06] bg-surface px-4 py-3 text-center text-xs text-slate-400"
        >
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>
            {readOnlyReason ||
              "В этом канале публиковать сообщения могут только администраторы (реакции и поиск доступны)"}
          </span>
        </div>
      );
    }

    const safeMentionIdx =
      mentionSuggestions.length > 0 ? mentionIndex % mentionSuggestions.length : 0;

    return (
      <div className="relative border-t border-white/[0.06] bg-surface">
        {hasSelection && !isRecordingVoice && !showMentionDropdown && !mediaPickerOpen && (
          <div className="absolute bottom-full left-3 z-25 mb-2 max-w-[calc(100%-1.5rem)]">
            <SelectionFormatBar
              onSelectAction={applyFormatAction}
              onOpenFullMenu={openMenuNearButton}
            />
          </div>
        )}
        {formattingOverlays}
        {mediaPickerOpen && (
          <div
            ref={mediaPickerWrapRef}
            className="absolute bottom-full left-3 z-30 mb-2 max-w-[calc(100%-1.5rem)]"
          >
            <Suspense fallback={null}>
              <EmojiStickerGifPicker
                open={mediaPickerOpen}
                onClose={() => setMediaPickerOpen(false)}
                token={token}
                isEmployee={isEmployee}
                onSelectEmoji={handleSelectEmoji}
                onSelectSticker={async (item) => {
                  if (await onSelectMediaItem("sticker", item)) setMediaPickerOpen(false);
                }}
                onSelectGif={async (item) => {
                  if (await onSelectMediaItem("gif", item)) setMediaPickerOpen(false);
                }}
                loadMediaLibrary={loadMediaLibrary}
                onUploadMedia={onUploadMediaLibraryItem}
              />
            </Suspense>
          </div>
        )}

        {showMentionDropdown && (
          <ComposerMentionDropdown
            items={mentionSuggestions}
            activeIndex={safeMentionIdx}
            onHover={setMentionIndex}
            onSelect={handleSelectMention}
          />
        )}

        {showSlashDropdown && activeSlashMatch && (
          <PlushkinSlashMenu
            query={activeSlashMatch.query}
            activeIndex={slashIndex}
            includeMeeting={inCall}
            onHoverIndex={setSlashIndex}
            onSelect={handleSelectSlashCommand}
          />
        )}

        {showAiModeBar && onChangeAiMode && (
          <PlushkinModeBar
            mode={aiMode}
            onChangeMode={onChangeAiMode}
            isDirectBotChat={isPlushkinBotChat}
            token={token}
            hasMessages={hasMessages}
            onResetContext={onResetPlushkinContext}
            resetting={resettingContext}
            compact={inCall}
            onOpenSlashMenu={() => {
              const prefix = isPlushkinBotChat || hasPlushkinMention ? "" : "@Плюшкин ";
              const next = `${prefix}/`;
              setText(next);
              setCursorPos(next.length);
              setSlashDismissed(false);
              setSlashIndex(0);
              focusWithSelection(next.length);
            }}
          />
        )}

        <ComposerReplyEditBanner
          editingMessage={editingMessage}
          replyTo={replyTo}
          onCancelEdit={onCancelEdit}
          onCancelReply={onCancelReply}
        />

        {uploading && (
          <div
            data-testid="upload-progress-bar"
            className="border-b border-white/[0.06] bg-surface px-4 py-2 text-xs text-sky-300"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Загрузка файла…</span>
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {uploadProgress}%
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                style={{ width: `${Math.max(4, Math.min(100, uploadProgress))}%` }}
                className="h-full rounded-full bg-sky-400 transition-all duration-150"
              />
            </div>
          </div>
        )}

        {isRecordingVoice ? (
          <VoiceRecordingBar
            recordingSeconds={recordingSeconds}
            liveWaveform={liveWaveform}
            onCancel={() => handleStopVoiceRecording(false)}
            onSend={() => handleStopVoiceRecording(true)}
          />
        ) : (
          <div className={inCall ? "px-3 py-2.5" : "px-3.5 sm:px-6 py-2.5"}>
            <form
              onSubmit={(e) => void handleSubmitForm(e)}
              className={`flex min-w-0 items-center gap-2 ${inCall ? "" : "mx-auto w-full max-w-[820px]"}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="*/*"
                data-testid="chat-file-input"
                onChange={(e) => {
                  const selected = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = "";
                  if (selected.length > 0) onQueueFiles(selected, text);
                }}
                className="hidden"
              />
              <div className="relative flex min-w-0 flex-1 items-center gap-1 rounded-2xl border border-line-strong bg-surface-elevated px-2 py-1 shadow-xs transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                {botAc.dropdown}
                {!isPlushkinBotChat && (
                  <button
                    type="button"
                    data-testid="chat-media-picker-btn"
                    disabled={uploading || sending}
                    onClick={() => setMediaPickerOpen((p) => !p)}
                    title="Эмодзи, стикеры и GIF"
                    aria-label="Эмодзи, стикеры и GIF"
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${mediaPickerOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
                  >
                    <Smile className="h-4 w-4" />
                  </button>
                )}
                {!inCall && !editingMessage && (
                  <div className="relative sm:hidden">
                    <button
                      type="button"
                      data-testid="composer-mobile-more-btn"
                      aria-expanded={mobileMoreOpen}
                      disabled={uploading || sending}
                      onClick={() => setMobileMoreOpen((v) => !v)}
                      title="Форматирование и опрос"
                      aria-label="Форматирование и опрос"
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${mobileMoreOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {mobileMoreOpen && (
                      <div className="animate-lsm-popover absolute bottom-full left-0 z-40 mb-2 w-44 rounded-xl border border-line-strong bg-surface p-1 text-xs text-fg shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-fg-muted" />
                          <span>Прикрепить файл</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            setMobileMoreOpen(false);
                            openMenuNearButton(e);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
                        >
                          <Type className="h-3.5 w-3.5 text-fg-muted" />
                          <span>Форматирование</span>
                        </button>
                        {allowPolls && isEmployee && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileMoreOpen(false);
                              onOpenPollModal();
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
                          >
                            <ChartBar className="h-3.5 w-3.5 text-fg-muted" />
                            <span>Создать опрос</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {!inCall && (
                  <button
                    type="button"
                    data-testid="composer-format-btn"
                    disabled={uploading || sending}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={openMenuNearButton}
                    title="Форматировать текст"
                    aria-label="Форматировать текст"
                    aria-expanded={formatMenuOpen}
                    className={`hidden sm:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${formatMenuOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
                  >
                    <Type className="h-4 w-4" />
                  </button>
                )}
                <textarea
                  ref={textInputRef}
                  rows={1}
                  enterKeyHint="send"
                  value={text}
                  onChange={handleTextChange}
                  onBlur={() => flushChatDraft(effectiveDraftKey)}
                  onClick={(e) => updateCursorFromTarget(e.currentTarget)}
                  onKeyUp={(e) => updateCursorFromTarget(e.currentTarget)}
                  onSelect={(e) => updateCursorFromTarget(e.currentTarget)}
                  onContextMenu={handleTextareaContextMenu}
                  onKeyDown={handleTextareaKeyDown}
                  onPaste={handleComposerPaste}
                  placeholder={
                    isPlushkinBotChat
                      ? "Спросите Плюшкина или введите / для команд…"
                      : "Написать в чат..."
                  }
                  className="min-h-[36px] max-h-32 w-full min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2 text-sm leading-5 text-fg placeholder:text-fg-muted focus:outline-none"
                />
                {botAc.triggerButton}
                {allowSchedule && isEmployee && !editingMessage && scheduledCount > 0 && (
                  <button
                    type="button"
                    data-testid="scheduled-messages-btn"
                    onClick={onOpenScheduledDrawer}
                    title={`Отложенные сообщения (${scheduledCount})`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/20"
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                    <span>{scheduledCount}</span>
                  </button>
                )}
                {allowSchedule &&
                  !isPlushkinBotChat &&
                  isEmployee &&
                  !editingMessage &&
                  text.trim().length > 0 && (
                    <button
                      type="button"
                      data-testid="schedule-open-btn"
                      disabled={uploading || sending || scheduling}
                      onClick={() => onOpenScheduleModal(text.trim())}
                      title="Отложить отправку"
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${scheduledCount > 0 ? "text-accent hover:bg-accent-soft" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
                    >
                      <Clock className="h-4 w-4" />
                    </button>
                  )}
                {allowPolls && !inCall && isEmployee && !editingMessage && (
                  <button
                    type="button"
                    data-testid="chat-poll-btn"
                    disabled={uploading || sending}
                    onClick={onOpenPollModal}
                    title="Создать опрос"
                    aria-label="Создать опрос"
                    className="hidden sm:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-tint-strong hover:text-fg disabled:opacity-40"
                  >
                    <ChartBar className="h-4 w-4" />
                  </button>
                )}
                {!editingMessage && (
                  <button
                    type="button"
                    data-testid="chat-upload-btn"
                    disabled={uploading || sending}
                    onClick={() => fileInputRef.current?.click()}
                    title="Прикрепить файл"
                    className={`${inCall ? "inline-flex" : "hidden sm:inline-flex"} h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-tint-strong hover:text-fg disabled:opacity-40`}
                  >
                    {uploading ? (
                      <Loader2 className="h-4 w-4 animate-spin text-accent" />
                    ) : (
                      <Paperclip className="h-4 w-4" />
                    )}
                  </button>
                )}
              </div>
              {inCall || editingMessage || text.trim().length > 0 ? (
                <button
                  type="submit"
                  disabled={sending || uploading || !text.trim()}
                  onContextMenu={(e) => {
                    if (!isEmployee || editingMessage) return;
                    e.preventDefault();
                    onOpenScheduleModal(text.trim());
                  }}
                  title={
                    editingMessage ? "Сохранить изменения" : "Отправить (правый клик — отложить)"
                  }
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${!text.trim() ? "border border-line bg-tint text-fg-muted cursor-not-allowed" : editingMessage ? "bg-amber-500 text-white shadow-md shadow-amber-500/20 hover:bg-amber-400" : "bg-accent text-white shadow-md shadow-sky-500/20 hover:bg-accent-hover"}`}
                >
                  {editingMessage ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="voice-record-btn"
                  disabled={sending || uploading}
                  onClick={() => void handleStartVoiceRecording()}
                  title="Записать голосовое сообщение"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface-elevated text-fg-secondary transition hover:border-accent hover:bg-accent hover:text-white active:scale-95 disabled:opacity-35"
                >
                  <Mic className="h-4 w-4" />
                </button>
              )}
            </form>
          </div>
        )}
      </div>
    );
  },
);
