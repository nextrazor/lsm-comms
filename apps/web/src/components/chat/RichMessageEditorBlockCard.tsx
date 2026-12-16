import type { MessageFontFamily, MessageMediaLayout, MessageTextAlign } from "@lsm/shared/client";
import {
  ArrowDown,
  ArrowUp,
  FileText,
  Film,
  Image as ImageIcon,
  Plus,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";
import { formatFileSize } from "./chatUtils";
import { MESSAGE_ALIGN_CLASS, MESSAGE_FONT_CLASS } from "./RichMessageBody";
import type { RichEditorBlock } from "./RichMessageEditorTypes";

export interface RichMessageEditorBlockCardProps {
  block: RichEditorBlock;
  index: number;
  totalBlocks: number;
  hasAnyMedia: boolean;
  prevIsMedia: boolean;
  isActiveText: boolean;
  totalFilesCount: number;
  font: MessageFontFamily;
  align: MessageTextAlign;
  submitting: boolean;
  onBindTextarea: (blockId: string, el: HTMLTextAreaElement | null) => void;
  onFocusText: (blockId: string, el: HTMLTextAreaElement) => void;
  onChangeText: (blockId: string, next: string) => void;
  onSyncSelection: (el: HTMLTextAreaElement) => void;
  onContextMenu: (e: MouseEvent<HTMLTextAreaElement>) => void;
  onTextKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onChangeMediaLayout: (blockId: string, layout: MessageMediaLayout) => void;
  onAddFilesToBlock: (blockId: string) => void;
  onRemoveFile: (blockId: string, fileId: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (blockId: string) => void;
}

export function RichMessageEditorBlockCard({
  block,
  index,
  totalBlocks,
  hasAnyMedia,
  prevIsMedia,
  isActiveText,
  totalFilesCount,
  font,
  align,
  submitting,
  onBindTextarea,
  onFocusText,
  onChangeText,
  onSyncSelection,
  onContextMenu,
  onTextKeyDown,
  onChangeMediaLayout,
  onAddFilesToBlock,
  onRemoveFile,
  onMove,
  onRemove,
}: RichMessageEditorBlockCardProps) {
  return (
    <div
      data-testid={`rich-block-${block.kind}`}
      className={`rounded-xl border p-2.5 transition-colors ${
        isActiveText ? "border-accent/60 bg-canvas" : "border-line bg-canvas/70"
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-fg-muted">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          {block.kind === "text" ? (
            <>
              <Type className="h-3.5 w-3.5 text-accent" />
              <span>
                {index === 0 && hasAnyMedia
                  ? "Текст до медиа"
                  : prevIsMedia
                    ? "Текст после медиа"
                    : `Текстовый блок #${index + 1}`}
              </span>
            </>
          ) : (
            <>
              <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
              <span>Медиа / файлы ({block.files.length})</span>
            </>
          )}
        </span>
        <div className="flex items-center gap-1">
          {block.kind === "media" && (
            <>
              <select
                aria-label="Раскладка медиа"
                value={block.layout}
                onChange={(e) =>
                  onChangeMediaLayout(block.id, e.target.value as MessageMediaLayout)
                }
                className="rounded-lg border border-line bg-surface px-1.5 py-0.5 text-[11px] text-fg focus:border-accent focus:outline-none"
              >
                <option value="auto">Авто</option>
                <option value="grid">Сетка</option>
                <option value="stack">Столбцом</option>
              </select>
              {totalFilesCount < 10 && (
                <button
                  type="button"
                  onClick={() => onAddFilesToBlock(block.id)}
                  title="Добавить файлы в блок"
                  className="inline-flex h-6 items-center gap-1 rounded-lg border border-line bg-surface px-1.5 text-[11px] text-fg-secondary hover:bg-surface-hover"
                >
                  <Plus className="h-3 w-3" />
                  <span>Файл</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            disabled={index === 0 || submitting}
            onClick={() => onMove(index, -1)}
            title="Переместить выше"
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg hover:bg-surface-hover disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={index === totalBlocks - 1 || submitting}
            onClick={() => onMove(index, 1)}
            title="Переместить ниже"
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg hover:bg-surface-hover disabled:opacity-30"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={submitting || (totalBlocks === 1 && block.kind === "text")}
            onClick={() => onRemove(block.id)}
            title="Удалить блок"
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-fg-muted hover:bg-red-500/15 hover:text-red-400 disabled:opacity-30"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {block.kind === "text" ? (
        <textarea
          ref={(el) => onBindTextarea(block.id, el)}
          rows={3}
          value={block.content}
          disabled={submitting}
          data-testid={`rich-text-input-${index}`}
          onFocus={(e) => onFocusText(block.id, e.currentTarget)}
          onChange={(e) => onChangeText(block.id, e.target.value)}
          onClick={(e) => onSyncSelection(e.currentTarget)}
          onKeyUp={(e) => onSyncSelection(e.currentTarget)}
          onSelect={(e) => onSyncSelection(e.currentTarget)}
          onContextMenu={onContextMenu}
          onKeyDown={onTextKeyDown}
          placeholder={
            index === 0 && hasAnyMedia
              ? "Текст перед картинкой (Markdown, списки, цитаты)..."
              : "Введите текст (поддерживается Markdown и форматирование)..."
          }
          className={`w-full resize-y bg-transparent text-sm text-fg placeholder:text-fg-dim focus:outline-none ${MESSAGE_FONT_CLASS[block.font ?? font]} ${MESSAGE_ALIGN_CLASS[block.align ?? align]}`}
        />
      ) : (
        <div
          className={
            block.layout === "stack" || block.files.length === 1
              ? "space-y-2"
              : "grid grid-cols-2 gap-2"
          }
        >
          {block.files.map((item) => (
            <div
              key={item.id}
              className="relative overflow-hidden rounded-xl border border-line bg-surface"
            >
              {item.isImage && item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  className="h-32 w-full object-cover"
                />
              ) : (
                <div className="flex items-center gap-2 px-3 py-2.5">
                  {item.isVideo ? (
                    <Film className="h-4 w-4 shrink-0 text-sky-400" />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-sky-400" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-fg">{item.file.name}</div>
                    <div className="text-[10px] text-fg-muted">
                      {formatFileSize(item.file.size)}
                    </div>
                  </div>
                </div>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRemoveFile(block.id, item.id)}
                title="Убрать файл"
                className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white hover:bg-red-500"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
