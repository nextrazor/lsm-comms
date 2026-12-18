import {
  WHITEBOARD_TEMPLATES_META,
  type WhiteboardFolderDTO,
  type WhiteboardTemplateId,
} from "@lsm/shared/client";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";

export interface WhiteboardCreateModalProps {
  open: boolean;
  folders: WhiteboardFolderDTO[];
  defaultFolderId?: string;
  creating: boolean;
  onClose: () => void;
  onSubmit: (input: {
    title: string;
    templateId: WhiteboardTemplateId;
    folderId: string | null;
  }) => Promise<void> | void;
}

export function WhiteboardCreateModal({
  open,
  folders,
  defaultFolderId = "",
  creating,
  onClose,
  onSubmit,
}: WhiteboardCreateModalProps) {
  const [title, setTitle] = useState("");
  const [templateId, setTemplateId] = useState<WhiteboardTemplateId>("blank");
  const [folderId, setFolderId] = useState(defaultFolderId);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setTemplateId("blank");
    setFolderId(defaultFolderId);
  }, [open, defaultFolderId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    void onSubmit({
      title: title.trim() || "Новая доска",
      templateId,
      folderId: folderId || null,
    });
  };

  return (
    <Modal open={open} onClose={onClose} title="Новая доска" size="md" testId="wb-create-modal">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="wb-create-title" className="block text-xs font-medium text-fg-secondary">
            Название
          </label>
          <input
            id="wb-create-title"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Например: Архитектура релиза"
            data-testid="wb-create-title-input"
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
          />
        </div>
        {folders.length > 0 && (
          <div className="space-y-1.5">
            <label
              htmlFor="wb-create-folder"
              className="block text-xs font-medium text-fg-secondary"
            >
              Папка
            </label>
            <select
              id="wb-create-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              data-testid="wb-create-folder-select"
              className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
            >
              <option value="">Без папки</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1.5">
          <div className="block text-xs font-medium text-fg-secondary">Шаблон</div>
          <div className="grid grid-cols-1 gap-1.5">
            {WHITEBOARD_TEMPLATES_META.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                data-testid={`wb-create-tpl-${tpl.id}`}
                onClick={() => setTemplateId(tpl.id)}
                className={`flex flex-col rounded-xl border px-3 py-2 text-left transition cursor-pointer ${templateId === tpl.id ? "border-accent bg-accent/15" : "border-line bg-canvas hover:bg-white/[0.04]"}`}
              >
                <span className="text-xs font-medium text-fg">{tpl.title}</span>
                <span className="text-[11px] text-fg-muted">{tpl.description}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-line px-3.5 py-2 text-xs text-fg-secondary cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={creating}
            data-testid="wb-create-submit-btn"
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 cursor-pointer"
          >
            {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Создать
          </button>
        </div>
      </form>
    </Modal>
  );
}
