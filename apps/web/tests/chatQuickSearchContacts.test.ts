import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationSummaryDTO, PublicUser } from "@lsm/shared/client";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// tsx uses classic JSX runtime in Node unit tests when tsconfig jsx=react-jsx is outside Vite.
Object.assign(globalThis, { React });

const [{ getSidebarQuickSearchContacts }, { ChatSidebarChatsBody }] = await Promise.all([
  import("../src/components/app/ChatSidebarContactsSection.js"),
  import("../src/components/app/ChatSidebarSections.js"),
]);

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

test("getSidebarQuickSearchContacts finds first-time colleagues when no chats match", () => {
  const users = [
    makeUser({ id: "me", displayName: "Роман Текущий" }),
    makeUser({ id: "u-new", displayName: "Елена Соколова", jobTitle: "Менеджер" }),
    makeUser({ id: "u-existing", displayName: "Елена Смирнова" }),
  ];

  const found = getSidebarQuickSearchContacts({
    users,
    query: "Соколова",
    currentUserId: "me",
    matchedConversations: [],
    isExternalUser: false,
  });

  assert.deepEqual(
    found.map((u) => u.id),
    ["u-new"],
  );
});

test("getSidebarQuickSearchContacts omits contacts already shown as DM in chat results and blocks guests", () => {
  const users = [
    makeUser({ id: "me", displayName: "Елена Своя" }),
    makeUser({ id: "u-existing", displayName: "Елена Смирнова" }),
    makeUser({ id: "u-new", displayName: "Елена Соколова", tags: ["Продажи"] }),
  ];

  const employeeRes = getSidebarQuickSearchContacts({
    users,
    query: "Елена",
    currentUserId: "me",
    matchedConversations: [makeDmConv("c-1", "u-existing", "Елена Смирнова")],
    isExternalUser: false,
  });
  assert.deepEqual(
    employeeRes.map((u) => u.id),
    ["u-new"],
  );

  const guestRes = getSidebarQuickSearchContacts({
    users,
    query: "Елена",
    currentUserId: "me",
    matchedConversations: [],
    isExternalUser: true,
  });
  assert.deepEqual(guestRes, []);
});

test("ChatSidebarChatsBody shows contacts-to-start-chat fallback when no chats match and EmptyState only when nothing matches", () => {
  const baseProps = {
    compact: false,
    normSearch: "соколова",
    activeFolder: null,
    isExternalUser: false,
    pinnedInView: [] as ConversationSummaryDTO[],
    unpinnedInView: [] as ConversationSummaryDTO[],
    archivedInView: [] as ConversationSummaryDTO[],
    pinReorderMode: false,
    isArchiveOpen: true,
    archiveUnreadCount: 0,
    contactBusyUserId: null,
    renderConvItem: (c: ConversationSummaryDTO) => createElement("li", { key: c.id }, c.title),
    onClearSearch: () => {},
    onExpandChatList: () => {},
    onEditActiveFolder: () => {},
    onOpenNewDm: () => {},
    onTogglePinReorder: () => {},
    onToggleArchive: () => {},
    onStartDmFromSearch: () => {},
  };

  const contact = makeUser({
    id: "u-new",
    displayName: "Елена Соколова",
    jobTitle: "Менеджер",
    email: "sokolova@company.test",
  });

  // Case 1: 0 chats matched, 1 contact matched -> show contacts fallback with hint, no "Ничего не найдено".
  const onlyContactsHtml = renderToStaticMarkup(
    createElement(ChatSidebarChatsBody, {
      ...baseProps,
      quickSearchContacts: [contact],
    }),
  );
  assert.match(onlyContactsHtml, /sidebar-search-contacts-section/);
  assert.match(onlyContactsHtml, /sidebar-search-contacts-hint/);
  assert.match(onlyContactsHtml, /sidebar-search-contact-u-new/);
  assert.match(onlyContactsHtml, /Елена Соколова/);
  assert.match(onlyContactsHtml, /Начать чат/);
  assert.doesNotMatch(onlyContactsHtml, /Ничего не найдено/);

  // Case 2: 1 chat matched + 1 contact matched -> show both chat and contacts section without "not found" hint.
  const bothHtml = renderToStaticMarkup(
    createElement(ChatSidebarChatsBody, {
      ...baseProps,
      unpinnedInView: [makeDmConv("c-1", "u-existing", "Елена Смирнова")],
      quickSearchContacts: [contact],
    }),
  );
  assert.match(bothHtml, /Елена Смирнова/);
  assert.match(bothHtml, /sidebar-search-contacts-section/);
  assert.doesNotMatch(bothHtml, /sidebar-search-contacts-hint/);

  // Case 3: 0 chats and 0 contacts matched -> show EmptyState.
  const emptyHtml = renderToStaticMarkup(
    createElement(ChatSidebarChatsBody, {
      ...baseProps,
      quickSearchContacts: [],
    }),
  );
  assert.match(emptyHtml, /Ничего не найдено/);
  assert.doesNotMatch(emptyHtml, /sidebar-search-contacts-section/);
});
