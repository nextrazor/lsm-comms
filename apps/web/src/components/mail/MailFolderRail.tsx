import type {
  ExchangeAccountDTO,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeScheduledMailDTO,
} from "@lsm/shared/client";
import {
  Archive,
  Check,
  FileEdit,
  Flag,
  Folder,
  FolderPlus,
  Inbox,
  Mail,
  MoreHorizontal,
  Pencil,
  PenSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { type DragEvent, useEffect, useMemo, useState } from "react";
import { Modal } from "../ui/Primitives";
import { MailScheduledRailSection } from "./MailShortcutsModal";

const FOLDER_ICONS = {
  inbox: Inbox,
  sentitems: Send,
  drafts: FileEdit,
  archive: Archive,
  junkemail: ShieldAlert,
  deleteditems: Trash2,
} as const;

function renderFolderIcon(f: ExchangeMailFolderDTO) {
  const Icon = FOLDER_ICONS[f.systemType as keyof typeof FOLDER_ICONS] ?? Folder;
  return <Icon className="h-4 w-4 shrink-0" />;
}

export interface MailFolderRailProps {
  account: ExchangeAccountDTO;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  unreadInboxCount: number;
  flaggedCount: number;
  syncing: boolean;
  onFolderChange: (folder: ExchangeMailFolder) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderKey: string, name: string) => Promise<void>;
  onDeleteFolder: (folderKey: string) => Promise<void>;
  onDropMessagesToFolder?: (
    ids: string[],
    targetFolder: ExchangeMailFolder,
    threadKeys?: string[],
  ) => Promise<void>;
  onSyncMail: () => void;
  onOpenCompose: () => void;
  onOpenMailSettings: () => void;
  onOpenExchangeSettings: () => void;
  onCloseMobileDrawer?: () => void;
  scheduledMail?: ExchangeScheduledMailDTO[];
  onCancelScheduledMail?: (id: string) => Promise<void>;
}

