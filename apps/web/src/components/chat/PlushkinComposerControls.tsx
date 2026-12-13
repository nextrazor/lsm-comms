import {
  PLUSHKIN_MODE_CATALOG,
  PLUSHKIN_SLASH_COMMANDS,
  type PlushkinResponseMode,
  type PlushkinSlashCommandDef,
} from "@lsm/shared/client";
import { Brain, Globe, Slash, Sparkles, Zap } from "lucide-react";
import { memo, useMemo } from "react";
import { PlushkinSettingsPopover } from "./PlushkinSettingsPopover";

const MODE_ICON: Record<PlushkinResponseMode, typeof Zap> = {
  fast: Zap,
  thinking: Brain,
  deep_search: Globe,
};

const CATEGORY_ORDER: ReadonlyArray<{
  key: PlushkinSlashCommandDef["category"];
  label: string;
}> = [
  { key: "mode", label: "Режимы ответа" },
  { key: "analysis", label: "Анализ и код" },
  { key: "workspace", label: "Рабочее пространство" },
  { key: "meeting", label: "Встреча" },
];

export const PlushkinModeBar = memo(function PlushkinModeBar({
  mode,
  onChangeMode,
  isDirectBotChat,
  token,
  hasMessages = true,
  onResetContext,
  resetting,
  onOpenSlashMenu,
  compact,
}: {
  mode: PlushkinResponseMode;
  onChangeMode: (next: PlushkinResponseMode) => void;
  isDirectBotChat?: boolean;
  token?: string;
  hasMessages?: boolean;
  onResetContext?: () => void;
  resetting?: boolean;
  onOpenSlashMenu?: () => void;
  compact?: boolean;
}) {
  return (
    <div
      data-testid="plushkin-mode-bar"
      className={`flex flex-wrap items-center justify-between gap-2 border-b border-line ${
        compact ? "px-2.5 py-1.5" : "px-3.5 py-2"
      }`}
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
          <Sparkles className="h-3 w-3 text-accent" />
          {!compact && <span>Режим:</span>}
        </span>
        <fieldset
          aria-label="Режим ответа Плюшкина"
          className="m-0 inline-flex items-center gap-0.5 rounded-lg border-0 bg-tint p-0.5"
        >
          {PLUSHKIN_MODE_CATALOG.map((item) => {
            const Icon = MODE_ICON[item.id];
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`plushkin-mode-${item.id}`}
                title={item.description}
                onClick={() => onChangeMode(item.id)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-accent text-white shadow-xs"
                    : "text-fg-secondary hover:bg-tint-strong hover:text-fg"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{compact ? item.shortLabel : item.label}</span>
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className="flex items-center gap-1.5">
        {onOpenSlashMenu && (
          <button
            type="button"
            data-testid="plushkin-slash-trigger"
            onClick={onOpenSlashMenu}
            title="Показать slash-команды Плюшкина"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-tint px-2 text-[10.5px] font-medium text-fg-secondary transition-colors hover:bg-tint-strong hover:text-fg"
          >
            <Slash className="h-2.5 w-2.5 text-accent" />
            <span>Команды</span>
          </button>
        )}
        {isDirectBotChat && token && (
          <PlushkinSettingsPopover
            token={token}
            hasMessages={hasMessages}
            onResetContext={onResetContext}
            resetting={resetting}
          />
        )}
      </div>
    </div>
  );
});

export function filterSlashCommands(
  query: string,
  includeMeeting = false,
): PlushkinSlashCommandDef[] {
  const norm = query.trim().toLowerCase().replace(/^\/+/, "");
  const pool = PLUSHKIN_SLASH_COMMANDS.filter((c) => includeMeeting || !c.requiresMeeting);
  if (!norm) return pool;
  return pool.filter(
    (c) =>
      c.command.slice(1).includes(norm) ||
      c.label.toLowerCase().includes(norm) ||
      c.description.toLowerCase().includes(norm) ||
      (c.aliases ?? []).some((a) => a.slice(1).includes(norm)),
  );
}

export const PlushkinSlashMenu = memo(function PlushkinSlashMenu({
  query,
  activeIndex,
  includeMeeting = false,
  onHoverIndex,
  onSelect,
}: {
  query: string;
  activeIndex: number;
  includeMeeting?: boolean;
  onHoverIndex: (idx: number) => void;
  onSelect: (cmd: PlushkinSlashCommandDef) => void;
}) {
  const items = useMemo(() => filterSlashCommands(query, includeMeeting), [query, includeMeeting]);
  const grouped = useMemo(() => {
    const idxByCmd = new Map<string, number>();
    for (let i = 0; i < items.length; i += 1) {
      idxByCmd.set(items[i]!.command, i);
    }
    return CATEGORY_ORDER.map((cat) => ({
      ...cat,
      entries: items
        .filter((it) => it.category === cat.key)
        .map((it) => ({ item: it, flatIndex: idxByCmd.get(it.command) ?? 0 })),
    })).filter((g) => g.entries.length > 0);
  }, [items]);

  if (items.length === 0) return null;

  return (
    <div
      data-testid="plushkin-slash-menu"
      className="lsm-floating-surface animate-lsm-pop absolute bottom-full left-2 right-2 z-40 mb-2 overflow-hidden rounded-2xl border border-line-strong bg-surface-elevated shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
        <span>Команды Плюшкина</span>
        <span className="font-mono text-[9.5px] opacity-80">↑↓ · Enter</span>
      </div>
      <div className="relative">
        <div className="lsm-scroll max-h-72 overflow-y-auto p-1.5 pb-4">
          {grouped.map((group) => (
            <div key={group.key} className="mb-1.5 last:mb-0">
              <div className="px-2.5 py-1 text-[9.5px] font-semibold uppercase tracking-wider text-fg-dim">
                {group.label}
              </div>
              {group.entries.map(({ item, flatIndex }) => {
                const active = flatIndex === activeIndex % items.length;
                return (
                  <button
                    key={item.command}
                    type="button"
                    data-testid={`slash-option-${item.command.slice(1)}`}
                    onMouseEnter={() => onHoverIndex(flatIndex)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(item);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                      active ? "bg-accent-soft text-fg" : "text-fg-secondary hover:bg-tint"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-accent">
                          {item.command}
                        </span>
                        <span className="truncate text-xs font-medium text-fg">{item.label}</span>
                      </div>
                      <div className="truncate text-[11px] text-fg-muted">{item.description}</div>
                    </div>
                    <span className="hidden shrink-0 rounded-md bg-tint px-1.5 py-0.5 font-mono text-[10px] text-fg-dim sm:inline">
                      {item.usage}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-surface-elevated to-transparent"
        />
      </div>
    </div>
  );
});
