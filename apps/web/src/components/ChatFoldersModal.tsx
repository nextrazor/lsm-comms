import type {
  ChatFolderConversationType,
  ChatFolderDTO,
  ChatFolderIcon,
  ConversationSummaryDTO,
} from "@lsm/shared/client";
import {
  Check,
  FolderPlus,
  Hash,
  Megaphone,
  MessageSquare,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { FolderIconGlyph } from "./app/WorkspaceShellNav";
import { Button, Field, Input, Modal } from "./ui/Primitives";

const FOLDER_ICON_OPTIONS: Array<{ id: ChatFolderIcon; label: string }> = [
  { id: "folder", label: "Папка" },
  { id: "briefcase", label: "Работа" },
  { id: "megaphone", label: "Каналы" },
  { id: "users", label: "Команды" },
  { id: "star", label: "Важное" },
  { id: "bookmark", label: "Закладки" },
  { id: "code", label: "Разработка" },
  { id: "flame", label: "Срочное" },
];
const TYPE_OPTIONS: Array<{ type: ChatFolderConversationType; label: string }> = [
  { type: "dm", label: "Личные чаты" },
  { type: "group", label: "Группы" },
  { type: "channel", label: "Каналы" },
];
const toggleIdInSet = (prev: Set<string>, id: string) => {
  const n = new Set(prev);
  if (n.has(id)) n.delete(id);
  else n.add(id);
  return n;
};

export interface ChatFolderModalProps {
  open: boolean;
  onClose: () => void;
  initialFolder: ChatFolderDTO | null;
  conversations: ConversationSummaryDTO[];
  isExternalUser?: boolean;
  busy?: boolean;
  onSave: (payload: {
    folderId?: string;
    name: string;
    icon: ChatFolderIcon;
    includeTypes: ChatFolderConversationType[];
    conversationIds: string[];
  }) => Promise<void> | void;
  onDelete?: (folderId: string) => Promise<void> | void;
}

export function ChatFolderModal({
  open,
  onClose,
  initialFolder,
  conversations,
  isExternalUser = false,
  busy = false,
  onSave,
  onDelete,
}: ChatFolderModalProps) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<ChatFolderIcon>("folder");
  const [includeTypes, setIncludeTypes] = useState<ChatFolderConversationType[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initialFolder?.name ?? "");
    setIcon(initialFolder?.icon ?? "folder");
    setIncludeTypes(initialFolder?.includeTypes ?? []);
    setSelectedIds(new Set(initialFolder?.conversationIds ?? []));
    setSearch("");
    setConfirmDelete(false);
  }, [open, initialFolder]);

  const availableTypeOptions = useMemo(
    () => (isExternalUser ? TYPE_OPTIONS.filter((t) => t.type !== "channel") : TYPE_OPTIONS),
    [isExternalUser],
  );
  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter(
      (c) =>
        c.type !== "meeting" &&
        (!q ||
          c.title.toLowerCase().includes(q) ||
          (c.description?.toLowerCase().includes(q) ?? false)),
    );
  }, [conversations, search]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    await onSave({
      folderId: initialFolder?.id,
      name: trimmed,
      icon,
      includeTypes,
      conversationIds: Array.from(selectedIds),
    });
  };

  const isDirty = useMemo(() => {
    const initIds = new Set(initialFolder?.conversationIds ?? []);
    const initTypes = initialFolder?.includeTypes ?? [];
    const sameIds =
      initIds.size === selectedIds.size && [...selectedIds].every((id) => initIds.has(id));
    const sameTypes =
      initTypes.length === includeTypes.length && includeTypes.every((t) => initTypes.includes(t));
    return (
      name !== (initialFolder?.name ?? "") ||
      icon !== (initialFolder?.icon ?? "folder") ||
      !sameIds ||
      !sameTypes
    );
  }, [initialFolder, name, icon, selectedIds, includeTypes]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      disabled={busy}
      testId="chat-folder-modal"
      title={initialFolder ? "Редактировать папку" : "Новая папка"}
      subtitle="Группируйте чаты и каналы в удобные вкладки"
      icon={<FolderIconGlyph icon={icon} className="h-4 w-4" />}
      size="lg"
      bodyClassName="flex flex-col min-h-0"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-between gap-2">
          {initialFolder && onDelete ? (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="confirm-delete-folder-btn"
                  disabled={busy}
                  onClick={() => void onDelete(initialFolder.id)}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Удалить навсегда
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Отмена
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                data-testid="delete-folder-btn"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                className="text-rose-300 border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20"
              >
                Удалить папку
              </Button>
            )
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={requestClose}>
              Отмена
            </Button>
            <Button
              type="submit"
              form="chat-folder-form"
              variant="primary"
              data-testid="save-folder-btn"
              disabled={busy || !name.trim()}
              loading={busy}
            >
              {initialFolder ? "Сохранить" : "Создать папку"}
            </Button>
          </div>
        </div>
      )}
    >
      <form id="chat-folder-form" onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="lsm-scroll flex-1 space-y-4 overflow-y-auto p-5">
          <Field label="Название папки">
            <Input
              data-testid="folder-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              required
              placeholder="Например: Работа, Проекты, Каналы..."
            />
          </Field>
          <Field label="Иконка">
            <div className="grid grid-cols-4 gap-1.5">
              {FOLDER_ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`folder-icon-${opt.id}`}
                  onClick={() => setIcon(opt.id)}
                  className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition ${icon === opt.id ? "border-accent/60 bg-accent-soft text-accent" : "border-line bg-canvas/75 text-fg-secondary hover:bg-surface-elevated"}`}
                >
                  <FolderIconGlyph icon={opt.id} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{opt.label}</span>
                </button>
              ))}
            </div>
          </Field>
          <Field label="Автоматически включать типы (необязательно)">
            <div className="flex flex-wrap gap-2">
              {availableTypeOptions.map((opt) => {
                const checked = includeTypes.includes(opt.type);
                return (
                  <button
                    key={opt.type}
                    type="button"
                    data-testid={`folder-type-${opt.type}`}
                    onClick={() =>
                      setIncludeTypes((p) =>
                        p.includes(opt.type) ? p.filter((t) => t !== opt.type) : [...p, opt.type],
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${checked ? "border-accent/60 bg-accent-soft text-sky-200" : "border-line bg-canvas text-fg-secondary hover:bg-surface-elevated"}`}
                  >
                    {checked && <Check className="h-3 w-3" />}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field
            label="Чаты и каналы в папке"
            right={
              <span className="text-[11px] text-fg-muted">Выбрано вручную: {selectedIds.size}</span>
            }
          >
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск чата или канала..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <div className="lsm-scroll max-h-56 space-y-1 overflow-y-auto rounded-xl border border-line bg-canvas/60 p-1.5">
              {filteredConversations.length === 0 ? (
                <div className="py-6 text-center text-xs text-fg-dim">
                  Нет доступных чатов или каналов
                </div>
              ) : (
                filteredConversations.map((c) => {
                  const includedByType = c.type !== "meeting" && includeTypes.includes(c.type);
                  const checked = selectedIds.has(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      data-testid={`folder-conv-option-${c.id}`}
                      onClick={() => setSelectedIds((p) => toggleIdInSet(p, c.id))}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${checked || includedByType ? "bg-sky-500/12 text-fg" : "text-fg-secondary hover:bg-surface-elevated"}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(c.title)}`}
                        >
                          {c.type === "channel" ? (
                            c.isBroadcast ? (
                              <Megaphone className="h-3.5 w-3.5" />
                            ) : (
                              <Hash className="h-3.5 w-3.5" />
                            )
                          ) : c.type === "group" ? (
                            <Users className="h-3.5 w-3.5" />
                          ) : (
                            getInitials(c.title)
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-fg">{c.title}</div>
                          <div className="text-[10px] text-fg-muted">
                            {c.type === "channel"
                              ? c.isBroadcast
                                ? "Канал (трансляция)"
                                : "Канал"
                              : c.type === "group"
                                ? `Группа · ${c.memberCount} уч.`
                                : "Личный чат"}
                            {includedByType && !checked ? " · включён по типу" : ""}
                          </div>
                        </div>
                      </div>
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${checked ? "border-sky-400 bg-sky-500 text-white" : includedByType ? "border-sky-500/50 bg-sky-500/25 text-sky-300" : "border-white/20"}`}
                      >
                        {(checked || includedByType) && <Check className="h-3.5 w-3.5" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </Field>
        </div>
      </form>
    </Modal>
  );
}

export interface AssignConversationFoldersModalProps {
  open: boolean;
  onClose: () => void;
  conversation: ConversationSummaryDTO | null;
  folders: ChatFolderDTO[];
  busy?: boolean;
  onSave: (conversationId: string, folderIds: string[]) => Promise<void> | void;
  onCreateNewFolder: () => void;
}

export function AssignConversationFoldersModal({
  open,
  onClose,
  conversation,
  folders,
  busy = false,
  onSave,
  onCreateNewFolder,
}: AssignConversationFoldersModalProps) {
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const conversationId = conversation?.id;
  useEffect(() => {
    if (open && conversationId)
      setSelectedFolderIds(
        new Set(
          foldersRef.current
            .filter((f) => f.conversationIds.includes(conversationId))
            .map((f) => f.id),
        ),
      );
  }, [open, conversationId]);
  if (!open || !conversation) return null;
  const initFolderIds = new Set(
    folders.filter((f) => f.conversationIds.includes(conversation.id)).map((f) => f.id),
  );
  const assignDirty =
    initFolderIds.size !== selectedFolderIds.size ||
    [...selectedFolderIds].some((id) => !initFolderIds.has(id));

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={assignDirty}
      disabled={busy}
      testId="assign-folders-modal"
      ariaLabel="Добавить в папки"
      title="Папки для чата"
      subtitle={conversation.title}
      icon={<FolderPlus className="h-4 w-4" />}
      footer={({ requestClose }) => (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateNewFolder();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:opacity-80"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Новая папка
          </button>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={requestClose}>
              Отмена
            </Button>
            <Button
              variant="primary"
              data-testid="save-assign-folders-btn"
              disabled={busy || folders.length === 0}
              loading={busy}
              onClick={() => void onSave(conversation.id, Array.from(selectedFolderIds))}
            >
              Готово
            </Button>
          </div>
        </div>
      )}
    >
      <div className="space-y-2">
        {folders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-canvas/60 px-4 py-8 text-center">
            <MessageSquare className="mx-auto mb-2 h-6 w-6 text-fg-dim" />
            <p className="text-xs text-fg-muted">У вас пока нет папок.</p>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                onClose();
                onCreateNewFolder();
              }}
              icon={<FolderPlus className="h-3.5 w-3.5" />}
              className="mt-3 rounded-full"
            >
              Создать первую папку
            </Button>
          </div>
        ) : (
          folders.map((folder) => {
            const autoIncluded =
              conversation.type !== "meeting" && folder.includeTypes.includes(conversation.type);
            const checked = selectedFolderIds.has(folder.id);
            return (
              <button
                key={folder.id}
                type="button"
                data-testid={`assign-folder-item-${folder.id}`}
                onClick={() => setSelectedFolderIds((p) => toggleIdInSet(p, folder.id))}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${checked || autoIncluded ? "border-sky-500/40 bg-sky-500/12 text-fg" : "border-line bg-canvas/75 text-fg-secondary hover:bg-surface-elevated"}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <FolderIconGlyph icon={folder.icon} className="h-4 w-4 shrink-0 text-accent" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{folder.name}</div>
                    {autoIncluded && !checked && (
                      <div className="text-[10px] text-sky-300/80">
                        Автоматически включён по типу
                      </div>
                    )}
                  </div>
                </div>
                <div
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${checked ? "border-sky-400 bg-sky-500 text-white" : autoIncluded ? "border-sky-500/50 bg-sky-500/25 text-sky-300" : "border-white/20"}`}
                >
                  {(checked || autoIncluded) && <Check className="h-3.5 w-3.5" />}
                </div>
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
}
