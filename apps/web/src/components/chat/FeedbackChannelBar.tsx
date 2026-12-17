import {
  CHAT_QUICK_REACTIONS,
  type ChatMessageDTO,
  filterFeedbackChannelMessages,
  getMessageQuickReactions,
  isFeedbackTicketPostMessage,
} from "@lsm/shared/client";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/** Resolves the quick-reaction strip for a message context menu (feedback controls for ticket posts). */
export function resolveContextMenuQuickReactions(
  isFeedbackChannel: boolean,
  msg: ChatMessageDTO,
): readonly string[] {
  return getMessageQuickReactions({
    isFeedbackPost: isFeedbackChannel && isFeedbackTicketPostMessage(msg),
    defaultReactions: CHAT_QUICK_REACTIONS,
  });
}

export interface FeedbackChannelFilterState {
  readonly hideResolved: boolean;
  readonly setHideResolved: (hide: boolean) => void;
  readonly visible: ChatMessageDTO[];
  readonly hiddenResolvedCount: number;
  readonly activeTicketCount: number;
  readonly totalResolvedCount: number;
}

/** Manages the feedback channel "hide resolved" state and returns the filtered messages + counts. */
export function useFeedbackChannelFilter(
  conversationId: string,
  messages: readonly ChatMessageDTO[],
  isFeedbackChannel: boolean,
  searchActive: boolean,
  highlightedId: string | null,
): FeedbackChannelFilterState {
  const [hideResolved, setHideResolved] = useState(true);
  useEffect(() => {
    void conversationId;
    setHideResolved(true);
  }, [conversationId]);
  const filtered = useMemo(
    () =>
      filterFeedbackChannelMessages(messages, {
        isFeedbackChannel,
        hideResolved: hideResolved && !searchActive,
        alwaysVisibleId: highlightedId,
      }),
    [messages, isFeedbackChannel, hideResolved, searchActive, highlightedId],
  );
  return { hideResolved, setHideResolved, ...filtered };
}

interface FeedbackChannelBarProps {
  filter: FeedbackChannelFilterState;
}

/** Compact filter bar for feedback support channels: hides resolved/rejected tickets by default. */
export function FeedbackChannelBar({ filter }: FeedbackChannelBarProps) {
  const {
    hideResolved,
    activeTicketCount: activeCount,
    hiddenResolvedCount,
    totalResolvedCount,
    setHideResolved: onChangeHideResolved,
  } = filter;
  return (
    <div
      data-testid="feedback-channel-filter-bar"
      className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/80 bg-surface/95 px-3 py-1.5 text-xs backdrop-blur-xs"
    >
      <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-tint/60 p-0.5">
        <button
          type="button"
          data-testid="feedback-filter-active-btn"
          aria-pressed={hideResolved}
          onClick={() => onChangeHideResolved(true)}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
            hideResolved
              ? "bg-surface-elevated text-fg shadow-xs"
              : "text-fg-secondary hover:text-fg"
          }`}
        >
          <EyeOff className="h-3 w-3" />
          <span>Активные</span>
          <span className="rounded-full bg-tint-strong px-1.5 text-[10px] tabular-nums">
            {activeCount}
          </span>
        </button>
        <button
          type="button"
          data-testid="feedback-filter-all-btn"
          aria-pressed={!hideResolved}
          onClick={() => onChangeHideResolved(false)}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
            !hideResolved
              ? "bg-surface-elevated text-fg shadow-xs"
              : "text-fg-secondary hover:text-fg"
          }`}
        >
          <Eye className="h-3 w-3" />
          <span>Все</span>
          <span className="rounded-full bg-tint-strong px-1.5 text-[10px] tabular-nums">
            {activeCount + totalResolvedCount}
          </span>
        </button>
      </div>
      <span className="text-[11px] text-fg-muted">
        {hideResolved && hiddenResolvedCount > 0
          ? `Скрыто отработанных: ${hiddenResolvedCount}`
          : totalResolvedCount > 0
            ? `Отработанных в ленте: ${totalResolvedCount}`
            : "Отработанные скрываются автоматически"}
      </span>
    </div>
  );
}

interface FeedbackAllResolvedEmptyProps {
  filter: FeedbackChannelFilterState;
}

/** Empty state shown when every loaded feedback ticket in the channel is already resolved/rejected. */
export function FeedbackAllResolvedEmpty({ filter }: FeedbackAllResolvedEmptyProps) {
  const { hiddenResolvedCount, setHideResolved } = filter;
  return (
    <div
      data-testid="feedback-all-resolved-empty"
      className="mx-auto my-10 flex max-w-sm flex-col items-center gap-2 rounded-2xl border border-line bg-surface/85 px-5 py-6 text-center shadow-xs"
    >
      <CheckCircle2 className="h-7 w-7 text-emerald-400" />
      <p className="text-sm font-semibold text-fg">Все обращения отработаны</p>
      <p className="text-xs text-fg-secondary">
        Скрыто закрытых обращений: {hiddenResolvedCount}. Если автор снова напишет по закрытому
        обращению, оно автоматически вернётся сюда.
      </p>
      <button
        type="button"
        data-testid="feedback-show-resolved-btn"
        onClick={() => setHideResolved(false)}
        className="mt-1 rounded-lg border border-line-strong bg-tint px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-tint-strong"
      >
        Показать отработанные ({hiddenResolvedCount})
      </button>
    </div>
  );
}
