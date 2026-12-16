import type { FeedbackProduct } from "@lsm/shared/client";
import {
  Compass,
  Hash,
  MessageSquareHeart,
  Plus,
  Sparkles,
  SquarePen,
  UserPlus,
  Users,
} from "lucide-react";

export function ComposeMenuPopover({
  open,
  onToggle,
  size = "desktop",
  align = "right",
  onNewDm,
  onNewGroup,
  onNewChannel,
  onDiscover,
  onExternalInvite,
  onOpenPlushkin,
  onOpenFeedback,
}: {
  open: boolean;
  onToggle: () => void;
  size?: "desktop" | "mobile";
  align?: "right" | "left";
  onNewDm: () => void;
  onNewGroup: () => void;
  onNewChannel: () => void;
  onDiscover: () => void;
  onExternalInvite: () => void;
  onOpenPlushkin?: () => void;
  onOpenFeedback?: (product: FeedbackProduct) => void;
}) {
  const itemCls =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-tint transition";
  const popoverAlignCls = align === "left" ? "left-0 top-full" : "right-0 top-full";
  const openFeedback = (product: FeedbackProduct) => {
    onToggle();
    onOpenFeedback?.(product);
  };
  return (
    <div className="relative" data-ui-popover-root>
      <button
        type="button"
        data-testid="open-compose-menu-btn"
        onClick={onToggle}
        title="Новый чат, группа или канал"
        aria-label="Новый чат, группа или канал"
        className={`flex ${size === "mobile" ? "h-8 w-8 text-fg-secondary" : "h-7 w-7 text-fg-muted"} items-center justify-center rounded-lg transition ${open ? "bg-tint-strong text-fg" : "hover:bg-tint hover:text-fg"}`}
      >
        <Plus className={size === "mobile" ? "h-[18px] w-[18px]" : "h-4 w-4"} />
      </button>
      {open && (
        <div
          className={`animate-lsm-popover absolute ${popoverAlignCls} ${size === "mobile" ? "z-50" : "z-40"} mt-1.5 w-56 rounded-xl border border-line-strong bg-surface p-1 text-xs text-fg shadow-xl`}
        >
          {onOpenPlushkin && (
            <>
              <button
                type="button"
                data-testid="compose-open-plushkin-btn"
                onClick={onOpenPlushkin}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-fg transition hover:bg-accent-soft"
              >
                <span className="flex items-center gap-2.5 font-medium">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  <span>Чат с Плюшкиным</span>
                </span>
                <span className="rounded bg-accent-soft px-1.5 py-0.25 text-[9px] font-semibold text-accent">
                  AI
                </span>
              </button>
              <div className="my-1 border-t border-line" />
            </>
          )}
          <button type="button" data-testid="open-new-dm-btn" onClick={onNewDm} className={itemCls}>
            <SquarePen className="h-3.5 w-3.5 text-fg-muted" />
            <span>Личное сообщение</span>
          </button>
          <button
            type="button"
            data-testid="open-new-group-btn"
            onClick={onNewGroup}
            className={itemCls}
          >
            <Users className="h-3.5 w-3.5 text-fg-muted" />
            <span>Новая группа</span>
          </button>
          <button
            type="button"
            data-testid="open-new-channel-btn"
            onClick={onNewChannel}
            className={itemCls}
          >
            <Hash className="h-3.5 w-3.5 text-fg-muted" />
            <span>Новый канал</span>
          </button>
          <button
            type="button"
            data-testid="open-discover-channels-btn"
            onClick={onDiscover}
            className={itemCls}
          >
            <Compass className="h-3.5 w-3.5 text-fg-muted" />
            <span>Каталог каналов</span>
          </button>
          <div className="my-1 border-t border-line" />
          <button
            type="button"
            data-testid="open-external-invite-btn"
            onClick={onExternalInvite}
            className={itemCls}
          >
            <UserPlus className="h-3.5 w-3.5 text-fg-muted" />
            <span>Пригласить внешнего</span>
          </button>
          {onOpenFeedback && (
            <>
              <div className="my-1 border-t border-line" />
              <button
                type="button"
                data-testid="open-feedback-lsm-ai-btn"
                onClick={() => openFeedback("lsm_ai")}
                className={itemCls}
              >
                <MessageSquareHeart className="h-3.5 w-3.5 text-violet-400" />
                <span>Обратная связь · LSM.AI</span>
              </button>
              <button
                type="button"
                data-testid="open-feedback-comms-btn"
                onClick={() => openFeedback("comms")}
                className={itemCls}
              >
                <MessageSquareHeart className="h-3.5 w-3.5 text-sky-400" />
                <span>Обратная связь · Comms</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
