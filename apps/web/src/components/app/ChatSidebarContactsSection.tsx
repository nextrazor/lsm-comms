import {
  type ConversationSummaryDTO,
  findQuickSearchContacts,
  formatQuickSearchContactSubtitle,
  type PublicUser,
} from "@lsm/shared/client";
import { Loader2, MessageSquarePlus, Users } from "lucide-react";
import { useUserPresence } from "../../lib/workspaceLiveStore";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";

const SIDEBAR_QUICK_SEARCH_CONTACTS_LIMIT = 15;

export function getSidebarQuickSearchContacts(opts: {
  users: readonly PublicUser[];
  query: string;
  currentUserId: string;
  matchedConversations: readonly ConversationSummaryDTO[];
  isExternalUser: boolean;
}): PublicUser[] {
  return findQuickSearchContacts({
    users: opts.users,
    query: opts.query,
    currentUserId: opts.currentUserId,
    matchedConversations: opts.matchedConversations,
    disabled: opts.isExternalUser,
    limit: SIDEBAR_QUICK_SEARCH_CONTACTS_LIMIT,
  });
}

function SidebarContactSearchRow({
  contact,
  compact,
  busy,
  disabled,
  onStartDm,
}: {
  contact: PublicUser;
  compact: boolean;
  busy: boolean;
  disabled: boolean;
  onStartDm: (userId: string) => void;
}) {
  const presence = useUserPresence(contact.id);
  const subtitle = formatQuickSearchContactSubtitle(contact);

  if (compact) {
    return (
      <li className="flex justify-center">
        <button
          type="button"
          data-testid={`sidebar-search-contact-${contact.id}`}
          disabled={disabled}
          onClick={() => onStartDm(contact.id)}
          title={`Начать чат: ${contact.displayName}`}
          aria-label={`Начать чат с ${contact.displayName}`}
          className="relative flex h-[52px] w-[52px] items-center justify-center rounded-2xl text-fg transition hover:bg-surface-elevated disabled:opacity-60"
        >
          <UserAvatar
            displayName={contact.displayName}
            avatarUrl={contact.avatarUrl}
            size="lg"
            presenceStatus={presence?.status ?? null}
          />
          <span
            aria-hidden="true"
            className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white ring-2 ring-surface"
          >
            {busy ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <MessageSquarePlus className="h-2.5 w-2.5" />
            )}
          </span>
        </button>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        data-testid={`sidebar-search-contact-${contact.id}`}
        disabled={disabled}
        onClick={() => onStartDm(contact.id)}
        className="group flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-fg transition hover:bg-surface-elevated disabled:opacity-60"
      >
        <UserAvatar
          displayName={contact.displayName}
          avatarUrl={contact.avatarUrl}
          size="lg"
          presenceStatus={presence?.status ?? null}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-fg">{contact.displayName}</span>
            <StatusEmojiBadge
              emoji={contact.statusEmoji}
              statusText={contact.statusText}
              className="shrink-0 text-xs"
            />
          </div>
          <p className="truncate text-xs text-fg-muted">{subtitle}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent transition group-hover:bg-accent group-hover:text-white">
          {busy ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
          )}
          <span>Начать чат</span>
        </span>
      </button>
    </li>
  );
}

interface ChatSidebarContactsSectionProps {
  contacts: PublicUser[];
  noChatsFound: boolean;
  compact: boolean;
  busyUserId: string | null;
  onStartDm: (userId: string) => void;
}

/**
 * Renders matching directory contacts inside the Chats sidebar quick search so users can start a
 * first-time 1-on-1 conversation directly without switching to the Contacts tab.
 */
export function ChatSidebarContactsSection({
  contacts,
  noChatsFound,
  compact,
  busyUserId,
  onStartDm,
}: ChatSidebarContactsSectionProps) {
  if (contacts.length === 0) return null;

  return (
    <div
      data-testid="sidebar-search-contacts-section"
      className={noChatsFound ? "pt-1" : "mt-2 border-t border-line pt-1.5"}
    >
      {!compact && (
        <div className="px-2.5 pb-1 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
              <Users className="h-3 w-3 text-accent" aria-hidden="true" />
              Из контактов ({contacts.length})
            </span>
          </div>
          {noChatsFound && (
            <p
              data-testid="sidebar-search-contacts-hint"
              className="mt-0.5 text-[11px] text-fg-muted"
            >
              В чатах не найдено — выберите контакт, чтобы начать диалог
            </p>
          )}
        </div>
      )}
      <ul className={compact ? "space-y-1" : "space-y-0.5"}>
        {contacts.map((contact) => (
          <SidebarContactSearchRow
            key={contact.id}
            contact={contact}
            compact={compact}
            busy={busyUserId === contact.id}
            disabled={busyUserId !== null}
            onStartDm={onStartDm}
          />
        ))}
      </ul>
    </div>
  );
}
