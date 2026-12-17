import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { Check, Mail, Plus, Search, Shield, Tag, Users, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import { ExchangeContactChipInput } from "./ui/ContactChipPicker";

export interface MeetingParticipantsSectionProps {
  token: string;
  users: PublicUser[];
  colleagues: PublicUser[];
  selectedUsers: PublicUser[];
  currentUserId: string;
  participantIds: string[];
  participantSet: Set<string>;
  optionalParticipantIds: string[];
  moderatorUserIds: string[];
  extraEmails: string[];
  optionalExternalEmails: string[];
  externalNames: Record<string, string>;
  availableTags: string[];
  exchangeConnected: boolean;
  participantSearch: string;
  deptOpen: boolean;
  emailOpen: boolean;
  resetKey?: number;
  onToggleDept: () => void;
  onToggleEmail: () => void;
  onSearchChange: (value: string) => void;
  onToggleParticipant: (userId: string) => void;
  onToggleParticipantOptional: (userId: string) => void;
  onToggleModerator: (userId: string) => void;
  onToggleDepartment: (userIds: string[], allSelected: boolean) => void;
  onAddExternalEmail: (email: string, contact?: ExchangeContactDTO) => void;
  onToggleExternalOptional: (email: string) => void;
  onRemoveExternalEmail: (email: string) => void;
}

export function MeetingParticipantsSection({
  token,
  users,
  colleagues,
  selectedUsers,
  currentUserId,
  participantIds,
  participantSet,
  optionalParticipantIds,
  moderatorUserIds,
  extraEmails,
  optionalExternalEmails,
  externalNames,
  availableTags,
  exchangeConnected,
  participantSearch,
  deptOpen,
  emailOpen,
  resetKey,
  onToggleDept,
  onToggleEmail,
  onSearchChange,
  onToggleParticipant,
  onToggleParticipantOptional,
  onToggleModerator,
  onToggleDepartment,
  onAddExternalEmail,
  onToggleExternalOptional,
  onRemoveExternalEmail,
}: MeetingParticipantsSectionProps) {
  const organizer = useMemo(
    () => users.find((u) => u.id === currentUserId) ?? null,
    [users, currentUserId],
  );
  const optionalSet = useMemo(() => new Set(optionalParticipantIds), [optionalParticipantIds]);
  const optionalEmailSet = useMemo(
    () => new Set(optionalExternalEmails.map((e) => e.toLowerCase())),
    [optionalExternalEmails],
  );
  const moderatorSet = useMemo(() => new Set(moderatorUserIds), [moderatorUserIds]);

  const optionalCount =
    selectedUsers.filter((u) => optionalSet.has(u.id)).length +
    extraEmails.filter((e) => optionalEmailSet.has(e.toLowerCase())).length;
  const totalCount = participantIds.length + extraEmails.length + 1;
  const hasSearch = participantSearch.trim().length > 0;
  const searchListboxId = useId();
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [listExpanded, setListExpanded] = useState(false);

  useEffect(() => {
    if (resetKey === undefined) return;
    setListExpanded(false);
  }, [resetKey]);

  const totalInvitees = selectedUsers.length + extraEmails.length;
  const collapsedCap = totalInvitees > 2 ? 1 : 2;
  const shownUsers = listExpanded ? selectedUsers : selectedUsers.slice(0, collapsedCap);
  const emailRoom = Math.max(0, collapsedCap - shownUsers.length);
  const shownEmails = listExpanded ? extraEmails : extraEmails.slice(0, emailRoom);
  const hiddenInvitees = Math.max(0, totalInvitees - shownUsers.length - shownEmails.length);

  const searchMatches = useMemo(() => {
    if (!hasSearch) return [];
    return [...colleagues].sort(
      (a, b) => Number(participantSet.has(a.id)) - Number(participantSet.has(b.id)),
    );
  }, [hasSearch, colleagues, participantSet]);

  const safeHighlightIdx = Math.min(highlightIdx, Math.max(0, searchMatches.length - 1));

  useEffect(() => {
    if (!hasSearch || !searchMatches[safeHighlightIdx]) return;
    document
      .getElementById(`${searchListboxId}-opt-${searchMatches[safeHighlightIdx]!.id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [hasSearch, safeHighlightIdx, searchListboxId, searchMatches]);

  return (
    <section className="space-y-1.5 rounded-2xl border border-line bg-surface-subtle/75 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <Users className="h-4 w-4 shrink-0 text-accent" />
          <span className="text-[13px] font-semibold text-fg">Участники</span>
          <span className="rounded-md bg-tint-strong px-1.5 py-0.5 text-[11px] font-semibold text-fg-secondary tabular-nums">
            {totalCount}
          </span>
          {optionalCount > 0 && (
            <span
              data-testid="meeting-modal-optional-count"
              className="whitespace-nowrap rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300 sm:bg-transparent sm:px-0 sm:py-0 sm:text-[11px]"
            >
              <span className="sm:hidden">опц. {optionalCount}</span>
              <span className="hidden sm:inline">· необяз.: {optionalCount}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {availableTags.length > 0 && (
            <button
              type="button"
              data-testid="meeting-modal-departments-toggle"
              aria-expanded={deptOpen}
              onClick={onToggleDept}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-medium transition cursor-pointer sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                deptOpen
                  ? "border-accent/40 bg-accent-soft text-accent"
                  : "border-line bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <Tag className="h-3 w-3" />
              <span>Отдел</span>
            </button>
          )}
          {!exchangeConnected && (
            <button
              type="button"
              data-testid="meeting-modal-email-toggle"
              aria-expanded={emailOpen}
              onClick={onToggleEmail}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-medium transition cursor-pointer sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                emailOpen
                  ? "border-cyan-500/40 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300"
                  : "border-line bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <Mail className="h-3 w-3" />
              <span className="sm:hidden">Email</span>
              <span className="hidden sm:inline">По email</span>
            </button>
          )}
        </div>
      </div>

      {deptOpen && availableTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface p-2">
          {availableTags.slice(0, 12).map((tag) => {
            const deptUsers = users.filter(
              (u) =>
                u.id !== currentUserId &&
                u.tags?.some((t) => t.toLowerCase() === tag.toLowerCase()),
            );
            const allSelected =
              deptUsers.length > 0 && deptUsers.every((u) => participantSet.has(u.id));
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={allSelected}
                onClick={() => {
                  const ids = deptUsers.map((u) => u.id);
                  if (ids.length) onToggleDepartment(ids, allSelected);
                }}
                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition hover:brightness-110 cursor-pointer ${
                  allSelected ? "border-accent bg-accent-soft text-accent" : getTagBadgeClass(tag)
                }`}
              >
                {allSelected && <Check className="h-3 w-3 shrink-0" />}
                <span>{allSelected ? tag : `+${tag}`}</span>
                {deptUsers.length > 0 && <span className="opacity-70">· {deptUsers.length}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            role="combobox"
            aria-expanded={hasSearch}
            aria-controls={hasSearch ? searchListboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              hasSearch && searchMatches[safeHighlightIdx]
                ? `${searchListboxId}-opt-${searchMatches[safeHighlightIdx]!.id}`
                : undefined
            }
            data-testid="meeting-modal-participants-search"
            aria-label="Поиск сотрудников для добавления в участники"
            value={participantSearch}
            onChange={(e) => {
              setHighlightIdx(0);
              onSearchChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if (!hasSearch) return;
              if (e.key === "ArrowDown" && searchMatches.length > 0) {
                e.preventDefault();
                setHighlightIdx((i) => (i + 1) % searchMatches.length);
              } else if (e.key === "ArrowUp" && searchMatches.length > 0) {
                e.preventDefault();
                setHighlightIdx((i) => (i - 1 + searchMatches.length) % searchMatches.length);
              } else if (e.key === "Enter" && searchMatches[safeHighlightIdx]) {
                e.preventDefault();
                onToggleParticipant(searchMatches[safeHighlightIdx]!.id);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setHighlightIdx(0);
                onSearchChange("");
              }
            }}
            placeholder="Поиск по имени, email или отделу..."
            className="h-8 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-8 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none transition"
          />
          {hasSearch && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Очистить поиск участников"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {hasSearch && (
          <div className="rounded-xl border border-line bg-surface p-1.5">
            {searchMatches.length === 0 ? (
              <div className="py-3 text-center text-xs text-fg-muted">Сотрудники не найдены</div>
            ) : (
              <>
                {searchMatches.length > 20 && (
                  <div className="px-2.5 pb-1 text-[10.5px] font-medium text-fg-dim">
                    Найдено: {searchMatches.length} — уточните запрос для быстрого выбора
                  </div>
                )}
                <div
                  id={searchListboxId}
                  role="listbox"
                  aria-label="Результаты поиска сотрудников"
                  className="lsm-scroll max-h-[168px] space-y-1 overflow-y-auto pr-0.5"
                >
                  {searchMatches.map((u, idx) => {
                    const checked = participantSet.has(u.id);
                    const highlighted = idx === safeHighlightIdx;
                    const subtitle = u.email || u.tags?.[0] || "";
                    return (
                      <button
                        key={u.id}
                        id={`${searchListboxId}-opt-${u.id}`}
                        type="button"
                        role="option"
                        aria-selected={checked}
                        data-testid={`meeting-modal-participant-${u.id}`}
                        title={u.email ? `${u.displayName} · ${u.email}` : u.displayName}
                        onClick={() => onToggleParticipant(u.id)}
                        className={`flex h-10 w-full items-center justify-between gap-2.5 rounded-lg px-2.5 text-left transition cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_40px] ${
                          checked
                            ? "bg-accent-soft/70 text-fg"
                            : highlighted
                              ? "bg-surface-hover text-fg"
                              : "text-fg-secondary hover:bg-surface-hover hover:text-fg"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                          >
                            {getInitials(u.displayName)}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-fg">
                              {u.displayName}
                            </div>
                            {subtitle && (
                              <div className="truncate text-[10.5px] text-fg-muted">{subtitle}</div>
                            )}
                          </div>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                            checked
                              ? "border-accent bg-accent text-white"
                              : "border-line-strong bg-surface-subtle text-fg-muted"
                          }`}
                        >
                          {checked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {(exchangeConnected || emailOpen) && (
          <ExchangeContactChipInput
            token={token}
            exchangeConnected={exchangeConnected}
            users={users}
            currentUserId={currentUserId}
            selectedParticipantIds={participantIds}
            selectedEmails={extraEmails}
            onAddEmail={(email, contact) => onAddExternalEmail(email, contact)}
            onSelectRegisteredUser={(uid) => {
              if (!participantIds.includes(uid)) onToggleParticipant(uid);
            }}
            placeholder={
              exchangeConnected
                ? "Пригласить из Exchange / Outlook или по email..."
                : "Добавить внешнего участника по email..."
            }
            buttonLabel="Добавить"
            dropdownDirection="down"
            inputTestId="meeting-modal-exchange-contact-input"
            addButtonTestId="meeting-modal-exchange-contact-add-btn"
          />
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="divide-y divide-line/60">
          <div className="flex h-[38px] items-center justify-between gap-3 px-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                  organizer
                    ? `bg-gradient-to-br text-white ${getAvatarGradient(organizer.displayName)}`
                    : "bg-accent-soft text-accent"
                }`}
              >
                {organizer ? getInitials(organizer.displayName) : "Вы"}
              </span>
              <span className="truncate text-[13px] font-medium text-fg">Вы</span>
            </div>
            <span className="shrink-0 text-[11px] font-medium text-fg-muted">Организатор</span>
          </div>

          {shownUsers.map((u) => {
            const isMod = moderatorSet.has(u.id);
            const isOpt = optionalSet.has(u.id);
            return (
              <div
                key={u.id}
                data-testid={`meeting-modal-selected-chip-${u.id}`}
                className="group flex min-h-[38px] sm:h-[38px] items-center justify-between gap-2 px-2.5 py-1.5 sm:px-3 sm:py-0 transition hover:bg-tint/60"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
                  <span
                    className={`flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                  >
                    {getInitials(u.displayName)}
                  </span>
                  <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-2">
                    <div
                      className="truncate text-[13px] font-medium leading-tight text-fg"
                      title={u.email ?? undefined}
                    >
                      {u.displayName}
                    </div>
                    {isMod && (
                      <span className="mt-0.5 inline-flex sm:mt-0 shrink-0 items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/12 px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-medium leading-none text-violet-700 dark:text-violet-300">
                        Модератор
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  <button
                    type="button"
                    data-testid={`meeting-modal-toggle-optional-${u.id}`}
                    aria-pressed={isOpt}
                    aria-label={
                      isOpt
                        ? `Сделать ${u.displayName} обязательным участником`
                        : `Сделать ${u.displayName} необязательным участником`
                    }
                    title={
                      isOpt
                        ? "Необязательный участник — нажмите, чтобы сделать обязательным"
                        : "Обязательный участник — нажмите, чтобы сделать необязательным"
                    }
                    onClick={() => onToggleParticipantOptional(u.id)}
                    className={`inline-flex h-7 w-[56px] sm:w-[64px] items-center justify-center rounded-lg border text-[10.5px] sm:text-[11px] font-medium transition cursor-pointer ${
                      isOpt
                        ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
                        : "border-line bg-surface-subtle/80 text-fg-secondary hover:border-amber-500/35 hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-300"
                    }`}
                  >
                    {isOpt ? "Необяз." : "Обязат."}
                  </button>
                  <button
                    type="button"
                    data-testid={`meeting-modal-toggle-moderator-${u.id}`}
                    aria-pressed={isMod}
                    aria-label={
                      isMod
                        ? `Снять права модератора с ${u.displayName}`
                        : `Назначить ${u.displayName} модератором`
                    }
                    title={
                      isMod ? "Модератор — нажмите, чтобы снять роль" : "Назначить модератором"
                    }
                    onClick={() => onToggleModerator(u.id)}
                    className={`flex h-7 w-6 sm:w-7 items-center justify-center rounded-lg transition cursor-pointer ${
                      isMod
                        ? "bg-violet-500/15 text-violet-700 dark:text-violet-300 hover:bg-violet-500/25"
                        : "text-fg-dim/75 hover:bg-violet-500/12 hover:text-violet-600 dark:hover:text-violet-300"
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleParticipant(u.id)}
                    aria-label={`Удалить ${u.displayName}`}
                    title={`Удалить ${u.displayName}`}
                    className="flex h-7 w-6 sm:w-7 items-center justify-center rounded-lg text-fg-dim/75 transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {shownEmails.map((email) => {
            const rn = externalNames[email.toLowerCase()];
            const isOpt = optionalEmailSet.has(email.toLowerCase());
            return (
              <div
                key={email}
                data-testid={`meeting-modal-external-chip-${email}`}
                className="group flex h-[42px] items-center justify-between gap-2 px-3 transition hover:bg-tint/60"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">
                    <Mail className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-fg">{rn || email}</div>
                    {rn && <div className="truncate text-[10.5px] text-fg-muted">{email}</div>}
                  </div>
                  <span className="hidden sm:inline-flex shrink-0 items-center rounded-md border border-cyan-500/30 bg-cyan-500/12 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300">
                    {exchangeConnected ? "Outlook" : "Внешний"}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid={`meeting-modal-external-toggle-optional-${email}`}
                    aria-pressed={isOpt}
                    aria-label={
                      isOpt
                        ? `Сделать ${email} обязательным участником`
                        : `Сделать ${email} необязательным участником`
                    }
                    title={
                      isOpt
                        ? "Необязательный участник — нажмите, чтобы сделать обязательным"
                        : "Обязательный участник — нажмите, чтобы сделать необязательным"
                    }
                    onClick={() => onToggleExternalOptional(email)}
                    className={`inline-flex h-7 w-[64px] items-center justify-center rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                      isOpt
                        ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
                        : "border-line bg-surface-subtle/80 text-fg-secondary hover:border-amber-500/35 hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-300"
                    }`}
                  >
                    {isOpt ? "Необяз." : "Обязат."}
                  </button>
                  <span aria-hidden="true" className="h-7 w-7 shrink-0" />
                  <button
                    type="button"
                    onClick={() => onRemoveExternalEmail(email)}
                    aria-label={`Удалить ${email}`}
                    title={`Удалить ${email}`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-dim/75 transition hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {(hiddenInvitees > 0 || (listExpanded && totalInvitees > 2)) && (
          <button
            type="button"
            data-testid="meeting-modal-participants-expand-btn"
            onClick={() => setListExpanded((v) => !v)}
            className="flex h-7 w-full items-center justify-center border-t border-line/60 bg-surface-subtle/60 px-3 text-[11px] font-medium text-accent transition hover:bg-surface-hover cursor-pointer"
          >
            {listExpanded ? "Свернуть список" : `Показать всех участников (+${hiddenInvitees})`}
          </button>
        )}
      </div>
    </section>
  );
}
