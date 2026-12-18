import {
  WHITEBOARD_FOLDER_COLORS,
  type WhiteboardFolderColor,
  type WhiteboardFolderDTO,
} from "@lsm/shared/client";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "../ui/Primitives";
import { WHITEBOARD_FOLDER_COLOR_META } from "./whiteboardFolderColors";

export interface WhiteboardFolderModalProps {
  open: boolean;
  folder: WhiteboardFolderDTO | null;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (input: { name: string; color: WhiteboardFolderColor }) => Promise<void> | void;
}

export function WhiteboardFolderModal({
  open,
  folder,
  saving = false,
  onClose,
  onSubmit,
}: WhiteboardFolderModalProps) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<WhiteboardFolderColor>("sky");

  useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? "");
    setColor(folder?.color ?? "sky");
  }, [open, folder]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    void onSubmit({ name: trimmed, color });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={folder ? "Редактировать папку" : "Новая папка"}
      size="sm"
      testId="wb-folder-modal"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="wb-folder-name-input"
            className="block text-xs font-medium text-fg-secondary"
          >
            Название папки
          </label>
          <input
            id="wb-folder-name-input"
            autoFocus
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Например: Проекты Q4"
            data-testid="wb-folder-name-input"
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg focus:border-accent focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <div className="block text-xs font-medium text-fg-secondary">Цвет метки</div>
          <div className="flex items-center gap-2">
            {WHITEBOARD_FOLDER_COLORS.map((c) => {
              const meta = WHITEBOARD_FOLDER_COLOR_META[c];
              const active = color === c;
              return (
                <button
                  key={c}
                  type="button"
                  title={meta.label}
                  aria-label={meta.label}
                  data-testid={`wb-folder-color-${c}`}
                  onClick={() => setColor(c)}
                  className={`flex h-7 w-7 items-center justify-center rounded-full border transition cursor-pointer ${active ? `border-fg ring-2 ${meta.ring} ring-offset-1 ring-offset-surface` : "border-line hover:border-fg-muted"}`}
                >
                  <span className={`h-3.5 w-3.5 rounded-full ${meta.dot}`} />
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-line px-3.5 py-2 text-xs text-fg-secondary hover:bg-white/[0.04] cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            data-testid="wb-folder-submit-btn"
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50 cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {folder ? "Сохранить" : "Создать"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
