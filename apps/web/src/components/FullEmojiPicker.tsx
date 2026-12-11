import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Search, X } from "lucide-react";
import {
  FULL_EMOJI_CATEGORIES,
  searchFullEmojiCatalog,
  type EmojiCategoryId,
  type EmojiTuple,
} from "@lsm/shared";

const RECENT_EMOJIS_KEY = "lsm.recentEmojis.v1";
const MAX_RECENT_EMOJIS = 24;

export function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, MAX_RECENT_EMOJIS);
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji: string): string[] {
  const prev = loadRecentEmojis();
  const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, MAX_RECENT_EMOJIS);
  try {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export interface FullEmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose?: () => void;
  className?: string;
  compact?: boolean;
  autoFocusSearch?: boolean;
}

type ActiveTab = "recent" | EmojiCategoryId;

export function FullEmojiPicker({
  onSelect,
  onClose,
  className = "",
  compact = false,
  autoFocusSearch = true,
}: FullEmojiPickerProps) {
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    loadRecentEmojis().length > 0 ? "recent" : "smileys-emotion",
  );
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoFocusSearch) {
      inputRef.current?.focus();
    }
  }, [autoFocusSearch]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const trimmedQuery = search.trim();

  const searchResults = useMemo<readonly EmojiTuple[]>(() => {
    if (!trimmedQuery) return [];
    return searchFullEmojiCatalog(trimmedQuery, 160);
  }, [trimmedQuery]);

  const activeCategory = useMemo(() => {
    return FULL_EMOJI_CATEGORIES.find((c) => c.id === activeTab) ?? FULL_EMOJI_CATEGORIES[0]!;
  }, [activeTab]);

  const handlePick = (emoji: string) => {
    const updated = recordRecentEmoji(emoji);
    setRecentEmojis(updated);
    onSelect(emoji);
  };

  return (
    <div
      data-testid="full-emoji-picker"
      className={`flex flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#161c26]/98 text-zinc-100 shadow-2xl shadow-black/70 backdrop-blur-md ${
        compact ? "w-[300px]" : "w-[336px]"
      } ${className}`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Search bar */}
      <div className="flex items-center gap-1.5 border-b border-white/10 px-2.5 py-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            ref={inputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск эмодзи..."
            data-testid="full-emoji-search"
            className="w-full rounded-lg border border-white/10 bg-black/30 py-1.5 pl-8 pr-7 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-400/70 focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Очистить поиск"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-200"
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
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Category tabs */}
      {!trimmedQuery && (
        <div className="flex items-center justify-between gap-0.5 border-b border-white/10 px-1.5 py-1">
          {recentEmojis.length > 0 && (
            <button
              type="button"
              data-testid="full-emoji-cat-recent"
              title="Недавние"
              aria-label="Недавние"
              onClick={() => setActiveTab("recent")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                activeTab === "recent"
                  ? "bg-sky-500/25 text-sky-300"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
            </button>
          )}
          {FULL_EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              data-testid={`full-emoji-cat-${cat.id}`}
              title={cat.label}
              aria-label={cat.label}
              onClick={() => setActiveTab(cat.id)}
              className={`flex h-7 w-7 items-center justify-center rounded-lg text-sm transition-colors ${
                activeTab === cat.id
                  ? "bg-sky-500/25 ring-1 ring-sky-400/40"
                  : "opacity-75 hover:bg-white/10 hover:opacity-100"
              }`}
            >
              {cat.icon}
            </button>
          ))}
        </div>
      )}

      {/* Emoji grid */}
      <div className={`${compact ? "h-56" : "h-64"} overflow-y-auto p-2`}>
        {trimmedQuery ? (
          searchResults.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
              Эмодзи не найдены
            </div>
          ) : (
            <div>
              <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                Результаты ({searchResults.length})
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {searchResults.map(([emoji, label]) => (
                  <button
                    key={emoji}
                    type="button"
                    data-testid={`full-emoji-item-${emoji}`}
                    title={label}
                    aria-label={label}
                    onClick={() => handlePick(emoji)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none transition-transform hover:scale-115 hover:bg-white/10 active:scale-95"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )
        ) : activeTab === "recent" && recentEmojis.length > 0 ? (
          <div>
            <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
              Недавние
            </div>
            <div className="grid grid-cols-8 gap-0.5">
              {recentEmojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  data-testid={`full-emoji-item-${emoji}`}
                  title={emoji}
                  aria-label={emoji}
                  onClick={() => handlePick(emoji)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none transition-transform hover:scale-115 hover:bg-white/10 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div>
            <div className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
              {activeCategory.label}
            </div>
            <div className="grid grid-cols-8 gap-0.5">
              {activeCategory.items.map(([emoji, label]) => (
                <button
                  key={emoji}
                  type="button"
                  data-testid={`full-emoji-item-${emoji}`}
                  title={label}
                  aria-label={label}
                  onClick={() => handlePick(emoji)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none transition-transform hover:scale-115 hover:bg-white/10 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
