import { Ionicons } from "@expo/vector-icons";
import {
  type BotQuickActionButton,
  type ChatMessageDTO,
  type ComposerBotCommand,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type MessageFormatDTO,
  type PlushkinResponseMode,
  toggleCommandPrefix,
  type UserRole,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, Pressable, Text, View } from "react-native";
import type { useMobilePlushkinChat } from "../../hooks/useMobilePlushkinChat";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";
import type { MobileSocket } from "../../socket";
import { useAppTheme } from "../../theme";
import { createThemedStyles, hasClipboardImage, subscribeClipboardChanges } from "../../ui";
import { ChatComposer } from "../ChatComposer";
import { MobileFormattingModal } from "../MobileFormattingModal";
import { AttachmentComposerModal } from "./AttachmentComposerModal";
import { BotCommandAutocompleteBar } from "./BotCommandAutocompleteBar";
import { ChatDetailComposerOverlays } from "./ChatDetailChrome";
import { EmojiStickerGifSheet } from "./EmojiStickerGifSheet";
import { MobileBotQuickActionsBar } from "./MobileBotQuickActionsBar";
import { MobileRichMessageEditorModal } from "./MobileRichMessageEditorModal";
import { ScheduleMessageModal } from "./ScheduleMessageModal";
import { useChatComposerState } from "./useChatComposerState";
import type { useChatDetailUIState } from "./useChatDetailUIState";
import type { useChatMediaAndActions } from "./useChatMediaAndActions";

/** Imperative bridge so parent feed/sheets trigger composer actions without subscribing to `text`. */
export interface ChatComposerBridge {
  setReplyTo: (msg: ChatMessageDTO | null, quoteText?: string | null) => void;
  startEdit: (msg: ChatMessageDTO) => void;
  clearIfTargetDeleted: (ids: Set<string>) => void;
  setSending: Dispatch<SetStateAction<boolean>>;
  sendTextMessage: (
    rawContent?: string,
    modeOverride?: PlushkinResponseMode,
    formattingOverride?: MessageFormatDTO | null,
  ) => Promise<void>;
}

/**
 * Isolated composer subtree owning `useChatComposerState` and composer-coupled modals.
 * Keeping draft text state here prevents `ChatDetailBody` and `ChatDetailFeed` from
 * re-rendering on every keystroke.
 */
