import {
  type ConversationSummaryDTO,
  formatParticipantsCount,
  formatUnreadBadge,
  isBotApiUser,
  isPlushkinDm,
  type PublicUser,
} from "@lsm/shared/client";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  ChevronDown,
  FolderPlus,
  GripVertical,
  Hash,
  MailOpen,
  Megaphone,
  Mic,
  Pin,
  PinOff,
  Sparkles,
  Users,
  Video,
} from "lucide-react";
import { memo, useState } from "react";
import { useMessageTouchGestures } from "../../hooks/useMessageTouchGestures";
import { formatLastMessageSnippet, isConversationMuted } from "../../hooks/useMessengerDomain";
import { useDraftSnippet } from "../../lib/chatDrafts";
import { formatCompactConversationTooltip } from "../../lib/chatTelegramHelpers";
import { formatConversationTime, getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { useConversationTyping, useUserPresence } from "../../lib/workspaceLiveStore";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";
import type { ContextMenuPoint } from "../ui/ContextMenuSurface";
import { ConversationContextMenu } from "./ConversationContextMenu";

export interface ConversationListItemProps {
  conv: ConversationSummaryDTO;
  currentUserName?: string;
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
  /** When provided, right-click / long-press is delegated to the parent instead of the built-in menu. */
  onContextMenuConversation?: (conv: ConversationSummaryDTO, point: ContextMenuPoint) => void;
  onOpenGroupVideoChat?: (convId: string) => void;
  /** Collapses the item into a centered 52x52 avatar button with corner badges. */
  compact?: boolean;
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
    compact = false,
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
  const isPlushkinBot = isPlushkinDm(c);
  const statusEmoji = peerUserObj?.statusEmoji ?? c.peerUser?.statusEmoji;
  const statusText = peerUserObj?.statusText ?? c.peerUser?.statusText;
  const isBotDm = c.type === "dm" && isBotApiUser(c.peerUser);
  const liveVideo =
    c.type === "group" && c.activeVideoChat?.status === "active" ? c.activeVideoChat : null;
  const showReorder = Boolean(!compact && c.isPinned && !c.isArchived && pinReorderMode);
  const [ctxPoint, setCtxPoint] = useState<ContextMenuPoint | null>(null);
  const openContextMenu = (point: ContextMenuPoint) => {
    if (isMenuOpen) p.onToggleMenu(c.id);
    if (p.onContextMenuConversation) p.onContextMenuConversation(c, point);
    else setCtxPoint(point);
  };
  const touch = useMessageTouchGestures({ enabled: !showReorder, onLongPress: openContextMenu });
  const menuItemCls = "lsm-context-menu-item";
  const displayTitle = isPlushkinBot ? c.peerUser?.displayName || "Плюшкин" : c.title;
  const compactTooltip = formatCompactConversationTooltip({
    title: displayTitle,
    unreadCount: unread,
    markedUnread: hasMarkedUnread,
    liveVideoParticipants: liveVideo?.participantCount ?? null,
    muted,
  });

  const avatarMedia = isPlushkinBot ? (
    <div
      data-testid={`conv-avatar-${c.id}`}
      className="flex h-11 w-11 items-center justify-center rounded-full border border-accent/40 bg-accent-soft text-accent shadow-sm"
    >
      <Sparkles className="h-5 w-5" />
    </div>
  ) : c.type === "dm" && c.peerUser ? (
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
  );

  const avatarBottomBadge = liveVideo ? (
    <span
      data-testid={`conv-live-video-${c.id}`}
      title={`Видеочат в эфире: ${formatParticipantsCount(liveVideo.participantCount)}`}
      className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-live-fill ring-2 ring-surface"
    >
      {liveVideo.withVideo ? (
        <Video className="h-2.5 w-2.5 text-white" aria-hidden="true" />
      ) : (
        <Mic className="h-2.5 w-2.5 text-white" aria-hidden="true" />
      )}
    </span>
  ) : isPlushkinBot ? (
    <span
      data-testid={`conv-presence-${c.id}`}
      title="ИИ-ассистент всегда онлайн"
      className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-surface"
    />
  ) : (
    peerPresence &&
    (peerPresence.status === "online" || peerPresence.status === "in_call") && (
      <span
        data-testid={`conv-presence-${c.id}`}
        title={peerPresence.status === "in_call" ? "В звонке" : "В сети"}
        className={`absolute bottom-0 right-0 h-3 w-3 rounded-full ring-2 ring-surface ${peerPresence.status === "in_call" ? "bg-sky-400" : "bg-emerald-400"}`}
      />
    )
  );

  return (
    <li
      draggable={c.isPinned && !c.isArchived}
      onContextMenu={(e) => {
        if (touch.isContextMenuSuppressed()) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        if (showReorder) return;
        const keyboard = e.clientX === 0 && e.clientY === 0;
        const rect = e.currentTarget.getBoundingClientRect();
        openContextMenu(
          keyboard
            ? { x: rect.right - 24, y: rect.top + rect.height / 2 }
            : { x: e.clientX, y: e.clientY },
        );
      }}
      {...touch.handlers}
      onDragStart={(e) => p.onDragStart(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragOver={(e) => p.onDragOver(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragLeave={() => p.onDragLeave(c.id)}
      onDrop={(e) => p.onDrop(c.id, Boolean(c.isPinned), Boolean(c.isArchived), e)}
      onDragEnd={p.onDragEnd}
      className={`group relative flex items-center ${compact ? "justify-center" : `rounded-xl transition ${isMenuOpen ? "z-30" : ""} ${isSelected ? "bg-selection text-selection-fg ring-1 ring-inset ring-accent/35 shadow-xs" : c.isPinned && !c.isArchived ? "bg-tint text-fg hover:bg-surface-elevated" : "text-fg hover:bg-surface-elevated"}`} ${isDragging ? "opacity-50" : ""} ${isDragTarget ? "rounded-xl ring-2 ring-accent/80" : ""}`}
    >
      {compact ? (
        <>
          {isSelected && (
            <span
              aria-hidden="true"
              className="absolute -left-1 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-accent"
            />
          )}
          <button
            type="button"
            data-testid={`conv-item-${c.id}`}
            onClick={() => p.onSelect(c.id)}
            title={compactTooltip}
            aria-label={compactTooltip}
            aria-current={isSelected ? "true" : undefined}
            className={`relative flex h-[52px] w-[52px] items-center justify-center rounded-2xl transition ${isSelected ? "bg-selection text-selection-fg ring-1 ring-inset ring-accent/40 shadow-xs" : c.isPinned && !c.isArchived ? "bg-tint text-fg hover:bg-surface-elevated" : "text-fg hover:bg-surface-elevated"}`}
          >
            <div className="relative shrink-0">
              {avatarMedia}
              {avatarBottomBadge}
              {c.isPinned && !c.isArchived && (
                <span
                  data-testid={`conv-pinned-icon-${c.id}`}
                  title="Закреплён"
                  className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-surface text-accent ring-1 ring-line shadow-xs"
                >
                  <Pin className="h-2.5 w-2.5" />
                </span>
              )}
              {unread > 0 ? (
                <span
                  data-testid={`conv-unread-badge-${c.id}`}
                  className={`absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none ring-2 ring-surface tabular-nums ${muted ? "bg-slate-600 text-white" : "bg-accent text-white"}`}
                >
                  {formatUnreadBadge(unread)}
                </span>
              ) : hasMarkedUnread ? (
                <span
                  data-testid={`conv-marked-unread-${c.id}`}
                  title="Отмечено непрочитанным"
                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${muted ? "bg-fg-dim" : "bg-accent"}`}
                />
              ) : null}
            </div>
          </button>
        </>
      ) : (
        <>
          {c.isPinned && !c.isArchived && pinReorderMode && (
            <div className="flex shrink-0 items-center pl-1.5 text-slate-400">
              <GripVertical className="h-4 w-4 cursor-grab" />
            </div>
          )}
          <button
            type="button"
            data-testid={`conv-item-${c.id}`}
            onClick={() => p.onSelect(c.id)}
            className="flex min-w-0 flex-1 items-center gap-3 py-2 pl-2.5 pr-1.5 text-left"
          >
            <div className="relative shrink-0">
              {avatarMedia}
              {avatarBottomBadge}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-sm font-semibold">{displayTitle}</span>
                  {isPlushkinBot && (
                    <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0 text-[11px] font-semibold leading-4 text-accent">
                      AI
                    </span>
                  )}
                  {/* Only Bot DMs are "бот"; groups that merely contain bots stay unbadged. */}
                  {isBotDm && (
                    <span
                      data-testid={`conv-bot-badge-${c.id}`}
                      title="Чат с ботом"
                      className="lsm-chip-bot shrink-0"
                    >
                      бот
                    </span>
                  )}
                  {c.type === "channel" && c.isBroadcast && (
                    <span
                      title="Канал-трансляция"
                      className="shrink-0 rounded border border-line bg-surface-elevated px-1.5 py-0 text-[11px] font-medium leading-4 text-fg-secondary"
                    >
                      Канал
                    </span>
                  )}
                  {c.type === "dm" && !isPlushkinBot && statusEmoji && (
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
                      className="h-3 w-3 shrink-0 text-fg-muted"
                    />
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {c.isPinned && !c.isArchived && (
                    <Pin data-testid={`conv-pinned-icon-${c.id}`} className="h-3 w-3 text-accent" />
                  )}
                  {ts && (
                    <span
                      className={`text-[11px] tabular-nums ${isSelected ? "text-fg-secondary font-medium" : "text-fg-muted"}`}
                    >
                      {ts}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-0.5 flex items-start justify-between gap-2">
                {typingUsers.length > 0 ? (
                  <span
                    data-testid={`conv-typing-${c.id}`}
                    className="min-w-0 flex-1 line-clamp-2 break-words text-xs leading-[1.35] font-medium text-emerald-400"
                  >
                    {typingUsers.length === 1
                      ? `${typingUsers[0]?.userName ?? ""} печатает…`
                      : `${typingUsers.length} печатают…`}
                  </span>
                ) : draftText ? (
                  <span
                    data-testid={`conv-draft-${c.id}`}
                    className="min-w-0 flex-1 line-clamp-2 break-words text-xs leading-[1.35]"
                  >
                    <span className="font-medium text-rose-400">Черновик:</span>{" "}
                    <span className="text-fg-secondary">{draftText}</span>
                  </span>
                ) : (
                  <span
                    data-testid={`conv-preview-${c.id}`}
                    className={`min-w-0 flex-1 line-clamp-2 break-words text-xs leading-[1.35] ${isSelected ? "text-fg-secondary" : "text-fg-muted"}`}
                  >
                    {formatLastMessageSnippet(c, p.currentUserName)}
                  </span>
                )}
                <div className="flex shrink-0 items-center gap-1 pt-0.5">
                  {c.hasExternalMember && (
                    <span className="rounded px-1.5 py-0.5 text-[11px] font-medium border border-amber-500/30 bg-amber-500/12 text-amber-400">
                      Внешний
                    </span>
                  )}
                  {unread > 0 ? (
                    <span
                      data-testid={`conv-unread-badge-${c.id}`}
                      className={`flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${muted ? "bg-slate-600/80 text-white" : "bg-accent text-white"}`}
                    >
                      {formatUnreadBadge(unread)}
                    </span>
                  ) : hasMarkedUnread ? (
                    <span
                      data-testid={`conv-marked-unread-${c.id}`}
                      title="Отмечено непрочитанным"
                      className={`h-2.5 w-2.5 rounded-full ${muted ? "bg-fg-dim" : "bg-accent"}`}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          </button>
          {showReorder ? (
            <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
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
                className="rounded-lg p-1 text-fg-muted hover:bg-tint-strong hover:text-fg disabled:opacity-25"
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
                className="rounded-lg p-1 text-fg-muted hover:bg-tint-strong hover:text-fg disabled:opacity-25"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            // In-flow trailing slot: on hover it widens and the row's text column shrinks/truncates,
            // so quick actions never paint over the preview snippet or timestamp.
            <div data-conv-menu-root className="relative flex shrink-0 items-center self-stretch">
              <div
                className={`flex items-center overflow-hidden transition-[width,opacity] duration-150 ease-out ${isMenuOpen ? "w-8 opacity-100" : "w-0 opacity-0 group-hover:w-8 group-hover:opacity-100 group-has-[:focus-visible]:w-8 group-has-[:focus-visible]:opacity-100"}`}
              >
                <button
                  type="button"
                  data-testid={`conv-actions-btn-${c.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onToggleMenu(c.id);
                  }}
                  title="Действия с чатом"
                  aria-label={`Действия для ${c.title}`}
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen}
                  className={`mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition ${isMenuOpen ? "bg-tint-strong text-fg" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${isMenuOpen ? "rotate-180" : ""}`}
                  />
                </button>
              </div>
              {isMenuOpen && (
                <div
                  role="menu"
                  data-testid={`conv-actions-menu-${c.id}`}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape") e.stopPropagation();
                  }}
                  className="lsm-context-menu animate-lsm-ctx-menu-in absolute right-1 top-[calc(50%+14px)] z-40 w-56 origin-top-right p-1"
                >
                  {!c.isArchived && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`conv-pin-btn-${c.id}`}
                      disabled={pinBusy}
                      onClick={() => p.onTogglePin(c)}
                      className={menuItemCls}
                    >
                      {c.isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                      <span>{c.isPinned ? "Открепить" : "Закрепить"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`conv-mute-action-${c.id}`}
                    disabled={prefBusy}
                    onClick={() => p.onToggleMute(c)}
                    className={menuItemCls}
                  >
                    {muted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
                    <span>{muted ? "Включить звук" : "Без звука"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`conv-unread-action-${c.id}`}
                    disabled={prefBusy}
                    onClick={() => p.onToggleUnread(c)}
                    className={menuItemCls}
                  >
                    <MailOpen className="h-4 w-4" />
                    <span>
                      {unread > 0 || hasMarkedUnread
                        ? "Отметить прочитанным"
                        : "Отметить непрочитанным"}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`conv-folders-btn-${c.id}`}
                    onClick={() => p.onOpenFolders(c)}
                    className={menuItemCls}
                  >
                    <FolderPlus className="h-4 w-4" />
                    <span>В папку…</span>
                  </button>
                  {c.type === "group" && p.onOpenGroupVideoChat && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`conv-video-action-${c.id}`}
                      onClick={() => p.onOpenGroupVideoChat?.(c.id)}
                      className={menuItemCls}
                    >
                      <Video className={`h-4 w-4 ${liveVideo ? "text-emerald-500" : ""}`} />
                      <span>{liveVideo ? "Присоединиться к видеочату" : "Начать видеочат"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`conv-archive-action-${c.id}`}
                    disabled={prefBusy}
                    onClick={() => p.onToggleArchive(c)}
                    className={menuItemCls}
                  >
                    {c.isArchived ? (
                      <ArchiveRestore className="h-4 w-4" />
                    ) : (
                      <Archive className="h-4 w-4" />
                    )}
                    <span>{c.isArchived ? "Из архива" : "В архив"}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {ctxPoint && (
        <ConversationContextMenu
          conv={c}
          point={ctxPoint}
          onClose={() => setCtxPoint(null)}
          onTogglePin={p.onTogglePin}
          onToggleMute={p.onToggleMute}
          onToggleUnread={p.onToggleUnread}
          onToggleArchive={p.onToggleArchive}
          onOpenFolders={p.onOpenFolders}
          onOpenVideoChat={
            p.onOpenGroupVideoChat ? (conv) => p.onOpenGroupVideoChat?.(conv.id) : undefined
          }
        />
      )}
    </li>
  );
});
