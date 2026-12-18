import type { ConversationSummaryDTO } from "@lsm/shared/client";
import {
  Bell,
  BellOff,
  Eraser,
  Folder,
  Images,
  MoreHorizontal,
  Phone,
  Pin,
  PinOff,
  Search,
  Users,
} from "lucide-react";

export function ConversationHeaderMenu({
  conv,
  muted,
  open,
  prefBusy,
  pinBusy,
  canModerate = false,
  onToggleOpen,
  onOpenSharedMedia,
  onOpenCallHistory,
  onOpenClean,
  onToggleMute,
  onTogglePin,
  onOpenFolders,
  onOpenMembers,
}: {
  conv: ConversationSummaryDTO;
  muted: boolean;
  open: boolean;
  prefBusy: boolean;
  pinBusy: boolean;
  canModerate?: boolean;
  onToggleOpen: () => void;
  onOpenSharedMedia?: () => void;
  onOpenCallHistory?: () => void;
  onOpenClean?: () => void;
  onToggleMute: () => void;
  onTogglePin: () => void;
  onOpenFolders: () => void;
  onOpenMembers: () => void;
}) {
  return (
    <div className="relative" data-ui-popover-root>
      <button
        type="button"
        data-testid="conv-header-more-btn"
        onClick={onToggleOpen}
        title="Действия с чатом"
        aria-label="Действия с чатом"
        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${open ? "bg-tint-strong text-fg" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div className="animate-lsm-popover absolute right-0 top-full z-40 mt-1.5 w-52 rounded-xl border border-line-strong bg-surface p-1 text-xs text-fg shadow-xl">
          <button
            type="button"
            data-testid="conv-header-search-btn"
            onClick={() => {
              onToggleOpen();
              window.dispatchEvent(new CustomEvent("lsm:focus-chat-search"));
            }}
            className="flex sm:hidden w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
          >
            <Search className="h-3.5 w-3.5 text-fg-muted" />
            <span>Поиск по чату</span>
          </button>
          {onOpenSharedMedia && (
            <button
              type="button"
              data-testid="chat-shared-media-btn"
              onClick={onOpenSharedMedia}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
            >
              <Images className="h-3.5 w-3.5 text-fg-muted" />
              <span>Медиа, файлы и ссылки</span>
            </button>
          )}
          {onOpenCallHistory && (conv.type === "dm" || conv.type === "group") && (
            <button
              type="button"
              data-testid="chat-call-history-menu-btn"
              onClick={onOpenCallHistory}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
            >
              <Phone className="h-3.5 w-3.5 text-fg-muted" />
              <span>История звонков</span>
            </button>
          )}
          <button
            type="button"
            data-testid="conv-header-mute-btn"
            disabled={prefBusy}
            onClick={onToggleMute}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover disabled:opacity-50 transition"
          >
            {muted ? (
              <BellOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <Bell className="h-3.5 w-3.5 text-fg-muted" />
            )}
            <span>{muted ? "Включить звук" : "Без звука"}</span>
          </button>
          <button
            type="button"
            data-testid="conv-header-pin-btn"
            disabled={pinBusy}
            onClick={onTogglePin}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover disabled:opacity-50 transition"
          >
            {conv.isPinned ? (
              <PinOff className="h-3.5 w-3.5 text-fg-muted" />
            ) : (
              <Pin className="h-3.5 w-3.5 text-fg-muted" />
            )}
            <span>{conv.isPinned ? "Открепить чат" : "Закрепить чат"}</span>
          </button>
          <button
            type="button"
            data-testid="conv-header-folders-btn"
            onClick={onOpenFolders}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
          >
            <Folder className="h-3.5 w-3.5 text-fg-muted" />
            <span>Папки чата</span>
          </button>
          {(conv.type === "group" || conv.type === "channel") && (
            <button
              type="button"
              onClick={onOpenMembers}
              className="flex sm:hidden w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-hover transition"
            >
              <Users className="h-3.5 w-3.5 text-fg-muted" />
              <span>Участники</span>
            </button>
          )}
          {canModerate && onOpenClean && (
            <>
              <div className="my-1 border-t border-line" />
              <button
                type="button"
                data-testid="clean-messages-btn"
                onClick={onOpenClean}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
              >
                <Eraser className="h-3.5 w-3.5 text-fg-muted" />
                <span>Чистка сообщений</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
