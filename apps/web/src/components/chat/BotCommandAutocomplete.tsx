import {
  applyBotCommandInsert,
  type BotQuickActionButton,
  type ComposerBotCommand,
  extractSlashQuery,
  type FlattenedBotCommandItem,
  filterComposerBotCommands,
  hasCommandPrefix,
  toggleCommandPrefix,
} from "@lsm/shared/client";
import { Bot } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { botAvatarStyle } from "../../lib/botAvatarTint";

interface BotCommandAutocompleteProps {
  items: FlattenedBotCommandItem[];
  activeIndex: number;
  /** `@bot` chips only disambiguate: shown when several bots contribute commands. */
  showBotNames: boolean;
  onHover: (index: number) => void;
  onSelect: (item: FlattenedBotCommandItem) => void;
}

/** Floating Telegram-style `/command` picker rendered above the composer. */
function BotCommandAutocomplete({
  items,
  activeIndex,
  showBotNames,
  onHover,
  onSelect,
}: BotCommandAutocompleteProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [showFade, setShowFade] = useState(false);
  const syncFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setShowFade(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
  }, []);
  useLayoutEffect(() => {
    void items.length;
    syncFade();
  }, [items.length, syncFade]);
  return (
    <div className="animate-lsm-popover absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-xl border border-line-strong bg-surface shadow-xl">
      <div
        ref={listRef}
        role="listbox"
        aria-label="Команды ботов"
        data-testid="bot-command-autocomplete"
        onScroll={syncFade}
        className="lsm-scroll max-h-64 overflow-y-auto p-1"
      >
        {items.map((item, idx) => (
          <button
            key={item.key}
            type="button"
            role="option"
            aria-selected={idx === activeIndex}
            data-testid={`bot-command-option-${item.command.slice(1)}`}
            onMouseEnter={() => onHover(idx)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelect(item)}
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${idx === activeIndex ? "bg-accent-soft" : "hover:bg-tint"}`}
          >
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
              style={botAvatarStyle(item.botUsername)}
            >
              <Bot className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="text-[13px] font-medium text-fg">{item.command}</span>
                {showBotNames && (
                  <span className="truncate text-xs text-fg-muted">@{item.botUsername}</span>
                )}
              </span>
              <span className="block truncate text-xs text-fg-muted">{item.description}</span>
            </span>
          </button>
        ))}
      </div>
      {showFade && (
        <div
          aria-hidden="true"
          data-testid="bot-command-scroll-fade"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent"
        />
      )}
    </div>
  );
}

/** Compact Telegram-style quick-action buttons rendered above the composer in bot chats & threads. */
function BotQuickActionsBar({
  actions,
  text,
  busy,
  inCall,
  onTrigger,
}: {
  actions: readonly BotQuickActionButton[];
  text: string;
  busy: boolean;
  inCall: boolean;
  onTrigger: (action: BotQuickActionButton) => void;
}) {
  return (
    <div
      data-testid="bot-quick-actions-bar"
      className={`border-b border-line/60 ${inCall ? "px-3 py-1.5" : "px-3.5 sm:px-6 py-1.5"}`}
    >
      <div
        className={`flex items-center gap-1.5 overflow-x-auto pb-0.5 ${inCall ? "" : "mx-auto w-full max-w-[820px]"}`}
      >
        {actions.map((action) => {
          const isToggleActive =
            action.mode === "toggle_prefix" && hasCommandPrefix(text, action.command);
          return (
            <button
              key={action.id}
              type="button"
              disabled={busy && action.mode === "send"}
              aria-pressed={action.mode === "toggle_prefix" ? isToggleActive : undefined}
              title={action.description}
              data-testid={`bot-quick-action-${action.id}`}
              onClick={() => onTrigger(action)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-50 ${
                isToggleActive
                  ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                  : "border-line-strong bg-surface-elevated text-fg-secondary hover:border-accent/50 hover:bg-tint-strong hover:text-fg"
              }`}
            >
              {action.emoji && <span aria-hidden="true">{action.emoji}</span>}
              <span>{action.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Composer glue for bot slash commands and quick-action buttons: derives the picker from the
 * draft, owns keyboard navigation and returns ready-to-render nodes so `MessageComposer` stays lean.
 */
export function useBotCommandAutocomplete(opts: {
  botCommands: ComposerBotCommand[] | undefined;
  quickActions?: readonly BotQuickActionButton[];
  text: string;
  cursorPos: number;
  enabled: boolean;
  busy?: boolean;
  inCall?: boolean;
  setText: (next: string) => void;
  setCursorPos: (pos: number) => void;
  onSendCommand?: (command: string) => Promise<boolean>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}): {
  open: boolean;
  /** Returns true when the key was consumed by the picker. */
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Picks the highlighted command (mobile Enter path); true when consumed. */
  pickActive: () => boolean;
  dropdown: ReactNode;
  quickActionsBar: ReactNode;
  triggerButton: ReactNode;
} {
  const {
    botCommands,
    quickActions,
    text,
    cursorPos,
    enabled,
    busy = false,
    inCall = false,
    setText,
    setCursorPos,
    onSendCommand,
    textareaRef,
  } = opts;
  const onApplyText = (next: string) => {
    setText(next);
    setCursorPos(next.length);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      ta?.focus();
      ta?.setSelectionRange(next.length, next.length);
    });
  };
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [sendingQuick, setSendingQuick] = useState(false);
  const hasCommands = enabled && (botCommands?.length ?? 0) > 0;
  const query = hasCommands ? extractSlashQuery(text, cursorPos) : null;
  const items = useMemo(
    () => (query !== null && botCommands ? filterComposerBotCommands(botCommands, query) : []),
    [botCommands, query],
  );
  useEffect(() => {
    setIndex(0);
    if (query === null) setDismissed(false);
  }, [query]);
  const open = items.length > 0 && !dismissed;
  const showBotNames = useMemo(
    () => new Set(botCommands?.map((c) => c.botUsername)).size > 1,
    [botCommands],
  );
  const safeIndex = items.length ? index % items.length : 0;
  const select = (item: FlattenedBotCommandItem) => {
    onApplyText(applyBotCommandInsert(text, item));
    setDismissed(true);
  };
  const pickActive = () => {
    const item = open ? items[safeIndex] : undefined;
    if (item) select(item);
    return Boolean(item);
  };
  const handleQuickAction = (action: BotQuickActionButton) => {
    if (action.mode === "send" && onSendCommand) {
      if (busy || sendingQuick) return;
      setSendingQuick(true);
      void Promise.resolve(onSendCommand(action.command)).finally(() => setSendingQuick(false));
      return;
    }
    if (action.mode === "toggle_prefix") {
      const { nextText } = toggleCommandPrefix(text, action.command);
      onApplyText(nextText);
      return;
    }
    setDismissed(true);
    onApplyText(action.insertText ?? `${action.command} `);
  };

  return {
    open,
    pickActive,
    handleKeyDown: (e) => {
      if (!open || e.nativeEvent.isComposing) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setIndex((p) => (p + step + items.length) % items.length);
        return true;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        return pickActive();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissed(true);
        return true;
      }
      return false;
    },
    dropdown: open ? (
      <BotCommandAutocomplete
        items={items}
        activeIndex={safeIndex}
        showBotNames={showBotNames}
        onHover={setIndex}
        onSelect={select}
      />
    ) : null,
    quickActionsBar:
      enabled && quickActions && quickActions.length > 0 ? (
        <BotQuickActionsBar
          actions={quickActions}
          text={text}
          busy={busy || sendingQuick}
          inCall={inCall}
          onTrigger={handleQuickAction}
        />
      ) : null,
    triggerButton:
      hasCommands && !text.trim() ? (
        <button
          type="button"
          data-testid="composer-bot-commands-btn"
          onClick={() => {
            setDismissed(false);
            onApplyText("/");
          }}
          title="Команды ботов"
          aria-label="Команды ботов"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-fg-muted transition-colors hover:text-fg"
        >
          <span
            aria-hidden="true"
            className="rounded-md border border-line-strong px-1.5 text-[11px] font-semibold leading-[18px] transition-colors"
          >
            /
          </span>
        </button>
      ) : null,
  };
}
