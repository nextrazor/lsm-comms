import type { ConversationSummaryDTO } from "@lsm/shared/client";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  FolderInput,
  LogOut,
  MailOpen,
  MessagesSquare,
  Pin,
  PinOff,
  Trash2,
  Video,
} from "lucide-react";
import { isConversationMuted } from "../../hooks/useMessengerDomain";
import {
  ContextMenuItem,
  type ContextMenuPoint,
  ContextMenuSeparator,
  ContextMenuSurface,
} from "../ui/ContextMenuSurface";

type ConvHandler = (conv: ConversationSummaryDTO) => void;

export interface ConversationContextMenuProps {
  conv: ConversationSummaryDTO;
  point: ContextMenuPoint;
  onClose: () => void;
  onTogglePin?: ConvHandler;
  onToggleMute?: ConvHandler;
  onToggleUnread?: ConvHandler;
  onToggleArchive?: ConvHandler;
  onOpenFolders?: ConvHandler;
  onOpenTopics?: ConvHandler;
  onOpenVideoChat?: ConvHandler;
  onLeave?: ConvHandler;
  onDelete?: ConvHandler;
}

/** Right-click / long-press menu for a sidebar conversation row. Items render only when a handler is wired. */
export function ConversationContextMenu(p: ConversationContextMenuProps) {
  const { conv: c } = p;
  const muted = isConversationMuted(c);
  const hasUnread = (c.unreadCount || 0) > 0 || Boolean(c.markedUnread);
  const isGroupLike = c.type === "group" || c.type === "channel";
  const live = c.type === "group" && c.activeVideoChat?.status === "active";
  const act = (fn?: ConvHandler) => () => {
    p.onClose();
    fn?.(c);
  };
  const destructive = (p.onLeave && isGroupLike && c.myRole !== "owner") || p.onDelete;

  return (
    <ContextMenuSurface
      point={p.point}
      onClose={p.onClose}
      ariaLabel={`Действия с чатом ${c.title}`}
      testId={`conv-context-menu-${c.id}`}
      className="w-[232px] p-1"
    >
      {p.onTogglePin && !c.isArchived && (
        <ContextMenuItem
          icon={c.isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          label={c.isPinned ? "Открепить" : "Закрепить"}
          testId={`conv-ctx-pin-${c.id}`}
          onSelect={act(p.onTogglePin)}
        />
      )}
      {p.onToggleMute && (
        <ContextMenuItem
          icon={muted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          label={muted ? "Включить уведомления" : "Без звука"}
          testId={`conv-ctx-mute-${c.id}`}
          onSelect={act(p.onToggleMute)}
        />
      )}
      {p.onToggleUnread && (
        <ContextMenuItem
          icon={<MailOpen className="h-4 w-4" />}
          label={hasUnread ? "Отметить прочитанным" : "Отметить непрочитанным"}
          testId={`conv-ctx-unread-${c.id}`}
          onSelect={act(p.onToggleUnread)}
        />
      )}
      {p.onOpenFolders && (
        <ContextMenuItem
          icon={<FolderInput className="h-4 w-4" />}
          label="В папку…"
          testId={`conv-ctx-folders-${c.id}`}
          onSelect={act(p.onOpenFolders)}
        />
      )}
      {p.onOpenTopics && c.topicsEnabled && (
        <ContextMenuItem
          icon={<MessagesSquare className="h-4 w-4" />}
          label="Темы"
          testId={`conv-ctx-topics-${c.id}`}
          onSelect={act(p.onOpenTopics)}
        />
      )}
      {p.onOpenVideoChat && c.type === "group" && (
        <ContextMenuItem
          icon={<Video className={`h-4 w-4 ${live ? "text-emerald-500" : ""}`} />}
          label={live ? "Присоединиться к видеочату" : "Начать видеочат"}
          testId={`conv-ctx-video-${c.id}`}
          onSelect={act(p.onOpenVideoChat)}
        />
      )}
      {p.onToggleArchive && (
        <ContextMenuItem
          icon={
            c.isArchived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />
          }
          label={c.isArchived ? "Вернуть из архива" : "В архив"}
          testId={`conv-ctx-archive-${c.id}`}
          onSelect={act(p.onToggleArchive)}
        />
      )}
      {destructive && <ContextMenuSeparator />}
      {p.onLeave && isGroupLike && c.myRole !== "owner" && (
        <ContextMenuItem
          icon={<LogOut className="h-4 w-4" />}
          label={c.type === "channel" ? "Покинуть канал" : "Покинуть группу"}
          danger
          testId={`conv-ctx-leave-${c.id}`}
          onSelect={act(p.onLeave)}
        />
      )}
      {p.onDelete && (
        <ContextMenuItem
          icon={<Trash2 className="h-4 w-4" />}
          label="Удалить чат"
          danger
          testId={`conv-ctx-delete-${c.id}`}
          onSelect={act(p.onDelete)}
        />
      )}
    </ContextMenuSurface>
  );
}
