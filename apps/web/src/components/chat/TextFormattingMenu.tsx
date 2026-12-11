import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  Bold,
  Calendar,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  Code,
  Eraser,
  EyeOff,
  Italic,
  Link2,
  Quote,
  Strikethrough,
  Type,
  Underline,
  X,
} from "lucide-react";
import {
  applyDateFormat,
  applyLinkFormat,
  clearTextFormatting,
  formatDateEntityDisplay,
  normalizeSafeHttpUrlInput,
  toggleBlockquoteFormat,
  toggleInlineFormat,
  transformTextCase,
  type TextFormatAction,
  type TextFormatResult,
} from "@lsm/shared";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { useModalA11y } from "../../lib/useModalA11y";

function isMacPlatform(): boolean {
  const bridge = getDesktopBridge();
  if (bridge?.platform) {
    return bridge.platform === "darwin";
  }
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
}

interface FormatMenuEntry {
  action: TextFormatAction;
  label: string;
  macShortcut?: string;
  winShortcut?: string;
  icon: ReactNode;
  separatorBefore?: boolean;
}

const FORMAT_MENU_ITEMS: readonly FormatMenuEntry[] = [
  {
    action: "clear",
    label: "Убрать форматирование",
    icon: <Eraser className="h-3.5 w-3.5" />,
  },
  {
    action: "strikethrough",
    label: "Зачёркнутый",
    macShortcut: "⇧⌘X",
    winShortcut: "Ctrl+Shift+X",
    icon: <Strikethrough className="h-3.5 w-3.5" />,
    separatorBefore: true,
  },
  {
    action: "underline",
    label: "Подчёркнутый",
    macShortcut: "⇧⌘U",
    winShortcut: "Ctrl+Shift+U",
    icon: <Underline className="h-3.5 w-3.5" />,
  },
  {
    action: "spoiler",
    label: "Скрытый",
    macShortcut: "⇧⌘P",
    winShortcut: "Ctrl+Shift+P",
    icon: <EyeOff className="h-3.5 w-3.5" />,
  },
  {
    action: "monospace",
    label: "Моноширинный",
    macShortcut: "⇧⌘K",
    winShortcut: "Ctrl+Shift+K",
    icon: <Code className="h-3.5 w-3.5" />,
  },
  {
    action: "italic",
    label: "Курсив",
    macShortcut: "⌘I",
    winShortcut: "Ctrl+I",
    icon: <Italic className="h-3.5 w-3.5" />,
  },
  {
    action: "bold",
    label: "Жирный",
    macShortcut: "⌘B",
    winShortcut: "Ctrl+B",
    icon: <Bold className="h-3.5 w-3.5" />,
  },
  {
    action: "link",
    label: "Добавить ссылку",
    macShortcut: "⌘U",
    winShortcut: "Ctrl+U",
    icon: <Link2 className="h-3.5 w-3.5" />,
  },
  {
    action: "date",
    label: "Дата",
    icon: <Calendar className="h-3.5 w-3.5" />,
  },
  {
    action: "quote",
    label: "Цитата",
    macShortcut: "⇧⌘I",
    winShortcut: "Ctrl+Shift+I",
    icon: <Quote className="h-3.5 w-3.5" />,
  },
  {
    action: "uppercase",
    label: "Make Upper Case",
    icon: <CaseUpper className="h-3.5 w-3.5" />,
    separatorBefore: true,
  },
  {
    action: "lowercase",
    label: "Make Lower Case",
    icon: <CaseLower className="h-3.5 w-3.5" />,
  },
  {
    action: "capitalize",
    label: "Capitalize",
    icon: <CaseSensitive className="h-3.5 w-3.5" />,
  },
];

export interface TextFormattingMenuProps {
  open: boolean;
  position: { x: number; y: number } | null;
  onSelectAction: (action: TextFormatAction) => void;
  onClose: () => void;
}

