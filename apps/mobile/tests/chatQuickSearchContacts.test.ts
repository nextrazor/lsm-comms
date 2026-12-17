import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationSummaryDTO, PublicUser } from "@lsm/shared/client";
import {
  getMobileQuickSearchContacts,
  shouldShowChatsListEmptyState,
} from "../src/lib/chatSearchHelpers.js";

function makeUser(
  overrides: Partial<PublicUser> & { id: string; displayName: string },
): PublicUser {
  return {
    id: overrides.id,
    displayName: overrides.displayName,
    fullName: overrides.fullName ?? null,
    email: overrides.email ?? `${overrides.id}@company.test`,
    role: overrides.role ?? "employee",
    authProvider: overrides.authProvider ?? "local",
    tags: overrides.tags ?? [],
    avatarUrl: overrides.avatarUrl ?? null,
    jobTitle: overrides.jobTitle ?? null,
    phone: overrides.phone ?? null,
    address: overrides.address ?? null,
    bio: overrides.bio ?? null,
    statusText: overrides.statusText ?? null,
    statusEmoji: overrides.statusEmoji ?? null,
  };
}

function makeDmConv(id: string, peerUserId: string, title: string): ConversationSummaryDTO {
  return {
    id,
    type: "dm",
    title,
    description: null,
    avatarUrl: null,
    tags: [],
    peerUserId,
    peerUser: null,
    isPublic: false,
    isBroadcast: false,
    isExternalAllowed: false,
    hasExternalMember: false,
    myRole: "member",
    isPinned: false,
    pinOrder: null,
    isArchived: false,
    unreadCount: 0,
    memberCount: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastMessage: null,
  };
}

test("getMobileQuickSearchContacts finds colleagues to start DM and respects guest/attachment filters", () => {
  const users = [
    makeUser({ id: "me", displayName: "Дмитрий Свой" }),
    makeUser({ id: "u-existing", displayName: "Дмитрий Иванов" }),
    makeUser({ id: "u-new", displayName: "Дмитрий Волков", jobTitle: "QA", tags: ["QA"] }),
  ];

  // Finds new contact when no chats match
  assert.deepEqual(
    getMobileQuickSearchContacts({
      users,
      query: "Волков",
      currentUserId: "me",
      matchedConversations: [],
      isGuest: false,
      hasAttachmentOnly: false,
    }).map((u) => u.id),
    ["u-new"],
  );

  // Excludes contact whose DM is already in matched chats
  assert.deepEqual(
    getMobileQuickSearchContacts({
      users,
      query: "Дмитрий",
      currentUserId: "me",
      matchedConversations: [makeDmConv("c-1", "u-existing", "Дмитрий Иванов")],
      isGuest: false,
      hasAttachmentOnly: false,
    }).map((u) => u.id),
    ["u-new"],
  );

  // Disabled when guest or attachment-only filter is active
  assert.deepEqual(
    getMobileQuickSearchContacts({
      users,
      query: "Волков",
      currentUserId: "me",
      matchedConversations: [],
      isGuest: true,
      hasAttachmentOnly: false,
    }),
    [],
  );
  assert.deepEqual(
    getMobileQuickSearchContacts({
      users,
      query: "Волков",
      currentUserId: "me",
      matchedConversations: [],
      isGuest: false,
      hasAttachmentOnly: true,
    }),
    [],
  );
});

test("shouldShowChatsListEmptyState hides empty state when quick-search contacts are found", () => {
  assert.equal(
    shouldShowChatsListEmptyState({
      hasAttachmentOnly: false,
      archivedCount: 0,
      globalMessagesCount: 0,
      quickSearchContactsCount: 1,
    }),
    false,
  );
  assert.equal(
    shouldShowChatsListEmptyState({
      hasAttachmentOnly: false,
      archivedCount: 0,
      globalMessagesCount: 0,
      quickSearchContactsCount: 0,
    }),
    true,
  );
  assert.equal(
    shouldShowChatsListEmptyState({
      hasAttachmentOnly: true,
      archivedCount: 2,
      globalMessagesCount: 0,
      quickSearchContactsCount: 0,
    }),
    true,
  );
});
