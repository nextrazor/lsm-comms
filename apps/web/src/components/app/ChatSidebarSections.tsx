import type { ChatFolderDTO } from "@lsm/shared/client";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Folder,
  MessageSquare,
  Pencil,
  Plus,
  Search,
} from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "../EmptyState";

export function ChatSidebarEmptyState({
  compact,
  normSearch,
  activeFolder,
  isExternalUser,
  onClearSearch,
  onExpandChatList,
  onEditActiveFolder,
  onOpenNewDm,
}: {
  compact: boolean;
  normSearch: string;
  activeFolder: ChatFolderDTO | null;
  isExternalUser: boolean;
  onClearSearch: () => void;
  onExpandChatList: () => void;
  onEditActiveFolder: (folder: ChatFolderDTO) => void;
  onOpenNewDm: () => void;
}) {
  if (compact) {
    return (
      <div className="flex flex-col items-center gap-2 py-4">
        <button
          type="button"
          onClick={() => {
            if (normSearch) onClearSearch();
            else onExpandChatList();
          }}
          title={normSearch ? "Сбросить поиск" : "Развернуть список чатов"}
          aria-label={normSearch ? "Сбросить поиск" : "Развернуть список чатов"}
          className="flex h-11 w-11 items-center justify-center rounded-2xl bg-tint text-fg-muted transition hover:bg-tint-strong hover:text-fg"
        >
          {normSearch ? (
            <Search className="h-5 w-5" />
          ) : activeFolder ? (
            <Folder className="h-5 w-5" />
          ) : (
            <MessageSquare className="h-5 w-5" />
          )}
        </button>
      </div>
    );
  }

  return (
    <EmptyState
      compact
      tone="sky"
      icon={
        normSearch ? (
          <Search className="h-5 w-5" />
        ) : activeFolder ? (
          <Folder className="h-5 w-5" />
        ) : (
          <MessageSquare className="h-5 w-5" />
        )
      }
      title={
        normSearch
          ? "Ничего не найдено"
          : activeFolder
            ? `Папка «${activeFolder.name}» пуста`
            : "Нет чатов и каналов"
      }
      description={
        normSearch
          ? "Попробуйте другой запрос или откройте глобальный поиск сообщений."
          : activeFolder
            ? "Добавьте нужные диалоги или каналы в эту папку."
            : isExternalUser
              ? "У вас пока нет доступных чатов."
              : "Начните диалог с коллегой, создайте группу или откройте «Каталог»."
      }
      primaryAction={
        normSearch
          ? { label: "Сбросить поиск", onClick: onClearSearch }
          : activeFolder
            ? {
                label: "Добавить чаты в папку",
                icon: <Pencil className="h-3.5 w-3.5" />,
                onClick: () => onEditActiveFolder(activeFolder),
              }
            : !isExternalUser
              ? {
                  label: "Новый диалог",
                  icon: <Plus className="h-3.5 w-3.5" />,
                  onClick: onOpenNewDm,
                }
              : undefined
      }
    />
  );
}

export function ChatSidebarArchiveSection({
  compact,
  isArchiveOpen,
  archivedCount,
  archiveUnreadCount,
  onToggleArchive,
  children,
}: {
  compact: boolean;
  isArchiveOpen: boolean;
  archivedCount: number;
  archiveUnreadCount: number;
  onToggleArchive: () => void;
  children: ReactNode;
}) {
  if (compact) {
    return (
      <div className="mt-2 flex flex-col items-center border-t border-line pt-1.5">
        <button
          type="button"
          data-testid="archive-section-toggle"
          aria-expanded={isArchiveOpen}
          onClick={onToggleArchive}
          title={`Архив (${archivedCount})`}
          aria-label={`Архив (${archivedCount})`}
          className={`relative flex h-11 w-11 items-center justify-center rounded-2xl transition ${isArchiveOpen ? "bg-tint-strong text-fg" : "text-fg-muted hover:bg-tint hover:text-fg"}`}
        >
          <Archive className="h-5 w-5" />
          {archiveUnreadCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-slate-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface tabular-nums">
              {archiveUnreadCount > 99 ? "99+" : archiveUnreadCount}
            </span>
          )}
        </button>
        {isArchiveOpen && <ul className="mt-1 w-full space-y-1">{children}</ul>}
      </div>
    );
  }

  return (
    <div className="mt-2 pt-1.5 border-t border-white/[0.06]">
      <button
        type="button"
        data-testid="archive-section-toggle"
        onClick={onToggleArchive}
        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-white/[0.05] hover:text-slate-200"
      >
        <span className="inline-flex items-center gap-1.5">
          {isArchiveOpen ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <Archive className="h-3.5 w-3.5 text-slate-400" />
          <span>Архив ({archivedCount})</span>
        </span>
        {archiveUnreadCount > 0 && (
          <span className="rounded-full bg-slate-600/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-100 tabular-nums">
            {archiveUnreadCount > 99 ? "99+" : archiveUnreadCount}
          </span>
        )}
      </button>
      {isArchiveOpen && <ul className="mt-0.5 space-y-0.5">{children}</ul>}
    </div>
  );
}
