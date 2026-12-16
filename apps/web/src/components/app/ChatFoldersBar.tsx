import { type ChatFolderDTO, formatUnreadBadge } from "@lsm/shared/client";
import { FolderPlus, Pencil } from "lucide-react";
import type { WheelEvent } from "react";
import { FolderIconGlyph } from "./WorkspaceShellNav";

interface ChatFoldersBarProps {
  activeFolderId: string;
  /** Unread chats outside the archive (badge on «Все»). */
  allUnreadChats: number;
  chatFolders: ChatFolderDTO[];
  folderUnreadCounts: Map<string, number>;
  onSelectFolder: (folderId: string) => void;
  onEditFolder: (folder: ChatFolderDTO) => void;
  onCreateFolder: () => void;
}

/** Compact trigger rendered in the search row when the user has not created any folders yet. */
export function NewFolderIconButton({
  visible,
  onClick,
}: {
  visible: boolean;
  onClick: () => void;
}) {
  if (!visible) return null;
  return (
    <button
      type="button"
      data-testid="open-new-folder-btn"
      onClick={onClick}
      title="Новая папка чатов"
      aria-label="Новая папка чатов"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface-elevated text-fg-muted transition hover:bg-surface-hover hover:text-fg"
    >
      <FolderPlus className="h-3.5 w-3.5" />
    </button>
  );
}

export function ChatFoldersBar({
  activeFolderId,
  allUnreadChats,
  chatFolders,
  folderUnreadCounts,
  onSelectFolder,
  onEditFolder,
  onCreateFolder,
}: ChatFoldersBarProps) {
  if (chatFolders.length === 0) return null;
  // Mouse wheels scroll vertically; translate that into horizontal tab scrolling like Telegram Desktop.
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft += e.deltaY;
  };
  return (
    <div
      data-testid="chat-folders-bar"
      className="flex items-center border-b border-line px-2 pb-1.5"
    >
      <div onWheel={onWheel} className="lsm-folder-tabs flex min-w-0 flex-1 items-center gap-0.5">
        <button
          type="button"
          data-testid="folder-tab-all"
          aria-pressed={activeFolderId === "all"}
          onClick={() => onSelectFolder("all")}
          className={`lsm-folder-tab px-3 ${activeFolderId === "all" ? "is-active" : ""}`}
        >
          <span>Все</span>
          <UnreadChatsBadge count={allUnreadChats} testId="folder-unread-all" />
        </button>
        {chatFolders.map((f) => {
          const active = activeFolderId === f.id;
          const unrd = folderUnreadCounts.get(f.id) ?? 0;
          return (
            <div
              key={f.id}
              className={`lsm-folder-tab group/tab pr-1 ${active ? "is-active" : ""}`}
            >
              <button
                type="button"
                data-testid={`folder-tab-${f.id}`}
                aria-pressed={active}
                onClick={() => onSelectFolder(f.id)}
                className="inline-flex items-center gap-1.5 py-0.5 pl-2.5 pr-1"
              >
                <FolderIconGlyph icon={f.icon} className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[110px] truncate">{f.name}</span>
                <UnreadChatsBadge count={unrd} testId={`folder-unread-${f.id}`} />
              </button>
              <button
                type="button"
                data-testid={`folder-edit-${f.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditFolder(f);
                }}
                title={`Настроить папку «${f.name}»`}
                aria-label={`Настроить папку ${f.name}`}
                className="rounded-full p-1 opacity-0 transition hover:bg-tint-strong group-hover/tab:opacity-70 group-[.is-active]/tab:opacity-60 hover:!opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-60"
              >
                <Pencil className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        data-testid="open-new-folder-btn"
        onClick={onCreateFolder}
        title="Новая папка чатов"
        aria-label="Новая папка чатов"
        className="ml-1 inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-fg-muted transition hover:bg-tint-strong hover:text-fg"
      >
        <FolderPlus className="h-3.5 w-3.5" />
        {chatFolders.length === 0 && <span>Папка</span>}
      </button>
    </div>
  );
}

function UnreadChatsBadge({ count, testId }: { count: number; testId: string }) {
  if (count <= 0) return null;
  return (
    <span
      data-testid={testId}
      title="Непрочитанные чаты"
      className="min-w-[18px] rounded-full bg-accent px-1.5 py-px text-center text-[10px] font-semibold leading-4 text-white tabular-nums"
    >
      {formatUnreadBadge(count)}
    </span>
  );
}