export function TextFormattingMenu({
  open,
  position,
  onSelectAction,
  onClose,
}: TextFormattingMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const isMac = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        menuRef.current &&
        target &&
        !menuRef.current.contains(target) &&
        !target.closest('[data-testid="composer-format-btn"]') &&
        !target.closest('[data-testid="attachment-format-btn"]') &&
        !target.closest('[data-testid="selection-format-more-btn"]')
      ) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  if (!open || !position || typeof document === "undefined") return null;

  const menuWidth = 272;
  const approxMenuHeight = 460;
  const clampedLeft = Math.max(
    12,
    Math.min(position.x, window.innerWidth - menuWidth - 12),
  );
  const clampedTop =
    position.y + approxMenuHeight > window.innerHeight - 12
      ? Math.max(12, position.y - approxMenuHeight)
      : Math.max(12, position.y);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Форматирование текста"
      data-testid="formatting-context-menu"
      style={{ left: `${clampedLeft}px`, top: `${clampedTop}px`, width: `${menuWidth}px` }}
      className="lsm-floating-surface animate-lsm-popover fixed z-[85] rounded-2xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] p-1.5 text-xs text-[var(--lsm-text)] shadow-2xl backdrop-blur-md"
    >
      {FORMAT_MENU_ITEMS.map((item) => {
        const hint = isMac ? item.macShortcut : item.winShortcut;
        return (
          <div key={item.action}>
            {item.separatorBefore && (
              <div className="my-1 border-t border-[var(--lsm-border)]" />
            )}
            <button
              type="button"
              role="menuitem"
              data-testid={`format-action-${item.action}`}
              onMouseDown={(e) => {
                // Prevent textarea blur before selection is read/applied
                e.preventDefault();
              }}
              onClick={() => {
                onSelectAction(item.action);
                onClose();
              }}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--lsm-surface-hover)]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="shrink-0 text-[var(--lsm-text-muted)]">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </span>
              {hint && (
                <span className="shrink-0 font-mono text-[10px] text-[var(--lsm-text-dim)]">
                  {hint}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

export interface FormatLinkPopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (url: string, label: string) => void;
  onClose: () => void;
}

export function FormatLinkPopover({
  open,
  initialLabel,
  onApply,
  onClose,
}: FormatLinkPopoverProps) {
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [validationError, setValidationError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setUrl("");
      setLabel(initialLabel);
      setValidationError(null);
    }
  }, [open, initialLabel]);

  useModalA11y({
    open,
    onClose,
    containerRef,
    initialFocusRef: urlInputRef,
  });

  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const safe = normalizeSafeHttpUrlInput(url);
    if (!safe) {
      setValidationError("Укажите корректный HTTP или HTTPS адрес (например, https://example.com)");
      return;
    }
    onApply(safe, label);
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Добавить ссылку"
        data-testid="format-link-popover"
        onClick={(e) => e.stopPropagation()}
        className="animate-lsm-pop w-full max-w-sm rounded-2xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] p-4 text-[var(--lsm-text)] shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Link2 className="h-4 w-4 text-[var(--lsm-accent)]" />
            <span>Добавить ссылку</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-full p-1 text-[var(--lsm-text-muted)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--lsm-text-secondary)]">
              URL (HTTP / HTTPS)
            </label>
            <input
              ref={urlInputRef}
              type="text"
              data-testid="format-link-url-input"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="https://example.com"
              className="w-full rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-3 py-2 text-xs text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--lsm-text-secondary)]">
              Текст ссылки (необязательно)
            </label>
            <input
              type="text"
              data-testid="format-link-label-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Название ссылки"
              className="w-full rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-3 py-2 text-xs text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
            />
          </div>

          {validationError && (
            <div
              data-testid="format-link-error"
              className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300"
            >
              {validationError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--lsm-border)] px-3.5 py-1.5 text-xs font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)]"
            >
              Отмена
            </button>
            <button
              type="submit"
              data-testid="format-link-submit-btn"
              className="rounded-xl bg-[var(--lsm-accent)] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--lsm-accent-hover)]"
            >
              Применить
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function toDateInputValue(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toTimeInputValue(d: Date): string {
  const h = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${min}`;
}

export interface FormatDatePopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (isoDate: Date, label: string) => void;
  onClose: () => void;
}

export function FormatDatePopover({
  open,
  initialLabel,
  onApply,
  onClose,
}: FormatDatePopoverProps) {
  const [dateValue, setDateValue] = useState("");
  const [timeValue, setTimeValue] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [validationError, setValidationError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  const applyPreset = useCallback((dt: Date) => {
    setDateValue(toDateInputValue(dt));
    setTimeValue(toTimeInputValue(dt));
    setValidationError(null);
  }, []);

  useEffect(() => {
    if (open) {
      applyPreset(new Date());
      setLabel(initialLabel);
    }
  }, [open, initialLabel, applyPreset]);

  useModalA11y({
    open,
    onClose,
    containerRef,
    initialFocusRef: dateInputRef,
  });

  const parsedDate = useMemo(() => {
    if (!dateValue) return null;
    const t = timeValue || "00:00";
    const dt = new Date(`${dateValue}T${t}:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }, [dateValue, timeValue]);

  const preview = useMemo(
    () => (parsedDate ? formatDateEntityDisplay(parsedDate.toISOString()) : null),
    [parsedDate],
  );

  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsedDate) {
      setValidationError("Выберите корректную дату и время");
      return;
    }
    onApply(parsedDate, label);
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Вставить дату"
        data-testid="format-date-popover"
        onClick={(e) => e.stopPropagation()}
        className="animate-lsm-pop w-full max-w-sm rounded-2xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] p-4 text-[var(--lsm-text)] shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Calendar className="h-4 w-4 text-[var(--lsm-accent)]" />
            <span>Вставить дату</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-full p-1 text-[var(--lsm-text-muted)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="format-date-preset-now"
              onClick={() => applyPreset(new Date())}
              className="rounded-full border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--lsm-surface-hover)]"
            >
              Сейчас
            </button>
            <button
              type="button"
              data-testid="format-date-preset-1h"
              onClick={() => applyPreset(new Date(Date.now() + 3_600_000))}
              className="rounded-full border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--lsm-surface-hover)]"
            >
              +1 час
            </button>
            <button
              type="button"
              data-testid="format-date-preset-tomorrow"
              onClick={() => {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                tomorrow.setHours(10, 0, 0, 0);
                applyPreset(tomorrow);
              }}
              className="rounded-full border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--lsm-surface-hover)]"
            >
              Завтра 10:00
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--lsm-text-secondary)]">
                Дата
              </label>
              <input
                ref={dateInputRef}
                type="date"
                data-testid="format-date-input"
                value={dateValue}
                onChange={(e) => {
                  setDateValue(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                className="w-full rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-2.5 py-1.5 text-xs text-[var(--lsm-text)] focus:border-[var(--lsm-accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--lsm-text-secondary)]">
                Время
              </label>
              <input
                type="time"
                data-testid="format-time-input"
                value={timeValue}
                onChange={(e) => {
                  setTimeValue(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                className="w-full rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-2.5 py-1.5 text-xs text-[var(--lsm-text)] focus:border-[var(--lsm-accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--lsm-text-secondary)]">
              Подпись в тексте (необязательно)
            </label>
            <input
              type="text"
              data-testid="format-date-label-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={preview?.short || "Например: Дедлайн"}
              className="w-full rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-3 py-2 text-xs text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
            />
          </div>

          {preview && (
            <div className="rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-bg)] px-3 py-2 text-[11px] text-[var(--lsm-text-secondary)]">
              <div className="font-medium capitalize">{preview.full}</div>
              {preview.relative && (
                <div className="text-[var(--lsm-text-muted)]">{preview.relative}</div>
              )}
            </div>
          )}

          {validationError && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300">
              {validationError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--lsm-border)] px-3.5 py-1.5 text-xs font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)]"
            >
              Отмена
            </button>
            <button
              type="submit"
              data-testid="format-date-submit-btn"
              className="rounded-xl bg-[var(--lsm-accent)] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--lsm-accent-hover)]"
            >
              Вставить
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

const SELECTION_BAR_ACTIONS: Array<{
  action: TextFormatAction;
  title: string;
  icon: ReactNode;
}> = [
  { action: "bold", title: "Жирный", icon: <Bold className="h-3.5 w-3.5" /> },
  { action: "italic", title: "Курсив", icon: <Italic className="h-3.5 w-3.5" /> },
  { action: "underline", title: "Подчёркнутый", icon: <Underline className="h-3.5 w-3.5" /> },
  { action: "strikethrough", title: "Зачёркнутый", icon: <Strikethrough className="h-3.5 w-3.5" /> },
  { action: "spoiler", title: "Скрытый", icon: <EyeOff className="h-3.5 w-3.5" /> },
  { action: "monospace", title: "Моноширинный", icon: <Code className="h-3.5 w-3.5" /> },
  { action: "link", title: "Добавить ссылку", icon: <Link2 className="h-3.5 w-3.5" /> },
  { action: "date", title: "Дата", icon: <Calendar className="h-3.5 w-3.5" /> },
  { action: "quote", title: "Цитата", icon: <Quote className="h-3.5 w-3.5" /> },
  { action: "clear", title: "Убрать форматирование", icon: <Eraser className="h-3.5 w-3.5" /> },
];

export interface SelectionFormatBarProps {
  onSelectAction: (action: TextFormatAction) => void;
  onOpenFullMenu: (e: ReactMouseEvent<HTMLButtonElement>) => void;
}

export function SelectionFormatBar({
  onSelectAction,
  onOpenFullMenu,
}: SelectionFormatBarProps) {
  return (
    <div
      data-testid="selection-format-bar"
      className="lsm-floating-surface animate-lsm-pop inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] px-1.5 py-1 shadow-lg backdrop-blur-md"
    >
      {SELECTION_BAR_ACTIONS.map((btn) => (
        <button
          key={btn.action}
          type="button"
          title={btn.title}
          aria-label={btn.title}
          data-testid={`selection-format-${btn.action}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSelectAction(btn.action)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--lsm-text-secondary)] transition-colors hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
        >
          {btn.icon}
        </button>
      ))}
      <div className="mx-0.5 h-4 w-px bg-[var(--lsm-border-strong)]" />
      <button
        type="button"
        data-testid="selection-format-more-btn"
        title="Все варианты форматирования"
        aria-label="Все варианты форматирования"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onOpenFullMenu}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold text-[var(--lsm-text-secondary)] transition-colors hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
      >
        <Type className="h-3.5 w-3.5" />
        <span>Aa</span>
      </button>
    </div>
  );
}

export interface UseRichTextareaFormattingOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  enabled: boolean;
  onApplyText: (result: TextFormatResult) => void;
}

export function useRichTextareaFormatting({
  textareaRef,
  value,
  enabled,
  onApplyText,
}: UseRichTextareaFormattingOptions) {
  const selectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const [hasSelection, setHasSelection] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [linkDialogRange, setLinkDialogRange] = useState<{
    start: number;
    end: number;
    label: string;
  } | null>(null);
  const [dateDialogRange, setDateDialogRange] = useState<{
    start: number;
    end: number;
    label: string;
  } | null>(null);

  const valueRef = useRef(value);
  valueRef.current = value;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onApplyTextRef = useRef(onApplyText);
  onApplyTextRef.current = onApplyText;

  const syncSelectionFromTextarea = useCallback((ta?: HTMLTextAreaElement | null) => {
    const el = ta ?? textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    selectionRef.current = { start, end };
    setHasSelection(end > start);
  }, [textareaRef]);

  useEffect(() => {
    if (!enabled) {
      setMenuPosition(null);
      setHasSelection(false);
    }
  }, [enabled]);

  const commitFormatResult = useCallback(
    (result: TextFormatResult) => {
      onApplyTextRef.current(result);
      selectionRef.current = {
        start: result.selectionStart,
        end: result.selectionEnd,
      };
      setHasSelection(result.selectionEnd > result.selectionStart);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(result.selectionStart, result.selectionEnd);
        }
      });
    },
    [textareaRef],
  );

  const getActiveRange = useCallback((): { start: number; end: number } => {
    const ta = textareaRef.current;
    const currentVal = valueRef.current;
    if (ta && document.activeElement === ta) {
      const start = Math.max(0, Math.min(ta.selectionStart ?? 0, currentVal.length));
      const end = Math.max(start, Math.min(ta.selectionEnd ?? start, currentVal.length));
      selectionRef.current = { start, end };
      return { start, end };
    }
    const saved = selectionRef.current;
    const start = Math.max(0, Math.min(saved.start, currentVal.length));
    const end = Math.max(start, Math.min(saved.end, currentVal.length));
    return { start, end };
  }, [textareaRef]);

  const applyFormatAction = useCallback(
    (action: TextFormatAction) => {
      if (!enabledRef.current) return;
      const currentVal = valueRef.current;
      const { start, end } = getActiveRange();

      switch (action) {
        case "clear":
          commitFormatResult(clearTextFormatting(currentVal, start, end));
          return;
        case "strikethrough":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "~~"));
          return;
        case "underline":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "__"));
          return;
        case "spoiler":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "||"));
          return;
        case "monospace":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "`"));
          return;
        case "italic":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "*"));
          return;
        case "bold":
          commitFormatResult(toggleInlineFormat(currentVal, start, end, "**"));
          return;
        case "quote":
          commitFormatResult(toggleBlockquoteFormat(currentVal, start, end));
          return;
        case "uppercase":
          commitFormatResult(transformTextCase(currentVal, start, end, "upper"));
          return;
        case "lowercase":
          commitFormatResult(transformTextCase(currentVal, start, end, "lower"));
          return;
        case "capitalize":
          commitFormatResult(transformTextCase(currentVal, start, end, "capitalize"));
          return;
        case "link":
          setDateDialogRange(null);
          setLinkDialogRange({
            start,
            end,
            label: currentVal.slice(start, end),
          });
          return;
        case "date":
          setLinkDialogRange(null);
          setDateDialogRange({
            start,
            end,
            label: currentVal.slice(start, end),
          });
          return;
      }
    },
    [commitFormatResult, getActiveRange],
  );

  // Subscribe to Electron Desktop menu actions when this textarea is focused
  useEffect(() => {
    const unsubscribe = getDesktopBridge()?.onFormatAction?.((action) => {
      if (!enabledRef.current) return;
      if (textareaRef.current && document.activeElement === textareaRef.current) {
        applyFormatAction(action);
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [applyFormatAction, textareaRef]);

  const handleTextareaContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLTextAreaElement>) => {
      if (!enabledRef.current) return;
      e.preventDefault();
      syncSelectionFromTextarea(e.currentTarget);
      setMenuPosition({ x: e.clientX, y: e.clientY });
    },
    [syncSelectionFromTextarea],
  );

  const openMenuNearButton = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      if (!enabledRef.current) return;
      syncSelectionFromTextarea();
      if (menuPosition) {
        setMenuPosition(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      setMenuPosition({
        x: rect.left,
        y: Math.max(12, rect.top - 8),
      });
    },
    [menuPosition, syncSelectionFromTextarea],
  );

  const handleFormattingKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!enabledRef.current || e.nativeEvent.isComposing) return false;
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;

      const code = e.code;
      const lower = e.key.toLowerCase();

      if (!e.shiftKey) {
        if (code === "KeyB" || lower === "b") {
          e.preventDefault();
          applyFormatAction("bold");
          return true;
        }
        if (code === "KeyI" || lower === "i") {
          e.preventDefault();
          applyFormatAction("italic");
          return true;
        }
        if (code === "KeyU" || lower === "u") {
          e.preventDefault();
          applyFormatAction("link");
          return true;
        }
        if (code === "KeyE" || lower === "e") {
          e.preventDefault();
          applyFormatAction("monospace");
          return true;
        }
        return false;
      }

      if (code === "KeyX" || lower === "x") {
        e.preventDefault();
        applyFormatAction("strikethrough");
        return true;
      }
      if (code === "KeyU" || lower === "u") {
        e.preventDefault();
        applyFormatAction("underline");
        return true;
      }
      if (code === "KeyP" || lower === "p") {
        e.preventDefault();
        applyFormatAction("spoiler");
        return true;
      }
      if (code === "KeyK" || lower === "k") {
        e.preventDefault();
        applyFormatAction("monospace");
        return true;
      }
      if (code === "KeyI" || lower === "i") {
        e.preventDefault();
        applyFormatAction("quote");
        return true;
      }
      return false;
    },
    [applyFormatAction],
  );

  const handleApplyLink = useCallback(
    (url: string, label: string) => {
      if (!linkDialogRange) return;
      const res = applyLinkFormat(
        valueRef.current,
        linkDialogRange.start,
        linkDialogRange.end,
        url,
        label,
      );
      setLinkDialogRange(null);
      if (res) {
        commitFormatResult(res);
      }
    },
    [commitFormatResult, linkDialogRange],
  );

  const handleApplyDate = useCallback(
    (dt: Date, label: string) => {
      if (!dateDialogRange) return;
      const res = applyDateFormat(
        valueRef.current,
        dateDialogRange.start,
        dateDialogRange.end,
        dt,
        label,
      );
      setDateDialogRange(null);
      if (res) {
        commitFormatResult(res);
      }
    },
    [commitFormatResult, dateDialogRange],
  );

  const formattingOverlays = (
    <>
      <TextFormattingMenu
        open={Boolean(menuPosition)}
        position={menuPosition}
        onSelectAction={applyFormatAction}
        onClose={() => setMenuPosition(null)}
      />
      <FormatLinkPopover
        open={Boolean(linkDialogRange)}
        initialLabel={linkDialogRange?.label ?? ""}
        onApply={handleApplyLink}
        onClose={() => {
          setLinkDialogRange(null);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />
      <FormatDatePopover
        open={Boolean(dateDialogRange)}
        initialLabel={dateDialogRange?.label ?? ""}
        onApply={handleApplyDate}
        onClose={() => {
          setDateDialogRange(null);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />
    </>
  );

  return {
    hasSelection,
    isMenuOpen: Boolean(menuPosition),
    syncSelectionFromTextarea,
    handleTextareaContextMenu,
    handleFormattingKeyDown,
    openMenuNearButton,
    applyFormatAction,
    formattingOverlays,
  };
}
