import {
  applyDateFormat,
  applyLinkFormat,
  clearTextFormatting,
  formatDateEntityDisplay,
  type InlineFormatDelimiter,
  normalizeSafeHttpUrlInput,
  type TextFormatAction,
  type TextFormatResult,
  toggleBlockquoteFormat,
  toggleInlineFormat,
  transformTextCase,
} from "@lsm/shared/client";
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
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toLocalDateKey, toLocalTimeInput } from "../../lib/dateTime";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { Button, Field, Input, Modal } from "../ui/Primitives";

function isMacPlatform(): boolean {
  const bridge = getDesktopBridge();
  if (bridge?.platform) return bridge.platform === "darwin";
  return (
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
  );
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
  { action: "clear", label: "Убрать форматирование", icon: <Eraser className="h-3.5 w-3.5" /> },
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
  { action: "date", label: "Дата", icon: <Calendar className="h-3.5 w-3.5" /> },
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
  { action: "lowercase", label: "Make Lower Case", icon: <CaseLower className="h-3.5 w-3.5" /> },
  { action: "capitalize", label: "Capitalize", icon: <CaseSensitive className="h-3.5 w-3.5" /> },
];

interface TextFormattingMenuProps {
  open: boolean;
  position: { x: number; y: number } | null;
  onSelectAction: (action: TextFormatAction) => void;
  onClose: () => void;
}

