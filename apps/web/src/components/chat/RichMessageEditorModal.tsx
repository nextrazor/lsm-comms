import {
  MESSAGE_FONT_FAMILIES,
  MESSAGE_FONT_LABELS,
  type MessageFontFamily,
  type MessageTextAlign,
  type TextFormatAction,
} from "@lsm/shared/client";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Calendar,
  ChevronDownSquare,
  Code,
  Columns2,
  Eraser,
  Eye,
  EyeOff,
  FileCode2,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  PenLine,
  Plus,
  Quote,
  Send,
  Sparkles,
  Strikethrough,
  Underline,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { loadCaptionPositionPref } from "../../lib/captionPositionPref";
import {
  isCompressibleImage,
  isPreviewableImage,
  type PhotoUploadQuality,
} from "../../lib/imageUpload";
import { Button, Modal } from "../ui/Primitives";
import { MESSAGE_FONT_CLASS } from "./RichMessageBody";
import { RichMessageEditorBlockCard } from "./RichMessageEditorBlockCard";
import { RichMessageEditorPreview } from "./RichMessageEditorPreview";
import {
  compileRichEditorBlocks,
  type RichEditorBlock,
  type RichEditorMediaFile,
  type RichEditorTextBlock,
  type RichMessageSubmitPayload,
} from "./RichMessageEditorTypes";
import { useRichTextareaFormatting } from "./TextFormattingMenu";

export interface RichMessageEditorModalProps {
  open: boolean;
  token: string;
  initialText?: string;
  initialFiles?: File[];
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (payload: RichMessageSubmitPayload) => Promise<void> | void;
}

let blockSeq = 0;
const nextBlockId = (prefix: string) => `${prefix}-${++blockSeq}`;

function makeMediaFiles(files: File[]): RichEditorMediaFile[] {
  return files.map((file) => {
    const isImage = isPreviewableImage(file);
    return {
      id: nextBlockId("f"),
      file,
      previewUrl: isImage ? URL.createObjectURL(file) : null,
      isImage,
      isVideo: file.type.startsWith("video/"),
      compressible: isCompressibleImage(file),
    };
  });
}

const TOOLBAR_ACTIONS: ReadonlyArray<{ action: TextFormatAction; title: string; icon: ReactNode }> =
  [
    { action: "bold", title: "Жирный (⌘B)", icon: <Bold className="h-3.5 w-3.5" /> },
    { action: "italic", title: "Курсив (⌘I)", icon: <Italic className="h-3.5 w-3.5" /> },
    {
      action: "underline",
      title: "Подчёркнутый (⇧⌘U)",
      icon: <Underline className="h-3.5 w-3.5" />,
    },
    {
      action: "strikethrough",
      title: "Зачёркнутый (⇧⌘X)",
      icon: <Strikethrough className="h-3.5 w-3.5" />,
    },
    { action: "spoiler", title: "Спойлер (⇧⌘P)", icon: <EyeOff className="h-3.5 w-3.5" /> },
    { action: "monospace", title: "Моноширинный (⇧⌘K)", icon: <Code className="h-3.5 w-3.5" /> },
    { action: "code_block", title: "Блок кода", icon: <FileCode2 className="h-3.5 w-3.5" /> },
    { action: "heading", title: "Заголовок", icon: <Heading2 className="h-3.5 w-3.5" /> },
    {
      action: "bullet_list",
      title: "Маркированный список",
      icon: <List className="h-3.5 w-3.5" />,
    },
    {
      action: "ordered_list",
      title: "Нумерованный список",
      icon: <ListOrdered className="h-3.5 w-3.5" />,
    },
    { action: "checklist", title: "Чеклист", icon: <ListChecks className="h-3.5 w-3.5" /> },
    { action: "quote", title: "Цитата (⇧⌘I)", icon: <Quote className="h-3.5 w-3.5" /> },
    {
      action: "expandable_quote",
      title: "Сворачиваемая цитата (>>)",
      icon: <ChevronDownSquare className="h-3.5 w-3.5" />,
    },
    { action: "link", title: "Ссылка (⌘U)", icon: <Link2 className="h-3.5 w-3.5" /> },
    { action: "date", title: "Дата", icon: <Calendar className="h-3.5 w-3.5" /> },
    { action: "clear", title: "Очистить форматирование", icon: <Eraser className="h-3.5 w-3.5" /> },
  ];

