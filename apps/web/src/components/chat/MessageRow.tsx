import { Fragment, lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import {
  Ban,
  Bot,
  Check,
  CheckCheck,
  ChevronRight,
  Download,
  FileText,
  Forward,
  MessageSquare,
  Pencil,
  Phone,
  Pin,
  PinOff,
  Plus,
  Reply,
  Smile,
  Trash2,
} from "lucide-react";
import {
  QUICK_CHAT_REACTIONS,
  type AttachmentDTO,
  type ChatMessageDTO,
  type ConversationType,
} from "@lsm/shared";
import {
  formatDateSeparator,
  getAvatarGradient,
  getInitials,
  getSenderNameColor,
} from "../../lib/uiHelpers";
import { recordRecentEmoji } from "../../lib/emojiStorage";

const FullEmojiPicker = lazy(() =>
  import("../FullEmojiPicker").then((m) => ({ default: m.FullEmojiPicker })),
);
import { VoiceMessagePlayer } from "../VoiceMessagePlayer";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";
import { MarkdownMessage } from "./MarkdownMessage";
import { PollCard } from "./PollCard";
import {
  formatFileSize,
  formatMessagePreview,
  formatTimeHHMM,
  parseMediaContent,
  resolveMediaSrc,
  withAuthToken,
} from "./chatUtils";

const QUICK_EMOJIS = QUICK_CHAT_REACTIONS;

function formatDiscussionCountLabel(count: number): string {
  if (count <= 0) return "Прокомментировать";
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${count} комментарий`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} комментария`;
  return `${count} комментариев`;
}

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
}: MessageRowProps) {
  const [showFullEmojiPicker, setShowFullEmojiPicker] = useState(false);
  const [fullPickerPlacement, setFullPickerPlacement] = useState<"top" | "bottom">("top");
  const reactionPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isReactionPickerOpen) {
      setShowFullEmojiPicker(false);
    }
  }, [isReactionPickerOpen]);

  const dateLabel = showDateSeparator ? formatDateSeparator(msg.createdAt) : "";
  const datePill =
    showDateSeparator && dateLabel ? (
      <div className="my-2 flex justify-center">
        <span className="rounded-full bg-[#182533]/85 px-3 py-0.5 text-[11px] font-medium text-slate-300 shadow-sm backdrop-blur-xs">
          {dateLabel}
        </span>
      </div>
    ) : null;

  if (msg.type === "system") {
    return (
      <Fragment>
        {datePill}
        <div
          data-message-id={msg.id}
          className={`my-2 flex justify-center ${animateEntrance ? "animate-lsm-msg-in" : ""}`}
        >
          <div className="rounded-full bg-[#182533]/80 px-3.5 py-1 text-center text-xs text-slate-300 shadow-xs backdrop-blur-xs">
            {msg.content}
          </div>
        </div>
      </Fragment>
    );
  }

  if (msg.type === "call_log") {
    return (
      <Fragment>
        {datePill}
        <div
          data-message-id={msg.id}
          className={`my-2 flex justify-center ${animateEntrance ? "animate-lsm-msg-in" : ""}`}
        >
          <div
            data-testid="chat-call-log"
            className="inline-flex items-center gap-2 rounded-full bg-[#182533]/80 px-3.5 py-1 text-xs text-slate-300 shadow-xs backdrop-blur-xs"
          >
            <Phone className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{msg.content}</span>
            <span className="text-[11px] text-slate-400">{formatTimeHHMM(msg.createdAt)}</span>
          </div>
        </div>
      </Fragment>
    );
  }

  const isAi = msg.senderRole === "ai_agent" || msg.type === "ai_summary";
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

  const discussionFooter = showDiscussionFooter ? (
    <button
      type="button"
      data-testid="post-discussion-btn"
      onClick={(e) => {
        e.stopPropagation();
        onOpenDiscussion?.(msg);
      }}
      className={`mt-2 flex w-full items-center justify-between gap-2 border-t pt-2 text-left text-xs font-medium transition-colors ${
        isOutgoing
          ? "border-white/15 text-sky-100 hover:text-white"
          : "border-[var(--lsm-border)] text-[var(--lsm-accent)] hover:opacity-85"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {recentAuthors.length > 0 ? (
          <span className="flex -space-x-1.5 overflow-hidden">
            {recentAuthors.slice(0, 3).map((author, idx) => (
              <span
                key={`${author.senderId ?? author.senderName}-${idx}`}
                title={author.senderName}
                className={`inline-flex h-5 w-5 items-center justify-center rounded-full border border-[var(--lsm-surface)] bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(
                  author.senderName,
                )}`}
              >
                {author.senderAvatarUrl ? (
                  <img
                    src={resolveMediaSrc(author.senderAvatarUrl, token)}
                    alt={author.senderName}
                    className="h-full w-full rounded-full object-cover"
                  />
                ) : (
                  getInitials(author.senderName)
                )}
              </span>
            ))}
          </span>
        ) : (
          <MessageSquare className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="truncate">{formatDiscussionCountLabel(commentCount)}</span>
      </span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
    </button>
  ) : null;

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
        className={`mr-2 mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
          isSelected
            ? "border-[var(--lsm-accent)] bg-[var(--lsm-accent)] text-white"
            : "border-white/25 bg-black/20 text-transparent hover:border-[var(--lsm-accent)]"
        }`}
      >
        <Check className="h-3 w-3" />
      </button>
    ) : null;

  const attachments = isDeleted ? [] : (msg.attachments ?? []);
  const reactions = msg.reactions ?? [];
  const isSticker = !isDeleted && msg.type === "sticker";
  const isGif = !isDeleted && msg.type === "gif";
  const isPoll = !isDeleted && msg.type === "poll" && Boolean(msg.poll);
  const mediaPayload = isSticker || isGif ? parseMediaContent(msg.content) : null;
  const isFramelessSticker = isSticker && Boolean(mediaPayload);
  const isRedundantAttachmentName =
    ((msg.type === "media" || msg.type === "file") &&
      attachments.length > 0 &&
      (attachments.some((a) => a.fileName === msg.content.trim()) ||
        msg.content.trim() === `Файлы (${attachments.length})`)) ||
    (msg.type === "voice" &&
      attachments.some((a) => a.kind === "audio") &&
      msg.content.trim() === "Голосовое сообщение");
  const isPinnedAnywhere = !isDeleted && Boolean(msg.pinnedAt || msg.personalPinnedAt);
  const timeLabel = formatTimeHHMM(msg.createdAt);
  const spacingClass = isSamePrev ? "mt-0.5" : "mt-2.5";

  const bubbleSurfaceClass = isAi
    ? `lsm-bubble-ai rounded-2xl ${!isSameNext ? "rounded-bl-xs" : ""}`
    : isOutgoing
      ? `lsm-bubble-out rounded-2xl ${!isSameNext ? "rounded-br-xs" : ""}`
      : `lsm-bubble-in rounded-2xl ${!isSameNext ? "rounded-bl-xs" : ""}`;

  const quickActionsPill = hasQuickActions ? (
    <div
      className={`lsm-floating-surface absolute -top-3 ${
        isOutgoing ? "left-2" : "right-2"
      } z-10 inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-[#1c2a3a]/95 px-1 py-0.5 shadow-lg backdrop-blur-sm opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150`}
    >
      {canPost && (
        <button
          type="button"
          data-testid="reply-message-btn"
          onClick={() => onReply(msg)}
          title="Ответить"
          className="rounded-full p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Reply className="h-3.5 w-3.5" />
        </button>
      )}

      {isEmployee && (
        <button
          type="button"
          data-testid="react-picker-btn"
          onClick={() => onToggleReactionPicker(msg.id)}
          title="Добавить реакцию"
          className="rounded-full p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Smile className="h-3.5 w-3.5" />
        </button>
      )}

      {isEmployee && (
        <button
          type="button"
          data-testid="pin-message-btn"
          onClick={() => onOpenPinDialog(msg)}
          title={isPinnedAnywhere ? "Управление закреплением" : "Закрепить сообщение"}
          className={`rounded-full p-1 transition-colors hover:bg-white/10 ${
            msg.pinnedAt
              ? "text-sky-400 hover:text-sky-300"
              : msg.personalPinnedAt
                ? "text-amber-400 hover:text-amber-300"
                : "text-slate-300 hover:text-white"
          }`}
        >
          {isPinnedAnywhere ? (
            <PinOff className="h-3.5 w-3.5" />
          ) : (
            <Pin className="h-3.5 w-3.5" />
          )}
        </button>
      )}

      {canForward && (
        <button
          type="button"
          data-testid="forward-message-btn"
          onClick={() => onForward(msg)}
          title="Переслать"
          className="rounded-full p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Forward className="h-3.5 w-3.5" />
        </button>
      )}

      {canEdit && (
        <button
          type="button"
          data-testid="edit-message-btn"
          onClick={() => onEdit(msg)}
          title="Редактировать"
          className="rounded-full p-1 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}

      {canDelete && (
        <button
          type="button"
          data-testid="delete-message-btn"
          onClick={() => onDelete(msg)}
          title="Удалить сообщение"
          className="rounded-full p-1 text-slate-300 transition-colors hover:bg-red-500/20 hover:text-red-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  ) : null;

  const reactionPickerPopover =
    isReactionPickerOpen && isEmployee && !isDeleted ? (
      <div
        ref={reactionPopoverRef}
        data-testid="reaction-picker-popover"
        className={`absolute bottom-full mb-1.5 z-30 flex flex-col ${
          isOutgoing ? "right-0 items-end" : "left-0 items-start"
        }`}
      >
        {showFullEmojiPicker && fullPickerPlacement === "top" && (
          <div className="mb-1.5 animate-lsm-pop">
            <Suspense fallback={null}>
              <FullEmojiPicker
                compact
                onSelect={(emoji) => {
                  setShowFullEmojiPicker(false);
                  onToggleReaction(msg.id, emoji);
                }}
                onClose={() => setShowFullEmojiPicker(false)}
              />
            </Suspense>
          </div>
        )}
        <div className="lsm-floating-surface animate-lsm-pop inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-[#1c2a3a]/95 px-1.5 py-1 shadow-xl backdrop-blur-md">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              data-testid={`react-emoji-${emoji}`}
              onClick={() => {
                recordRecentEmoji(emoji);
                onToggleReaction(msg.id, emoji);
              }}
              className="rounded-full p-1 text-base leading-none transition-transform hover:scale-115 hover:bg-white/10"
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            data-testid="react-more-emoji-btn"
            title="Все эмодзи"
            aria-label="Выбрать любую реакцию из полного набора эмодзи"
            aria-expanded={showFullEmojiPicker}
            onClick={() => {
              setShowFullEmojiPicker((prev) => {
                const next = !prev;
                if (next && reactionPopoverRef.current) {
                  const rect = reactionPopoverRef.current.getBoundingClientRect();
                  setFullPickerPlacement(rect.top < 360 ? "bottom" : "top");
                }
                return next;
              });
            }}
            className={`ml-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 transition-colors ${
              showFullEmojiPicker
                ? "bg-sky-500/25 text-sky-200 border-sky-400/50"
                : "bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        {showFullEmojiPicker && fullPickerPlacement === "bottom" && (
          <div className="absolute top-full mt-1.5 z-40 animate-lsm-pop">
            <Suspense fallback={null}>
              <FullEmojiPicker
                compact
                onSelect={(emoji) => {
                  setShowFullEmojiPicker(false);
                  onToggleReaction(msg.id, emoji);
                }}
                onClose={() => setShowFullEmojiPicker(false)}
              />
            </Suspense>
          </div>
        )}
      </div>
    ) : null;

  const reactionPills =
    !isDeleted && reactions.length > 0 ? (
      <div
        className={`mt-1.5 flex flex-wrap gap-1 ${
          isFramelessSticker && isOutgoing ? "justify-end" : ""
        }`}
      >
        {reactions.map((r) => (
          <button
            key={r.emoji}
            type="button"
            data-testid="reaction-pill"
            title={r.users.join(", ")}
            disabled={!isEmployee}
            onClick={() => onToggleReaction(msg.id, r.emoji)}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors disabled:cursor-default ${
              r.reactedByMe
                ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                : "border-white/10 bg-black/25 text-slate-200 hover:border-white/25"
            }`}
          >
            <span>{r.emoji}</span>
            <span className="text-[11px] font-medium">{r.count}</span>
          </button>
        ))}
      </div>
    ) : null;

  const readTick = isOutgoing ? (
    isReadByPeer ? (
      <span title="Прочитано">
        <CheckCheck
          data-testid="read-receipt-double"
          className="h-3.5 w-3.5 text-sky-300"
          aria-label="Прочитано"
        />
      </span>
    ) : (
      <span title="Отправлено">
        <Check
          data-testid="read-receipt-single"
          className="h-3.5 w-3.5 text-sky-200/80"
          aria-label="Отправлено"
        />
      </span>
    )
  ) : null;

  const effectiveSenderAvatar =
    senderAvatarUrl !== undefined ? senderAvatarUrl : (msg.senderAvatarUrl ?? null);
  const effectiveSenderEmoji =
    senderStatusEmoji !== undefined ? senderStatusEmoji : (msg.senderStatusEmoji ?? null);
  const effectiveSenderStatusText =
    senderStatusText !== undefined ? senderStatusText : (msg.senderStatusText ?? null);
  const canOpenProfile = Boolean(!isAi && msg.senderId && onOpenUserProfile);

  const senderHeader =
    !isOutgoing && !isSamePrev ? (
      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs font-medium">
        {isAi && <Bot className="h-3.5 w-3.5 text-indigo-300" />}
        {canOpenProfile ? (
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
        {!isAi && effectiveSenderEmoji && (
          <StatusEmojiBadge
            emoji={effectiveSenderEmoji}
            statusText={effectiveSenderStatusText}
            className="text-xs"
            testId="message-sender-status-emoji"
          />
        )}
        {isAi && (
          <span className="rounded bg-indigo-500/25 px-1.5 py-0.25 text-[10px] text-indigo-200">
            AI
          </span>
        )}
        {isGuest && (
          <span className="rounded bg-amber-500/20 px-1.5 py-0.25 text-[10px] text-amber-300">
            Внешний
          </span>
        )}
      </div>
    ) : null;

  let bubbleContent;

  if (isDeleted) {
    bubbleContent = (
      <div
        data-testid="deleted-message-placeholder"
        className={`relative min-w-[120px] max-w-full px-3 py-2 text-xs shadow-xs ${bubbleSurfaceClass} ${
          isHighlighted ? "ring-2 ring-sky-400" : ""
        }`}
      >
        {senderHeader}
        <div
          className={`flex items-center gap-1.5 italic ${
            isOutgoing ? "text-sky-100/75" : "text-slate-400"
          }`}
        >
          <Ban className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span>Сообщение удалено</span>
        </div>
        <div
          className={`mt-1 flex items-center justify-end gap-1 text-[10px] leading-none ${
            isOutgoing ? "text-sky-200/70" : "text-slate-500"
          }`}
        >
          <span>{timeLabel}</span>
        </div>
      </div>
    );
  } else if (isFramelessSticker && mediaPayload) {
    bubbleContent = (
      <div
        className={`relative flex flex-col ${isOutgoing ? "items-end" : "items-start"} ${
          isHighlighted ? "rounded-2xl ring-2 ring-sky-400/80 p-1" : ""
        }`}
      >
        {quickActionsPill}

        {!isOutgoing && !isSamePrev && (
          <div className="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium">
            {isAi && <Bot className="h-3.5 w-3.5 text-indigo-400" />}
            <span className={isAi ? "text-indigo-300" : getSenderNameColor(msg.senderName)}>
              {msg.senderName}
            </span>
            {isAi && (
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.25 text-[10px] text-indigo-200">
                AI
              </span>
            )}
            {isGuest && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.25 text-[10px] text-amber-300">
                Внешний
              </span>
            )}
          </div>
        )}

        {msg.forwardedFrom && (
          <div
            data-testid="forwarded-from-header"
            className="mb-1 inline-flex items-center gap-1 rounded-full bg-black/40 px-2 py-0.5 text-[11px] text-sky-200"
          >
            <Forward className="h-3 w-3 shrink-0" />
            <span className="truncate">
              Переслано от {msg.forwardedFrom.senderName}
              {msg.forwardedFrom.chatTitle ? ` · ${msg.forwardedFrom.chatTitle}` : ""}
            </span>
          </div>
        )}

        {msg.replyTo && (
          <button
            type="button"
            data-testid="reply-quote"
            onClick={() => onJumpToMessage(msg.replyTo!.id)}
            className="mb-1.5 block max-w-[240px] rounded-lg border-l-2 border-sky-400 bg-[#182533]/90 px-2.5 py-1.5 text-left text-xs shadow-sm transition-colors hover:bg-[#1f3042]"
          >
            <div className="truncate font-medium text-sky-300">{msg.replyTo.senderName}</div>
            <div className="truncate text-slate-300">
              {formatMessagePreview(msg.replyTo.type, msg.replyTo.content)}
            </div>
          </button>
        )}

        <div className="relative inline-flex flex-col items-end">
          <img
            src={resolveMediaSrc(mediaPayload.url, token)}
            alt={mediaPayload.title || "Стикер"}
            onLoad={onMediaLoad}
            className="h-36 w-36 object-contain drop-shadow-md"
            data-testid="chat-sticker-img"
          />
          <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-slate-200 backdrop-blur-xs">
            {msg.pinnedAt && (
              <span title="Закреплено для всех">
                <Pin className="h-2.5 w-2.5 text-sky-300" />
              </span>
            )}
            {msg.personalPinnedAt && (
              <span title="Закреплено для меня">
                <Pin className="h-2.5 w-2.5 text-amber-300" />
              </span>
            )}
            <span>{timeLabel}</span>
            {readTick}
          </div>
        </div>

        {reactionPills}
        {discussionFooter}
      </div>
    );
  } else {
    const imageAtts = attachments.filter((a) => a.kind === "image");
    const otherAtts = attachments.filter((a) => a.kind !== "image");

    bubbleContent = (
      <div
        className={`relative min-w-[88px] max-w-full px-3 py-2 text-sm shadow-xs transition-shadow ${bubbleSurfaceClass} ${
          isHighlighted ? "ring-2 ring-sky-400" : ""
        }`}
      >
        {quickActionsPill}

        {senderHeader}

        {msg.forwardedFrom && (
          <div
            data-testid="forwarded-from-header"
            className={`mb-1.5 flex items-center gap-1.5 text-[11px] font-medium ${
              isOutgoing ? "text-sky-200/90" : "text-sky-300/90"
            }`}
          >
            <Forward className="h-3 w-3 shrink-0" />
            <span className="truncate">
              Переслано от {msg.forwardedFrom.senderName}
              {msg.forwardedFrom.chatTitle ? ` · ${msg.forwardedFrom.chatTitle}` : ""}
            </span>
          </div>
        )}

        {msg.replyTo && (
          <button
            type="button"
            data-testid="reply-quote"
            onClick={() => onJumpToMessage(msg.replyTo!.id)}
            className="mb-1.5 block w-full rounded-lg border-l-2 border-sky-400 bg-black/20 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/30"
          >
            <div className="truncate font-medium text-sky-300">{msg.replyTo.senderName}</div>
            <div className="truncate text-slate-300/90">
              {formatMessagePreview(msg.replyTo.type, msg.replyTo.content)}
            </div>
          </button>
        )}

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
            <div className="relative inline-block overflow-hidden rounded-xl">
              <img
                src={resolveMediaSrc(mediaPayload.url, token)}
                alt={mediaPayload.title || "GIF"}
                onLoad={onMediaLoad}
                className="max-h-52 rounded-xl object-cover"
                data-testid="chat-gif-img"
              />
              <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-slate-100 backdrop-blur-xs">
                GIF
              </span>
            </div>
          </div>
        )}

        {attachments.length > 0 && (
          <div className="mt-1 space-y-2">
            {imageAtts.length > 0 && (
              <div className={imageAtts.length > 1 ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}>
                {imageAtts.map((att) => (
                  <div key={att.id} className="overflow-hidden rounded-xl">
                    <img
                      src={withAuthToken(att.url, token)}
                      alt={att.fileName}
                      data-testid="chat-image-thumb"
                      onLoad={onMediaLoad}
                      onClick={() => onOpenLightbox(att)}
                      className={`cursor-pointer rounded-xl border border-white/10 object-cover transition-opacity hover:opacity-90 ${
                        imageAtts.length > 1 ? "h-40 w-full" : "max-h-72 w-full"
                      }`}
                    />
                  </div>
                ))}
              </div>
            )}

            {otherAtts.map((att) => {
              if (att.kind === "audio") {
                return (
                  <VoiceMessagePlayer
                    key={att.id}
                    src={withAuthToken(att.url, token)}
                    durationSec={att.durationSec}
                    waveform={att.waveform}
                    isOutgoing={isOutgoing}
                  />
                );
              }

              if (att.kind === "video") {
                return (
                  <div key={att.id} className="space-y-1">
                    <video
                      src={withAuthToken(att.url, token)}
                      controls
                      preload="metadata"
                      data-testid="chat-video-player"
                      className="max-h-64 w-full rounded-xl bg-black"
                    />
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                      <span className="truncate">{att.fileName}</span>
                      <a
                        href={withAuthToken(att.url, token, true)}
                        download={att.fileName}
                        className="inline-flex shrink-0 items-center gap-1 text-sky-300 hover:text-sky-200"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Скачать
                      </a>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileText className="h-5 w-5 shrink-0 text-sky-300" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-100">
                        {att.fileName}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatFileSize(att.sizeBytes)}
                      </div>
                    </div>
                  </div>
                  <a
                    href={withAuthToken(att.url, token, true)}
                    download={att.fileName}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/10 px-2.5 py-1 text-xs font-medium text-slate-100 transition-colors hover:bg-white/15"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Скачать
                  </a>
                </div>
              );
            })}
          </div>
        )}

        {!isSticker &&
          !isGif &&
          !isPoll &&
          !isRedundantAttachmentName &&
          (msg.content || (msg.linkPreviews && msg.linkPreviews.length > 0)) && (
            <MarkdownMessage
              content={msg.content}
              linkPreviews={msg.linkPreviews}
              isOutgoing={isOutgoing}
              currentUserName={currentUserName}
              className={attachments.length > 0 ? "mt-2" : ""}
            />
          )}

        {reactionPills}

        <div
          className={`mt-1.5 flex items-center justify-end gap-1 text-[10px] leading-none tabular-nums ${
            isOutgoing ? "opacity-65" : "text-slate-400"
          }`}
        >
          {msg.pinnedAt && (
            <span title="Закреплено для всех">
              <Pin className="h-2.5 w-2.5 text-[var(--lsm-accent)]" aria-label="Закреплено для всех" />
            </span>
          )}
          {msg.personalPinnedAt && (
            <span title="Закреплено для меня">
              <Pin
                className="h-2.5 w-2.5 text-amber-500"
                aria-label="Закреплено для меня"
              />
            </span>
          )}
          {msg.editedAt && (
            <span
              data-testid="message-edited-badge"
              className="opacity-85"
            >
              изменено
            </span>
          )}
          <span>{timeLabel}</span>
          {readTick}
        </div>
        {discussionFooter}
      </div>
    );
  }

  if (isOutgoing) {
    return (
      <Fragment>
        {datePill}
        <div
          data-message-id={msg.id}
          data-bubble-side="outgoing"
          onClick={selectionMode && !isDeleted ? () => onToggleSelect?.(msg.id) : undefined}
          className={`group relative flex items-start justify-end ${spacingClass} ${
            selectionMode && !isDeleted ? "cursor-pointer rounded-xl px-1 py-0.5 hover:bg-white/[0.03]" : ""
          } ${isSelected ? "bg-[var(--lsm-accent-soft)]" : ""} ${
            animateEntrance ? "animate-lsm-msg-in" : ""
          }`}
        >
          {selectionCheckbox && <div className="mr-auto flex items-center">{selectionCheckbox}</div>}
          <div className="relative flex min-w-0 max-w-[88%] flex-col items-end sm:max-w-[74%] lg:max-w-[66%]">
            {reactionPickerPopover}
            {bubbleContent}
          </div>
        </div>
      </Fragment>
    );
  }

  return (
    <Fragment>
      {datePill}
      <div
        data-message-id={msg.id}
        data-bubble-side="incoming"
        onClick={selectionMode && !isDeleted ? () => onToggleSelect?.(msg.id) : undefined}
        className={`group relative flex items-start justify-start ${spacingClass} ${
          selectionMode && !isDeleted ? "cursor-pointer rounded-xl px-1 py-0.5 hover:bg-white/[0.03]" : ""
        } ${isSelected ? "bg-[var(--lsm-accent-soft)]" : ""} ${
          animateEntrance ? "animate-lsm-msg-in" : ""
        }`}
      >
        {selectionCheckbox}
        <div className="flex min-w-0 max-w-[88%] items-end gap-2 sm:max-w-[74%] lg:max-w-[66%]">
          {!isSameNext ? (
            canOpenProfile ? (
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
      </div>
    </Fragment>
  );
});
