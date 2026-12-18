import {
  type AiMessageFeedback,
  type AttachmentDTO,
  analyzeEmojiOnlyMessage,
  type ChatMessageDTO,
  type ConversationType,
  getAutomatedSenderBadge,
  getBubbleStackPosition,
  getMessageQuickReactions,
  isFeedbackTicketPostMessage,
  isPlushkinAiMessage,
  isRedundantAttachmentCaption,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  parseFeedbackPostStatus,
  QUICK_CHAT_REACTIONS,
} from "@lsm/shared/client";
import {
  Ban,
  Bot,
  Check,
  CheckCheck,
  Forward,
  Phone,
  PhoneMissed,
  Pin,
  Quote,
  Reply,
  Sparkles,
} from "lucide-react";
import { Fragment, type MouseEvent, memo } from "react";
import { useMessageTouchGestures } from "../../hooks/useMessageTouchGestures";
import { botAvatarStyle } from "../../lib/botAvatarTint";
import { formatDateSeparator, getSenderNameColor } from "../../lib/uiHelpers";
import { EmojiGlyph, JumboEmojiCluster } from "../EmojiRenderer";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";
import { formatMessagePreview, formatTimeHHMM, parseMediaContent } from "./chatUtils";
import { FeedbackPostControls } from "./FeedbackPostControls";
import { ChatLibraryMediaFigure } from "./MediaLibraryItemModal";
import type { MessageContextMenuTarget } from "./MessageContextMenu";
import { MessageDiscussionFooter } from "./MessageDiscussionFooter";
import { MessageHoverActions } from "./MessageHoverActions";
import { MessageReactionPicker } from "./MessageReactionPicker";
import { PlushkinAiFooterActions, PlushkinAiHeaderMeta } from "./PlushkinAiBlocks";
import { PollCard } from "./PollCard";
import { RichMessageBody } from "./RichMessageBody";

/** Native browser menu stays available for links, form fields and media controls. */
const NATIVE_MENU_SELECTOR = "a[href], input, textarea, [contenteditable='true']";
// Message text stays natively selectable: double-click there selects a word, never replies.
const NO_DBLCLICK_REPLY_SELECTOR = `${NATIVE_MENU_SELECTOR}, [data-message-text], video, audio, button, img, pre, code, [role='slider']`;

