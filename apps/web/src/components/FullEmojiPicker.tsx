import type { EmojiCategoryData, EmojiCategoryId, EmojiTuple } from "@lsm/shared/emoji-catalog";
import { Clock, Loader2, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadRecentEmojis, recordRecentEmoji } from "../lib/emojiStorage";
import { EmojiGlyph } from "./EmojiRenderer";

type EmojiCatalogModule = {
  FULL_EMOJI_CATEGORIES: readonly EmojiCategoryData[];
  searchFullEmojiCatalog: (query: string, limit?: number) => readonly EmojiTuple[];
};

let catalogCache: EmojiCatalogModule | null = null;
let catalogPromise: Promise<EmojiCatalogModule> | null = null;

function useEmojiCatalog(enabled = true): EmojiCatalogModule | null {
  const [catalog, setCatalog] = useState<EmojiCatalogModule | null>(() => catalogCache);
  useEffect(() => {
    if (!enabled || catalogCache) return;
    let active = true;
    catalogPromise ??= import("@lsm/shared/emoji-catalog").then((m) => {
      catalogCache = {
        FULL_EMOJI_CATEGORIES: m.FULL_EMOJI_CATEGORIES,
        searchFullEmojiCatalog: m.searchFullEmojiCatalog,
      };
      return catalogCache;
    });
    void catalogPromise.then((loaded) => {
      if (active) setCatalog(loaded);
    });
    return () => {
      active = false;
    };
  }, [enabled]);
  return catalog;
}

export interface EmojiCatalogBodyProps {
  query: string;
  activeTab: "recent" | EmojiCategoryId;
  onTabChange: (tab: "recent" | EmojiCategoryId) => void;
  onSelect: (emoji: string) => void;
  showRecent?: boolean;
  heightClass?: string;
}

export function EmojiCatalogBody({
  query,
  activeTab,
  onTabChange,
  onSelect,
  showRecent = true,
  heightClass = "h-64",
}: EmojiCatalogBodyProps) {
  const catalog = useEmojiCatalog(true);
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() =>
    showRecent ? loadRecentEmojis() : [],
  );
  const trimmed = query.trim();

  const searchResults = useMemo<readonly EmojiTuple[]>(() => {
    if (!trimmed || !catalog) return [];
    return catalog.searchFullEmojiCatalog(trimmed, 160);
  }, [trimmed, catalog]);

  const categories = catalog?.FULL_EMOJI_CATEGORIES ?? [];
  const activeCategory = categories.find((c) => c.id === activeTab) ?? categories[0];

  const handlePick = (emoji: string) => {
    setRecentEmojis(recordRecentEmoji(emoji));
    onSelect(emoji);
  };

  if (!catalog) {
    return (
      <div
        className={`flex ${heightClass} items-center justify-center gap-2 text-xs text-fg-muted`}
      >
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        Загрузка эмодзи...
      </div>
    );
  }

  return (
    <>
      {!trimmed && (
        <div className="flex items-center justify-between gap-0.5 border-b border-line px-1.5 py-1">
          {showRecent && recentEmojis.length > 0 && (
            <button
              type="button"
              data-testid="full-emoji-cat-recent"
              title="Недавние"
              aria-label="Недавние"
              onClick={() => onTabChange("recent")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                activeTab === "recent"
                  ? "bg-accent-soft text-sky-300"
                  : "text-fg-muted hover:bg-tint-strong hover:text-fg"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
            </button>
          )}
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              data-testid={`full-emoji-cat-${cat.id}`}
              title={cat.label}
              aria-label={cat.label}
              onClick={() => onTabChange(cat.id)}
              className={`flex h-7 w-7 items-center justify-center rounded-lg text-sm transition-colors ${
                activeTab === cat.id
                  ? "bg-accent-soft ring-1 ring-sky-400/40"
                  : "opacity-75 hover:bg-tint-strong hover:opacity-100"
              }`}
            >
              <EmojiGlyph emoji={cat.icon} size={18} animated={false} />
            </button>
          ))}
        </div>
      )}
      <div className={`${heightClass} overflow-y-auto p-2`}>
        {trimmed ? (
          searchResults.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-fg-dim">
              Эмодзи не найдены
            </div>
          ) : (
            <EmojiGrid
              label={`Результаты (${searchResults.length})`}
              items={searchResults}
              onPick={handlePick}
            />
          )
        ) : activeTab === "recent" && showRecent && recentEmojis.length > 0 ? (
          <EmojiGrid
            label="Недавние"
            items={recentEmojis.map((e): EmojiTuple => [e, e, ""])}
            onPick={handlePick}
          />
        ) : activeCategory ? (
          <EmojiGrid
            label={activeCategory.label}
            items={activeCategory.items}
            onPick={handlePick}
          />
        ) : null}
      </div>
    </>
  );
}

function EmojiGrid({
  label,
  items,
  onPick,
}: {
  label: string;
  items: readonly EmojiTuple[];
  onPick: (e: string) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-fg-muted">
        {label}
      </div>
      <div className="grid grid-cols-8 gap-0.5">
        {items.map(([emoji, title]) => (
          <button
            key={emoji}
            type="button"
            data-testid={`full-emoji-item-${emoji}`}
            title={title}
            aria-label={title}
            onClick={() => onPick(emoji)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none transition-transform hover:scale-115 hover:bg-tint-strong active:scale-95"
          >
            <EmojiGlyph emoji={emoji} size={24} animateOnHover />
          </button>
        ))}
      </div>
    </div>
  );
}

export interface FullEmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose?: () => void;
  className?: string;
  compact?: boolean;
  autoFocusSearch?: boolean;
}

export function FullEmojiPicker({
  onSelect,
  onClose,
  className = "",
  compact = false,
  autoFocusSearch = true,
}: FullEmojiPickerProps) {
  const [activeTab, setActiveTab] = useState<"recent" | EmojiCategoryId>(() =>
    loadRecentEmojis().length > 0 ? "recent" : "smileys-emotion",
  );
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocusSearch) inputRef.current?.focus();
  }, [autoFocusSearch]);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-testid="full-emoji-picker"
      role="dialog"
      aria-label="Выбор эмодзи"
      className={`flex flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface/98 text-fg shadow-2xl shadow-black/70 backdrop-blur-md ${compact ? "w-[300px]" : "w-[336px]"} ${className}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            ref={inputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск эмодзи..."
            data-testid="full-emoji-search"
            className="w-full rounded-lg border border-line bg-surface-subtle py-1.5 pl-8 pr-7 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Очистить поиск"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-muted hover:text-fg"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-lg p-1.5 text-fg-muted transition-colors hover:bg-tint-strong hover:text-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <EmojiCatalogBody
        query={search}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onSelect={onSelect}
        heightClass={compact ? "h-56" : "h-64"}
      />
    </div>
  );
}