const ALIGN_OPTIONS: ReadonlyArray<{ id: MessageTextAlign; label: string; icon: ReactNode }> = [
  { id: "left", label: "По левому краю", icon: <AlignLeft className="h-3.5 w-3.5" /> },
  { id: "center", label: "По центру", icon: <AlignCenter className="h-3.5 w-3.5" /> },
  { id: "right", label: "По правому краю", icon: <AlignRight className="h-3.5 w-3.5" /> },
];

export function RichMessageEditorModal({
  open,
  token,
  initialText = "",
  initialFiles = [],
  submitting = false,
  onClose,
  onSubmit,
}: RichMessageEditorModalProps) {
  const [font, setFont] = useState<MessageFontFamily>("default");
  const [align, setAlign] = useState<MessageTextAlign>("left");
  const [viewMode, setViewMode] = useState<"split" | "edit" | "preview">("split");
  const [photoQuality, setPhotoQuality] = useState<PhotoUploadQuality>("fast");
  const [blocks, setBlocks] = useState<RichEditorBlock[]>([]);
  const [activeTextBlockId, setActiveTextBlockId] = useState<string | null>(null);
  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaMapRef = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const addMediaInputRef = useRef<HTMLInputElement>(null);
  const targetMediaBlockIdRef = useRef<string | null>(null);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!open) return;
    const revokeAll = () => {
      for (const u of previewUrlsRef.current) URL.revokeObjectURL(u);
      previewUrlsRef.current = [];
    };
    revokeAll();
    const firstTextId = nextBlockId("txt");
    if (initialFiles.length > 0) {
      const mediaFiles = makeMediaFiles(initialFiles.slice(0, 10));
      for (const mf of mediaFiles) if (mf.previewUrl) previewUrlsRef.current.push(mf.previewUrl);
      const afterTextId = nextBlockId("txt");
      const preferAbove = loadCaptionPositionPref() === "above";
      setBlocks([
        { id: firstTextId, kind: "text", content: preferAbove ? initialText : "" },
        { id: nextBlockId("med"), kind: "media", files: mediaFiles, layout: "auto" },
        { id: afterTextId, kind: "text", content: preferAbove ? "" : initialText },
      ]);
      setActiveTextBlockId(preferAbove ? firstTextId : afterTextId);
    } else {
      setBlocks([{ id: firstTextId, kind: "text", content: initialText }]);
      setActiveTextBlockId(firstTextId);
    }
    setFont("default");
    setAlign("left");
    setPhotoQuality("fast");
    return revokeAll;
  }, [open, initialText, initialFiles]);

  const activeTextBlock = useMemo(
    () =>
      blocks.find(
        (b): b is RichEditorTextBlock => b.kind === "text" && b.id === activeTextBlockId,
      ) ??
      blocks.find((b): b is RichEditorTextBlock => b.kind === "text") ??
      null,
    [blocks, activeTextBlockId],
  );

  useEffect(() => {
    activeTextareaRef.current = activeTextBlock
      ? (textareaMapRef.current.get(activeTextBlock.id) ?? null)
      : null;
  }, [activeTextBlock]);

  const {
    syncSelectionFromTextarea,
    handleTextareaContextMenu,
    handleFormattingKeyDown,
    applyFormatAction,
    formattingOverlays,
  } = useRichTextareaFormatting({
    textareaRef: activeTextareaRef,
    value: activeTextBlock?.content ?? "",
    enabled: open && !submitting && Boolean(activeTextBlock),
    onApplyText: (result) => {
      if (!activeTextBlock) return;
      setBlocks((prev) =>
        prev.map((b) =>
          b.id === activeTextBlock.id && b.kind === "text" ? { ...b, content: result.text } : b,
        ),
      );
    },
  });

  const allFiles = useMemo(
    () => blocks.flatMap((b) => (b.kind === "media" ? b.files : [])),
    [blocks],
  );
  const totalFilesCount = allFiles.length;
  const hasAnyMedia = blocks.some((b) => b.kind === "media");
  const hasCompressibleImage = allFiles.some((f) => f.compressible);
  const compiled = useMemo(
    () => compileRichEditorBlocks(blocks, font, align),
    [blocks, font, align],
  );
  const canSend = !submitting && (compiled.content.length > 0 || compiled.flatFiles.length > 0);

  const addTextBlock = () => {
    if (blocks.length >= 20) return;
    const id = nextBlockId("txt");
    setBlocks((prev) => [...prev, { id, kind: "text", content: "" }]);
    setActiveTextBlockId(id);
  };

  const openFilePickerForBlock = (targetBlockId: string | null) => {
    targetMediaBlockIdRef.current = targetBlockId;
    addMediaInputRef.current?.click();
  };

  const handlePickedFiles = (picked: File[]) => {
    const slice = picked.slice(0, Math.max(0, 10 - totalFilesCount));
    if (slice.length === 0) return;
    const made = makeMediaFiles(slice);
    for (const mf of made) if (mf.previewUrl) previewUrlsRef.current.push(mf.previewUrl);
    const targetId = targetMediaBlockIdRef.current;
    if (targetId) {
      setBlocks((prev) =>
        prev.map((b) =>
          b.id === targetId && b.kind === "media" ? { ...b, files: [...b.files, ...made] } : b,
        ),
      );
      return;
    }
    setBlocks((prev) => {
      const next: RichEditorBlock[] = [
        ...prev,
        { id: nextBlockId("med"), kind: "media", files: made, layout: "auto" },
      ];
      if (next.length < 20) next.push({ id: nextBlockId("txt"), kind: "text", content: "" });
      return next;
    });
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    setBlocks((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item!);
      return copy;
    });
  };

  const removeBlock = (id: string) => {
    setBlocks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (next.length === 0) {
        const freshId = nextBlockId("txt");
        setActiveTextBlockId(freshId);
        return [{ id: freshId, kind: "text", content: "" }];
      }
      return next;
    });
  };

  const removeFileFromBlock = (blockId: string, fileId: string) => {
    setBlocks((prev) =>
      prev
        .map((b) =>
          b.id === blockId && b.kind === "media"
            ? { ...b, files: b.files.filter((f) => f.id !== fileId) }
            : b,
        )
        .filter((b) => b.kind === "text" || b.files.length > 0),
    );
  };

  const handleSend = () => {
    if (!canSend) return;
    void onSubmit({
      content: compiled.content,
      files: compiled.flatFiles,
      photoQuality,
      formatting: compiled.formatting,
    });
  };

  const isDirty =
    compiled.content !== initialText ||
    compiled.flatFiles.length !== initialFiles.length ||
    font !== "default" ||
    align !== "left";

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      disabled={submitting}
      size="xl"
      testId="rich-message-editor-modal"
      title="Rich Text Editor"
      subtitle="Текст до и после медиа, выбор шрифта, вёрстка и форматирование как в Telegram"
      icon={<PenLine className="h-4 w-4 text-accent" />}
      bodyClassName="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4"
      footer={({ requestClose }) => (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-fg-dim">⌘/Ctrl+Enter — отправить</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={submitting} onClick={requestClose}>
              Отмена
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canSend}
              loading={submitting}
              data-testid="rich-editor-send-btn"
              onClick={handleSend}
              icon={!submitting ? <Send className="h-3.5 w-3.5" /> : undefined}
            >
              Отправить
            </Button>
          </div>
        </div>
      )}
    >
      {formattingOverlays}
      <input
        ref={addMediaInputRef}
        type="file"
        multiple
        accept="*/*"
        data-testid="rich-editor-file-input"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (picked.length > 0) handlePickedFiles(picked);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-subtle px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-medium text-fg-muted">Шрифт:</span>
            <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
              {MESSAGE_FONT_FAMILIES.map((f) => (
                <button
                  key={f}
                  type="button"
                  data-testid={`rich-font-${f}`}
                  onClick={() => setFont(f)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${MESSAGE_FONT_CLASS[f]} ${
                    font === f ? "bg-accent text-white" : "text-fg-secondary hover:text-fg"
                  }`}
                >
                  {MESSAGE_FONT_LABELS[f]}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-medium text-fg-muted">Вёрстка:</span>
            <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
              {ALIGN_OPTIONS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  title={a.label}
                  aria-label={a.label}
                  data-testid={`rich-align-${a.id}`}
                  onClick={() => setAlign(a.id)}
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
                    align === a.id ? "bg-accent text-white" : "text-fg-secondary hover:text-fg"
                  }`}
                >
                  {a.icon}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5 text-[11px]">
          {[
            { id: "edit" as const, label: "Редактор", icon: <PenLine className="h-3 w-3" /> },
            { id: "split" as const, label: "Раздельно", icon: <Columns2 className="h-3 w-3" /> },
            { id: "preview" as const, label: "Превью", icon: <Eye className="h-3 w-3" /> },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              data-testid={`rich-view-${m.id}`}
              onClick={() => setViewMode(m.id)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${
                viewMode === m.id ? "bg-accent text-white" : "text-fg-secondary hover:text-fg"
              }`}
            >
              {m.icon}
              <span className="hidden sm:inline">{m.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div
        className={`flex min-h-[340px] max-h-[60vh] flex-1 gap-3 overflow-hidden ${viewMode === "split" ? "flex-col lg:flex-row" : "flex-col"}`}
      >
        {viewMode !== "preview" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas p-1.5">
              {TOOLBAR_ACTIONS.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  disabled={submitting || !activeTextBlock}
                  title={item.title}
                  aria-label={item.title}
                  data-testid={`rich-toolbar-${item.action}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyFormatAction(item.action)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg disabled:opacity-40"
                >
                  {item.icon}
                </button>
              ))}
            </div>

            <div className="lsm-scroll flex-1 space-y-2.5 overflow-y-auto pr-0.5">
              {blocks.map((block, idx) => (
                <RichMessageEditorBlockCard
                  key={block.id}
                  block={block}
                  index={idx}
                  totalBlocks={blocks.length}
                  hasAnyMedia={hasAnyMedia}
                  prevIsMedia={idx > 0 && blocks[idx - 1]?.kind === "media"}
                  isActiveText={block.kind === "text" && activeTextBlock?.id === block.id}
                  totalFilesCount={totalFilesCount}
                  font={font}
                  align={align}
                  submitting={submitting}
                  onBindTextarea={(id, el) => {
                    if (el) textareaMapRef.current.set(id, el);
                    else textareaMapRef.current.delete(id);
                    if (el && activeTextBlock?.id === id) activeTextareaRef.current = el;
                  }}
                  onFocusText={(id, el) => {
                    setActiveTextBlockId(id);
                    activeTextareaRef.current = el;
                    syncSelectionFromTextarea(el);
                  }}
                  onChangeText={(id, val) =>
                    setBlocks((prev) =>
                      prev.map((b) =>
                        b.id === id && b.kind === "text" ? { ...b, content: val } : b,
                      ),
                    )
                  }
                  onSyncSelection={syncSelectionFromTextarea}
                  onContextMenu={handleTextareaContextMenu}
                  onTextKeyDown={(e) => {
                    if (handleFormattingKeyDown(e)) return;
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  onChangeMediaLayout={(id, layout) =>
                    setBlocks((prev) =>
                      prev.map((b) => (b.id === id && b.kind === "media" ? { ...b, layout } : b)),
                    )
                  }
                  onAddFilesToBlock={(id) => openFilePickerForBlock(id)}
                  onRemoveFile={removeFileFromBlock}
                  onMove={moveBlock}
                  onRemove={removeBlock}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="xs"
                disabled={submitting || blocks.length >= 20}
                data-testid="rich-add-text-block-btn"
                onClick={addTextBlock}
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Текстовый блок
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={submitting || totalFilesCount >= 10 || blocks.length >= 20}
                data-testid="rich-add-media-block-btn"
                onClick={() => openFilePickerForBlock(null)}
                icon={<ImageIcon className="h-3.5 w-3.5" />}
              >
                Картинка / файл ({totalFilesCount}/10)
              </Button>
              {hasCompressibleImage && (
                <div className="ml-auto flex items-center gap-1 rounded-lg border border-line bg-canvas p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPhotoQuality("fast")}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${photoQuality === "fast" ? "bg-accent-soft text-accent" : "text-fg-muted hover:text-fg"}`}
                  >
                    <Zap className="h-3 w-3" />
                    Быстро
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhotoQuality("full")}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${photoQuality === "full" ? "bg-emerald-500/15 text-emerald-300" : "text-fg-muted hover:text-fg"}`}
                  >
                    <Sparkles className="h-3 w-3" />
                    Оригинал
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        {viewMode !== "edit" && (
          <RichMessageEditorPreview blocks={blocks} font={font} align={align} token={token} />
        )}
      </div>
    </Modal>
  );
}