function TextFormattingMenu({ open, position, onSelectAction, onClose }: TextFormattingMenuProps) {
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
  const clampedLeft = Math.max(12, Math.min(position.x, window.innerWidth - menuWidth - 12));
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
      className="lsm-floating-surface animate-lsm-popover fixed z-[85] rounded-2xl border border-line-strong bg-surface-elevated p-1.5 text-xs text-fg shadow-2xl backdrop-blur-md"
    >
      {FORMAT_MENU_ITEMS.map((item) => {
        const hint = isMac ? item.macShortcut : item.winShortcut;
        return (
          <div key={item.action}>
            {item.separatorBefore && <div className="my-1 border-t border-line" />}
            <button
              type="button"
              role="menuitem"
              data-testid={`format-action-${item.action}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onSelectAction(item.action);
                onClose();
              }}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-hover"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="shrink-0 text-fg-muted">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </span>
              {hint && <span className="shrink-0 font-mono text-[10px] text-fg-dim">{hint}</span>}
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

interface FormatLinkPopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (url: string, label: string) => void;
  onClose: () => void;
}

function FormatLinkPopover({ open, initialLabel, onApply, onClose }: FormatLinkPopoverProps) {
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [validationError, setValidationError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setUrl("");
      setLabel(initialLabel);
      setValidationError(null);
    }
  }, [open, initialLabel]);
  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const safe = normalizeSafeHttpUrlInput(url);
    if (!safe)
      return setValidationError(
        "Укажите корректный HTTP или HTTPS адрес (например, https://example.com)",
      );
    onApply(safe, label);
  };

  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      title="Добавить ссылку"
      icon={<Link2 className="h-4 w-4 text-accent" />}
      size="sm"
      zIndexClass="z-[90]"
      testId="format-link-popover"
      initialFocusRef={urlInputRef}
      bodyClassName="p-4"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <Field label="URL (HTTP / HTTPS)">
          <Input
            ref={urlInputRef}
            type="text"
            data-testid="format-link-url-input"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="https://example.com"
            className="text-xs"
          />
        </Field>
        <Field label="Текст ссылки (необязательно)">
          <Input
            type="text"
            data-testid="format-link-label-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Название ссылки"
            className="text-xs"
          />
        </Field>
        {validationError && (
          <div
            data-testid="format-link-error"
            className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300"
          >
            {validationError}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" size="sm" data-testid="format-link-submit-btn">
            Применить
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

interface FormatDatePopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (isoDate: Date, label: string) => void;
  onClose: () => void;
}

function FormatDatePopover({ open, initialLabel, onApply, onClose }: FormatDatePopoverProps) {
  const [dateValue, setDateValue] = useState("");
  const [timeValue, setTimeValue] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  const applyPreset = useCallback((dt: Date) => {
    setDateValue(toLocalDateKey(dt));
    setTimeValue(toLocalTimeInput(dt));
    setValidationError(null);
  }, []);
  useEffect(() => {
    if (open) {
      applyPreset(new Date());
      setLabel(initialLabel);
    }
  }, [open, initialLabel, applyPreset]);

  const parsedDate = useMemo(() => {
    if (!dateValue) return null;
    const dt = new Date(`${dateValue}T${timeValue || "00:00"}:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }, [dateValue, timeValue]);
  const preview = useMemo(
    () => (parsedDate ? formatDateEntityDisplay(parsedDate.toISOString()) : null),
    [parsedDate],
  );

  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsedDate) return setValidationError("Выберите корректную дату и время");
    onApply(parsedDate, label);
  };

  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      title="Вставить дату"
      icon={<Calendar className="h-4 w-4 text-accent" />}
      size="sm"
      zIndexClass="z-[90]"
      testId="format-date-popover"
      initialFocusRef={dateInputRef}
      bodyClassName="p-4"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { testId: "format-date-preset-now", label: "Сейчас", build: () => new Date() },
            {
              testId: "format-date-preset-1h",
              label: "+1 час",
              build: () => new Date(Date.now() + 3_600_000),
            },
            {
              testId: "format-date-preset-tomorrow",
              label: "Завтра 10:00",
              build: () => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(10, 0, 0, 0);
                return d;
              },
            },
          ].map((preset) => (
            <button
              key={preset.testId}
              type="button"
              data-testid={preset.testId}
              onClick={() => applyPreset(preset.build())}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium hover:bg-surface-hover"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Дата">
            <Input
              ref={dateInputRef}
              type="date"
              data-testid="format-date-input"
              value={dateValue}
              onChange={(e) => {
                setDateValue(e.target.value);
                if (validationError) setValidationError(null);
              }}
              className="text-xs"
            />
          </Field>
          <Field label="Время">
            <Input
              type="time"
              data-testid="format-time-input"
              value={timeValue}
              onChange={(e) => {
                setTimeValue(e.target.value);
                if (validationError) setValidationError(null);
              }}
              className="text-xs"
            />
          </Field>
        </div>
        <Field label="Подпись в тексте (необязательно)">
          <Input
            type="text"
            data-testid="format-date-label-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={preview?.short || "Например: Дедлайн"}
            className="text-xs"
          />
        </Field>
        {preview && (
          <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-[11px] text-fg-secondary">
            <div className="font-medium capitalize">{preview.full}</div>
            {preview.relative && <div className="text-fg-muted">{preview.relative}</div>}
          </div>
        )}
        {validationError && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300">
            {validationError}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" size="sm" data-testid="format-date-submit-btn">
            Вставить
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

const SELECTION_BAR_ACTIONS: Array<{ action: TextFormatAction; title: string; icon: ReactNode }> = [
  { action: "bold", title: "Жирный", icon: <Bold className="h-3.5 w-3.5" /> },
  { action: "italic", title: "Курсив", icon: <Italic className="h-3.5 w-3.5" /> },
  { action: "underline", title: "Подчёркнутый", icon: <Underline className="h-3.5 w-3.5" /> },
  {
    action: "strikethrough",
    title: "Зачёркнутый",
    icon: <Strikethrough className="h-3.5 w-3.5" />,
  },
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

export function SelectionFormatBar({ onSelectAction, onOpenFullMenu }: SelectionFormatBarProps) {
  return (
    <div
      data-testid="selection-format-bar"
      className="lsm-floating-surface animate-lsm-pop inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-line-strong bg-surface-elevated px-1.5 py-1 shadow-lg backdrop-blur-md"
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
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
        >
          {btn.icon}
        </button>
      ))}
      <div className="mx-0.5 h-4 w-px bg-line-strong" />
      <button
        type="button"
        data-testid="selection-format-more-btn"
        title="Все варианты форматирования"
        aria-label="Все варианты форматирования"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onOpenFullMenu}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
      >
        <Type className="h-3.5 w-3.5" />
        <span>Aa</span>
      </button>
    </div>
  );
}

