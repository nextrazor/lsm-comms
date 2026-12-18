import {
  type ContactActivityFilter,
  type ContactTagMatchMode,
  countContactActivityFilters,
  countContactTags,
  filterContacts,
  isContactActivated,
  type PublicUser,
  toggleContactTagSelection,
  type UserPresenceDTO,
} from "@lsm/shared/client";
import {
  KeyRound,
  Mail,
  MessageSquare,
  Monitor,
  Phone,
  Search,
  ShieldCheck,
  Smartphone,
  Tag,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { getTagBadgeClass } from "../lib/uiHelpers";
import { useAllPresences } from "../lib/workspaceLiveStore";
import { ContactsFiltersBar } from "./contacts/ContactsFiltersBar";
import { ContactTagsModal } from "./contacts/ContactTagsModal";
import { ResetUserPasswordModal } from "./contacts/ResetUserPasswordModal";
import { EmptyState } from "./EmptyState";
import { ContactsListSkeleton } from "./Skeletons";
import { StatusEmojiBadge, UserAvatar } from "./UserAvatar";

export interface ContactsPanelProps {
  users: PublicUser[];
  availableTags: string[];
  quickTagPool?: string[];
  currentUser: PublicUser;
  presences?: Record<string, UserPresenceDTO>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedTags: string[];
  onSelectedTagsChange: (tags: string[]) => void;
  tagMode: ContactTagMatchMode;
  onTagModeChange: (mode: ContactTagMatchMode) => void;
  activityFilter?: ContactActivityFilter;
  onActivityFilterChange?: (filter: ContactActivityFilter) => void;
  loading?: boolean;
  busyUserId?: string | null;
  onStartDm: (userId: string) => Promise<void> | void;
  onStartCall: (userId: string) => Promise<void> | void;
  onSendEmail?: (email: string) => void;
  onOpenUserProfile?: (user: PublicUser) => void;
  onEditOwnProfile?: () => void;
  onUpdateUserTags?: (userId: string, tags: string[]) => Promise<void>;
  onResetUserPassword?: (userId: string, newPassword: string) => Promise<void>;
}

function CardActionBtn({
  testId,
  disabled,
  onClick,
  title,
  ariaLabel,
  hoverTone = "hover:text-fg",
  icon,
}: {
  testId: string;
  disabled: boolean;
  onClick: () => void;
  title: string;
  ariaLabel?: string;
  hoverTone?: string;
  icon: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      className={`flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint ${hoverTone} disabled:opacity-50`}
    >
      {icon}
    </button>
  );
}

export function ContactsPanel({
  users,
  availableTags,
  quickTagPool = [],
  currentUser,
  presences: presencesProp,
  searchQuery,
  onSearchChange,
  selectedTags,
  onSelectedTagsChange,
  tagMode,
  onTagModeChange,
  activityFilter: activityFilterProp,
  onActivityFilterChange,
  loading = false,
  busyUserId = null,
  onStartDm,
  onStartCall,
  onSendEmail,
  onOpenUserProfile,
  onEditOwnProfile,
  onUpdateUserTags,
  onResetUserPassword,
}: ContactsPanelProps) {
  const livePresences = useAllPresences();
  const presences = presencesProp ?? livePresences;
  const [localActivityFilter, setLocalActivityFilter] = useState<ContactActivityFilter>("all");
  const activityFilter = activityFilterProp ?? localActivityFilter;
  const setActivityFilter = onActivityFilterChange ?? setLocalActivityFilter;

  const [editingUser, setEditingUser] = useState<PublicUser | null>(null);
  const [resetTargetUser, setResetTargetUser] = useState<PublicUser | null>(null);
  const canManageTags = currentUser.role === "admin" && typeof onUpdateUserTags === "function";
  const canResetPassword =
    currentUser.role === "admin" && typeof onResetUserPassword === "function";

  const selectedTagSet = useMemo(
    () => new Set(selectedTags.map((t) => t.toLowerCase())),
    [selectedTags],
  );

  const handleToggleTag = (tag: string) => {
    onSelectedTagsChange(toggleContactTagSelection(selectedTags, tag));
  };

  const activityCounts = useMemo(
    () =>
      countContactActivityFilters(users, {
        query: searchQuery,
        tags: selectedTags,
        tagMode,
      }),
    [users, searchQuery, selectedTags, tagMode],
  );

  const tagCounts = useMemo(
    () =>
      countContactTags(users, availableTags, {
        query: searchQuery,
        activity: activityFilter,
        selectedTags,
        tagMode,
      }),
    [users, availableTags, searchQuery, activityFilter, selectedTags, tagMode],
  );

  const allTags = useMemo(
    () => Array.from(tagCounts.keys()).sort((a, b) => a.localeCompare(b, "ru")),
    [tagCounts],
  );

  const filteredUsers = useMemo(
    () =>
      filterContacts(users, {
        query: searchQuery,
        tags: selectedTags,
        tagMode,
        activity: activityFilter,
      }),
    [users, searchQuery, selectedTags, tagMode, activityFilter],
  );

  const hasAnyFilter =
    Boolean(searchQuery.trim()) || selectedTags.length > 0 || activityFilter !== "all";

  const resetAllFilters = () => {
    onSearchChange("");
    onSelectedTagsChange([]);
    onTagModeChange("or");
    setActivityFilter("all");
  };

  const headerTitle =
    selectedTags.length === 0
      ? "Все сотрудники"
      : selectedTags.map((t) => `#${t}`).join(tagMode === "and" ? " И " : " ИЛИ ");

  return (
    <div data-testid="contacts-panel" className="flex h-full min-h-0 flex-col bg-canvas text-fg">
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1
            title={headerTitle}
            className="truncate text-[15px] font-semibold tracking-tight text-fg"
          >
            {headerTitle}
          </h1>
          <span
            data-testid="contacts-count-badge"
            className="inline-flex items-center rounded-md bg-tint px-2 py-0.5 text-xs font-medium text-fg-muted tabular-nums"
          >
            {filteredUsers.length}
          </span>
        </div>
        <div className="relative w-56 sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            data-testid="contacts-search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск по имени, email или тегу..."
            className="h-8 w-full rounded-lg border border-line bg-surface-elevated pr-7 pl-8 text-xs text-fg placeholder:text-fg-dim outline-none transition focus:border-accent/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              title="Очистить поиск"
              aria-label="Очистить поиск"
              className="absolute top-1/2 right-2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-fg-muted hover:bg-tint-strong hover:text-fg"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <ContactsFiltersBar
        activityFilter={activityFilter}
        onActivityFilterChange={setActivityFilter}
        activityCounts={activityCounts}
        allTags={allTags}
        tagCounts={tagCounts}
        selectedTags={selectedTags}
        tagMode={tagMode}
        onToggleTag={handleToggleTag}
        onClearTags={() => onSelectedTagsChange([])}
        onTagModeChange={onTagModeChange}
        hasAnyFilter={hasAnyFilter}
        onResetFilters={resetAllFilters}
      />

      <div className="lsm-scroll min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {loading ? (
          <ContactsListSkeleton />
        ) : filteredUsers.length === 0 ? (
          <EmptyState
            tone="sky"
            icon={<Users className="h-6 w-6" />}
            title="Контакты не найдены"
            description={
              hasAnyFilter
                ? "Попробуйте изменить поисковый запрос или сбросить фильтры."
                : "Список сотрудников пока пуст."
            }
            primaryAction={
              hasAnyFilter
                ? {
                    label: "Сбросить фильтры",
                    onClick: resetAllFilters,
                  }
                : undefined
            }
          />
        ) : (
          <div className="mx-auto max-w-4xl divide-y divide-line rounded-xl border border-line bg-surface">
            {filteredUsers.map((u) => {
              const isSelf = u.id === currentUser.id;
              const isBusy = busyUserId === u.id;
              const ps = presences?.[u.id]?.status ?? "offline";
              const activated = isContactActivated(u);
              const showNotActivated = u.hasLoggedIn !== undefined && !activated;
              return (
                <div
                  key={u.id}
                  data-testid={`contact-card-${u.id}`}
                  className="group flex items-center justify-between gap-4 px-4 py-2.5 transition hover:bg-tint"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      data-testid={`contact-profile-trigger-${u.id}`}
                      onClick={() => onOpenUserProfile?.(u)}
                      title={`Открыть профиль: ${u.displayName}`}
                      className="relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                    >
                      <UserAvatar
                        displayName={u.displayName}
                        avatarUrl={u.avatarUrl}
                        size="lg"
                        testId={`contact-avatar-${u.id}`}
                      />
                      {ps !== "offline" && (
                        <span
                          data-testid={`contact-presence-${u.id}`}
                          data-presence={ps}
                          title={ps === "in_call" ? "В звонке" : "В сети"}
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${ps === "in_call" ? "bg-accent" : "bg-emerald-500"}`}
                        />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile?.(u)}
                          className="truncate text-[13px] font-medium text-fg hover:underline text-left"
                        >
                          {u.displayName}
                        </button>
                        {u.statusEmoji && (
                          <StatusEmojiBadge
                            emoji={u.statusEmoji}
                            statusText={u.statusText}
                            className="text-sm"
                            testId={`contact-status-emoji-${u.id}`}
                          />
                        )}
                        {u.role === "admin" && (
                          <span className="inline-flex items-center gap-1 rounded bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            Админ
                          </span>
                        )}
                        {isSelf && (
                          <span className="inline-flex items-center rounded bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
                            Вы
                          </span>
                        )}
                        {u.hasDesktopApp && (
                          <span
                            data-testid={`contact-app-desktop-${u.id}`}
                            title="Есть десктопное приложение"
                            className="inline-flex items-center gap-1 rounded border border-sky-500/25 bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium text-sky-400"
                          >
                            <Monitor className="h-2.5 w-2.5" />
                            Десктоп
                          </span>
                        )}
                        {u.hasMobileApp && (
                          <span
                            data-testid={`contact-app-mobile-${u.id}`}
                            title="Есть мобильное приложение"
                            className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400"
                          >
                            <Smartphone className="h-2.5 w-2.5" />
                            Телефон
                          </span>
                        )}
                        {showNotActivated && (
                          <span
                            data-testid={`contact-not-activated-${u.id}`}
                            title="Пользователь ещё не заходил в Comms (аккаунт не активирован)"
                            className="inline-flex items-center rounded bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-dim"
                          >
                            Не заходил
                          </span>
                        )}
                        {ps === "in_call" && (
                          <span className="text-[11px] font-medium text-accent">В звонке</span>
                        )}
                        {ps === "online" && (
                          <span className="text-[11px] text-emerald-400">В сети</span>
                        )}
                      </div>
                      {(u.jobTitle || u.statusText) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-secondary">
                          {u.jobTitle && <span className="truncate">{u.jobTitle}</span>}
                          {u.jobTitle && u.statusText && <span className="text-fg-dim">·</span>}
                          {u.statusText && (
                            <span className="truncate text-sky-400">{u.statusText}</span>
                          )}
                        </div>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs text-fg-muted">
                          {u.email ?? "Нет email"}
                        </span>
                        {u.phone && (
                          <span className="truncate text-xs text-fg-muted">· {u.phone}</span>
                        )}
                        {u.tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {u.tags.map((tag) => {
                              const tagSelected = selectedTagSet.has(tag.toLowerCase());
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  data-testid="contact-tag-pill"
                                  onClick={() => handleToggleTag(tag)}
                                  className={`inline-flex items-center rounded border px-1.5 py-0.25 text-[10px] font-medium transition hover:border-line-strong ${getTagBadgeClass(tag)} ${tagSelected ? "ring-1 ring-accent" : ""}`}
                                >
                                  #{tag}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isSelf && onEditOwnProfile && (
                      <button
                        type="button"
                        data-testid="contact-edit-own-profile-btn"
                        onClick={onEditOwnProfile}
                        className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:bg-tint transition"
                      >
                        Мой профиль
                      </button>
                    )}
                    {!isSelf && (
                      <>
                        <CardActionBtn
                          testId="contact-dm-btn"
                          disabled={isBusy}
                          onClick={() => void onStartDm(u.id)}
                          title="Написать"
                          icon={<MessageSquare className="h-4 w-4" />}
                        />
                        <CardActionBtn
                          testId="contact-call-btn"
                          disabled={isBusy}
                          onClick={() => void onStartCall(u.id)}
                          title="Позвонить"
                          hoverTone="hover:text-emerald-400"
                          icon={<Phone className="h-4 w-4" />}
                        />
                        {onSendEmail && u.email && (
                          <CardActionBtn
                            testId="contact-email-btn"
                            disabled={isBusy}
                            onClick={() => onSendEmail(u.email!)}
                            title={`Написать письмо (${u.email})`}
                            ariaLabel="Написать письмо"
                            icon={<Mail className="h-4 w-4" />}
                          />
                        )}
                      </>
                    )}
                    {canManageTags && (
                      <CardActionBtn
                        testId="edit-contact-tags-btn"
                        disabled={isBusy}
                        onClick={() => setEditingUser(u)}
                        title="Редактировать теги"
                        icon={<Tag className="h-3.5 w-3.5" />}
                      />
                    )}
                    {canResetPassword && u.authProvider === "local" && (
                      <CardActionBtn
                        testId="reset-user-password-btn"
                        disabled={isBusy}
                        onClick={() => setResetTargetUser(u)}
                        title="Сбросить пароль"
                        hoverTone="hover:text-amber-400"
                        icon={<KeyRound className="h-3.5 w-3.5" />}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {canManageTags && onUpdateUserTags && (
        <ContactTagsModal
          user={editingUser}
          availableTags={availableTags}
          quickTagPool={quickTagPool}
          onClose={() => setEditingUser(null)}
          onSave={onUpdateUserTags}
        />
      )}

      {canResetPassword && onResetUserPassword && (
        <ResetUserPasswordModal
          user={resetTargetUser}
          onClose={() => setResetTargetUser(null)}
          onResetPassword={onResetUserPassword}
        />
      )}
    </div>
  );
}
