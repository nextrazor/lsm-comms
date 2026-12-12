import type { ConversationSummaryDTO, PublicUser } from "@lsm/shared/client";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  FolderPlus,
  GripVertical,
  Hash,
  MailOpen,
  Megaphone,
  MoreVertical,
  Pin,
  PinOff,
  Users,
} from "lucide-react";
import { memo } from "react";
import { formatLastMessageSnippet, isConversationMuted } from "../../hooks/useMessengerDomain";
import { useDraftSnippet } from "../../lib/chatDrafts";
import { formatConversationTime, getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { useConversationTyping, useUserPresence } from "../../lib/workspaceLiveStore";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";

export interface ConversationListItemProps {
  conv: ConversationSummaryDTO;
  pinnedIndex: number;
  pinnedCount: number;
  isSelected: boolean;
  pinReorderMode: boolean;
  isDragging: boolean;
  isDragTarget: boolean;
  isMenuOpen: boolean;
  pinBusy: boolean;
  prefBusy: boolean;
  usersById: Record<string, PublicUser>;
  onSelect: (id: string) => void;
  onToggleMenu: (id: string) => void;
  onTogglePin: (conv: ConversationSummaryDTO) => void;
  onOpenFolders: (conv: ConversationSummaryDTO) => void;
  onToggleMute: (conv: ConversationSummaryDTO) => void;
  onToggleUnread: (conv: ConversationSummaryDTO) => void;
  onToggleArchive: (conv: ConversationSummaryDTO) => void;
  onMovePin: (id: string, dir: "up" | "down") => void;
  onDragStart: (
    id: string,
    isPinned: boolean,
    isArchived: boolean,
    e: React.DragEvent<HTMLElement>,
  ) => void;
  onDragOver: (
    id: string,
    isPinned: boolean,
    isArchived: boolean,
    e: React.DragEvent<HTMLElement>,
  ) => void;
  onDragLeave: (id: string) => void;
  onDrop: (
    id: string,
    isPinned: boolean,
    isArchived: boolean,
    e: React.DragEvent<HTMLElement>,
  ) => void;
  onDragEnd: () => void;
}

export const ConversationListItem = memo(function ConversationListItem(
  p: ConversationListItemProps,
) {
  const {
    conv: c,
    pinnedIndex,
    pinnedCount,
    isSelected,
    pinReorderMode,
    isDragging,
    isDragTarget,
    isMenuOpen,
    pinBusy,
    prefBusy,
    usersById,
  } = p;
  const peerId = c.type === "dm" ? (c.peerUser?.id ?? c.peerUserId ?? null) : null;
  const peerPresence = useUserPresence(peerId);
  const typingUsers = useConversationTyping(c.id);
  const draftText = useDraftSnippet(c.id);

  const ts = formatConversationTime(c.lastMessage?.createdAt ?? c.createdAt);
  const unread = c.unreadCount || 0;
  const hasMarkedUnread = Boolean(c.markedUnread);
  const muted = isConversationMuted(c);
  const peerUserObj = peerId ? usersById[peerId] : undefined;
  const statusEmoji = peerUserObj?.statusEmoji ?? c.peerUser?.statusEmoji;
  const statusText = peerUserObj?.statusText ?? c.peerUser?.statusText;

  return (
    <li
      draggable={c.isPinned && !c.isArchived}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onToggleMenu(c.id);
      }}
      onDragStart={(e) => p.onDragStart(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragOver={(e) => p.onDragOver(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragLeave={() => p.onDragLeave(c.id)}
      onDrop={(e) => p.onDrop(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragEnd={p.onDragEnd}
      className={`group relative flex items-center rounded-xl transition ${isMenuOpen ? "z-30" : ""} ${isSelected ? "bg-selection text-white" : c.isPinned && !c.isArchived ? "bg-white/[0.025] text-slate-100 hover:bg-surface-elevated" : "text-slate-100 hover:bg-surface-elevated"} ${isDragging ? "opacity-50" : ""} ${isDragTarget ? "ring-2 ring-sky-400/80" : ""}`}
    >
      {c.isPinned && !c.isArchived && pinReorderMode && (
        <div className="flex shrink-0 items-center pl-1.5 text-slate-400">
          <GripVertical className="h-4 w-4 cursor-grab" />
        </div>
      )}
      <button
        type="button"
        data-testid={`conv-item-${c.id}`}
        onClick={() => p.onSelect(c.id)}
        className={`flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left ${c.isPinned && !c.isArchived && pinReorderMode ? "pr-16" : "pr-3"}`}
      >
        <div className="relative shrink-0">
          {c.type === "dm" && c.peerUser ? (
            <UserAvatar
              displayName={c.peerUser.displayName || c.title}
              avatarUrl={peerUserObj?.avatarUrl ?? c.peerUser.avatarUrl}
              size="lg"
              className="h-11 w-11 shadow-sm"
              testId={`conv-avatar-${c.id}`}
            />
          ) : c.avatarUrl ? (
            <img
              src={c.avatarUrl}
              alt={c.title}
              loading="lazy"
              decoding="async"
              data-testid={`conv-avatar-${c.id}`}
              className="h-11 w-11 rounded-full object-cover shadow-sm ring-1 ring-white/10"
            />
          ) : (
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white shadow-sm ${getAvatarGradient(c.title)}`}
            >
              {c.type === "channel" ? (
                c.isBroadcast ? (
                  <Megaphone className="h-5 w-5" />
                ) : (
                  <Hash className="h-5 w-5" />
                )
              ) : c.type === "group" ? (
                <Users className="h-5 w-5" />
              ) : (
                getInitials(c.title)
              )}
            </div>
          )}
          {peerPresence &&
            (peerPresence.status === "online" || peerPresence.status === "in_call") && (
              <span
                data-testid={`conv-presence-${c.id}`}
                title={peerPresence.status === "in_call" ? "В звонке" : "В сети"}
                className={`absolute bottom-0 right-0 h-3 w-3 rounded-full ring-2 ring-surface ${peerPresence.status === "in_call" ? "bg-sky-400" : "bg-emerald-400"}`}
              />
            )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate text-sm font-semibold">{c.title}</span>
              {c.type === "dm" && statusEmoji && (
                <StatusEmojiBadge
                  emoji={statusEmoji}
                  statusText={statusText}
                  className="text-sm"
                  testId={`conv-status-emoji-${c.id}`}
                />
              )}
              {muted && (
                <BellOff
                  data-testid={`conv-muted-icon-${c.id}`}
                  aria-label="Уведомления отключены"
                  className={`h-3 w-3 shrink-0 ${isSelected ? "text-sky-200/80" : "text-slate-400"}`}
                />
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {c.isPinned && !c.isArchived && (
                <Pin
                  data-testid={`conv-pinned-icon-${c.id}`}
                  className={`h-3 w-3 ${isSelected ? "text-sky-200" : "text-sky-400/80"}`}
                />
              )}
              {ts && (
                <span
                  className={`text-[11px] tabular-nums ${isSelected ? "text-sky-100/80" : "text-slate-400"}`}
                >
                  {ts}
                </span>
              )}
            </div>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            {typingUsers.length > 0 ? (
              <span
                data-testid={`conv-typing-${c.id}`}
                className={`truncate text-xs font-medium ${isSelected ? "text-emerald-200" : "text-emerald-400"}`}
              >
                {typingUsers.length === 1
                  ? `${typingUsers[0]?.userName ?? ""} печатает...`
                  : `${typingUsers.length} печатают...`}
              </span>
            ) : draftText ? (
              <span data-testid={`conv-draft-${c.id}`} className="truncate text-xs">
                <span className="font-medium text-rose-400">Черновик:</span>{" "}
                <span className={isSelected ? "text-sky-100/90" : "text-slate-300"}>
                  {draftText}
                </span>
              </span>
            ) : (
              <span
                className={`truncate text-xs ${isSelected ? "text-[var(--lsm-text-secondary)]" : "text-slate-400"}`}
              >
                {formatLastMessageSnippet(c)}
              </span>
            )}
            <div className="flex items-center gap-1 shrink-0">
              {c.hasExternalMember && (
                <span className="rounded px-1.5 py-0.5 text-[10px] font-medium border border-amber-500/30 bg-amber-500/12 text-amber-400">
                  Внешний
                </span>
              )}
              {c.type === "group" && (
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400 tabular-nums">
                  {c.memberCount} уч.
                </span>
              )}
              {c.type === "channel" && (
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                  {c.isBroadcast ? "Трансляция" : "Канал"}
                </span>
              )}
              {unread > 0 ? (
                <span
                  data-testid={`conv-unread-badge-${c.id}`}
                  className={`flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${muted ? "bg-slate-600/80 text-slate-200" : "bg-[var(--lsm-accent)] text-white"}`}
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : hasMarkedUnread ? (
                <span
                  data-testid={`conv-marked-unread-${c.id}`}
                  title="Отмечено непрочитанным"
                  className={`h-2.5 w-2.5 rounded-full ${isSelected ? "bg-white" : muted ? "bg-slate-500" : "bg-accent"}`}
                />
              ) : null}
            </div>
          </div>
        </div>
      </button>
      {c.isPinned && !c.isArchived && pinReorderMode ? (
        <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          <button
            type="button"
            data-testid={`pin-move-up-${c.id}`}
            disabled={pinnedIndex <= 0}
            onClick={(e) => {
              e.stopPropagation();
              p.onMovePin(c.id, "up");
            }}
            title="Поднять выше"
            aria-label={`Поднять ${c.title} выше`}
            className="rounded-lg p-1 text-slate-300 hover:bg-white/15 hover:text-white disabled:opacity-25"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid={`pin-move-down-${c.id}`}
            disabled={pinnedIndex >= pinnedCount - 1}
            onClick={(e) => {
              e.stopPropagation();
              p.onMovePin(c.id, "down");
            }}
            title="Опустить ниже"
            aria-label={`Опустить ${c.title} ниже`}
            className="rounded-lg p-1 text-slate-300 hover:bg-white/15 hover:text-white disabled:opacity-25"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div
          data-conv-menu-root
          className={`absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg bg-surface/95 p-0.5 shadow-sm backdrop-blur-sm transition ${isMenuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`}
        >
          <button
            type="button"
            data-testid={`conv-pin-btn-${c.id}`}
            disabled={pinBusy}
            onClick={(e) => {
              e.stopPropagation();
              p.onTogglePin(c);
            }}
            title={c.isPinned ? "Открепить чат" : "Закрепить чат"}
            aria-label={c.isPinned ? `Открепить ${c.title}` : `Закрепить ${c.title}`}
            className={`rounded-md p-1.5 transition ${c.isPinned ? "text-sky-400 hover:bg-white/10" : "text-slate-300 hover:bg-white/10 hover:text-white"}`}
          >
            {c.isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            data-testid={`conv-folders-btn-${c.id}`}
            onClick={(e) => {
              e.stopPropagation();
              p.onOpenFolders(c);
            }}
            title="Добавить или убрать из папок"
            aria-label={`Папки для ${c.title}`}
            className="rounded-md p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid={`conv-actions-btn-${c.id}`}
            onClick={(e) => {
              e.stopPropagation();
              p.onToggleMenu(c.id);
            }}
            title="Действия с чатом"
            aria-label={`Действия для ${c.title}`}
            className="rounded-md p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <MoreVertical className="h-3.5 w-3.5" />
          </button>
          {isMenuOpen && (
            <div
              role="menu"
              data-testid={`conv-actions-menu-${c.id}`}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key !== "Escape") e.stopPropagation();
              }}
              className="absolute right-0 top-full z-40 mt-1 w-52 rounded-xl border border-white/10 bg-surface p-1 text-xs text-slate-100 shadow-2xl"
            >
              <button
                type="button"
                data-testid={`conv-mute-action-${c.id}`}
                disabled={prefBusy}
                onClick={() => p.onToggleMute(c)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
              >
                {muted ? (
                  <Bell className="h-3.5 w-3.5 text-sky-400" />
                ) : (
                  <BellOff className="h-3.5 w-3.5 text-amber-300" />
                )}
                <span>{muted ? "Включить звук" : "Без звука"}</span>
              </button>
              <button
                type="button"
                data-testid={`conv-unread-action-${c.id}`}
                disabled={prefBusy}
                onClick={() => p.onToggleUnread(c)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
              >
                <MailOpen className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  {unread > 0 || hasMarkedUnread
                    ? "Отметить прочитанным"
                    : "Отметить непрочитанным"}
                </span>
              </button>
              <button
                type="button"
                data-testid={`conv-archive-action-${c.id}`}
                disabled={prefBusy}
                onClick={() => p.onToggleArchive(c)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
              >
                {c.isArchived ? (
                  <ArchiveRestore className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Archive className="h-3.5 w-3.5 text-slate-300" />
                )}
                <span>{c.isArchived ? "Из архива" : "В архив"}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
});
