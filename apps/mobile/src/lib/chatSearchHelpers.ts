import {
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  findQuickSearchContacts,
  type GlobalSearchMessageDTO,
  type PublicUser,
} from "@lsm/shared/client";
import type { Dispatch, SetStateAction } from "react";

export interface InChatSearchMode {
  active: boolean;
  useGlobalEndpoint: boolean;
  conversationId?: string;
}

export interface InChatSearchProps {
  open: boolean;
  query: string;
  results: ChatMessageDTO[];
  globalResults?: GlobalSearchMessageDTO[];
  attachmentsOnly?: boolean;
  onlyCurrentChat?: boolean;
  canSearchAllChats?: boolean;
  activeIdx: number;
  searching: boolean;
  error?: string | null;
  onChangeQuery: (q: string) => void;
  onToggleAttachmentsOnly?: () => void;
  onToggleOnlyCurrentChat?: () => void;
  onStep: (delta: -1 | 1) => void;
  onSelectResult: (id: string, idx: number) => void;
  onSelectGlobalResult?: (conversationId: string, msgId: string) => void;
  onClose: () => void;
}

/** Resolves whether chat search queries the active feed or the global cross-chat/attachment index. */
export function resolveInChatSearchMode(opts: {
  query: string;
  attachmentsOnly: boolean;
  onlyCurrentChat: boolean;
  conversationId: string;
}): InChatSearchMode {
  const active = opts.query.trim().length > 0 || opts.attachmentsOnly;
  if (!active) {
    return { active: false, useGlobalEndpoint: false };
  }
  return {
    active: true,
    useGlobalEndpoint: !opts.onlyCurrentChat || opts.attachmentsOnly,
    conversationId: opts.onlyCurrentChat ? opts.conversationId : undefined,
  };
}

export function buildInChatSearchProps(p: {
  rt: {
    searchOpen: boolean;
    searchQuery: string;
    setSearchQuery: Dispatch<SetStateAction<string>>;
    searchAttachmentsOnly: boolean;
    setSearchAttachmentsOnly: Dispatch<SetStateAction<boolean>>;
    searchOnlyCurrentChat: boolean;
    setSearchOnlyCurrentChat: Dispatch<SetStateAction<boolean>>;
    searchResults: ChatMessageDTO[];
    globalSearchResults: GlobalSearchMessageDTO[];
    searchIdx: number;
    searching: boolean;
    searchError?: string | null;
    stepSearch: (delta: -1 | 1) => void;
    selectSearchResult: (msgId: string, index: number) => void;
  };
  conversationId: string;
  conversations: readonly ConversationSummaryDTO[];
  canSearchAllChats: boolean;
  jumpToMessage: (id: string) => Promise<void>;
  onSelectConversation?: (conv: ConversationSummaryDTO) => void;
  closeSearch: () => void;
}): InChatSearchProps {
  const { rt } = p;
  return {
    open: rt.searchOpen,
    query: rt.searchQuery,
    results: rt.searchResults,
    globalResults: rt.globalSearchResults,
    attachmentsOnly: rt.searchAttachmentsOnly,
    onlyCurrentChat: rt.searchOnlyCurrentChat,
    canSearchAllChats: p.canSearchAllChats,
    activeIdx: rt.searchIdx,
    searching: rt.searching,
    error: rt.searchError ?? null,
    onChangeQuery: rt.setSearchQuery,
    onToggleAttachmentsOnly: () => rt.setSearchAttachmentsOnly((v) => !v),
    onToggleOnlyCurrentChat: () => rt.setSearchOnlyCurrentChat((v) => !v),
    onStep: rt.stepSearch,
    onSelectResult: rt.selectSearchResult,
    onSelectGlobalResult: (convId, msgId) => {
      if (convId === p.conversationId) {
        void p.jumpToMessage(msgId);
        return;
      }
      const target = p.conversations.find((c) => c.id === convId);
      if (!target) return;
      p.closeSearch();
      p.onSelectConversation?.(target);
    },
    onClose: p.closeSearch,
  };
}

const MOBILE_QUICK_SEARCH_CONTACTS_LIMIT = 15;

/**
 * Finds directory contacts matching the Mobile Chats quick search, excluding self, guests,
 * AI agents, and contacts whose DM is already shown in matchedConversations.
 */
export function getMobileQuickSearchContacts(opts: {
  users: readonly PublicUser[];
  query: string;
  currentUserId: string;
  matchedConversations: readonly ConversationSummaryDTO[];
  isGuest: boolean;
  hasAttachmentOnly: boolean;
}): PublicUser[] {
  return findQuickSearchContacts({
    users: opts.users,
    query: opts.query,
    currentUserId: opts.currentUserId,
    matchedConversations: opts.matchedConversations,
    disabled: opts.isGuest || opts.hasAttachmentOnly,
    limit: MOBILE_QUICK_SEARCH_CONTACTS_LIMIT,
  });
}

/**
 * Returns true when ChatsScreen should display the empty state (no archived chats, no global
 * messages, and no quick-search contact matches).
 */
export function shouldShowChatsListEmptyState(opts: {
  hasAttachmentOnly: boolean;
  archivedCount: number;
  globalMessagesCount: number;
  quickSearchContactsCount: number;
}): boolean {
  return (
    (opts.hasAttachmentOnly || opts.archivedCount === 0) &&
    opts.globalMessagesCount === 0 &&
    opts.quickSearchContactsCount === 0
  );
}
