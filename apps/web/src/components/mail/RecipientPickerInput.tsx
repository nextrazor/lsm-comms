import type { ExchangeContactDTO, ExchangeEmailAddressDTO, PublicUser } from "@lsm/shared/client";
import { Check, Loader2, Search, Tag, UserPlus, Users, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../../lib/uiHelpers";
import { Modal } from "../ui/Primitives";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RecipientPickerInputProps {
  label: string;
  emails: string[];
  onChange: (emails: string[]) => void;
  contacts: PublicUser[];
  recentContacts?: ExchangeEmailAddressDTO[];
  onSearchGal?: (q: string) => Promise<ExchangeContactDTO[]>;
  placeholder?: string;
  testId?: string;
  pickerBtnTestId?: string;
  headerExtra?: ReactNode;
  onOpenContactModal?: () => void;
}

export function RecipientPickerInput({
  label,
  emails,
  onChange,
  contacts,
  recentContacts = [],
  onSearchGal,
  placeholder = "Введите имя, email или выберите из контактов...",
  testId,
  pickerBtnTestId,
  headerExtra,
  onOpenContactModal,
}: RecipientPickerInputProps) {
  const inputId = useId();
  const [inputVal, setInputVal] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [galResults, setGalResults] = useState<ExchangeContactDTO[]>([]);
  const [galLoading, setGalLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const q = inputVal.trim();
    if (!onSearchGal || !dropdownOpen || q.length < 2) {
      setGalResults([]);
      setGalLoading(false);
      return;
    }
    let active = true;
    setGalLoading(true);
    const timer = window.setTimeout(() => {
      void onSearchGal(q)
        .then((list) => {
          if (active) setGalResults(list);
        })
        .catch(() => {
          if (active) setGalResults([]);
        })
        .finally(() => {
          if (active) setGalLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [inputVal, dropdownOpen, onSearchGal]);

  const contactByEmail = useMemo(() => {
    const map = new Map<
      string,
      { name: string; email: string; tags?: string[]; source?: "gal" | "local" }
    >();
    for (const c of contacts)
      if (c.email)
        map.set(c.email.toLowerCase(), {
          name: c.displayName,
          email: c.email,
          tags: c.tags,
          source: "local",
        });
    for (const rc of recentContacts)
      if (rc.email && !map.has(rc.email.toLowerCase()))
        map.set(rc.email.toLowerCase(), {
          name: rc.name || rc.email,
          email: rc.email,
          source: "local",
        });
    for (const gc of galResults)
      if (gc.email && !map.has(gc.email.toLowerCase()))
        map.set(gc.email.toLowerCase(), {
          name: gc.displayName || gc.email,
          email: gc.email,
          source: "gal",
        });
    return map;
  }, [contacts, recentContacts, galResults]);

  const suggestions = useMemo(() => {
    const q = inputVal.trim().toLowerCase();
    const sel = new Set(emails.map((e) => e.toLowerCase()));
    const pool = Array.from(contactByEmail.values()).filter(
      (item) => !sel.has(item.email.toLowerCase()),
    );
    if (!q) return pool.slice(0, 8);
    return pool
      .filter(
        (item) =>
          item.email.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.tags?.some((t) => t.toLowerCase().includes(q.replace(/^#/, ""))),
      )
      .slice(0, 10);
  }, [contactByEmail, emails, inputVal]);

  const suggestionResetKey = `${suggestions.length}:${inputVal}`;
  const prevSuggestionResetKeyRef = useRef(suggestionResetKey);
  useEffect(() => {
    if (prevSuggestionResetKeyRef.current !== suggestionResetKey) {
      prevSuggestionResetKeyRef.current = suggestionResetKey;
      setHighlightIdx(0);
    }
  }, [suggestionResetKey]);
  useEffect(() => {
    const onOut = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node))
        setDropdownOpen(false);
    };
    document.addEventListener("mousedown", onOut);
    return () => document.removeEventListener("mousedown", onOut);
  }, []);

  const addEmail = (raw: string) => {
    const cleaned = raw.trim().replace(/^<|>$/g, "");
    if (cleaned && !emails.some((e) => e.toLowerCase() === cleaned.toLowerCase()))
      onChange([...emails, cleaned]);
    setInputVal("");
  };
  const addMultiple = (raw: string) => {
    const tokens = raw
      .split(/[,\s;]+/)
      .map((t) => t.trim().replace(/^<|>$/g, ""))
      .filter(Boolean);
    if (!tokens.length) return;
    const next = [...emails];
    for (const t of tokens)
      if (!next.some((e) => e.toLowerCase() === t.toLowerCase())) next.push(t);
    onChange(next);
    setInputVal("");
  };
  const removeEmail = (email: string) =>
    onChange(emails.filter((e) => e.toLowerCase() !== email.toLowerCase()));

  return (
    <div ref={containerRef} className="relative">
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs text-slate-400">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          {headerExtra}
          {onOpenContactModal && (
            <button
              type="button"
              data-testid={pickerBtnTestId}
              onClick={onOpenContactModal}
              className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 transition"
            >
              <UserPlus className="h-3 w-3" />
              Из контактов
            </button>
          )}
        </div>
      </div>
      <div
        role="combobox"
        aria-expanded={dropdownOpen && suggestions.length > 0}
        aria-haspopup="listbox"
        aria-controls={`${inputId}-suggestions`}
        tabIndex={-1}
        onClick={() => inputRef.current?.focus()}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            inputRef.current?.focus();
          }
        }}
        className="flex min-h-[40px] flex-wrap items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface px-2.5 py-1.5 focus-within:border-sky-500/60 transition cursor-text"
      >
        {emails.map((email) => {
          const info = contactByEmail.get(email.toLowerCase());
          return (
            <span
              key={email}
              data-testid={`recipient-chip-${email}`}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs ${EMAIL_RE.test(email) ? "border-sky-500/35 bg-sky-500/15 text-sky-100" : "border-rose-500/45 bg-rose-500/15 text-rose-200"}`}
            >
              <span className="max-w-[200px] truncate font-medium">
                {info && info.name !== info.email ? `${info.name} (${info.email})` : email}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeEmail(email);
                }}
                aria-label={`Удалить ${email}`}
                className="rounded-full p-0.5 text-slate-300 hover:bg-black/25 hover:text-white transition"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          data-testid={testId}
          value={inputVal}
          onFocus={() => setDropdownOpen(true)}
          onChange={(e) => {
            const v = e.target.value;
            if (/[;,]\s*$/.test(v)) addMultiple(v);
            else {
              setInputVal(v);
              setDropdownOpen(true);
            }
          }}
          onBlur={() => {
            if (inputVal.trim() && EMAIL_RE.test(inputVal.trim())) addEmail(inputVal);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && suggestions.length) {
              e.preventDefault();
              setDropdownOpen(true);
              setHighlightIdx((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp" && suggestions.length) {
              e.preventDefault();
              setHighlightIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
            } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              if (inputVal.trim() && EMAIL_RE.test(inputVal.trim())) {
                addEmail(inputVal);
              }
            } else if (e.key === "Enter" || e.key === "Tab") {
              if (dropdownOpen && suggestions[highlightIdx] && inputVal.trim()) {
                e.preventDefault();
                addEmail(suggestions[highlightIdx]!.email);
              } else if (inputVal.trim()) {
                e.preventDefault();
                addMultiple(inputVal);
              }
            } else if (e.key === "Backspace" && !inputVal && emails.length)
              removeEmail(emails[emails.length - 1]!);
            else if (e.key === "Escape") setDropdownOpen(false);
          }}
          placeholder={emails.length === 0 ? placeholder : "Добавить ещё..."}
          className="min-w-[160px] flex-1 bg-transparent py-0.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
      </div>
      {dropdownOpen && (suggestions.length > 0 || galLoading) && (
        <div
          id={`${inputId}-suggestions`}
          role="listbox"
          data-testid="recipient-suggestions-dropdown"
          className="lsm-scroll absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-white/[0.1] bg-surface-elevated p-1 shadow-2xl"
        >
          {suggestions.map((item, idx) => (
            <button
              key={item.email}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addEmail(item.email);
                setDropdownOpen(false);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${idx === highlightIdx ? "bg-selection text-white" : "text-slate-200 hover:bg-white/[0.06]"}`}
            >
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(item.name)}`}
              >
                {getInitials(item.name)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{item.name}</div>
                <div className="truncate text-[11px] text-slate-400">{item.email}</div>
              </div>
              {item.source === "gal" && (
                <span className="shrink-0 rounded-full border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-300">
                  GAL
                </span>
              )}
              {item.tags && item.tags.length > 0 && (
                <div className="hidden sm:flex items-center gap-1">
                  {item.tags.slice(0, 2).map((t) => (
                    <span
                      key={t}
                      className={`rounded-full border px-1.5 py-0.5 text-[10px] leading-none ${getTagBadgeClass(t)}`}
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </button>
          ))}
          {galLoading && (
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] text-slate-400">
              <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
              <span>Поиск в каталоге Exchange (GAL)...</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface ContactPickerModalProps {
  open: boolean;
  targetField: "to" | "cc" | "bcc";
  contacts: PublicUser[];
  alreadySelected: string[];
  alreadySelectedByTarget?: { to: string[]; cc: string[]; bcc: string[] };
  onClose: () => void;
  onConfirm: (targetField: "to" | "cc" | "bcc", emails: string[]) => void;
}

export function ContactPickerModal({
  open,
  targetField,
  contacts,
  alreadySelected,
  alreadySelectedByTarget,
  onClose,
  onConfirm,
}: ContactPickerModalProps) {
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [activeTarget, setActiveTarget] = useState<"to" | "cc" | "bcc">(targetField);

  useEffect(() => {
    if (open) {
      setActiveTarget(targetField);
      setPicked(new Set());
      setSearch("");
      setSelectedTag(null);
    }
  }, [open, targetField]);
  const contactsWithEmail = useMemo(
    () => contacts.filter((c): c is PublicUser & { email: string } => Boolean(c.email)),
    [contacts],
  );
  const allTags = useMemo(
    () =>
      Array.from(new Set(contactsWithEmail.flatMap((c) => c.tags))).sort((a, b) =>
        a.localeCompare(b, "ru"),
      ),
    [contactsWithEmail],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contactsWithEmail.filter(
      (c) =>
        (!selectedTag || c.tags.includes(selectedTag)) &&
        (!q ||
          c.displayName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.tags.some((t) => t.toLowerCase().includes(q))),
    );
  }, [contactsWithEmail, search, selectedTag]);

  const alreadySet = new Set(
    (alreadySelectedByTarget ? alreadySelectedByTarget[activeTarget] : alreadySelected).map((e) =>
      e.toLowerCase(),
    ),
  );
  const toggleEmail = (em: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(em)) n.delete(em);
      else n.add(em);
      return n;
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="mail-contact-picker-modal"
      ariaLabel="Выбрать получателей из контактов"
      size="lg"
      icon={<Users className="h-4 w-4 text-sky-400" />}
      title="Выбрать получателей из контактов"
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex w-full items-center justify-between">
          <span className="text-xs text-slate-400">Выбрано: {picked.size}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-slate-200"
            >
              Отмена
            </button>
            <button
              type="button"
              data-testid="contact-picker-confirm-btn"
              disabled={picked.size === 0}
              onClick={() => {
                onConfirm(activeTarget, Array.from(picked));
                onClose();
              }}
              className="rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
            >
              Добавить ({picked.size})
            </button>
          </div>
        </div>
      }
    >
      <div className="border-b border-white/[0.06] px-5 py-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">Добавить в:</span>
          <div className="inline-flex rounded-lg bg-canvas p-0.5 text-xs">
            {(
              [
                ["to", "Кому"],
                ["cc", "Копия (CC)"],
                ["bcc", "Скрытая (BCC)"],
              ] as const
            ).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTarget(key)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${activeTarget === key ? "bg-selection text-white" : "text-slate-400 hover:text-slate-200"}`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            data-testid="contact-picker-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по имени, email или тегу..."
            className="w-full rounded-xl border border-white/[0.08] bg-surface-elevated py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-400 focus:border-sky-500/60 focus:outline-none"
          />
        </div>
        {allTags.length > 0 && (
          <div className="lsm-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedTag(null)}
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${selectedTag === null ? "bg-accent text-white" : "border border-white/10 bg-surface-elevated text-slate-300 hover:text-white"}`}
            >
              Все
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag((c) => (c === tag ? null : tag))}
                className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${selectedTag === tag ? "bg-accent text-white" : "border border-white/10 bg-surface-elevated text-slate-300 hover:text-white"}`}
              >
                <Tag className="h-2.5 w-2.5" />
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="lsm-scroll flex-1 overflow-y-auto p-3 space-y-1">
        {filtered.length > 1 && (
          <div className="flex justify-end px-1 pb-1">
            <button
              type="button"
              data-testid="contact-picker-select-all"
              onClick={() =>
                setPicked((p) => {
                  const n = new Set(p);
                  for (const c of filtered) n.add(c.email);
                  return n;
                })
              }
              className="text-[11px] font-medium text-sky-400 hover:text-sky-300 transition"
            >
              Выбрать всех показанных ({filtered.length})
            </button>
          </div>
        )}
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            Контакты с email не найдены.
          </div>
        ) : (
          filtered.map((c) => {
            const isPicked = picked.has(c.email);
            const isAlready = alreadySet.has(c.email.toLowerCase());
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`contact-picker-row-${c.email}`}
                onClick={() => toggleEmail(c.email)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition ${isPicked ? "border-sky-500/50 bg-selection/45 text-white" : "border-white/[0.04] bg-canvas/50 text-slate-200 hover:bg-surface-elevated"}`}
              >
                <div
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isPicked ? "border-sky-400 bg-sky-500 text-white" : "border-slate-500 bg-transparent"}`}
                >
                  {isPicked && <Check className="h-3 w-3" />}
                </div>
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(c.displayName)}`}
                >
                  {getInitials(c.displayName)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-white">{c.displayName}</span>
                    {isAlready && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] leading-none text-slate-300">
                        уже добавлен
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{c.email}</div>
                </div>
                {c.tags.length > 0 && (
                  <div className="hidden sm:flex flex-wrap justify-end gap-1 max-w-[140px]">
                    {c.tags.slice(0, 2).map((t) => (
                      <span
                        key={t}
                        className={`rounded-full border px-1.5 py-0.5 text-[10px] leading-none ${getTagBadgeClass(t)}`}
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
}
