import type { ReactNode } from "react";
import type { AttachmentDTO, ChatMessageDTO, ConversationType, PublicUser } from "@lsm/shared/client";
import { Loader2, X } from "lucide-react";
import { chatUploadQueue, type QueuedUploadMessage } from "../../lib/chatUploadQueue";
import { isSameCalendarDay } from "../../lib/uiHelpers";
import { MessageRow } from "./MessageRow";
import { UploadingMessageRow } from "./UploadingMessageRow";
import { isSameMessageGroup } from "./chatUtils";

export interface MessageFeedListProps {
  messages: ChatMessageDTO[];
  uploadJobs: QueuedUploadMessage[];
  token: string;
  currentUserId?: string;
  currentUserName?: string;
  usersById?: Record<string, PublicUser>;
  isEmployee: boolean;
  canPost: boolean;
  canModerate: boolean;
  conversationType?: ConversationType;
  commentsEnabled?: boolean;
  selectionMode?: boolean;
  selectedMessageSet?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onOpenDiscussion?: (post: ChatMessageDTO) => void;
  highlightedId: string | null;
  openPickerMessageId: string | null;
  peerReadMs?: number;
  animatedIds?: Set<string>;
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  loadOlderLabel: string;
  loadOlderTestId?: string;
  onLoadOlder: () => void;
  error: string | null;
  onClearError: () => void;
  onReply: (msg: ChatMessageDTO) => void;
  onToggleReactionPicker: (id: string) => void;
  onToggleReaction: (id: string, emoji: string) => void;
  onOpenPinDialog: (msg: ChatMessageDTO) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onDelete: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (id: string) => void;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onVotePoll: (pollId: string, optionIds: string[], mode?: "toggle" | "replace") => void;
  onMediaLoad: () => void;
  onOpenUserProfile?: (userId: string) => void;
  emptyOrLoading?: ReactNode;
}

export function MessageFeedList({
  messages,
  uploadJobs,
  token,
  currentUserId,
  currentUserName,
  usersById,
  isEmployee,
  canPost,
  canModerate,
  conversationType,
  commentsEnabled = false,
  selectionMode = false,
  selectedMessageSet,
  onToggleSelect,
  onOpenDiscussion,
  highlightedId,
  openPickerMessageId,
  peerReadMs = Number.NaN,
  animatedIds,
  hasMoreOlder,
  loadingOlder,
  loadOlderLabel,
  loadOlderTestId,
  onLoadOlder,
  error,
  onClearError,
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
  emptyOrLoading,
}: MessageFeedListProps) {
  return (
    <>
      {hasMoreOlder && (
        <div className="mb-3 flex justify-center">
          <button
            type="button"
            data-testid={loadOlderTestId}
            disabled={loadingOlder}
            onClick={onLoadOlder}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3.5 py-1 text-xs font-medium text-sky-300 shadow-sm transition-colors hover:bg-surface-elevated disabled:opacity-50"
          >
            {loadingOlder ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /><span>Загрузка...</span></> : <span>{loadOlderLabel}</span>}
          </button>
        </div>
      )}

      {error && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/75 px-3 py-2 text-xs text-red-200 shadow-sm">
          <span>{error}</span>
          <button type="button" onClick={onClearError} className="shrink-0 text-red-300 hover:text-red-100" aria-label="Скрыть ошибку">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {emptyOrLoading}

      {messages.map((msg, i) => {
        const prev = i > 0 ? messages[i - 1] : undefined;
        const next = i < messages.length - 1 ? messages[i + 1] : undefined;
        const live = msg.senderId ? usersById?.[msg.senderId] : undefined;
        return (
          <MessageRow
            key={msg.id}
            msg={msg}
            token={token}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            senderAvatarUrl={live ? live.avatarUrl : msg.senderAvatarUrl}
            senderStatusEmoji={live ? live.statusEmoji : msg.senderStatusEmoji}
            senderStatusText={live ? live.statusText : msg.senderStatusText}
            isEmployee={isEmployee}
            canPost={canPost}
            canModerate={canModerate}
            conversationType={conversationType}
            commentsEnabled={commentsEnabled}
            selectionMode={selectionMode}
            isSelected={selectedMessageSet?.has(msg.id) ?? false}
            onToggleSelect={onToggleSelect}
            onOpenDiscussion={onOpenDiscussion}
            isSamePrev={isSameMessageGroup(prev, msg)}
            isSameNext={isSameMessageGroup(msg, next)}
            showDateSeparator={!prev || !isSameCalendarDay(prev.createdAt, msg.createdAt)}
            isHighlighted={highlightedId === msg.id}
            isReactionPickerOpen={openPickerMessageId === msg.id}
            isReadByPeer={Number.isFinite(peerReadMs) && Date.parse(msg.createdAt) <= peerReadMs}
            animateEntrance={animatedIds?.has(msg.id) ?? false}
            onReply={onReply}
            onToggleReactionPicker={onToggleReactionPicker}
            onToggleReaction={onToggleReaction}
            onOpenPinDialog={onOpenPinDialog}
            onEdit={onEdit}
            onDelete={onDelete}
            onForward={onForward}
            onJumpToMessage={onJumpToMessage}
            onOpenLightbox={onOpenLightbox}
            onVotePoll={onVotePoll}
            onMediaLoad={onMediaLoad}
            onOpenUserProfile={onOpenUserProfile}
          />
        );
      })}

      {uploadJobs.map((job) => (
        <UploadingMessageRow
          key={job.id}
          job={job}
          onCancelFile={(jobId, fileId) => chatUploadQueue.cancelFile(jobId, fileId)}
          onCancelJob={(jobId) => chatUploadQueue.cancelJob(jobId)}
          onRetryJob={(jobId) => chatUploadQueue.retryJob(jobId)}
        />
      ))}
    </>
  );
}
