import type { ChatMessageDTO } from "@lsm/shared/client";
import { List } from "lucide-react";
import { formatMessagePreview } from "./chatUtils";

const PINNED_SEGMENT_SLOTS = [0, 1, 2, 3, 4, 5] as const;

interface ChatPinnedBarProps {
  activePinned: ChatMessageDTO;
  pinnedMessages: readonly ChatMessageDTO[];
  activePinnedIdx: number;
  onJump: (messageId: string) => void;
  onOpenList: () => void;
}

/** Sticky top bar showing the currently cycled pinned message with a quick jump and full-list button. */
export function ChatPinnedBar({
  activePinned,
  pinnedMessages,
  activePinnedIdx,
  onJump,
  onOpenList,
}: ChatPinnedBarProps) {
  return (
    <div
      data-testid="pinned-bar"
      className="lsm-pinned-shadow relative z-20 flex w-full shrink-0 items-center gap-2 border-b border-line-strong/80 bg-surface px-3 py-2"
    >
      <button
        type="button"
        data-testid="pinned-bar-jump"
        onClick={() => onJump(activePinned.id)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-0.5 text-left hover:bg-tint transition"
      >
        <div className="flex h-7 w-1 shrink-0 flex-col gap-0.5">
          {PINNED_SEGMENT_SLOTS.slice(0, Math.min(pinnedMessages.length, 6)).map((segIdx) => {
            const normIdx =
              pinnedMessages.length <= 6
                ? activePinnedIdx % pinnedMessages.length
                : Math.floor(
                    ((activePinnedIdx % pinnedMessages.length) / pinnedMessages.length) * 6,
                  );
            return (
              <span
                key={`pin-seg-${segIdx}`}
                className={`w-full flex-1 rounded-full ${segIdx === normIdx ? (activePinned.personalPinnedAt && !activePinned.pinnedAt ? "bg-amber-400" : "bg-sky-400") : "bg-tint-strong"}`}
              />
            );
          })}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium leading-tight text-sky-400">
            <span>
              Закреплённое сообщение
              {pinnedMessages.length > 1
                ? ` #${(activePinnedIdx % pinnedMessages.length) + 1} из ${pinnedMessages.length}`
                : ""}
            </span>
            <span
              className={`hidden sm:inline-flex rounded-full px-1.5 py-0.25 text-[10px] font-medium ${activePinned.pinnedAt ? "bg-sky-500/20 text-sky-300" : "bg-amber-500/20 text-amber-300"}`}
            >
              {activePinned.pinnedAt && activePinned.personalPinnedAt
                ? "Для всех · Для меня"
                : activePinned.pinnedAt
                  ? "Для всех"
                  : "Для меня"}
            </span>
          </div>
          <div className="mt-0.5 truncate text-xs text-fg-secondary">
            <span className="font-medium text-fg">{activePinned.senderName}: </span>
            <span>{formatMessagePreview(activePinned.type, activePinned.content)}</span>
          </div>
        </div>
      </button>
      <button
        type="button"
        data-testid="pinned-list-btn"
        onClick={onOpenList}
        title="Все закреплённые сообщения"
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-tint px-2 py-1 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong hover:text-fg"
      >
        <List className="h-3.5 w-3.5 text-sky-400" />
        <span>{pinnedMessages.length}</span>
      </button>
    </div>
  );
}
