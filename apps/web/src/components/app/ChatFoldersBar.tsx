import type { ChatFolderDTO } from "@lsm/shared/client";
import { FolderPlus, Pencil } from "lucide-react";
import { FolderIconGlyph } from "./WorkspaceShellNav";

interface ChatFoldersBarProps {
  activeFolderId: string;
  totalConversations: number;
  chatFolders: ChatFolderDTO[];
  folderCounts: Map<string, number>;
  folderUnreadCounts: Map<string, number>;
  onSelectFolder: (folderId: string) => void;
  onEditFolder: (folder: ChatFolderDTO) => void;
  onCreateFolder: () => void;
}

export function ChatFoldersBar({
  activeFolderId,
  totalConversations,
  chatFolders,
  folderCounts,
  folderUnreadCounts,
  onSelectFolder,
  onEditFolder,
  onCreateFolder,
}: ChatFoldersBarProps) {
  return (
    <div
      data-testid="chat-folders-bar"
      className="flex items-center border-b border-white/[0.07] px-2.5 pb-2"
    >
      <div className="lsm-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <button
          type="button"
          data-testid="folder-tab-all"
          onClick={() => onSelectFolder("all")}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${activeFolderId === "all" ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"}`}
        >
          <span>Все</span>
          <span className="text-[11px] opacity-70 tabular-nums">{totalConversations}</span>
        </button>
        {chatFolders.map((f) => {
          const active = activeFolderId === f.id;
          const cnt = folderCounts.get(f.id) ?? 0;
          const unrd = folderUnreadCounts.get(f.id) ?? 0;
          return (
            <div
              key={f.id}
              className={`inline-flex shrink-0 items-center rounded-md transition ${active ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"}`}
            >
              <button
                type="button"
                data-testid={`folder-tab-${f.id}`}
                onClick={() => onSelectFolder(f.id)}
                className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5 text-xs font-medium"
              >
                <FolderIconGlyph icon={f.icon} className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[110px] truncate">{f.name}</span>
                {unrd > 0 ? (
                  <span
                    data-testid={`folder-unread-${f.id}`}
                    className="rounded-full bg-[var(--lsm-accent)] px-1.5 py-0.25 text-[10px] font-semibold text-white tabular-nums"
                  >
                    {unrd > 99 ? "99+" : unrd}
                  </span>
                ) : (
                  <span className="text-[11px] opacity-65 tabular-nums">{cnt}</span>
                )}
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
                className="mr-1 rounded p-0.5 opacity-60 hover:opacity-100 transition"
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
        className="ml-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-fg-muted hover:bg-tint-strong hover:text-fg transition"
      >
        <FolderPlus className="h-3.5 w-3.5" />
        {chatFolders.length === 0 && <span>Папка</span>}
      </button>
    </div>
  );
}
