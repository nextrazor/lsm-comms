import type { ThreadCommentAuthorDTO } from "@lsm/shared/client";
import { ChevronRight, MessageSquare } from "lucide-react";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { formatDiscussionCountLabel, resolveMediaSrc } from "./chatUtils";

interface MessageDiscussionFooterProps {
  token: string;
  isOutgoing: boolean;
  commentCount: number;
  recentAuthors: ThreadCommentAuthorDTO[];
  onOpen: () => void;
}

/** Channel-post footer: stacked recent commenter avatars + "N комментариев" link into the thread. */
export function MessageDiscussionFooter({
  token,
  isOutgoing,
  commentCount,
  recentAuthors,
  onOpen,
}: MessageDiscussionFooterProps) {
  const seen = new Map<string, number>();
  return (
    <button
      type="button"
      data-testid="post-discussion-btn"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className={`mt-2 flex w-full items-center justify-between gap-2 border-t pt-2 text-left text-xs font-medium transition-colors ${isOutgoing ? "border-current/15 lsm-bubble-link hover:opacity-85" : "border-line text-accent hover:opacity-85"}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {recentAuthors.length > 0 ? (
          <span className="flex -space-x-1.5 overflow-hidden">
            {recentAuthors.slice(0, 3).map((author) => {
              const baseKey = author.senderId ?? author.senderName;
              const count = seen.get(baseKey) ?? 0;
              seen.set(baseKey, count + 1);
              return (
                <span
                  key={count === 0 ? baseKey : `${baseKey}#${count}`}
                  title={author.senderName}
                  className={`inline-flex h-5 w-5 items-center justify-center rounded-full border border-line bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(author.senderName)}`}
                >
                  {author.senderAvatarUrl ? (
                    <img
                      src={resolveMediaSrc(author.senderAvatarUrl, token)}
                      alt={author.senderName}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full rounded-full object-cover"
                    />
                  ) : (
                    getInitials(author.senderName)
                  )}
                </span>
              );
            })}
          </span>
        ) : (
          <MessageSquare className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="truncate">{formatDiscussionCountLabel(commentCount)}</span>
      </span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
    </button>
  );
}