export interface MessageRowProps {
  msg: ChatMessageDTO;
  token: string;
  currentUserId?: string;
  currentUserName?: string;
  senderAvatarUrl?: string | null;
  senderStatusEmoji?: string | null;
  senderStatusText?: string | null;
  isEmployee: boolean;
  canPost: boolean;
  canModerate: boolean;
  conversationType?: ConversationType;
  commentsEnabled?: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (messageId: string) => void;
  onOpenDiscussion?: (msg: ChatMessageDTO) => void;
  isSamePrev: boolean;
  isSameNext: boolean;
  showDateSeparator: boolean;
  isHighlighted: boolean;
  isReactionPickerOpen: boolean;
  isReadByPeer: boolean;
  animateEntrance?: boolean;
  onReply: (msg: ChatMessageDTO) => void;
  onToggleReactionPicker: (messageId: string) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onOpenPinDialog: (msg: ChatMessageDTO) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onDelete: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onVotePoll: (
    pollId: string,
    optionIds: string[],
    mode?: "toggle" | "replace",
  ) => Promise<void> | void;
  onMediaLoad: () => void;
  onOpenUserProfile?: (userId: string) => void;
  isLatestAi?: boolean;
  isPlushkinBotChat?: boolean;
  isFeedbackChannel?: boolean;
  onSendAiFollowUp?: (prompt: string) => void;
  onRegenerateAi?: (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => void;
  onAiFeedback?: (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => void;
  onSwitchAiVersion?: (msg: ChatMessageDTO, versionIndex: number) => void;
  /** Opt-in Telegram UX: right-click / long-press menu, double-click reply and swipe-to-reply. */
  onOpenContextMenu?: (target: MessageContextMenuTarget) => void;
}

export const MessageRow = memo(function MessageRow({
  msg,
  token,
  currentUserId,
  currentUserName,
  senderAvatarUrl,
  senderStatusEmoji,
  senderStatusText,
  isEmployee,
  canPost,
  canModerate,
  conversationType,
  commentsEnabled = false,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  onOpenDiscussion,
  isSamePrev,
  isSameNext,
  showDateSeparator,
  isHighlighted,
  isReactionPickerOpen,
  isReadByPeer,
  animateEntrance = false,
  onReply,
  onToggleReactionPicker,
  onToggleReaction,
  onOpenPinDialog,
  onEdit,
  onDelete,
  onForward,
  onJumpToMessage,
  onOpenLightbox,
  onVotePoll,
  onMediaLoad,
  onOpenUserProfile,
  isLatestAi = false,
  isPlushkinBotChat = false,
  isFeedbackChannel = false,
  onSendAiFollowUp,
  onRegenerateAi,
  onAiFeedback,
  onSwitchAiVersion,
  onOpenContextMenu,
}: MessageRowProps) {
  const isServiceRow = msg.type === "system" || msg.type === "call_log";
  const canContext =
    Boolean(onOpenContextMenu) && !selectionMode && !msg.deletedAt && !isServiceRow;
  const touch = useMessageTouchGestures({
    enabled: canContext,
    onLongPress: (point) => onOpenContextMenu?.({ msg, point, source: "touch" }),
    onSwipeReply: canPost ? () => onReply(msg) : undefined,
  });
  const handleContextMenu = (e: MouseEvent<HTMLElement>) => {
    if (touch.isContextMenuSuppressed()) {
      e.preventDefault();
      return;
    }
    if (!canContext || (e.target as HTMLElement).closest(NATIVE_MENU_SELECTOR)) return;
    e.preventDefault();
    const sel = window.getSelection();
    const selected =
      sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)
        ? sel.toString().trim()
        : "";
    const rect = e.currentTarget.getBoundingClientRect();
    const viaKeyboard = e.clientX === 0 && e.clientY === 0;
    const point = viaKeyboard
      ? { x: rect.left + rect.width / 2, y: rect.top + 12 }
      : { x: e.clientX, y: e.clientY };
    onOpenContextMenu?.({ msg, point, selectedText: selected || undefined });
  };
  const handleDoubleClick = (e: MouseEvent<HTMLElement>) => {
    if (!canContext || !canPost || (e.target as HTMLElement).closest(NO_DBLCLICK_REPLY_SELECTOR))
      return;
    if (window.getSelection()?.toString().trim()) return;
    onReply(msg);
  };

  const dateLabel = showDateSeparator ? formatDateSeparator(msg.createdAt) : "";
  const datePill =
    showDateSeparator && dateLabel ? (
      <div className="pointer-events-none my-2 flex justify-center">
        <span className="rounded-full border border-line-strong/80 bg-surface/95 px-3 py-0.5 text-[11px] font-medium text-fg-secondary shadow-xs backdrop-blur-xs">
          {dateLabel}
        </span>
      </div>
    ) : null;
  const enterCls = animateEntrance ? "animate-lsm-msg-in" : "";

  if (isServiceRow) {
    return (
      <Fragment>
        {datePill}
        <div
          data-message-id={msg.id}
          className={`lsm-message-row my-2 flex justify-center ${enterCls}`}
        >
          {msg.type === "system" ? (
            <div className="rounded-full bg-surface/80 px-3.5 py-1 text-center text-xs text-fg-muted shadow-xs backdrop-blur-xs">
              {msg.content}
            </div>
          ) : (
            <div
              data-testid="chat-call-log"
              className="inline-flex items-center gap-2 rounded-full bg-surface/80 px-3.5 py-1 text-xs text-fg-muted shadow-xs backdrop-blur-xs"
            >
              {/пропущен|отклонен|отклонён|отменен|отменён/i.test(msg.content) ? (
                <PhoneMissed className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-400" />
              ) : (
                <Phone className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
              )}
              <span>{msg.content}</span>
              <span className="text-[11px] text-fg-dim">{formatTimeHHMM(msg.createdAt)}</span>
            </div>
          )}
        </div>
      </Fragment>
    );
  }

  // Plushkin only (AI meta / summaries); Bot API bots render like humans with a "бот" badge.
  const isAi = isPlushkinAiMessage(msg) || (isPlushkinBotChat && msg.senderRole === "ai_agent");
  const isBot = !isAi && msg.senderRole === "ai_agent";
  const isGuest = msg.senderRole === "guest";
  const isOwnById = Boolean(currentUserId && msg.senderId && msg.senderId === currentUserId);
  const isOutgoing =
    !isAi &&
    (currentUserId && msg.senderId
      ? msg.senderId === currentUserId
      : Boolean(currentUserName && msg.senderName === currentUserName));
  const isDeleted = Boolean(msg.deletedAt);
  const canEdit = !isDeleted && isOwnById && msg.type === "text" && canPost;
  const canDelete = !isDeleted && Boolean(currentUserId) && (isOwnById || canModerate);
  const canForward = !isDeleted && Boolean(currentUserId);
  const hasQuickActions =
    !selectionMode && !isDeleted && (canPost || isEmployee || canEdit || canDelete || canForward);
  const showDiscussionFooter =
    conversationType === "channel" &&
    !msg.threadRootId &&
    !isDeleted &&
    Boolean(onOpenDiscussion) &&
    (Boolean(commentsEnabled) || (msg.commentCount ?? 0) > 0);
  const commentCount = msg.commentCount ?? 0;
  const recentAuthors = msg.recentCommentAuthors ?? [];
  const attachments = isDeleted ? [] : (msg.attachments ?? []);
  const reactions = msg.reactions ?? [];
  const isSticker = !isDeleted && msg.type === "sticker";
  const isGif = !isDeleted && msg.type === "gif";
  const isPoll = !isDeleted && msg.type === "poll" && Boolean(msg.poll);
  const mediaPayload = isSticker || isGif ? parseMediaContent(msg.content) : null;
  const isFramelessSticker = isSticker && Boolean(mediaPayload);
  const emojiOnly =
    !isDeleted && !isSticker && !isGif && !isPoll && !isAi && attachments.length === 0
      ? analyzeEmojiOnlyMessage(msg.content)
      : null;
  const isFramelessJumboEmoji = Boolean(emojiOnly?.isJumbo);
  const isFrameless = isFramelessSticker || isFramelessJumboEmoji;
  const isRedundantAttachmentName = isRedundantAttachmentCaption({
    type: msg.type,
    content: msg.content,
    attachments,
  });
  const isPinnedAnywhere = !isDeleted && Boolean(msg.pinnedAt || msg.personalPinnedAt);
  const timeLabel = formatTimeHHMM(msg.createdAt);
  const spacingClass = isSamePrev ? "lsm-msg-row-grouped" : "lsm-msg-row-group-start";
  const bubbleSurfaceClass = `${isAi ? "lsm-bubble-ai" : isOutgoing ? "lsm-bubble-out" : "lsm-bubble-in"} lsm-bubble-${getBubbleStackPosition(isSamePrev, isSameNext)}`;
  const automatedBadge = isAi ? "AI" : getAutomatedSenderBadge(msg);
  const effectiveSenderAvatar =
    senderAvatarUrl !== undefined ? senderAvatarUrl : (msg.senderAvatarUrl ?? null);
  const effectiveSenderEmoji =
    senderStatusEmoji !== undefined ? senderStatusEmoji : (msg.senderStatusEmoji ?? null);
  const effectiveSenderStatusText =
    senderStatusText !== undefined ? senderStatusText : (msg.senderStatusText ?? null);
  const canOpenProfile = Boolean(!isAi && msg.senderId && onOpenUserProfile);

  const quickActionsPill = hasQuickActions ? (
    <MessageHoverActions
      msg={msg}
      isEmployee={isEmployee}
      canPost={canPost}
      canForward={canForward}
      canEdit={canEdit}
      canDelete={canDelete}
      isPinnedAnywhere={isPinnedAnywhere}
      isPlushkinBotChat={isPlushkinBotChat}
      onReply={onReply}
      onToggleReactionPicker={onToggleReactionPicker}
      onOpenPinDialog={onOpenPinDialog}
      onForward={onForward}
      onEdit={onEdit}
      onDelete={onDelete}
    />
  ) : null;

  const isFeedbackPost = Boolean(isFeedbackChannel && isFeedbackTicketPostMessage(msg));
  const feedbackStatus = isFeedbackPost ? parseFeedbackPostStatus(msg.content) : null;
  const reactionPickerPopover =
    isReactionPickerOpen && isEmployee && !isDeleted ? (
      <MessageReactionPicker
        messageId={msg.id}
        isOutgoing={isOutgoing}
        quickReactions={getMessageQuickReactions({
          isFeedbackPost,
          defaultReactions: QUICK_CHAT_REACTIONS,
        })}
        onToggleReaction={onToggleReaction}
        onDismiss={() => onToggleReactionPicker(msg.id)}
      />
    ) : null;

  const reactionPills =
    !isDeleted && reactions.length > 0 ? (
      <div
        className={`mt-2 flex flex-wrap gap-1.5 ${isFrameless && isOutgoing ? "justify-end" : ""}`}
      >
        {reactions.map((r) => (
          <button
            key={r.emoji}
            type="button"
            data-testid="reaction-pill"
            title={r.users.join(", ")}
            disabled={!isEmployee}
            onClick={() => onToggleReaction(msg.id, r.emoji)}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors disabled:cursor-default ${r.reactedByMe ? (isOutgoing ? "lsm-reaction-active-out font-semibold" : "border-accent/55 bg-accent-soft text-accent font-semibold") : "border-line-strong bg-tint text-fg-secondary hover:bg-tint-strong"}`}
          >
            <EmojiGlyph emoji={r.emoji} size={18} animated />
            <span className="text-[11px] font-medium tabular-nums">{r.count}</span>
          </button>
        ))}
      </div>
    ) : null;

  const readTick = isOutgoing ? (
    isReadByPeer ? (
      <span title="Прочитано">
        <CheckCheck
          data-testid="read-receipt-double"
          className="lsm-tick-read h-3.5 w-3.5"
          aria-label="Прочитано"
        />
      </span>
    ) : (
      <span title="Отправлено">
        <Check data-testid="read-receipt-single" className="h-3.5 w-3.5" aria-label="Отправлено" />
      </span>
    )
  ) : null;

  const discussionFooter = showDiscussionFooter ? (
    <MessageDiscussionFooter
      token={token}
      isOutgoing={isOutgoing}
      commentCount={commentCount}
      recentAuthors={recentAuthors}
      onOpen={() => onOpenDiscussion?.(msg)}
    />
  ) : null;

  const senderHeader =
    !isOutgoing && !isSamePrev ? (
      <div
        className={`mb-1 flex flex-wrap items-center gap-1.5 text-xs font-medium ${isFramelessSticker ? "px-1" : ""}`}
      >
        {isAi && (
          <Sparkles
            className={`h-3.5 w-3.5 ${isFramelessSticker ? "text-indigo-500 dark:text-indigo-400" : "text-indigo-600 dark:text-indigo-300"}`}
          />
        )}
        {!isFramelessSticker && canOpenProfile ? (
          <button
            type="button"
            onClick={() => onOpenUserProfile?.(msg.senderId!)}
            className={`hover:underline ${getSenderNameColor(msg.senderName)}`}
          >
            {msg.senderName}
          </button>
        ) : (
          <span className={isAi ? "text-indigo-300" : getSenderNameColor(msg.senderName)}>
            {msg.senderName}
          </span>
        )}
        {!isFramelessSticker && !isAi && !automatedBadge && effectiveSenderEmoji && (
          <StatusEmojiBadge
            emoji={effectiveSenderEmoji}
            statusText={effectiveSenderStatusText}
            className="text-xs"
            testId="message-sender-status-emoji"
          />
        )}
        {automatedBadge && (
          <span data-testid="message-sender-bot-badge" className="lsm-chip-bot">
            {automatedBadge}
          </span>
        )}
        {isGuest && (
          <span className="rounded bg-amber-500/20 px-1.5 py-0.25 text-[10px] text-amber-300">
            Внешний
          </span>
        )}
      </div>
    ) : null;

  const forwardedHeader = msg.forwardedFrom ? (
    <div
      data-testid="forwarded-from-header"
      className={
        isFramelessSticker
          ? "mb-1 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-slate-100"
          : "mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-sky-700 dark:text-sky-200"
      }
    >
      <Forward className="h-3 w-3 shrink-0" />
      <span className="truncate">
        Переслано от {msg.forwardedFrom.senderName}
        {msg.forwardedFrom.chatTitle ? ` · ${msg.forwardedFrom.chatTitle}` : ""}
      </span>
    </div>
  ) : null;

  const replyQuote = msg.replyTo ? (
    <button
      type="button"
      data-testid={msg.replyTo.quoteText ? "reply-partial-quote" : "reply-quote"}
      onClick={() => onJumpToMessage(msg.replyTo!.id)}
      className={
        isFramelessSticker
          ? "relative mb-1.5 block max-w-[240px] overflow-hidden rounded-lg bg-surface/90 py-1.5 pl-3 pr-2.5 text-left text-xs shadow-sm transition-colors hover:bg-surface-hover"
          : `relative mb-2 block w-full overflow-hidden rounded-lg py-1.5 pl-3 pr-2.5 text-left text-xs transition-colors hover:bg-surface-hover ${isOutgoing ? "border border-line/60 bg-surface/90 dark:bg-surface/65" : "bg-tint-strong"}`
      }
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] ${msg.replyTo.quoteText ? "bg-sky-400" : "bg-accent"}`}
      />
      <div className="flex items-center justify-between gap-1.5">
        <span className={`truncate font-semibold ${getSenderNameColor(msg.replyTo.senderName)}`}>
          {msg.replyTo.senderName}
        </span>
        {msg.replyTo.quoteText && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-fg-muted">
            <Quote className="h-2.5 w-2.5" />
            Цитата
          </span>
        )}
      </div>
      {msg.replyTo.quoteText ? (
        <div
          data-testid="reply-quote-excerpt"
          className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-fg/85 italic"
        >
          «{msg.replyTo.quoteText}»
        </div>
      ) : (
        <div className="truncate text-fg/80">
          {formatMessagePreview(msg.replyTo.type, msg.replyTo.content)}
        </div>
      )}
    </button>
  ) : null;

  const pinBadges = (
    <>
      {msg.pinnedAt && (
        <span title="Закреплено для всех">
          <Pin
            className={`h-2.5 w-2.5 ${isFramelessSticker ? "text-sky-300" : "text-accent"}`}
            aria-label="Закреплено для всех"
          />
        </span>
      )}
      {msg.personalPinnedAt && (
        <span title="Закреплено для меня">
          <Pin
            className={`h-2.5 w-2.5 ${isFramelessSticker ? "text-amber-300" : "text-amber-700 dark:text-amber-400"}`}
            aria-label="Закреплено для меня"
          />
        </span>
      )}
    </>
  );

  const showText =
    !isSticker &&
    !isGif &&
    !isPoll &&
    !isRedundantAttachmentName &&
    Boolean(msg.content || (msg.linkPreviews && msg.linkPreviews.length > 0));
  const hasRichBlocks = Boolean(msg.formatting?.blocks && msg.formatting.blocks.length > 0);
  const lastRichBlock = hasRichBlocks
    ? msg.formatting!.blocks![msg.formatting!.blocks!.length - 1]
    : null;
  const captionAboveMedia =
    !hasRichBlocks && msg.formatting?.captionPosition === "above" && attachments.length > 0;
  const lastTextAlign =
    hasRichBlocks && lastRichBlock?.type === "text"
      ? (lastRichBlock.align ?? msg.formatting?.align ?? "left")
      : (msg.formatting?.align ?? "left");
  // Telegram-style: short left-aligned trailing text shares its last line with the timestamp.
  const inlineMeta =
    showText &&
    !isAi &&
    reactions.length === 0 &&
    !captionAboveMedia &&
    lastTextAlign === "left" &&
    (!hasRichBlocks || lastRichBlock?.type === "text");
  const metaNode = (
    <span className="lsm-msg-meta">
      {pinBadges}
      {msg.editedAt && (
        <span data-testid="message-edited-badge" title="Сообщение изменено">
          изменено
        </span>
      )}
      <span>{timeLabel}</span>
      {readTick}
    </span>
  );

  let bubbleContent: React.ReactNode;
  if (isDeleted) {
    bubbleContent = (
      <div
        data-testid="deleted-message-placeholder"
        className={`relative min-w-[120px] max-w-full px-3 py-1.5 text-xs ${bubbleSurfaceClass} ${isHighlighted ? "ring-2 ring-accent" : ""}`}
      >
        {senderHeader}
        <div className="lsm-msg-text-with-meta">
          <span className="flex items-center gap-1.5 italic opacity-70">
            <Ban className="h-3.5 w-3.5 shrink-0" />
            <span>Сообщение удалено</span>
          </span>
          <span className="lsm-msg-meta">{timeLabel}</span>
        </div>
      </div>
    );
  } else if (isFramelessSticker && mediaPayload) {
    bubbleContent = (
      <div
        className={`relative flex flex-col ${isOutgoing ? "items-end" : "items-start"} ${isHighlighted ? "rounded-2xl ring-2 ring-sky-400/80 p-1" : ""}`}
      >
        {quickActionsPill}
        {senderHeader}
        {forwardedHeader}
        {replyQuote}
        <div className="relative inline-flex flex-col items-end">
          <ChatLibraryMediaFigure
            kind="sticker"
            url={mediaPayload.url}
            title={mediaPayload.title}
            token={token}
            onMediaLoad={onMediaLoad}
          />
          <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur-xs">
            {pinBadges}
            <span>{timeLabel}</span>
            {readTick}
          </div>
        </div>
        {reactionPills}
        {discussionFooter}
      </div>
    );
  } else if (isFramelessJumboEmoji && emojiOnly) {
    bubbleContent = (
      <div
        className={`relative flex flex-col ${isOutgoing ? "items-end" : "items-start"} ${isHighlighted ? "rounded-2xl ring-2 ring-sky-400/80 p-1" : ""}`}
      >
        {quickActionsPill}
        {senderHeader}
        {forwardedHeader}
        {replyQuote}
        <div className="relative inline-flex flex-col items-end">
          <JumboEmojiCluster
            tokens={emojiOnly.tokens}
            sizePx={emojiOnly.sizePx}
            token={token}
            isOutgoing={isOutgoing}
          />
          <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur-xs">
            {pinBadges}
            {msg.editedAt && <span>изменено</span>}
            <span>{timeLabel}</span>
            {readTick}
          </div>
        </div>
        {reactionPills}
        {discussionFooter}
      </div>
    );
  } else {
    bubbleContent = (
      <div
        className={`relative min-w-[72px] max-w-full px-3 pt-1.5 pb-1.5 text-sm leading-[1.45] ${bubbleSurfaceClass} ${isHighlighted ? "ring-2 ring-accent" : ""}`}
      >
        {quickActionsPill}
        {senderHeader}
        {forwardedHeader}
        {replyQuote}
        {isPoll && msg.poll && (
          <PollCard
            poll={msg.poll}
            isOutgoing={isOutgoing}
            canVote={isEmployee}
            onVote={onVotePoll}
          />
        )}
        {isGif && mediaPayload && (
          <div className="mt-0.5">
            <ChatLibraryMediaFigure
              kind="gif"
              url={mediaPayload.url}
              title={mediaPayload.title}
              token={token}
              onMediaLoad={onMediaLoad}
            />
          </div>
        )}
        {isAi && <PlushkinAiHeaderMeta aiMeta={msg.aiMeta} />}
        {!isSticker && !isGif && !isPoll && (
          <RichMessageBody
            content={msg.content}
            attachments={attachments}
            formatting={msg.formatting}
            hideRedundantText={isRedundantAttachmentName}
            linkPreviews={msg.linkPreviews}
            sources={msg.aiMeta?.sources}
            token={token}
            isOutgoing={isOutgoing}
            currentUserName={currentUserName}
            onOpenLightbox={onOpenLightbox}
            onMediaLoad={onMediaLoad}
            inlineMetaNode={inlineMeta ? metaNode : undefined}
          />
        )}
        {isAi && !isDeleted && (
          <PlushkinAiFooterActions
            content={msg.content}
            aiMeta={msg.aiMeta}
            authToken={token}
            canInteract={canPost && isEmployee}
            isLatestAi={isLatestAi}
            onSendFollowUp={onSendAiFollowUp}
            onRegenerate={onRegenerateAi ? (o) => onRegenerateAi(msg, o) : undefined}
            onFeedback={onAiFeedback ? (fb) => onAiFeedback(msg, fb) : undefined}
            onSwitchVersion={onSwitchAiVersion ? (idx) => onSwitchAiVersion(msg, idx) : undefined}
          />
        )}
        {isFeedbackPost && isEmployee && (
          <FeedbackPostControls
            messageId={msg.id}
            currentStatus={feedbackStatus}
            reactions={reactions}
            onToggleReaction={onToggleReaction}
          />
        )}
        {reactionPills}
        {!inlineMeta && <div className="mt-1 flex justify-end">{metaNode}</div>}
        {discussionFooter}
      </div>
    );
  }

  const selectionCheckbox =
    selectionMode && !isDeleted ? (
      <button
        type="button"
        data-testid="message-select-checkbox"
        aria-pressed={isSelected}
        aria-label={isSelected ? "Снять выделение" : "Выбрать сообщение"}
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect?.(msg.id);
        }}
        className={`mr-2 mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${isSelected ? "border-accent bg-accent text-white" : "border-line-strong bg-surface/60 text-transparent hover:border-accent"}`}
      >
        <Check className="h-3 w-3" />
      </button>
    ) : null;

  // Position/opacity come from CSS vars painted by useMessageTouchGestures (no per-frame renders).
  const swipeIndicator =
    canContext && canPost ? (
      <span aria-hidden="true" className="lsm-swipe-reply-indicator">
        <Reply className="h-4 w-4" />
      </span>
    ) : null;

  const rowClass = `lsm-message-row group relative flex items-start ${isOutgoing ? "justify-end" : "justify-start"} ${spacingClass} ${selectionMode && !isDeleted ? "cursor-pointer rounded-xl px-1 py-0.5 hover:bg-tint" : ""} ${isSelected ? "bg-accent-soft" : ""} ${isReactionPickerOpen ? "z-30" : ""} ${enterCls}`;

  const rowInner = isOutgoing ? (
    <>
      {selectionCheckbox && <div className="mr-auto flex items-center">{selectionCheckbox}</div>}
      <div className="relative flex min-w-0 max-w-[88%] flex-col items-end sm:max-w-[74%] lg:max-w-[66%]">
        {reactionPickerPopover}
        {bubbleContent}
      </div>
    </>
  ) : (
    <>
      {selectionCheckbox}
      <div
        className={`flex min-w-0 gap-2 ${isAi ? "items-start" : "items-end"} ${
          isAi
            ? isPlushkinBotChat
              ? "max-w-[96%] sm:max-w-[90%] lg:max-w-[86%]"
              : "max-w-[94%] sm:max-w-[84%] lg:max-w-[78%]"
            : "max-w-[88%] sm:max-w-[74%] lg:max-w-[66%]"
        }`}
      >
        {!isSameNext ? (
          isBot ? (
            canOpenProfile ? (
              <button
                type="button"
                onClick={() => onOpenUserProfile?.(msg.senderId!)}
                title={`Открыть профиль: ${msg.senderName}`}
                className="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-sky-400/60"
              >
                <span
                  data-testid="message-sender-avatar"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  style={botAvatarStyle(msg.senderName)}
                >
                  <Bot className="h-4 w-4" />
                </span>
              </button>
            ) : (
              <span
                data-testid="message-sender-avatar"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                style={botAvatarStyle(msg.senderName)}
              >
                <Bot className="h-4 w-4" />
              </span>
            )
          ) : canOpenProfile ? (
            <button
              type="button"
              onClick={() => onOpenUserProfile?.(msg.senderId!)}
              title={`Открыть профиль: ${msg.senderName}`}
              className="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-sky-400/60"
            >
              <UserAvatar
                displayName={msg.senderName}
                avatarUrl={effectiveSenderAvatar}
                size="md"
                isAi={isAi}
                testId="message-sender-avatar"
              />
            </button>
          ) : (
            <UserAvatar
              displayName={msg.senderName}
              avatarUrl={effectiveSenderAvatar}
              size="md"
              isAi={isAi}
              testId="message-sender-avatar"
            />
          )
        ) : (
          <div className="w-8 shrink-0" />
        )}
        <div className="relative flex min-w-0 flex-1 flex-col items-start">
          {reactionPickerPopover}
          {bubbleContent}
        </div>
      </div>
    </>
  );

  return (
    <Fragment>
      {datePill}
      {selectionMode && !isDeleted ? (
        <div
          role="option"
          aria-selected={isSelected}
          tabIndex={0}
          data-message-id={msg.id}
          data-bubble-side={isOutgoing ? "outgoing" : "incoming"}
          onClick={() => onToggleSelect?.(msg.id)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onToggleSelect?.(msg.id);
            }
          }}
          className={rowClass}
        >
          {rowInner}
        </div>
      ) : (
        <article
          data-message-id={msg.id}
          data-bubble-side={isOutgoing ? "outgoing" : "incoming"}
          aria-label={`Сообщение от ${msg.senderName}`}
          className={rowClass}
          onContextMenu={handleContextMenu}
          onDoubleClick={handleDoubleClick}
          {...touch.handlers}
        >
          {rowInner}
          {swipeIndicator}
        </article>
      )}
    </Fragment>
  );
});