function formatSyncAge(iso: string | null, _tick: number): string {
  if (!iso) return "Не синхронизировано";
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (diffMin < 1) return "Синхр. только что";
  if (diffMin < 60) return `Синхр. ${diffMin} мин назад`;
  return `Синхр. ${new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
}

export function MailFolderRail({
  account,
  folder,
  folders,
  unreadInboxCount,
  flaggedCount,
  syncing,
  onFolderChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDropMessagesToFolder,
  onSyncMail,
  onOpenCompose,
  onOpenMailSettings,
  onOpenExchangeSettings,
  onCloseMobileDrawer,
  scheduledMail = [],
  onCancelScheduledMail,
}: MailFolderRailProps) {
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [menuFolderKey, setMenuFolderKey] = useState<string | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<ExchangeMailFolderDTO | null>(
    null,
  );
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [syncTick, setSyncTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setSyncTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const effectiveFolders = useMemo<ExchangeMailFolderDTO[]>(
    () =>
      folders.length > 0
        ? folders
        : [
            {
              id: "inbox",
              ewsFolderId: null,
              name: "Входящие",
              kind: "system",
              systemType: "inbox",
              unreadCount: unreadInboxCount,
              totalCount: 0,
            },
            {
              id: "sentitems",
              ewsFolderId: null,
              name: "Отправленные",
              kind: "system",
              systemType: "sentitems",
              unreadCount: 0,
              totalCount: 0,
            },
          ],
    [folders, unreadInboxCount],
  );

  const systemFolders = useMemo(
    () => effectiveFolders.filter((f) => f.kind === "system"),
    [effectiveFolders],
  );
  const customFolders = useMemo(
    () => effectiveFolders.filter((f) => f.kind === "custom"),
    [effectiveFolders],
  );

  const selectFolder = (next: ExchangeMailFolder) => {
    setMenuFolderKey(null);
    onFolderChange(next);
    onCloseMobileDrawer?.();
  };

  const submitRename = (id: string) => {
    const n = renameVal.trim();
    if (!n || folderBusy) return;
    setFolderBusy(true);
    void onRenameFolder(id, n)
      .then(() => {
        setRenamingKey(null);
        setRenameVal("");
      })
      .finally(() => setFolderBusy(false));
  };

  const bindDropTarget = (targetFolderId: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!onDropMessagesToFolder) return;
      if (e.dataTransfer.types.includes("application/x-lsm-mail-ids")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDragOverFolderId(targetFolderId);
      }
    },
    onDragLeave: () => setDragOverFolderId((cur) => (cur === targetFolderId ? null : cur)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragOverFolderId(null);
      if (!onDropMessagesToFolder) return;
      const raw = e.dataTransfer.getData("application/x-lsm-mail-ids");
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as string[] | { ids?: string[]; threadKeys?: string[] };
        if (Array.isArray(parsed) && parsed.length > 0) {
          void onDropMessagesToFolder(parsed, targetFolderId);
        } else if (
          parsed &&
          !Array.isArray(parsed) &&
          Array.isArray(parsed.ids) &&
          parsed.ids.length > 0
        ) {
          void onDropMessagesToFolder(parsed.ids, targetFolderId, parsed.threadKeys);
        }
      } catch {
        return;
      }
    },
  });

  const folderBtnClass = (active: boolean, isDragOver: boolean) =>
    `flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition ${
      isDragOver
        ? "ring-2 ring-sky-400 bg-sky-500/20 text-white"
        : active
          ? "bg-selection font-semibold text-white"
          : "font-medium text-slate-300 hover:bg-white/[0.05] hover:text-white"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="shrink-0 p-3 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="mail-compose-btn"
            onClick={() => {
              onOpenCompose();
              onCloseMobileDrawer?.();
            }}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover transition"
          >
            <PenSquare className="h-4 w-4" />
            <span>Написать</span>
          </button>
          {onCloseMobileDrawer && (
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              aria-label="Закрыть папки"
              className="rounded-xl border border-white/10 bg-surface-elevated p-2 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto px-2 pb-3 space-y-4">
        <div className="space-y-0.5">
          {systemFolders.slice(0, 1).map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`mail-folder-${f.id}`}
              onClick={() => selectFolder(f.id)}
              {...bindDropTarget(f.id)}
              className={folderBtnClass(folder === f.id, dragOverFolderId === f.id)}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {renderFolderIcon(f)}
                <span className="truncate">{f.name}</span>
              </span>
              {f.unreadCount > 0 ? (
                <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                  {f.unreadCount}
                </span>
              ) : f.totalCount > 0 ? (
                <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                  {f.totalCount}
                </span>
              ) : null}
            </button>
          ))}

          <button
            type="button"
            data-testid="mail-folder-flagged"
            onClick={() => selectFolder("flagged")}
            {...bindDropTarget("flagged")}
            className={folderBtnClass(folder === "flagged", dragOverFolderId === "flagged")}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Flag
                className={`h-4 w-4 shrink-0 ${flaggedCount > 0 ? "text-amber-400 fill-amber-400/25" : ""}`}
              />
              <span className="truncate">С флажком</span>
            </span>
            {flaggedCount > 0 && (
              <span
                data-testid="mail-flagged-count"
                className="shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums"
              >
                {flaggedCount}
              </span>
            )}
          </button>

          {systemFolders.slice(1).map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`mail-folder-${f.id}`}
              onClick={() => selectFolder(f.id)}
              {...bindDropTarget(f.id)}
              className={folderBtnClass(folder === f.id, dragOverFolderId === f.id)}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {renderFolderIcon(f)}
                <span className="truncate">{f.name}</span>
              </span>
              {f.unreadCount > 0 ? (
                <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                  {f.unreadCount}
                </span>
              ) : f.totalCount > 0 ? (
                <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                  {f.totalCount}
                </span>
              ) : null}
            </button>
          ))}

          <button
            type="button"
            data-testid="mail-folder-all"
            onClick={() => selectFolder("all")}
            className={folderBtnClass(folder === "all", false)}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Mail className="h-4 w-4 shrink-0" />
              <span className="truncate">Все письма</span>
            </span>
          </button>
        </div>

        <MailScheduledRailSection
          scheduledMail={scheduledMail}
          onCancelScheduledMail={onCancelScheduledMail}
        />

        <div className="border-t border-white/[0.06] pt-3 space-y-1">
          <div className="flex items-center justify-between px-2 pb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Папки ({customFolders.length})
            </span>
            <button
              type="button"
              data-testid="mail-create-folder-btn"
              onClick={() => setCreatingFolder((v) => !v)}
              title="Создать папку"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-sky-400 hover:bg-sky-500/15 transition"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>Новая</span>
            </button>
          </div>

          {creatingFolder && (
            <form
              data-testid="mail-create-folder-form"
              onSubmit={(e) => {
                e.preventDefault();
                const n = newFolderName.trim();
                if (!n || folderBusy) return;
                setFolderBusy(true);
                void onCreateFolder(n)
                  .then(() => {
                    setNewFolderName("");
                    setCreatingFolder(false);
                  })
                  .finally(() => setFolderBusy(false));
              }}
              className="flex items-center gap-1 px-1 py-1"
            >
              <input
                type="text"
                autoFocus
                data-testid="mail-new-folder-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Название папки..."
                className="min-w-0 flex-1 rounded-lg border border-sky-500/50 bg-canvas px-2 py-1 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                data-testid="mail-new-folder-submit"
                disabled={folderBusy || !newFolderName.trim()}
                className="rounded-lg bg-accent p-1 text-white hover:bg-accent-hover disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingFolder(false);
                  setNewFolderName("");
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          )}

          {customFolders.length === 0 && !creatingFolder ? (
            <p className="px-2.5 py-1 text-[11px] text-slate-500">Нет пользовательских папок</p>
          ) : (
            customFolders.map((f) =>
              renamingKey === f.id ? (
                <div key={f.id} className="flex items-center gap-1 px-1 py-0.5">
                  <input
                    type="text"
                    autoFocus
                    value={renameVal}
                    onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitRename(f.id);
                      } else if (e.key === "Escape") setRenamingKey(null);
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-sky-500/50 bg-canvas px-2 py-1 text-xs text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => submitRename(f.id)}
                    className="rounded bg-accent p-1 text-white"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenamingKey(null)}
                    className="rounded p-1 text-slate-400 hover:bg-white/10"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div key={f.id} className="relative" {...bindDropTarget(f.id)}>
                  <div
                    className={`group flex items-center rounded-xl transition ${
                      dragOverFolderId === f.id
                        ? "ring-2 ring-sky-400 bg-sky-500/20 text-white"
                        : folder === f.id
                          ? "bg-selection text-white"
                          : "text-slate-300 hover:bg-white/[0.05] hover:text-white"
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`mail-folder-${f.id}`}
                      title={f.name}
                      onClick={() => selectFolder(f.id)}
                      style={{
                        paddingLeft: `${10 + Math.min(3, f.name.split(" / ").length - 1) * 12}px`,
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 pr-2.5 py-2 text-left text-[13px] font-medium"
                    >
                      <Folder className="h-4 w-4 shrink-0 text-sky-400/80" />
                      <span className="truncate">{f.name.split(" / ").pop() || f.name}</span>
                    </button>
                    {f.unreadCount > 0 ? (
                      <span className="mr-1 shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                        {f.unreadCount}
                      </span>
                    ) : f.totalCount > 0 ? (
                      <span className="mr-1 shrink-0 text-[11px] text-slate-400 tabular-nums">
                        {f.totalCount}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Действия с папкой ${f.name}`}
                      onClick={() => setMenuFolderKey((cur) => (cur === f.id ? null : f.id))}
                      className={`mr-1 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition ${
                        menuFolderKey === f.id
                          ? "opacity-100"
                          : "sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                      }`}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {menuFolderKey === f.id && (
                    <div className="mt-1 mb-1 ml-3 flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated p-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuFolderKey(null);
                          setRenamingKey(f.id);
                          setRenameVal(f.name);
                        }}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-slate-200 hover:bg-white/10 transition"
                      >
                        <Pencil className="h-3 w-3" />
                        Переименовать
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuFolderKey(null);
                          setConfirmDeleteFolder(f);
                        }}
                        className="flex items-center gap-1 rounded-md px-2 py-1 text-rose-300 hover:bg-rose-500/20 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        Удалить
                      </button>
                    </div>
                  )}
                </div>
              ),
            )
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-white/[0.06] p-2.5 space-y-2">
        <button
          type="button"
          onClick={onOpenExchangeSettings}
          title="Настройки подключения Exchange"
          className="w-full rounded-lg px-1 py-0.5 text-left hover:bg-white/[0.04] transition"
        >
          <div className="truncate text-[11px] font-medium text-slate-200" title={account.email}>
            {account.email}
          </div>
          <div className="text-[10px] text-slate-400">
            {formatSyncAge(account.lastMailSyncAt, syncTick)}
          </div>
        </button>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="mail-sync-btn"
            disabled={syncing}
            onClick={onSyncMail}
            title="Синхронизировать почту"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-elevated px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin text-sky-400" : ""}`} />
            <span>Обновить</span>
          </button>
          <button
            type="button"
            data-testid="mail-settings-btn"
            onClick={() => {
              onOpenMailSettings();
              onCloseMobileDrawer?.();
            }}
            title="Настройки почты и подключения Exchange"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-elevated px-2 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white transition"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Настройки</span>
          </button>
        </div>
      </div>

      <Modal
        open={confirmDeleteFolder !== null}
        onClose={() => setConfirmDeleteFolder(null)}
        testId="mail-delete-folder-confirm-modal"
        ariaLabel="Удаление папки"
        size="sm"
        title={`Удалить папку «${confirmDeleteFolder?.name ?? ""}»?`}
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmDeleteFolder(null)}
              className="rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-slate-200"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => {
                const target = confirmDeleteFolder;
                setConfirmDeleteFolder(null);
                if (target) void onDeleteFolder(target.id);
              }}
              className="rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Удалить папку
            </button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-slate-300">
          Папка будет удалена, а письма из неё переместятся в «Удалённые».
        </p>
      </Modal>
    </div>
  );
}
