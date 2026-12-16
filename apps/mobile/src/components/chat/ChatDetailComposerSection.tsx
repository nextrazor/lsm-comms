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
  useEffect,
  useState,
} from "react";
import type { useMobilePlushkinChat } from "../../hooks/useMobilePlushkinChat";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";
import type { MobileSocket } from "../../socket";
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
  onError: (msg: string) => void;
  composerRef: MutableRefObject<ChatComposerBridge | null>;
  replyRef: MutableRefObject<ChatMessageDTO | null>;
  replyQuoteRef: MutableRefObject<string | null>;
  media: ReturnType<typeof useChatMediaAndActions>;
  ui: ReturnType<typeof useChatDetailUIState>;
  plushkin: ReturnType<typeof useMobilePlushkinChat>;
}) {
  const { media, ui, plushkin, conversation, composerRef, replyRef, replyQuoteRef } = p;
  const isGuest = p.currentUserRole === "guest";
  const [richSeed, setRichSeed] = useState<{ text: string; files: StagedMediaFile[] } | null>(null);
  const [sendingQuick, setSendingQuick] = useState(false);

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
    startEdit: (msg) => {
      composer.setEditingMessage(msg);
      composer.setText(msg.content);
    },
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
        onDismissSlash={() => composer.handleChangeText("")}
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
        recorder={media.recorder}
        voiceStartMsRef={media.voiceStartMsRef}
        voiceSamplesRef={media.voiceSamplesRef}
        sending={composer.sending}
        text={composer.text}
        hasTextSelection={composer.selection.start !== composer.selection.end}
        forcedSelection={composer.forcedSelection}
        inputRef={composer.inputRef}
        onCancelEdit={() => {
          composer.setEditingMessage(null);
          composer.setText("");
        }}
        onClearReply={() => composer.handleSetReplyTo(null)}
        onCancelVoice={() => void media.cancelVoiceRecording()}
        onSendVoice={() => void media.sendVoiceRecording()}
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
          setRichSeed({ text: cap, files });
        }}
        onSend={(caption, formatting) => {
          media.sendStagedFiles(caption, formatting);
          composer.setText("");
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
        onOpenRichEditor={() => setRichSeed({ text: composer.text, files: [] })}
        onApplyAction={composer.handleApplyFormat}
        onInsertLink={composer.handleInsertLink}
        onInsertDate={composer.handleInsertDate}
      />

      <MobileRichMessageEditorModal
        visible={Boolean(richSeed)}
        initialText={richSeed?.text ?? ""}
        initialFiles={richSeed?.files ?? []}
        onPickFiles={media.pickFilesOnly}
        onClose={() => setRichSeed(null)}
        onSend={({ content, files, formatting }) => {
          setRichSeed(null);
          if (files.length > 0) {
            media.sendStagedFiles(content, formatting, files);
            composer.setText("");
          } else if (content.trim()) {
            void composer.sendTextMessage(content.trim(), undefined, formatting);
          }
        }}
      />
    </>
  );
}
