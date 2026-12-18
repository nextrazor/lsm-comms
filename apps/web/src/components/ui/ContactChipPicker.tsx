import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { BookUser, Building2, Check, Loader2, MailPlus, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../../lib/uiHelpers";
import { Badge, useDismissible } from "./Primitives";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SOURCE_META: Record<
  ExchangeContactDTO["source"],
  { label: string; tone: "info" | "accent" | "neutral" }
> = {
  exchange_gal: { label: "GAL Exchange", tone: "info" },
  exchange_contacts: { label: "Контакты Outlook", tone: "accent" },
  exchange_recent: { label: "Недавние", tone: "neutral" },
};

export interface SelectedUsersPickerProps {
  users: PublicUser[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  excludeIds?: string[];
  placeholder?: string;
  emptyText?: string;
  maxHeightClass?: string;
  itemTestIdPrefix?: string;
  searchInputTestId?: string;
}

export function SelectedUsersPicker({
  users,
  selectedIds,
  onChange,
  excludeIds = [],
  placeholder = "Поиск сотрудника по имени, email или #тегу…",
  emptyText = "Сотрудники не найдены",
  maxHeightClass = "max-h-48",
  itemTestIdPrefix,
  searchInputTestId,
}: SelectedUsersPickerProps) {
  const [query, setQuery] = useState("");
  const excluded = useMemo(() => new Set(excludeIds), [excludeIds]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const q = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      users.filter((u) => {
        if (excluded.has(u.id)) return false;
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q.replace(/^#/, ""))) ?? false)
        );
      }),
    [users, excluded, q],
  );

  const toggle = (id: string) =>
    onChange(selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-dim" />
        <input
          type="text"
          data-testid={searchInputTestId}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className="h-8 w-full rounded-lg border border-line bg-canvas pl-8 pr-3 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
        />
      </div>
      <div
        className={`lsm-scroll overflow-y-auto rounded-xl border border-line bg-surface-subtle p-1.5 space-y-1 ${maxHeightClass}`}
      >
        {filtered.length === 0 ? (
          <div className="py-4 text-center text-xs text-fg-dim">{emptyText}</div>
        ) : (
          filtered.map((u) => {
            const checked = selected.has(u.id);
            return (
              <label
                key={u.id}
                data-testid={itemTestIdPrefix ? `${itemTestIdPrefix}-${u.id}` : undefined}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition ${
                  checked
                    ? "bg-selection text-selection-fg"
                    : "hover:bg-surface-hover text-fg-secondary"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(u.id)}
                    className="rounded border-line-strong"
                  />
                  <div
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                  >
                    {getInitials(u.displayName)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium text-fg">{u.displayName}</div>
                    {u.email && <div className="truncate text-[10px] text-fg-muted">{u.email}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {u.tags?.slice(0, 2).map((t) => (
                    <span
                      key={t}
                      className={`rounded-full border px-1.5 py-0 text-[9px] ${getTagBadgeClass(t)}`}
                    >
                      #{t}
                    </span>
                  ))}
                  {checked && <Check className="h-3.5 w-3.5 text-accent" />}
                </div>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}

export interface ExchangeContactChipInputProps {
  token: string;
  exchangeConnected: boolean;
  users: PublicUser[];
  currentUserId: string;
  selectedParticipantIds: string[];
  selectedEmails: string[];
  onAddEmail: (email: string, contact?: ExchangeContactDTO) => void;
  onSelectRegisteredUser?: (userId: string) => void;
  placeholder?: string;
  buttonLabel?: string;
  dropdownDirection?: "up" | "down";
  inputTestId?: string;
  addButtonTestId?: string;
  className?: string;
}

export function ExchangeContactChipInput({
  token,
  exchangeConnected,
  users,
  currentUserId,
  selectedParticipantIds,
  selectedEmails,
  onAddEmail,
  onSelectRegisteredUser,
  placeholder = "Поиск по книге контактов Exchange или email…",
  buttonLabel = "Добавить",
  dropdownDirection = "down",
  inputTestId = "exchange-contact-input",
  addButtonTestId = "exchange-contact-add-btn",
  className = "",
}: ExchangeContactChipInputProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [contacts, setContacts] = useState<ExchangeContactDTO[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useDismissible(open && exchangeConnected, () => setOpen(false), [containerRef]);

  useEffect(() => {
    if (!open || !exchangeConnected) return;
    let cancelled = false;
    const timer = window.setTimeout(
      async () => {
        setLoading(true);
        try {
          const res = await api.searchExchangeContacts(token, query.trim(), 25);
          if (!cancelled) {
            setContacts(res.contacts);
            setWarning(res.warning);
          }
        } catch (err) {
          if (!cancelled)
            setWarning(
              err instanceof Error ? err.message : "Не удалось загрузить адресную книгу Exchange",
            );
        } finally {
          if (!cancelled) setLoading(false);
        }
      },
      query.trim().length >= 2 ? 200 : 60,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, exchangeConnected, token, query]);

  const selectedEmailSet = useMemo(
    () => new Set(selectedEmails.map((e) => e.toLowerCase())),
    [selectedEmails],
  );
  const selectedUserEmailSet = useMemo(() => {
    const pSet = new Set([...selectedParticipantIds, currentUserId]);
    return new Set(
      users.filter((u) => pSet.has(u.id) && u.email).map((u) => u.email!.toLowerCase()),
    );
  }, [users, selectedParticipantIds, currentUserId]);

  const filteredContacts = useMemo(() => {
    const seen = new Set<string>();
    const out: ExchangeContactDTO[] = [];
    for (const c of contacts) {
      const lower = c.email.trim().toLowerCase();
      if (!lower || seen.has(lower)) continue;
      if (selectedEmailSet.has(lower) || selectedUserEmailSet.has(lower)) continue;
      seen.add(lower);
      out.push(c);
    }
    return out;
  }, [contacts, selectedEmailSet, selectedUserEmailSet]);

  const highlightResetKey = `${filteredContacts.length}:${query}`;
  const prevHighlightResetKeyRef = useRef(highlightResetKey);
  useEffect(() => {
    if (prevHighlightResetKeyRef.current !== highlightResetKey) {
      prevHighlightResetKeyRef.current = highlightResetKey;
      setHighlightIdx(0);
    }
  }, [highlightResetKey]);

  const commitEmailOrUser = (emailRaw: string, contact?: ExchangeContactDTO) => {
    const email = emailRaw.trim().toLowerCase();
    const matched = users.find((u) => u.email?.toLowerCase() === email);
    if (matched) {
      if (matched.id === currentUserId) {
        setError("Вы уже добавлены как организатор встречи");
        return;
      }
      if (onSelectRegisteredUser) onSelectRegisteredUser(matched.id);
    } else if (!selectedEmailSet.has(email)) {
      onAddEmail(email, contact);
    }
    setQuery("");
    setError(null);
    setOpen(false);
  };

  const commitRaw = () => {
    const cleaned = query.trim().toLowerCase();
    if (!cleaned) return;
    if (!EMAIL_RE.test(cleaned) && open && filteredContacts[highlightIdx]) {
      commitEmailOrUser(filteredContacts[highlightIdx]!.email, filteredContacts[highlightIdx]);
      return;
    }
    if (!EMAIL_RE.test(cleaned)) {
      setError(
        exchangeConnected
          ? "Выберите контакт из адресной книги Exchange или введите корректный email"
          : "Введите корректный email (например, colleague@company.local)",
      );
      return;
    }
    commitEmailOrUser(
      cleaned,
      contacts.find((c) => c.email.toLowerCase() === cleaned),
    );
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="flex items-center">
        <div className="relative flex-1 min-w-0">
          {exchangeConnected ? (
            <BookUser className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          ) : (
            <MailPlus className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          )}
          <input
            type="text"
            role="combobox"
            aria-label={placeholder}
            aria-expanded={open && exchangeConnected}
            aria-controls={open && exchangeConnected ? "exchange-contacts-listbox" : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              open && exchangeConnected && filteredContacts[highlightIdx]
                ? `exchange-contact-opt-${filteredContacts[highlightIdx]!.email}`
                : undefined
            }
            data-testid={inputTestId}
            value={query}
            onFocus={() => {
              if (exchangeConnected) setOpen(true);
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              if (error) setError(null);
              if (exchangeConnected) setOpen(true);
            }}
            onKeyDown={(e) => {
              if (exchangeConnected && e.key === "ArrowDown" && filteredContacts.length > 0) {
                e.preventDefault();
                setOpen(true);
                setHighlightIdx((i) => (i + 1) % filteredContacts.length);
              } else if (exchangeConnected && e.key === "ArrowUp" && filteredContacts.length > 0) {
                e.preventDefault();
                setHighlightIdx((i) => (i - 1 + filteredContacts.length) % filteredContacts.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                commitRaw();
              } else if (e.key === "Escape" && open && exchangeConnected) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
            }}
            placeholder={placeholder}
            className="h-8 w-full rounded-l-lg rounded-r-none border border-line-strong bg-canvas pl-8 pr-7 text-xs text-fg placeholder:text-fg-muted placeholder:opacity-100 focus:z-10 focus:border-accent focus:outline-none"
          />
          {loading && (
            <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-accent" />
          )}
        </div>
        <button
          type="button"
          data-testid={addButtonTestId}
          onClick={commitRaw}
          className="h-8 shrink-0 rounded-r-lg rounded-l-none border border-l-0 border-line-strong bg-surface px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
        >
          {buttonLabel}
        </button>
      </div>
      {error && <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-300">{error}</div>}
      {open && exchangeConnected && (
        <div
          id="exchange-contacts-listbox"
          role="listbox"
          aria-label="Адресная книга Exchange"
          data-testid="exchange-contacts-dropdown"
          className={`lsm-scroll absolute left-0 right-0 z-50 max-h-56 overflow-y-auto rounded-xl border border-line-strong bg-surface p-1.5 shadow-2xl ${dropdownDirection === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
        >
          <div className="flex items-center justify-between px-2 py-1 text-[10px] text-fg-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-cyan-800 dark:text-cyan-200">
              <BookUser className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
              Адресная книга Exchange / Outlook
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-fg-muted hover:text-fg"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {warning && (
            <div className="mx-1 mb-1 rounded-lg border border-amber-500/35 bg-amber-50 px-2 py-1 text-[10px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
              {warning}
            </div>
          )}
          {loading && filteredContacts.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-4 text-[11px] text-fg-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-600 dark:text-cyan-400" />
              Поиск в адресной книге Exchange…
            </div>
          ) : filteredContacts.length === 0 ? (
            <div className="px-2 py-3 text-center text-[11px] text-fg-dim">
              {query.trim().length < 2
                ? "Введите имя, фамилию или email (от 2 символов) для поиска в GAL Exchange"
                : "Совпадений в адресной книге Exchange не найдено. Можно ввести полный email вручную."}
            </div>
          ) : (
            filteredContacts.map((c, idx) => {
              const meta = SOURCE_META[c.source];
              const sub = [c.jobTitle, c.department, c.company].filter(Boolean).join(" • ");
              const isRoom =
                c.mailboxType?.toLowerCase().includes("room") ||
                /переговорн|room|conf/i.test(`${c.displayName} ${c.email}`);
              return (
                <button
                  key={c.email}
                  id={`exchange-contact-opt-${c.email}`}
                  type="button"
                  role="option"
                  aria-selected={idx === highlightIdx}
                  data-testid={`exchange-contact-option-${c.email}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitEmailOrUser(c.email, c);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${idx === highlightIdx ? "bg-cyan-500/20 text-fg" : "text-fg-secondary hover:bg-tint-strong"}`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(c.displayName)}`}
                    >
                      {isRoom ? <Building2 className="h-3.5 w-3.5" /> : getInitials(c.displayName)}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-fg">{c.displayName}</div>
                      <div className="truncate text-[10px] text-fg-muted">
                        {c.email}
                        {sub ? ` — ${sub}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone={meta.tone} className="px-1.5 py-0 text-[9px]">
                      {meta.label}
                    </Badge>
                    <Plus className="h-3.5 w-3.5 text-cyan-400" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
