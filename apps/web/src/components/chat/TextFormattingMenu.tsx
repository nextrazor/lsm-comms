import {
  applyDateFormat,
  applyLinkFormat,
  type TextFormatAction,
  type TextFormatResult,
} from "@lsm/shared/client";
import {
  Bold,
  Calendar,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  ChevronDownSquare,
  Code,
  Eraser,
  EyeOff,
  Italic,
  Link2,
  PenLine,
  Quote,
  Strikethrough,
  Type,
  Underline,
} from "lucide-react";
import {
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
import { getDesktopBridge } from "../../lib/desktopBridge";
import { FormatDatePopover, FormatLinkPopover } from "./TextFormattingPopovers";
import {
  runSyncTextFormatAction,
  SHORTCUT_MAP_PLAIN,
  SHORTCUT_MAP_SHIFT,
} from "./textFormattingActions";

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
    action: "expandable_quote",
    label: "Сворачиваемая цитата",
    macShortcut: "⇧⌘Q",
    winShortcut: "Ctrl+Shift+Q",
    icon: <ChevronDownSquare className="h-3.5 w-3.5" />,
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
  onOpenRichEditor?: () => void;
  onClose: () => void;
}

function TextFormattingMenu({
  open,
  position,
  onSelectAction,
  onOpenRichEditor,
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
      {onOpenRichEditor && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="format-open-rich-editor"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClose();
              onOpenRichEditor();
            }}
            className="flex w-full items-center justify-between gap-3 rounded-lg bg-accent-soft/60 px-2.5 py-1.5 text-left text-[12px] font-semibold text-accent transition-colors hover:bg-accent-soft"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PenLine className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Rich Text Editor…</span>
            </span>
          </button>
          <div className="my-1 border-t border-line" />
        </>
      )}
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

export interface UseRichTextareaFormattingOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  enabled: boolean;
  onApplyText: (result: TextFormatResult) => void;
  onOpenRichEditor?: () => void;
}

export function useRichTextareaFormatting({
  textareaRef,
  value,
  enabled,
  onApplyText,
  onOpenRichEditor,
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
      const syncResult = runSyncTextFormatAction(action, currentVal, start, end);
      if (syncResult) return commitFormatResult(syncResult);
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
        onOpenRichEditor={onOpenRichEditor}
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
