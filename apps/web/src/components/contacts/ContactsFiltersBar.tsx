import type { ContactActivityFilter, ContactTagMatchMode } from "@lsm/shared/client";
import {
  AppWindow,
  Check,
  ChevronDown,
  Monitor,
  Search,
  Smartphone,
  Tag,
  UserCheck,
  Users,
  UserX,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

interface ContactsFiltersBarProps {
  activityFilter: ContactActivityFilter;
  onActivityFilterChange: (filter: ContactActivityFilter) => void;
  activityCounts: Record<ContactActivityFilter, number>;
  allTags: string[];
  tagCounts: Map<string, number>;
  selectedTags: string[];
  tagMode: ContactTagMatchMode;
  onToggleTag: (tag: string) => void;
  onClearTags: () => void;
  onTagModeChange: (mode: ContactTagMatchMode) => void;
  hasAnyFilter: boolean;
  onResetFilters: () => void;
}

const MAX_QUICK_UNSELECTED_TAGS = 8;

const ACTIVITY_ITEMS: ReadonlyArray<{
  id: ContactActivityFilter;
  label: string;
  title: string;
  icon: ReactNode;
}> = [
  {
    id: "all",
    label: "Все",
    title: "Все сотрудники компании",
    icon: <Users className="h-3.5 w-3.5" />,
  },
  {
    id: "activated",
    label: "Заходили",
    title: "Заходили в Comms хотя бы раз (активировали аккаунт)",
    icon: <UserCheck className="h-3.5 w-3.5" />,
  },
  {
    id: "not_activated",
    label: "Не заходили",
    title: "Ещё не заходили в Comms (аккаунт не активирован)",
    icon: <UserX className="h-3.5 w-3.5" />,
  },
  {
    id: "has_app",
    label: "Есть приложение",
    title: "Установлено десктопное или мобильное приложение",
    icon: <AppWindow className="h-3.5 w-3.5" />,
  },
  {
    id: "desktop_app",
    label: "Десктоп",
    title: "Есть десктопное приложение",
    icon: <Monitor className="h-3.5 w-3.5" />,
  },
  {
    id: "mobile_app",
    label: "Телефон",
    title: "Есть мобильное приложение",
    icon: <Smartphone className="h-3.5 w-3.5" />,
  },
];

export function ContactsFiltersBar({
  activityFilter,
  onActivityFilterChange,
  activityCounts,
  allTags,
  tagCounts,
  selectedTags,
  tagMode,
  onToggleTag,
  onClearTags,
  onTagModeChange,
  hasAnyFilter,
  onResetFilters,
}: ContactsFiltersBarProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedKeySet = useMemo(
    () => new Set(selectedTags.map((t) => t.toLowerCase())),
    [selectedTags],
  );

  useEffect(() => {
    if (!pickerOpen) return;
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    const onPointerDown = (e: PointerEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  const filteredPopoverTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    const list = q ? allTags.filter((tag) => tag.toLowerCase().includes(q)) : allTags;
    return [...list].sort((a, b) => {
      const aSel = selectedKeySet.has(a.toLowerCase()) ? 0 : 1;
      const bSel = selectedKeySet.has(b.toLowerCase()) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a.localeCompare(b, "ru");
    });
  }, [allTags, selectedKeySet, tagQuery]);

  const unselectedTags = useMemo(
    () => allTags.filter((tag) => !selectedKeySet.has(tag.toLowerCase())),
    [allTags, selectedKeySet],
  );
  const quickUnselected = useMemo(
    () => unselectedTags.slice(0, MAX_QUICK_UNSELECTED_TAGS),
    [unselectedTags],
  );
  const hiddenUnselectedCount = Math.max(0, unselectedTags.length - quickUnselected.length);
  const modeConnector = tagMode === "and" ? "И" : "ИЛИ";

  return (
    <div
      data-testid="contacts-filters-bar"
      className="shrink-0 space-y-2.5 border-b border-line bg-surface/80 px-5 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {ACTIVITY_ITEMS.map((item) => {
            const active = activityFilter === item.id;
            const count = activityCounts[item.id] ?? 0;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`contacts-activity-filter-${item.id}`}
                onClick={() =>
                  onActivityFilterChange(active && item.id !== "all" ? "all" : item.id)
                }
                title={item.title}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-accent text-white shadow-sm"
                    : "border border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                <span
                  className={`rounded px-1 text-[10px] tabular-nums ${
                    active ? "bg-white/20 text-white" : "bg-tint text-fg-muted"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        {hasAnyFilter && (
          <button
            type="button"
            data-testid="contacts-reset-filters-btn"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-fg-muted transition hover:bg-tint hover:text-fg"
          >
            <X className="h-3 w-3" />
            Сбросить
          </button>
        )}
      </div>

      {(allTags.length > 0 || selectedTags.length > 0) && (
        <div
          data-testid="contacts-tag-filter-tool"
          className="flex flex-wrap items-center gap-2 pt-0.5"
        >
          <div ref={pickerRef} className="relative">
            <button
              type="button"
              data-testid="contacts-tag-picker-btn"
              aria-haspopup="listbox"
              aria-expanded={pickerOpen}
              onClick={() => {
                setPickerOpen((v) => !v);
                setTagQuery("");
              }}
              className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                pickerOpen || selectedTags.length > 0
                  ? "border-accent/55 bg-accent-soft text-accent"
                  : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <Tag className="h-3.5 w-3.5 shrink-0" />
              <span>Поиск по тегам</span>
              {selectedTags.length > 0 && (
                <span
                  data-testid="contacts-selected-tags-count"
                  className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white tabular-nums"
                >
                  {selectedTags.length}
                </span>
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 transition-transform ${pickerOpen ? "rotate-180" : ""}`}
              />
            </button>

            {pickerOpen && (
              <div
                data-testid="contacts-tag-popover"
                className="lsm-context-menu animate-lsm-ctx-menu-in absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line-strong bg-surface-elevated shadow-2xl"
              >
                <div className="border-b border-line p-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      data-testid="contacts-tag-search-input"
                      value={tagQuery}
                      onChange={(e) => setTagQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && filteredPopoverTags[0]) {
                          e.preventDefault();
                          onToggleTag(filteredPopoverTags[0]);
                        }
                      }}
                      placeholder="Найти тег или отдел..."
                      className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-7 text-xs text-fg placeholder:text-fg-dim outline-none transition focus:border-accent"
                    />
                    {tagQuery && (
                      <button
                        type="button"
                        onClick={() => setTagQuery("")}
                        aria-label="Очистить поиск тегов"
                        className="absolute right-2 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-fg-muted hover:bg-tint-strong hover:text-fg"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div
                  role="listbox"
                  aria-label="Список тегов"
                  aria-multiselectable="true"
                  className="lsm-scroll max-h-60 overflow-y-auto p-1"
                >
                  {filteredPopoverTags.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-fg-muted">
                      Теги не найдены
                    </div>
                  ) : (
                    filteredPopoverTags.map((tag) => {
                      const active = selectedKeySet.has(tag.toLowerCase());
                      const count = tagCounts.get(tag) ?? 0;
                      const dimmed =
                        !active && tagMode === "and" && selectedTags.length > 0 && count === 0;
                      return (
                        <button
                          key={tag}
                          type="button"
                          role="option"
                          aria-selected={active}
                          data-testid={`contacts-tag-option-${tag}`}
                          onClick={() => onToggleTag(tag)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                            active
                              ? "bg-accent-soft font-medium text-fg"
                              : "text-fg-secondary hover:bg-tint hover:text-fg"
                          } ${dimmed ? "opacity-50" : ""}`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                active
                                  ? "border-accent bg-accent text-white"
                                  : "border-line-strong bg-surface"
                              }`}
                            >
                              {active && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <span className="truncate">#{tag}</span>
                          </span>
                          <span className="shrink-0 rounded bg-tint px-1.5 py-0.25 text-[10px] text-fg-muted tabular-nums">
                            {count}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {selectedTags.length > 0 && (
                  <div className="flex items-center justify-between border-t border-line bg-surface/70 px-3 py-1.5 text-[11px]">
                    <span className="text-fg-muted">
                      Выбрано: <strong className="text-fg">{selectedTags.length}</strong> (
                      {modeConnector})
                    </span>
                    <button
                      type="button"
                      data-testid="contacts-tag-popover-clear"
                      onClick={onClearTags}
                      className="font-medium text-accent hover:underline"
                    >
                      Очистить
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <fieldset
            data-testid="contacts-tag-mode-toggle"
            aria-label="Условие фильтрации по тегам"
            className="lsm-segment-track m-0 inline-flex h-7 items-center rounded-lg border-0 p-0.5 text-[11px] font-semibold"
          >
            <button
              type="button"
              data-testid="contacts-tag-mode-or"
              aria-pressed={tagMode === "or"}
              title="Показать контакты с любым из выбранных тегов (ИЛИ)"
              onClick={() => onTagModeChange("or")}
              className={`rounded-md px-2 py-0.5 transition ${
                tagMode === "or" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"
              }`}
            >
              ИЛИ
            </button>
            <button
              type="button"
              data-testid="contacts-tag-mode-and"
              aria-pressed={tagMode === "and"}
              title="Показать контакты, у которых есть все выбранные теги (И)"
              onClick={() => onTagModeChange("and")}
              className={`rounded-md px-2 py-0.5 transition ${
                tagMode === "and" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"
              }`}
            >
              И
            </button>
          </fieldset>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTags.map((tag, index) => {
              const count = tagCounts.get(tag);
              return (
                <Fragment key={tag}>
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className="text-[10px] font-semibold uppercase tracking-wide text-fg-dim select-none"
                    >
                      {modeConnector}
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid={`contacts-tag-filter-${tag}`}
                    data-selected="true"
                    onClick={() => onToggleTag(tag)}
                    title={`Убрать тег #${tag}`}
                    className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-medium text-white shadow-sm transition hover:bg-accent-hover"
                  >
                    <span>#{tag}</span>
                    {count !== undefined && (
                      <span className="text-[10px] text-white/85 tabular-nums">{count}</span>
                    )}
                    <X className="h-3 w-3 opacity-85" />
                  </button>
                </Fragment>
              );
            })}

            {quickUnselected.map((tag) => {
              const count = tagCounts.get(tag) ?? 0;
              const dimmed = tagMode === "and" && selectedTags.length > 0 && count === 0;
              return (
                <button
                  key={tag}
                  type="button"
                  data-testid={`contacts-tag-filter-${tag}`}
                  data-selected="false"
                  onClick={() => onToggleTag(tag)}
                  className={`inline-flex items-center gap-1 rounded-full border border-line bg-surface-elevated px-2.5 py-0.5 text-[11px] font-medium text-fg-secondary transition hover:bg-surface-hover hover:text-fg ${
                    dimmed ? "opacity-45" : ""
                  }`}
                >
                  <span>#{tag}</span>
                  <span className="text-[10px] text-fg-muted tabular-nums">{count}</span>
                </button>
              );
            })}

            {hiddenUnselectedCount > 0 && (
              <button
                type="button"
                data-testid="contacts-tag-more-btn"
                onClick={() => {
                  setPickerOpen(true);
                  setTagQuery("");
                }}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong px-2.5 py-0.5 text-[11px] font-medium text-fg-muted transition hover:border-accent/50 hover:text-fg"
              >
                +{hiddenUnselectedCount} ещё
              </button>
            )}

            {selectedTags.length > 0 && (
              <button
                type="button"
                data-testid="contacts-clear-tags-btn"
                onClick={onClearTags}
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-fg-muted transition hover:text-fg"
              >
                Очистить теги
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
