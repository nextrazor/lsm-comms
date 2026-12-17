import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { Check, Plus, Search, Shield, Tag, Users, X } from "lucide-react";
import { useState } from "react";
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
  onToggleDept: () => void;
  onToggleEmail: () => void;
  onSearchChange: (value: string) => void;
  onToggleParticipant: (userId: string, asOptional?: boolean) => void;
  onToggleParticipantOptional: (userId: string) => void;
  onAddParticipants: (userIds: string[], asOptional?: boolean) => void;
  onAddExternalEmail: (email: string, contact?: ExchangeContactDTO, asOptional?: boolean) => void;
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
  onToggleDept,
  onToggleEmail,
  onSearchChange,
  onToggleParticipant,
  onToggleParticipantOptional,
  onAddParticipants,
  onAddExternalEmail,
  onToggleExternalOptional,
  onRemoveExternalEmail,
}: MeetingParticipantsSectionProps) {
  const [addAsOptional, setAddAsOptional] = useState(false);
  const optionalSet = new Set(optionalParticipantIds);
  const optionalEmailSet = new Set(optionalExternalEmails.map((e) => e.toLowerCase()));
  const optionalCount =
    selectedUsers.filter((u) => optionalSet.has(u.id)).length +
    extraEmails.filter((e) => optionalEmailSet.has(e.toLowerCase())).length;

  return (
    <section className="space-y-2 rounded-2xl border border-line bg-surface-subtle p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
          <Users className="h-3.5 w-3.5 text-accent" />
          <span>Участники ({participantIds.length + extraEmails.length + 1})</span>
          {optionalCount > 0 && (
            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-amber-400">
              опц.: {optionalCount}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="meeting-modal-optional-mode-toggle"
            aria-pressed={addAsOptional}
            onClick={() => setAddAsOptional((v) => !v)}
            title={
              addAsOptional
                ? "Новые участники добавляются как необязательные. Нажмите, чтобы добавлять как обязательных."
                : "Включить режим добавления необязательных (опциональных) участников"
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${addAsOptional ? "border-amber-500/50 bg-amber-500/15 text-amber-400" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
          >
            <span>{addAsOptional ? "Добавлять: опционально" : "+ Опционально"}</span>
          </button>
          {colleagues.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const el = document.querySelector<HTMLInputElement>(
                  '[data-testid="meeting-modal-participants-search"]',
                );
                el?.focus();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
            >
              <Users className="h-3 w-3 text-fg-muted" />
              <span>Справочник</span>
            </button>
          )}
          {availableTags.length > 0 && (
            <button
              type="button"
              data-testid="meeting-modal-departments-toggle"
              aria-expanded={deptOpen}
              onClick={onToggleDept}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${deptOpen ? "border-accent/40 bg-accent-soft text-accent" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
            >
              <Tag className="h-3 w-3" />
              <span>+ По отделу</span>
            </button>
          )}
          {!exchangeConnected && (
            <button
              type="button"
              data-testid="meeting-modal-email-toggle"
              aria-expanded={emailOpen || extraEmails.length > 0}
              onClick={onToggleEmail}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${emailOpen || extraEmails.length > 0 ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-500" : "border-line-strong bg-surface text-fg-secondary hover:bg-surface-hover"}`}
            >
              <span>+ По email</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-surface-elevated px-2.5 py-0.5 text-xs font-medium text-fg">
          <span>Вы</span>
          <span className="text-[10.5px] font-normal text-fg-secondary">· организатор</span>
        </span>
        {selectedUsers.map((u) => {
          const isMod = moderatorUserIds.includes(u.id);
          const isOpt = optionalSet.has(u.id);
          return (
            <span
              key={u.id}
              data-testid={`meeting-modal-selected-chip-${u.id}`}
              className={`inline-flex items-center gap-1 rounded-full border pl-2.5 pr-1 py-0.5 text-xs font-medium ${
                isOpt
                  ? "border-dashed border-amber-500/50 bg-amber-500/10 text-fg"
                  : isMod
                    ? "border-violet-500/45 bg-violet-500/15 text-fg"
                    : "border-accent/45 bg-accent-soft text-fg"
              }`}
            >
              {isMod && (
                <span title="Модератор встречи" className="inline-flex items-center">
                  <Shield className="h-3 w-3 text-violet-400" />
                </span>
              )}
              <span>{u.displayName}</span>
              <button
                type="button"
                data-testid={`meeting-modal-toggle-optional-${u.id}`}
                onClick={() => onToggleParticipantOptional(u.id)}
                title={
                  isOpt
                    ? "Необязательный участник — нажмите, чтобы сделать обязательным"
                    : "Сделать участника необязательным"
                }
                className={`rounded-full px-1.5 py-0 text-[10px] font-semibold transition ${
                  isOpt
                    ? "bg-amber-500/20 text-amber-400 hover:bg-amber-500/30"
                    : "bg-surface/70 text-fg-muted hover:bg-amber-500/15 hover:text-amber-400"
                }`}
              >
                {isOpt ? "Необяз." : "Опц."}
              </button>
              <button
                type="button"
                onClick={() => onToggleParticipant(u.id)}
                className="rounded-full p-0.5 text-fg-secondary hover:bg-accent/20 hover:text-fg"
                aria-label={`Удалить ${u.displayName}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        {extraEmails.map((email) => {
          const rn = externalNames[email.toLowerCase()];
          const isOpt = optionalEmailSet.has(email.toLowerCase());
          return (
            <span
              key={email}
              data-testid={`meeting-modal-external-chip-${email}`}
              className={`inline-flex items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-xs ${
                isOpt
                  ? "border-dashed border-amber-500/45 bg-amber-500/10 text-amber-400"
                  : "border-cyan-500/35 bg-cyan-500/15 text-cyan-500"
              }`}
            >
              <span className="truncate max-w-[200px]">{rn ? `${rn} (${email})` : email}</span>
              <span className="rounded bg-cyan-500/20 px-1 py-0 text-[9px] font-semibold text-cyan-400">
                Outlook
              </span>
              <button
                type="button"
                data-testid={`meeting-modal-external-toggle-optional-${email}`}
                onClick={() => onToggleExternalOptional(email)}
                title={
                  isOpt
                    ? "Необязательный участник — нажмите, чтобы сделать обязательным"
                    : "Сделать участника необязательным"
                }
                className={`rounded-full px-1.5 py-0 text-[10px] font-semibold transition ${
                  isOpt
                    ? "bg-amber-500/20 text-amber-400 hover:bg-amber-500/30"
                    : "bg-surface/70 text-fg-muted hover:bg-amber-500/15 hover:text-amber-400"
                }`}
              >
                {isOpt ? "Необяз." : "Опц."}
              </button>
              <button
                type="button"
                onClick={() => onRemoveExternalEmail(email)}
                className="rounded-full p-0.5 hover:bg-cyan-500/25"
                aria-label={`Удалить ${email}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
      </div>

      {deptOpen && availableTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {availableTags.slice(0, 12).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => {
                const m = users
                  .filter(
                    (u) =>
                      u.id !== currentUserId &&
                      u.tags?.some((t) => t.toLowerCase() === tag.toLowerCase()),
                  )
                  .map((u) => u.id);
                if (m.length) onAddParticipants(m, addAsOptional);
              }}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-110 ${getTagBadgeClass(tag)}`}
            >
              +{tag}
            </button>
          ))}
        </div>
      )}

      {(exchangeConnected || emailOpen || extraEmails.length > 0) && (
        <ExchangeContactChipInput
          token={token}
          exchangeConnected={exchangeConnected}
          users={users}
          currentUserId={currentUserId}
          selectedParticipantIds={participantIds}
          selectedEmails={extraEmails}
          onAddEmail={(email, contact) => onAddExternalEmail(email, contact, addAsOptional)}
          onSelectRegisteredUser={(uid) => onAddParticipants([uid], addAsOptional)}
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

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
        <input
          type="text"
          data-testid="meeting-modal-participants-search"
          value={participantSearch}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Поиск сотрудников по имени, email или тегу..."
          className="h-8 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
        />
      </div>

      {(() => {
        const hasSearch = Boolean(participantSearch.trim());
        const visibleColleagues = hasSearch
          ? [...colleagues].sort(
              (a, b) => Number(participantSet.has(b.id)) - Number(participantSet.has(a.id)),
            )
          : colleagues.filter((u) => !participantSet.has(u.id));
        if (visibleColleagues.length === 0) {
          return (
            <div className="py-1 text-center text-xs text-fg-muted">
              {colleagues.length === 0
                ? "Другие сотрудники не найдены"
                : "Все сотрудники из списка уже выбраны"}
            </div>
          );
        }
        if (!hasSearch) {
          const isServiceUser = (u: PublicUser) => {
            const name = u.displayName.trim();
            const email = (u.email ?? "").trim();
            return (
              /^(admin\b|svc[\s_-]|e2e[\s_-]|test[\s_-]|dbg\b|emp\d*\b|employee\b)/i.test(name) ||
              /\b(diag|mr|svc|e2e|bot|chk|comp|compress|check|probe|tmp|test|dbg|debug|demo|qa|emp\d*|employee|sec|audit|smoke)\b/i.test(
                name,
              ) ||
              /(audit|smoke|e2e|test|emp\d+|dbg|svc|probe|tmp)/i.test(email) ||
              /\d{6,}/.test(name)
            );
          };
          const prioritized = [...visibleColleagues].sort(
            (a, b) => Number(isServiceUser(a)) - Number(isServiceUser(b)),
          );
          const humanQuick = prioritized.filter((u) => !isServiceUser(u));
          const quickPool = humanQuick.length > 0 ? humanQuick : prioritized;
          const quickList = quickPool.slice(0, 3);
          const nameCounts = new Map<string, number>();
          for (const u of quickList) {
            const k = u.displayName.trim().toLowerCase();
            nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
          }
          return (
            <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
              <span className="shrink-0 text-[11px] text-fg-muted">Быстро добавить:</span>
              {quickList.map((u) => {
                const isDup = (nameCounts.get(u.displayName.trim().toLowerCase()) ?? 0) > 1;
                const disambig = isDup ? (u.tags?.[0] ?? u.email?.split("@")[0] ?? "") : "";
                return (
                  <button
                    key={u.id}
                    type="button"
                    data-testid={`meeting-modal-participant-${u.id}`}
                    title={u.email ? `${u.displayName} · ${u.email}` : u.displayName}
                    onClick={() => onToggleParticipant(u.id, addAsOptional)}
                    className="inline-flex h-7 max-w-[180px] shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface pl-1 pr-2.5 text-xs font-medium text-fg-secondary hover:border-accent/45 hover:bg-surface-hover hover:text-fg transition"
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                    >
                      {getInitials(u.displayName)}
                    </span>
                    <span className="truncate">{u.displayName}</span>
                    {disambig && (
                      <span className="truncate text-[10px] font-normal text-fg-muted">
                        · {disambig}
                      </span>
                    )}
                    <Plus className="h-3 w-3 shrink-0 text-fg-muted" />
                  </button>
                );
              })}
            </div>
          );
        }
        return (
          <div className="rounded-xl border border-line/70 bg-canvas/35 p-1.5">
            <div className="lsm-scroll grid max-h-[124px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {visibleColleagues.map((u) => {
                const checked = participantSet.has(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    data-testid={`meeting-modal-participant-${u.id}`}
                    title={u.email ? `${u.displayName} · ${u.email}` : u.displayName}
                    onClick={() => onToggleParticipant(u.id, addAsOptional)}
                    className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-2.5 text-left transition ${checked ? "border-accent/45 bg-accent-soft text-fg" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover"}`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[9px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                      >
                        {getInitials(u.displayName)}
                      </div>
                      <span className="truncate text-xs font-medium text-fg">{u.displayName}</span>
                    </div>
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-accent bg-accent text-white" : "border-line-strong bg-transparent"}`}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}
    </section>
  );
}
