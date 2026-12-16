import { formatPollVoteTotal, type PollDTO } from "@lsm/shared/client";
import { BarChart2, Check, Loader2, Lock } from "lucide-react";
import { memo, useState } from "react";

export interface PollCardProps {
  poll: PollDTO;
  isOutgoing?: boolean;
  canVote?: boolean;
  onVote: (
    pollId: string,
    optionIds: string[],
    mode?: "toggle" | "replace",
  ) => Promise<void> | void;
}

export const PollCard = memo(function PollCard({
  poll,
  isOutgoing = false,
  canVote = true,
  onVote,
}: PollCardProps) {
  const [pendingOptionId, setPendingOptionId] = useState<string | null>(null);
  const interactive = canVote && !poll.closedAt;
  // Telegram-style: per-option results stay hidden until you vote (or the poll is closed).
  const showResults = Boolean(poll.closedAt) || !canVote || poll.options.some((o) => o.votedByMe);

  async function handleOptionClick(optionId: string, votedByMe: boolean) {
    if (!interactive || pendingOptionId) return;
    setPendingOptionId(optionId);
    try {
      await onVote(
        poll.id,
        poll.allowMultiple ? [optionId] : votedByMe ? [] : [optionId],
        poll.allowMultiple ? "toggle" : "replace",
      );
    } finally {
      setPendingOptionId(null);
    }
  }

  return (
    <div data-testid="poll-card" className="min-w-[230px] max-w-[360px] space-y-2.5 py-0.5">
      <div className="space-y-1">
        <div className="flex items-start gap-2">
          <BarChart2
            className={`mt-0.5 h-4 w-4 shrink-0 ${isOutgoing ? "text-current opacity-85" : "text-accent"}`}
          />
          <div className="text-sm font-semibold leading-snug text-fg break-words">
            {poll.question}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] opacity-70">
          <span>{poll.isAnonymous ? "Анонимный опрос" : "Публичный опрос"}</span>
          <span>·</span>
          <span>{poll.allowMultiple ? "Несколько вариантов" : "Один вариант"}</span>
          {Boolean(poll.closedAt) && (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300">
                <Lock className="h-2.5 w-2.5" />
                Завершён
              </span>
            </>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        {poll.options.map((opt) => {
          const pct =
            showResults && poll.totalVotes > 0
              ? Math.round((opt.voteCount / poll.totalVotes) * 100)
              : 0;
          const isPending = pendingOptionId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`poll-option-${opt.id}`}
              disabled={!interactive || Boolean(pendingOptionId)}
              onClick={() => void handleOptionClick(opt.id, opt.votedByMe)}
              className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left transition-all disabled:cursor-default ${opt.votedByMe ? "border-accent/50 bg-accent-soft" : isOutgoing ? "lsm-poll-option-out" : "border-line bg-tint hover:bg-tint-strong"}`}
            >
              <div
                style={{ width: `${pct}%` }}
                className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-300 ${opt.votedByMe ? "bg-accent/20" : "bg-accent/10"}`}
              />
              <div className="relative flex items-start justify-between gap-2 text-xs">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <span
                    className={`mt-px flex h-4 w-4 shrink-0 items-center justify-center border transition-colors ${poll.allowMultiple ? "rounded" : "rounded-full"} ${opt.votedByMe ? "border-accent bg-accent text-white" : "border-current opacity-40"}`}
                  >
                    {isPending ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : opt.votedByMe ? (
                      <Check className="h-2.5 w-2.5" />
                    ) : null}
                  </span>
                  <span className="min-w-0 whitespace-normal break-words text-left font-medium text-fg">
                    {opt.text}
                  </span>
                </div>
                {showResults && (
                  <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
                    <span className="opacity-65">{opt.voteCount}</span>
                    <span className="font-semibold text-fg">{pct}%</span>
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
      <div data-testid="poll-vote-total" className="text-xs opacity-75 tabular-nums">
        {formatPollVoteTotal(poll.totalVotes)}
      </div>
    </div>
  );
});
