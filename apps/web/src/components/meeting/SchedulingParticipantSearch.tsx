import type { PublicUser } from "@lsm/shared/client";
import { Plus, Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { useDismissible } from "../ui/Primitives";

interface SchedulingParticipantSearchProps {
  addableColleagues: PublicUser[];
  search: string;
  onSearchChange: (value: string) => void;
  onAddUser: (userId: string) => void;
}

/** Accessible combobox + listbox popover for adding colleagues inside SchedulingAssistant. */
export function SchedulingParticipantSearch({
  addableColleagues,
  search,
  onSearchChange,
  onAddUser,
}: SchedulingParticipantSearchProps) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const hasDropdown = open && (Boolean(search.trim()) || addableColleagues.length > 0);
  const safeIdx = Math.min(highlightIdx, Math.max(0, addableColleagues.length - 1));

  useDismissible(open, () => {
    const inside = Boolean(containerRef.current?.contains(document.activeElement));
    setOpen(false);
    if (inside) inputRef.current?.focus();
  }, [containerRef]);

  const selectUser = (userId: string) => {
    onAddUser(userId);
    onSearchChange("");
    setHighlightIdx(0);
    setOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      if (addableColleagues.length > 0) {
        setHighlightIdx((i) => (i + 1) % addableColleagues.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (addableColleagues.length > 0) {
        setHighlightIdx((i) => (i - 1 + addableColleagues.length) % addableColleagues.length);
      }
    } else if (e.key === "Enter" && hasDropdown && addableColleagues[safeIdx]) {
      e.preventDefault();
      selectUser(addableColleagues[safeIdx].id);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const activeDescendant =
    hasDropdown && addableColleagues[safeIdx]
      ? `${listboxId}-opt-${addableColleagues[safeIdx].id}`
      : undefined;

  useEffect(() => {
    if (activeDescendant) {
      document.getElementById(activeDescendant)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeDescendant]);

  return (
    <div ref={containerRef} className="relative min-w-[200px] flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Поиск сотрудников для добавления в расписание"
        aria-expanded={hasDropdown}
        aria-controls={hasDropdown ? listboxId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeDescendant}
        data-testid="sa-add-participant-search"
        value={search}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setHighlightIdx(0);
          onSearchChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Поиск сотрудников по имени, email или тегу..."
        className="h-8 w-full rounded-lg border border-line-strong bg-canvas pl-8 pr-8 text-xs text-fg placeholder:text-fg-muted focus:border-accent focus:outline-none"
      />
      {search && (
        <button
          type="button"
          aria-label="Очистить поиск сотрудников"
          onClick={() => {
            setHighlightIdx(0);
            onSearchChange("");
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
      {hasDropdown && (
        <div className="absolute bottom-full left-0 right-0 z-40 mb-1.5 overflow-hidden rounded-xl border border-line-strong bg-surface shadow-2xl">
          <div className="flex items-center justify-between border-b border-line/60 px-3 py-1.5 text-[10px] text-fg-muted">
            <span>Добавить коллегу в расписание</span>
            <button
              type="button"
              aria-label="Закрыть список сотрудников"
              onClick={() => {
                setOpen(false);
                inputRef.current?.focus();
              }}
              className="text-fg-muted hover:text-fg cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div
            id={listboxId}
            role="listbox"
            aria-label="Сотрудники для добавления"
            data-testid="sa-add-participant-listbox"
            className="lsm-scroll max-h-48 overflow-y-auto p-1.5"
          >
            {addableColleagues.length === 0 ? (
              <div className="px-2 py-3 text-center text-[11px] text-fg-dim">
                Все подходящие сотрудники уже добавлены
              </div>
            ) : (
              addableColleagues.map((u, idx) => {
                const selected = idx === safeIdx;
                return (
                  <button
                    key={u.id}
                    id={`${listboxId}-opt-${u.id}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`sa-add-user-${u.id}`}
                    onClick={() => selectUser(u.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition cursor-pointer ${
                      selected
                        ? "bg-accent-soft text-fg"
                        : "text-fg-secondary hover:bg-surface-hover hover:text-fg"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                      >
                        {getInitials(u.displayName)}
                      </div>
                      <span className="truncate font-medium">{u.displayName}</span>
                      {u.email && (
                        <span className="truncate text-[10px] text-fg-dim">{u.email}</span>
                      )}
                    </div>
                    <Plus className="h-3.5 w-3.5 shrink-0 text-accent" />
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