export function ChatDetailComposerSection(p: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  socket: MobileSocket | null;
  currentUserId: string;
  currentUserRole: UserRole;
  members: ConversationMemberDTO[];
  threadRootPost?: ChatMessageDTO;
  topicId?: string;
  isTopicClosed?: boolean;
  botCommands: readonly ComposerBotCommand[];
  botQuickActions: readonly BotQuickActionButton[];
  isPlushkinBotChat: boolean;
  isThread: boolean;
  canPost: boolean;
  myRole: ConversationSummaryDTO["myRole"];
  isChatMuted: boolean;
  chatMuteBanner: string | null;
  scheduledCount: number;
  hasMessages: boolean;
  liveRootPost?: ChatMessageDTO;
  setMessages: Dispatch<SetStateAction<ChatMessageDTO[]>>;
  refreshScheduled: (convId?: string) => Promise<void>;
  scheduleScrollEnd: (ms?: number, animated?: boolean) => void;
  hasNewerRef?: { current: boolean };
  jumpToLatest?: () => Promise<void>;
  selectionBar?: React.ReactNode;
  onError: (msg: string) => void;
  composerRef: MutableRefObject<ChatComposerBridge | null>;
  replyRef: MutableRefObject<ChatMessageDTO | null>;
  replyQuoteRef: MutableRefObject<string | null>;
  media: ReturnType<typeof useChatMediaAndActions>;
  ui: ReturnType<typeof useChatDetailUIState>;
  plushkin: ReturnType<typeof useMobilePlushkinChat>;
}) {
  const { media, ui, plushkin, conversation, composerRef, replyRef, replyQuoteRef } = p;
  const s = useClipBarStyles();
  const { colors } = useAppTheme();
  const isGuest = p.currentUserRole === "guest";
  const [richSeed, setRichSeed] = useState<{ text: string; files: StagedMediaFile[] } | null>(null);
  const [sendingQuick, setSendingQuick] = useState(false);
  const [clipboardHasImg, setClipboardHasImg] = useState(false);
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { setRichEditorOpen } = ui;
  useEffect(() => {
    setRichEditorOpen(Boolean(richSeed));
  }, [richSeed, setRichEditorOpen]);
  useEffect(() => () => setRichEditorOpen(false), [setRichEditorOpen]);

  const refreshClipboardImage = useCallback(() => {
    void hasClipboardImage().then(setClipboardHasImg);
  }, []);

  useEffect(() => {
    refreshClipboardImage();
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubClip = subscribeClipboardChanges(refreshClipboardImage);
    const sub = AppState.addEventListener("change", (st) => {
      if (st !== "active") return;
      if (resumeTimer) clearTimeout(resumeTimer);
      // Wait for Android window focus before probing clipboard to avoid background focus denials.
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        refreshClipboardImage();
      }, 350);
    });
    return () => {
      if (resumeTimer) clearTimeout(resumeTimer);
      unsubClip();
      sub.remove();
    };
  }, [refreshClipboardImage]);

  const deferOpenRichEditor = (next: { text: string; files: StagedMediaFile[] }) => {
    if (handoffTimerRef.current) clearTimeout(handoffTimerRef.current);
    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null;
      setRichSeed(next);
    }, 180);
  };

  useEffect(
    () => () => {
      if (handoffTimerRef.current) clearTimeout(handoffTimerRef.current);
    },
    [],
  );

  const composer = useChatComposerState({
    serverUrl: p.serverUrl,
    token: p.token,
    conversation,
    socket: p.socket,
    currentUserRole: p.currentUserRole,
    threadRootPost: p.threadRootPost,
    topicId: p.topicId,
    botCommands: p.botCommands,
    aiMode: plushkin.aiMode,
    setMessages: p.setMessages,
    refreshScheduled: p.refreshScheduled,
    scheduleScrollEnd: p.scheduleScrollEnd,
    hasNewerRef: p.hasNewerRef,
    jumpToLatest: p.jumpToLatest,
    onError: p.onError,
  });

  replyRef.current = composer.replyTo;
  replyQuoteRef.current = composer.replyQuote;
  composerRef.current = {
    setReplyTo: (msg, quoteText) => {
      replyRef.current = msg;
      replyQuoteRef.current = msg && quoteText?.trim() ? quoteText.trim() : null;
      composer.handleSetReplyTo(msg, quoteText);
    },
    startEdit: composer.startEdit,
    clearIfTargetDeleted: composer.clearIfTargetDeleted,
    setSending: composer.setSending,
    sendTextMessage: composer.sendTextMessage,
  };

  useEffect(
    () => () => {
      composerRef.current = null;
      replyRef.current = null;
    },
    [composerRef, replyRef],
  );

  const selectedText = composer.text.slice(
    Math.min(composer.selection.start, composer.selection.end),
    Math.max(composer.selection.start, composer.selection.end),
  );
  const isThreadCommentsBlocked = Boolean(
    p.isThread && (conversation.commentsEnabled === false || Boolean(p.liveRootPost?.deletedAt)),
  );
  const canShowBotQuickActions =
    p.canPost &&
    !p.isChatMuted &&
    !isThreadCommentsBlocked &&
    !composer.editingMessage &&
    !media.recordingVoice &&
    !p.isPlushkinBotChat &&
    p.botQuickActions.length > 0;

  const handleTriggerBotQuickAction = (action: BotQuickActionButton) => {
    if (action.mode === "send") {
      if (composer.sending || sendingQuick) return;
      setSendingQuick(true);
      void composer.sendTextMessage(action.command).finally(() => setSendingQuick(false));
      return;
    }
    if (action.mode === "toggle_prefix") {
      const { nextText } = toggleCommandPrefix(composer.text, action.command);
      composer.handleApplyBotText(nextText);
      return;
    }
    composer.handleApplyBotText(action.insertText ?? `${action.command} `);
  };

  return (
    <>
      {p.selectionBar ?? (
        <>
          <ChatDetailComposerOverlays
            serverUrl={p.serverUrl}
            token={p.token}
            conversationId={conversation.id}
            currentUserId={p.currentUserId}
            currentUserRole={p.currentUserRole}
            members={p.members}
            isPlushkinBotChat={p.isPlushkinBotChat}
            text={composer.text}
            autocompleteTrigger={composer.autocompleteTrigger}
            aiProgress={plushkin.aiProgress}
            aiMode={plushkin.aiMode}
            hasMessages={p.hasMessages}
            resettingContext={plushkin.resettingContext}
            onStopAi={plushkin.handleStop}
            onSelectMention={composer.handleSelectMention}
            onSelectSlash={composer.handleSelectSlash}
            onDismissSlash={composer.dismissSlashTrigger}
            onChangeAiMode={plushkin.setAiMode}
            onResetAiContext={() => void plushkin.handleResetContext()}
            onOpenSlash={composer.handleOpenSlashButton}
          />

          <BotCommandAutocompleteBar
            items={composer.botCommandItems}
            onSelect={composer.handleSelectBotCommand}
          />

          {canShowBotQuickActions ? (
            <MobileBotQuickActionsBar
              actions={p.botQuickActions}
              text={composer.text}
              busy={composer.sending || sendingQuick}
              onTrigger={handleTriggerBotQuickAction}
            />
          ) : null}

          {clipboardHasImg &&
          p.canPost &&
          !p.isChatMuted &&
          !isThreadCommentsBlocked &&
          !p.isTopicClosed ? (
            <View style={s.clipBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Вставить фото из буфера"
                onPress={() => {
                  setClipboardHasImg(false);
                  void media.stagePickedFiles("clipboard");
                }}
                style={({ pressed }) => [s.clipBtn, pressed && { opacity: 0.78 }]}
              >
                <Ionicons name="clipboard-outline" size={14} color={colors.primary} />
                <Text style={s.clipTxt}>Вставить фото из буфера</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="Скрыть подсказку буфера"
                onPress={() => setClipboardHasImg(false)}
                style={s.clipDismiss}
              >
                <Ionicons name="close" size={14} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : null}

          <ChatComposer
            conversationId={conversation.id}
            allUploadJobs={media.uploadJobs}
            canPost={p.canPost}
            canSchedule={!isGuest}
            scheduledCount={p.scheduledCount}
            isChatMuted={p.isChatMuted}
            chatMuteBanner={p.chatMuteBanner}
            isTopicClosed={p.isTopicClosed}
            isThreadCommentsBlocked={isThreadCommentsBlocked}
            myRole={p.myRole}
            editingMessage={composer.editingMessage}
            replyTo={composer.replyTo}
            replyQuote={composer.replyQuote}
            isThread={p.isThread}
            isPlushkinChat={p.isPlushkinBotChat}
            onOpenBotCommands={
              p.botCommands.length > 0 && !p.isPlushkinBotChat
                ? composer.handleOpenBotCommands
                : undefined
            }
            recordingVoice={media.recordingVoice}
            hasFailedVoice={Boolean(media.failedVoice)}
            recorder={media.recorder}
            voiceStartMsRef={media.voiceStartMsRef}
            voiceSamplesRef={media.voiceSamplesRef}
            sending={composer.sending}
            text={composer.text}
            hasTextSelection={composer.selection.start !== composer.selection.end}
            forcedSelection={composer.forcedSelection}
            inputRef={composer.inputRef}
            onCancelEdit={composer.cancelEdit}
            onClearReply={() => composer.handleSetReplyTo(null)}
            onCancelVoice={() => void media.cancelVoiceRecording()}
            onSendVoice={() => void media.sendVoiceRecording()}
            onRetryFailedVoice={() => void media.retryFailedVoice()}
            onDiscardFailedVoice={media.discardFailedVoice}
            onApplyFormat={composer.handleApplyFormat}
            onOpenFormatModal={ui.setFormatModalSubView}
            onOpenRichEditor={() => setRichSeed({ text: composer.text, files: [] })}
            onOpenEmojiSheet={() => ui.setEmojiSheetOpen(true)}
            onOpenSchedule={() => ui.setScheduleModalOpen(true)}
            onOpenScheduledDrawer={() => ui.setScheduledDrawerOpen(true)}
            onOpenAttach={() => ui.setAttachOpen(true)}
            onPickImage={() => void media.stagePickedFiles("gallery")}
            onChangeText={composer.handleChangeText}
            onSelectionChange={composer.setSelection}
            onClearForcedSelection={composer.clearForcedSelection}
            onSend={() => void composer.sendTextMessage()}
            onStartVoice={() => void media.startVoiceRecording()}
          />
        </>
      )}

      <EmojiStickerGifSheet
        visible={ui.emojiSheetOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        currentUserRole={p.currentUserRole}
        onClose={() => ui.setEmojiSheetOpen(false)}
        onSelectEmoji={composer.handleInsertEmoji}
        onBackspaceEmoji={composer.handleBackspaceEmoji}
        onSelectMedia={(kind, item) => void composer.sendMediaItem(kind, item)}
      />

      <AttachmentComposerModal
        visible={media.attachmentComposerOpen}
        files={media.stagedFiles}
        initialCaption={composer.text}
        compressImages={media.compressImages}
        onChangeCompressImages={media.setCompressImages}
        onRemoveFile={(id) => media.setStagedFiles((prev) => prev.filter((f) => f.id !== id))}
        onAddMore={(src) => void media.stagePickedFiles(src)}
        onOpenRichEditor={(cap, files) => {
          media.setAttachmentComposerOpen(false);
          media.setStagedFiles([]);
          deferOpenRichEditor({ text: cap, files });
        }}
        onSend={(caption, formatting) => {
          media.sendStagedFiles(caption, formatting);
          composer.clearComposerAfterSend();
        }}
        onClose={() => {
          media.setAttachmentComposerOpen(false);
          media.setStagedFiles([]);
        }}
      />

      <ScheduleMessageModal
        visible={ui.scheduleModalOpen}
        messagePreview={composer.text}
        onClose={() => ui.setScheduleModalOpen(false)}
        onConfirm={composer.handleScheduleMessage}
      />

      <MobileFormattingModal
        visible={Boolean(ui.formatModalSubView)}
        initialSubView={ui.formatModalSubView ?? "menu"}
        selectedText={selectedText}
        onClose={() => ui.setFormatModalSubView(null)}
        onOpenRichEditor={() => {
          ui.setFormatModalSubView(null);
          deferOpenRichEditor({ text: composer.text, files: [] });
        }}
        onApplyAction={composer.handleApplyFormat}
        onInsertLink={composer.handleInsertLink}
        onInsertDate={composer.handleInsertDate}
      />

      <MobileRichMessageEditorModal
        visible={Boolean(richSeed)}
        initialText={richSeed?.text ?? ""}
        initialFiles={richSeed?.files ?? []}
        compressImages={media.compressImages}
        onChangeCompressImages={media.setCompressImages}
        onPickFiles={media.pickFilesOnly}
        onClose={() => setRichSeed(null)}
        onSend={({ content, files, formatting }) => {
          setRichSeed(null);
          if (files.length > 0) {
            media.sendStagedFiles(content, formatting, files);
            composer.clearComposerAfterSend();
          } else if (content.trim()) {
            void composer.sendTextMessage(content.trim(), undefined, formatting);
          }
        }}
      />
    </>
  );
}

const useClipBarStyles = createThemedStyles((c) => ({
  clipBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    gap: 8,
  },
  clipBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: c.primarySurface,
  },
  clipTxt: { fontSize: 12, fontWeight: "700", color: c.primary },
  clipDismiss: { padding: 4 },
}));
