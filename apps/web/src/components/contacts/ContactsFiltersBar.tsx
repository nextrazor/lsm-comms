import type { ContactActivityFilter } from "@lsm/shared/client";
import { AppWindow, Monitor, Smartphone, Tag, UserCheck, Users, UserX, X } from "lucide-react";
import type { ReactNode } from "react";

interface ContactsFiltersBarProps {
  activityFilter: ContactActivityFilter;
  onActivityFilterChange: (filter: ContactActivityFilter) => void;
  activityCounts: Record<ContactActivityFilter, number>;
  allTags: string[];
  tagCounts: Map<string, number>;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  hasAnyFilter: boolean;
  onResetFilters: () => void;
}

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
  selectedTag,
  onSelectTag,
  hasAnyFilter,
  onResetFilters,
}: ContactsFiltersBarProps) {
  return (
    <div
      data-testid="contacts-filters-bar"
      className="shrink-0 space-y-2 border-b border-line bg-surface/80 px-5 py-2.5"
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

      {(allTags.length > 0 || selectedTag) && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted mr-0.5">
            <Tag className="h-3 w-3" />
            Теги:
          </span>
          <button
            type="button"
            data-testid="contacts-panel-tag-filter-all"
            onClick={() => onSelectTag(null)}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
              selectedTag === null
                ? "bg-accent text-white shadow-sm"
                : "border border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"
            }`}
          >
            Все
          </button>
          {allTags.map((tag) => {
            const active = selectedTag?.toLowerCase() === tag.toLowerCase();
            const count = tagCounts.get(tag) ?? 0;
            return (
              <button
                key={tag}
                type="button"
                data-testid={`contacts-panel-tag-filter-${tag}`}
                onClick={() => onSelectTag(active ? null : tag)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? "bg-accent text-white shadow-sm"
                    : "border border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"
                }`}
              >
                <span>#{tag}</span>
                {count > 0 && (
                  <span
                    className={`text-[10px] tabular-nums ${
                      active ? "text-white/85" : "text-fg-muted"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
