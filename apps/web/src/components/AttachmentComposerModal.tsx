import {
  type MessageCaptionPosition,
  type MessageFormatDTO,
  normalizeMessageFormat,
} from "@lsm/shared/client";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  FileText,
  Film,
  Image as ImageIcon,
  PenLine,
  Plus,
  Send,
  Sparkles,
  Type,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadCaptionPositionPref, saveCaptionPositionPref } from "../lib/captionPositionPref";
import {
  getImageDimensions,
  isCompressibleImage,
  isPreviewableImage,
  type PhotoUploadQuality,
} from "../lib/imageUpload";
import { useTextareaEnterSubmit } from "../lib/mobileInput";
import { formatFileSize } from "./chat/chatUtils";
import { SelectionFormatBar, useRichTextareaFormatting } from "./chat/TextFormattingMenu";
import { Button, Modal } from "./ui/Primitives";

export interface PendingAttachmentItem {
  id: string;
  file: File;
  previewUrl: string | null;
  isImage: boolean;
  isVideo: boolean;
  compressible: boolean;
  dimensions: { width: number; height: number } | null;
}

interface AttachmentComposerModalProps {
  files: File[];
  initialCaption: string;
  submitting: boolean;
  onAddFiles: (newFiles: File[]) => void;
  onRemoveFile: (index: number) => void;
  onClose: () => void;
  onOpenRichEditor?: (caption: string, files: File[]) => void;
  onSend: (options: {
    caption: string;
    photoQuality: PhotoUploadQuality;
    formatting: MessageFormatDTO | null;
  }) => void;
}