const INLINE_MARKERS: Partial<Record<TextFormatAction, InlineFormatDelimiter>> = {
  strikethrough: "~~",
  underline: "__",
  spoiler: "||",
  monospace: "`",
  italic: "*",
  bold: "**",
};
const CASE_TRANSFORMS: Partial<Record<TextFormatAction, "upper" | "lower" | "capitalize">> = {
  uppercase: "upper",
  lowercase: "lower",
  capitalize: "capitalize",
};
const SHORTCUT_MAP_PLAIN: Record<string, TextFormatAction> = {
  b: "bold",
  i: "italic",
  u: "link",
  e: "monospace",
};
const SHORTCUT_MAP_SHIFT: Record<string, TextFormatAction> = {
  x: "strikethrough",
  u: "underline",
  p: "spoiler",
  k: "monospace",
  i: "quote",
};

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

  const syncSelectionFromTextarea = useCallback(
    (ta?: HTMLTextAreaElement | null) => {
      const el = ta ?? textareaRef.current;
      if (!el) return;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      selectionRef.current = { start, end };
      setHasSelection(end > start);
    },
    [textareaRef],
  );

  useEffect(() => {
    if (!enabled) {
      setMenuPosition(null);
      setHasSelection(false);
    }
  }, [enabled]);

  const commitFormatResult = useCallback(
    (result: TextFormatResult) => {
      onApplyTextRef.current(result);
      selectionRef.current = { start: result.selectionStart, end: result.selectionEnd };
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

  const getActiveRange = useCallback(() => {
    const ta = textareaRef.current;
    const len = valueRef.current.length;
    if (ta && document.activeElement === ta) {
      const start = Math.max(0, Math.min(ta.selectionStart ?? 0, len));
      const end = Math.max(start, Math.min(ta.selectionEnd ?? start, len));
      selectionRef.current = { start, end };
      return { start, end };
    }
    const start = Math.max(0, Math.min(selectionRef.current.start, len));
    const end = Math.max(start, Math.min(selectionRef.current.end, len));
    return { start, end };
  }, [textareaRef]);

  const applyFormatAction = useCallback(
    (action: TextFormatAction) => {
      if (!enabledRef.current) return;
      const currentVal = valueRef.current;
      const { start, end } = getActiveRange();
      const inlineMarker = INLINE_MARKERS[action];
      if (inlineMarker)
        return commitFormatResult(toggleInlineFormat(currentVal, start, end, inlineMarker));
      const caseMode = CASE_TRANSFORMS[action];
      if (caseMode) return commitFormatResult(transformTextCase(currentVal, start, end, caseMode));
      if (action === "clear")
        return commitFormatResult(clearTextFormatting(currentVal, start, end));
      if (action === "quote")
        return commitFormatResult(toggleBlockquoteFormat(currentVal, start, end));
      if (action === "link") {
        setDateDialogRange(null);
        setLinkDialogRange({ start, end, label: currentVal.slice(start, end) });
      } else if (action === "date") {
        setLinkDialogRange(null);
        setDateDialogRange({ start, end, label: currentVal.slice(start, end) });
      }
    },
    [commitFormatResult, getActiveRange],
  );

  useEffect(() => {
    const unsubscribe = getDesktopBridge()?.onFormatAction?.((action) => {
      if (
        enabledRef.current &&
        textareaRef.current &&
        document.activeElement === textareaRef.current
      )
        applyFormatAction(action);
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
      if (menuPosition) return setMenuPosition(null);
      const rect = e.currentTarget.getBoundingClientRect();
      setMenuPosition({ x: rect.left, y: Math.max(12, rect.top - 8) });
    },
    [menuPosition, syncSelectionFromTextarea],
  );

  const handleFormattingKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!enabledRef.current || e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey) || e.altKey)
        return false;
      const keyChar = e.code.startsWith("Key")
        ? e.code.slice(3).toLowerCase()
        : e.key.toLowerCase();
      const action = (e.shiftKey ? SHORTCUT_MAP_SHIFT : SHORTCUT_MAP_PLAIN)[keyChar];
      if (!action) return false;
      e.preventDefault();
      applyFormatAction(action);
      return true;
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
      if (res) commitFormatResult(res);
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
      if (res) commitFormatResult(res);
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
