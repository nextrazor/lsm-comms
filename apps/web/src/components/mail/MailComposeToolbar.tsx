import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Eraser,
  Heading2,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Palette,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const MOD_KEY =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? "⌘"
    : "Ctrl+";

const FORMAT_COMMANDS = [
  [`Жирный (${MOD_KEY}B)`, "bold", undefined, Bold],
  [`Курсив (${MOD_KEY}I)`, "italic", undefined, Italic],
  [`Подчёркнутый (${MOD_KEY}U)`, "underline", undefined, Underline],
  ["Зачёркнутый", "strikeThrough", undefined, Strikethrough],
  ["Заголовок H2", "formatBlock", "h2", Heading2],
  ["Маркированный список", "insertUnorderedList", undefined, List],
  ["Нумерованный список", "insertOrderedList", undefined, ListOrdered],
  ["Цитата", "formatBlock", "blockquote", Quote],
  ["По левому краю", "justifyLeft", undefined, AlignLeft],
  ["По центру", "justifyCenter", undefined, AlignCenter],
  ["По правому краю", "justifyRight", undefined, AlignRight],
  ["Убрать форматирование", "removeFormat", undefined, Eraser],
] as const;

const COLOR_SWATCHES = [
  { label: "Сбросить цвет (обычный)", value: "reset", bg: "#64748b" },
  { label: "Синий", value: "#1d4ed8", bg: "#1d4ed8" },
  { label: "Зелёный", value: "#047857", bg: "#047857" },
  { label: "Янтарный", value: "#b45309", bg: "#b45309" },
  { label: "Красный", value: "#dc2626", bg: "#dc2626" },
  { label: "Фиолетовый", value: "#6d28d9", bg: "#6d28d9" },
];

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function MailComposeToolbar({
  activeStates,
  activeFontSize = "3",
  onExecCommand,
  onInsertInlineImage,
}: {
  activeStates: Record<string, boolean>;
  activeFontSize?: string;
  onExecCommand: (cmd: string, value?: string) => void;
  onInsertInlineImage?: (file: File) => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const [colorOpen, setColorOpen] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const inlineImgInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!colorOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!colorPickerRef.current?.contains(e.target as Node)) setColorOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setColorOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [colorOpen]);

  const captureSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    } else {
      savedRangeRef.current = null;
    }
  };

  const restoreSelection = () => {
    const range = savedRangeRef.current;
    if (!range) return false;
    const sel = window.getSelection();
    if (!sel) return false;
    sel.removeAllRanges();
    sel.addRange(range);
    return !range.collapsed;
  };

  const applyLink = () => {
    const clean = linkUrl.trim();
    if (!/^https?:\/\/\S+/i.test(clean)) return;
    const hasSelection = restoreSelection();
    if (hasSelection) {
      onExecCommand("createLink", clean);
    } else {
      onExecCommand(
        "insertHTML",
        `<a href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${esc(clean)}</a>`,
      );
    }
    savedRangeRef.current = null;
    setLinkOpen(false);
    setLinkUrl("https://");
  };

  return (
    <div className="shrink-0 border-b border-white/[0.06] bg-surface-elevated/60 px-2.5 py-1.5 space-y-1.5">
      <div className="flex flex-wrap items-center gap-0.5">
        <button
          type="button"
          title={`Отменить (${MOD_KEY}Z)`}
          onMouseDown={(e) => {
            e.preventDefault();
            onExecCommand("undo");
          }}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={`Повторить (${MOD_KEY}Shift+Z)`}
          onMouseDown={(e) => {
            e.preventDefault();
            onExecCommand("redo");
          }}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-4 w-px bg-white/10" />
        {FORMAT_COMMANDS.map(([title, cmd, val, Icon], idx) => {
          const stateKey = cmd === "formatBlock" && val ? `block:${val}` : cmd;
          const isActive = Boolean(activeStates[stateKey]);
          return (
            <span key={title} className="inline-flex items-center">
              {(idx === 5 || idx === 8 || idx === 11) && (
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-white/10" />
              )}
              <button
                type="button"
                title={title}
                aria-pressed={isActive}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (cmd === "formatBlock" && val && isActive) onExecCommand("formatBlock", "p");
                  else onExecCommand(cmd, val);
                }}
                className={`rounded-lg p-1.5 transition ${
                  isActive
                    ? "bg-accent/25 text-sky-300"
                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            </span>
          );
        })}

        <select
          aria-label="Размер шрифта"
          title="Размер шрифта"
          value={activeFontSize}
          onChange={(e) => onExecCommand("fontSize", e.target.value)}
          className="min-h-0! h-7! rounded-lg! border-white/10! bg-surface-elevated! py-0! pl-2! pr-5! text-[11px] text-slate-300 focus:outline-none ml-0.5"
        >
          <option value="2">Aa Мелкий</option>
          <option value="3">Aa Обычный</option>
          <option value="4">Aa Крупный</option>
        </select>

        <div ref={colorPickerRef} className="relative">
          <button
            type="button"
            title="Цвет текста"
            onMouseDown={(e) => {
              e.preventDefault();
              setColorOpen((v) => !v);
            }}
            className={`rounded-lg p-1.5 transition ${
              colorOpen
                ? "bg-accent/25 text-sky-300"
                : "text-slate-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          {colorOpen && (
            <div className="absolute left-0 top-8 z-20 flex items-center gap-1 rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-xl">
              {COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.value}
                  type="button"
                  title={sw.label}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (sw.value === "reset") onExecCommand("removeFormat");
                    else onExecCommand("foreColor", sw.value);
                    setColorOpen(false);
                  }}
                  style={{ backgroundColor: sw.bg }}
                  className="h-4 w-4 rounded-full border border-white/25 hover:scale-110 transition"
                />
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          title="Вставить таблицу 2×3"
          onMouseDown={(e) => {
            e.preventDefault();
            onExecCommand(
              "insertHTML",
              `<table border="1" cellpadding="6" style="border-collapse:collapse;margin:8px 0;width:100%;"><tr><th>Заголовок 1</th><th>Заголовок 2</th><th>Заголовок 3</th></tr><tr><td>Данные</td><td>Данные</td><td>Данные</td></tr></table><p><br/></p>`,
            );
          }}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
        >
          <Table2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          title="Вставить ссылку"
          onMouseDown={(e) => {
            e.preventDefault();
            if (!linkOpen) captureSelection();
            setLinkOpen((v) => !v);
          }}
          className={`rounded-lg p-1.5 transition ${
            linkOpen
              ? "bg-accent/25 text-sky-300"
              : "text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <LinkIcon className="h-3.5 w-3.5" />
        </button>

        {onInsertInlineImage && (
          <>
            <input
              ref={inlineImgInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  restoreSelection();
                  onInsertInlineImage(file);
                  savedRangeRef.current = null;
                }
                e.target.value = "";
              }}
            />
            <button
              type="button"
              title="Вставить картинку в текст"
              onMouseDown={(e) => {
                e.preventDefault();
                captureSelection();
                inlineImgInputRef.current?.click();
              }}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
            >
              <ImagePlus className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>

      {linkOpen && (
        <div
          data-testid="mail-compose-link-popover"
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-canvas p-1.5"
        >
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setLinkOpen(false);
              }
            }}
            placeholder="https://example.com"
            className="min-w-0 flex-1 bg-transparent px-2 py-0.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={applyLink}
            disabled={!/^https?:\/\/\S+/i.test(linkUrl.trim())}
            className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-40"
          >
            <Check className="h-3 w-3" />
            Вставить
          </button>
          <button
            type="button"
            onClick={() => setLinkOpen(false)}
            className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
