import type { ChatMessageDTO } from "@lsm/shared/client";
import { Eraser, Loader2, MessageSquare, Paperclip, X } from "lucide-react";
import { formatTimeHHMM } from "./chatUtils";
import { MarkdownMessage } from "./MarkdownMessage";

function formatCommentHeaderLabel(count: number): string {
  if (count <= 0) return "Обсуждение";
  const m100 = count % 100;
  const m10 = count % 10;
  if (m10 === 1 && m100 !== 11) return `${count} комментарий`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return `${count} комментария`;
  return `${count} комментариев`;
}

export interface PostDiscussionHeaderProps {
  displayPost: ChatMessageDTO;
  activeCommentsCount: number;
  currentUserName?: string;
  canModerate: boolean;
  confirmClean: boolean;
  cleaning: boolean;
  onRequestClean: () => void;
  onCancelClean: () => void;
  onConfirmClean: () => void;
  onClose: () => void;
}

export function PostDiscussionHeader({
  displayPost,
  activeCommentsCount,
  currentUserName,
  canModerate,
  confirmClean,
  cleaning,
  onRequestClean,
  onCancelClean,
  onConfirmClean,
  onClose,
}: PostDiscussionHeaderProps) {
  return (
    <>
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare className="h-4 w-4 shrink-0 text-accent" />
          <h4 className="truncate text-sm font-semibold text-fg">
            {formatCommentHeaderLabel(
              activeCommentsCount > 0 ? activeCommentsCount : (displayPost.commentCount ?? 0),
            )}
          </h4>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canModerate &&
            activeCommentsCount > 0 &&
            (confirmClean ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="clean-discussion-confirm-btn"
                  disabled={cleaning}
                  onClick={onConfirmClean}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {cleaning && <Loader2 className="h-3 w-3 animate-spin" />}Очистить
                </button>
                <button
                  type="button"
                  onClick={onCancelClean}
                  className="rounded-lg px-2 py-1 text-[11px] text-fg-muted hover:bg-tint-strong"
                >
                  Отмена
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="clean-discussion-btn"
                onClick={onRequestClean}
                title="Очистить обсуждение"
                aria-label="Очистить обсуждение"
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-fg-muted transition hover:bg-red-500/15 hover:text-red-300"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Очистить</span>
              </button>
            ))}
          <button
            type="button"
            data-testid="post-discussion-close-btn"
            onClick={onClose}
            aria-label="Закрыть обсуждение"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint-strong hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="shrink-0 border-b border-line bg-surface-subtle px-4 py-3">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-semibold text-accent">{displayPost.senderName}</span>
          <span className="shrink-0 text-[10px] text-fg-muted">
            {formatTimeHHMM(displayPost.createdAt)}
          </span>
        </div>
        {displayPost.deletedAt ? (
          <div className="text-xs italic text-fg-muted">Пост удалён</div>
        ) : (
          <div className="lsm-scroll max-h-36 overflow-y-auto text-xs text-fg-secondary">
            {displayPost.content && (
              <MarkdownMessage content={displayPost.content} currentUserName={currentUserName} />
            )}
            {(displayPost.attachments?.length ?? 0) > 0 && (
              <div className="mt-1.5 flex items-center gap-1 text-[11px] text-fg-muted">
                <Paperclip className="h-3 w-3" />
                <span>Вложений: {displayPost.attachments?.length}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