export function AttachmentComposerModal({
  files,
  initialCaption,
  submitting,
  onAddFiles,
  onRemoveFile,
  onClose,
  onOpenRichEditor,
  onSend,
}: AttachmentComposerModalProps) {
  const [caption, setCaption] = useState(initialCaption);
  const [captionPosition, setCaptionPosition] = useState<MessageCaptionPosition>(() =>
    loadCaptionPositionPref(),
  );
  const [photoQuality, setPhotoQuality] = useState<PhotoUploadQuality>("fast");

  const handleSelectCaptionPosition = (next: MessageCaptionPosition) => {
    setCaptionPosition(next);
    saveCaptionPositionPref(next);
  };
  const [dimensionsMap, setDimensionsMap] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const addMoreInputRef = useRef<HTMLInputElement>(null);
  const captionInputRef = useRef<HTMLTextAreaElement>(null);
  const decodedKeysRef = useRef<Set<string>>(new Set());

  const {
    hasSelection,
    isMenuOpen: formatMenuOpen,
    syncSelectionFromTextarea,
    handleTextareaContextMenu,
    handleFormattingKeyDown,
    openMenuNearButton,
    applyFormatAction,
    formattingOverlays,
  } = useRichTextareaFormatting({
    textareaRef: captionInputRef,
    value: caption,
    enabled: !submitting,
    onApplyText: (result) => setCaption(result.text),
  });

  const [previewUrls, setPreviewUrls] = useState<Array<string | null>>([]);
  useEffect(() => {
    const urls = files.map((f) => (isPreviewableImage(f) ? URL.createObjectURL(f) : null));
    setPreviewUrls(urls);
    return () => {
      urls.forEach((u) => {
        if (u) URL.revokeObjectURL(u);
      });
    };
  }, [files]);

  const items = useMemo<PendingAttachmentItem[]>(
    () =>
      files.map((file, idx) => {
        const key = `${file.name}-${file.size}-${file.lastModified}`;
        return {
          id: `${key}-${idx}`,
          file,
          previewUrl: previewUrls[idx] ?? null,
          isImage: isPreviewableImage(file),
          isVideo: file.type.startsWith("video/"),
          compressible: isCompressibleImage(file),
          dimensions: dimensionsMap[key] ?? null,
        };
      }),
    [files, previewUrls, dimensionsMap],
  );

  useEffect(() => {
    let cancelled = false;
    for (const file of files) {
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      if (!isPreviewableImage(file) || decodedKeysRef.current.has(key)) continue;
      decodedKeysRef.current.add(key);
      void getImageDimensions(file).then((dims) => {
        if (!cancelled && dims) setDimensionsMap((p) => (p[key] ? p : { ...p, [key]: dims }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [files]);

  const hasCompressibleImage = items.some((i) => i.compressible);
  const allImages = items.length > 0 && items.every((i) => i.isImage);
  const totalBytes = items.reduce((acc, item) => acc + item.file.size, 0);
  const modalTitle =
    items.length === 1
      ? allImages
        ? "Отправить фото"
        : "Отправить файл"
      : allImages
        ? `Отправить фото (${items.length})`
        : `Отправить файлы (${items.length})`;
  const handleSubmit = () => {
    if (!submitting && items.length > 0) {
      const trimmedCaption = caption.trim();
      const formatting = trimmedCaption ? normalizeMessageFormat({ captionPosition }) : null;
      onSend({ caption: trimmedCaption, photoQuality, formatting });
    }
  };
  useTextareaEnterSubmit(captionInputRef, handleSubmit, !submitting);

  const isDirty = caption.trim().length > 0 || captionPosition !== "below";

  return (
    <Modal
      open
      onClose={onClose}
      dirty={isDirty}
      disabled={submitting}
      size="lg"
      testId="attachment-composer-modal"
      ariaLabel={modalTitle}
      title={modalTitle}
      subtitle={`Общий размер: ${formatFileSize(totalBytes)} ${items.length < 10 ? "· до 10 файлов" : "· максимум 10 файлов"}`}
      initialFocusRef={captionInputRef}
      bodyClassName="lsm-scroll flex-1 min-h-0 space-y-3 overflow-y-auto p-4"
      headerExtra={
        items.length < 10 ? (
          <>
            <input
              ref={addMoreInputRef}
              type="file"
              multiple
              accept="*/*"
              data-testid="attachment-add-more-input"
              onChange={(e) => {
                const extra = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (extra.length > 0) onAddFiles(extra);
              }}
              className="hidden"
            />
            <div className="flex items-center gap-1.5">
              {onOpenRichEditor && (
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={submitting}
                  data-testid="attachment-open-rich-editor-btn"
                  onClick={() => onOpenRichEditor(caption, files)}
                  icon={<PenLine className="h-3.5 w-3.5" />}
                >
                  Rich-редактор
                </Button>
              )}
              <Button
                variant="secondary"
                size="xs"
                disabled={submitting}
                onClick={() => addMoreInputRef.current?.click()}
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Добавить
              </Button>
            </div>
          </>
        ) : undefined
      }
      footer={({ requestClose }) => (
        <div className="relative">
          {hasSelection && (
            <div className="mb-2">
              <SelectionFormatBar
                onSelectAction={applyFormatAction}
                onOpenFullMenu={openMenuNearButton}
              />
            </div>
          )}
          {formattingOverlays}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-fg-muted">Положение текста:</span>
            <div
              data-testid="attachment-caption-position-toggle"
              className="inline-flex rounded-lg border border-line bg-canvas p-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={submitting}
                data-testid="caption-pos-below"
                onClick={() => handleSelectCaptionPosition("below")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${captionPosition === "below" ? "bg-accent text-white" : "text-fg-secondary hover:text-fg"}`}
              >
                <ArrowDownToLine className="h-3 w-3" />
                Под медиа
              </button>
              <button
                type="button"
                disabled={submitting}
                data-testid="caption-pos-above"
                onClick={() => handleSelectCaptionPosition("above")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${captionPosition === "above" ? "bg-accent text-white" : "text-fg-secondary hover:text-fg"}`}
              >
                <ArrowUpToLine className="h-3 w-3" />
                Перед медиа
              </button>
            </div>
          </div>
          <div className="flex items-start gap-1.5 rounded-xl border border-line-strong bg-canvas px-2.5 py-1.5 focus-within:border-accent">
            <button
              type="button"
              data-testid="attachment-format-btn"
              disabled={submitting}
              onMouseDown={(e) => e.preventDefault()}
              onClick={openMenuNearButton}
              title="Форматировать подпись"
              aria-label="Форматировать подпись"
              aria-expanded={formatMenuOpen}
              className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${formatMenuOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-surface-hover hover:text-fg"}`}
            >
              <Type className="h-4 w-4" />
            </button>
            <textarea
              ref={captionInputRef}
              rows={2}
              enterKeyHint="send"
              value={caption}
              disabled={submitting}
              data-testid="attachment-caption-input"
              onChange={(e) => setCaption(e.target.value)}
              onClick={(e) => syncSelectionFromTextarea(e.currentTarget)}
              onKeyUp={(e) => syncSelectionFromTextarea(e.currentTarget)}
              onSelect={(e) => syncSelectionFromTextarea(e.currentTarget)}
              onContextMenu={handleTextareaContextMenu}
              onKeyDown={(e) => {
                if (!handleFormattingKeyDown(e) && e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="Добавить подпись к вложению..."
              className="w-full resize-none bg-transparent py-1 text-sm text-fg placeholder:text-fg-dim focus:outline-none disabled:opacity-50"
            />
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-fg-dim">
              Enter — отправить · Shift+Enter — перенос
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" disabled={submitting} onClick={requestClose}>
                Отмена
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={submitting || items.length === 0}
                data-testid="attachment-send-btn"
                onClick={handleSubmit}
                loading={submitting}
                icon={!submitting ? <Send className="h-3.5 w-3.5" /> : undefined}
              >
                {submitting ? "Отправка..." : "Отправить"}
              </Button>
            </div>
          </div>
        </div>
      )}
    >
      <div
        className={
          items.length === 1 && items[0]?.isImage
            ? "flex justify-center"
            : allImages
              ? "grid grid-cols-2 gap-2.5"
              : "space-y-2"
        }
      >
        {items.map((item, idx) =>
          item.isImage && item.previewUrl ? (
            <div
              key={item.id}
              data-testid="attachment-preview-item"
              className={`group relative overflow-hidden rounded-xl border border-line bg-canvas ${items.length === 1 ? "w-full" : ""}`}
            >
              <img
                src={item.previewUrl}
                alt={item.file.name}
                className={
                  items.length === 1
                    ? "max-h-72 w-full object-contain bg-black/30"
                    : "h-36 w-full object-cover"
                }
              />
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2.5 py-1.5 text-[11px] text-slate-100">
                <span className="truncate font-medium">{item.file.name}</span>
                <span className="shrink-0 text-slate-300">
                  {item.dimensions ? `${item.dimensions.width}×${item.dimensions.height} · ` : ""}
                  {formatFileSize(item.file.size)}
                </span>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRemoveFile(idx)}
                title="Убрать файл"
                className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-slate-200 transition-colors hover:bg-red-500/80 hover:text-white disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div
              key={item.id}
              data-testid="attachment-preview-item"
              className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {item.isVideo ? (
                  <Film className="h-5 w-5 shrink-0 text-sky-400" />
                ) : (
                  <FileText className="h-5 w-5 shrink-0 text-sky-400" />
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-fg">{item.file.name}</div>
                  <div className="text-[11px] text-fg-muted">{formatFileSize(item.file.size)}</div>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRemoveFile(idx)}
                title="Убрать файл"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-surface-hover hover:text-red-300 disabled:opacity-40"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ),
        )}
      </div>

      {hasCompressibleImage && (
        <div
          data-testid="photo-quality-selector"
          className="rounded-xl border border-line bg-canvas/90 p-2.5"
        >
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
            <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
            <span>Качество загрузки фото</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              {
                id: "fast" as const,
                icon: <Zap className="h-3.5 w-3.5 text-sky-400" />,
                title: "Быстро (сжатие)",
                hint: "До 1600px, быстрая отправка",
                activeCls: "border-sky-400/70 bg-sky-500/15 text-sky-100",
              },
              {
                id: "full" as const,
                icon: <Sparkles className="h-3.5 w-3.5 text-emerald-400" />,
                title: "Полное разрешение",
                hint: "Оригинал без потери качества",
                activeCls: "border-emerald-400/70 bg-emerald-500/15 text-emerald-100",
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={submitting}
                data-testid={`photo-quality-${opt.id}`}
                onClick={() => setPhotoQuality(opt.id)}
                className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors ${photoQuality === opt.id ? opt.activeCls : "border-line bg-tint text-fg-secondary hover:bg-surface-hover"}`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  {opt.icon}
                  <span>{opt.title}</span>
                </div>
                <span className="mt-0.5 text-[10px] text-fg-muted">{opt.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
