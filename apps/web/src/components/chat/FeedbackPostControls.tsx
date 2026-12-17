import {
  FEEDBACK_CONTROL_ACTIONS,
  type FeedbackTicketStatus,
  type ReactionSummaryDTO,
} from "@lsm/shared/client";
import { EmojiGlyph } from "../EmojiRenderer";

interface FeedbackPostControlsProps {
  messageId: string;
  currentStatus: FeedbackTicketStatus | null;
  reactions: readonly ReactionSummaryDTO[];
  onToggleReaction: (messageId: string, emoji: string) => void;
}

/** Inline quick-action status buttons rendered at the bottom of a feedback channel ticket post. */
export function FeedbackPostControls({
  messageId,
  currentStatus,
  reactions,
  onToggleReaction,
}: FeedbackPostControlsProps) {
  const reactedByMe = new Set(reactions.filter((r) => r.reactedByMe).map((r) => r.emoji));

  return (
    <div
      data-testid="feedback-post-controls"
      className="mt-2 flex flex-wrap items-center gap-1 border-t border-line/60 pt-1.5"
    >
      {FEEDBACK_CONTROL_ACTIONS.map((action) => {
        const active = currentStatus === action.status || reactedByMe.has(action.emoji);
        return (
          <button
            key={action.status}
            type="button"
            data-testid={`feedback-ctrl-${action.status}`}
            aria-pressed={active}
            title={`${action.emoji} ${action.label}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleReaction(messageId, action.emoji);
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              active
                ? "border-accent/60 bg-accent-soft text-accent"
                : "border-line bg-tint/70 text-fg-secondary hover:border-line-strong hover:bg-tint-strong hover:text-fg"
            }`}
          >
            <EmojiGlyph emoji={action.emoji} size={14} />
            <span>{action.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
