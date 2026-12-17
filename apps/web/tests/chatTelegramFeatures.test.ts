import assert from "node:assert/strict";
import test from "node:test";
import {
  type ActiveGroupVideoChatDTO,
  applyTopicPreferences,
  BANNED_MEMBERS_HEADING,
  BANNED_MEMBERS_HINT,
  type ConversationBanDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  canPinForAllInConversation,
  canShowMessageAction,
  canUserBulkDeleteMessages,
  formatBanMeta,
  formatGroupHeaderSubtitle,
  formatInviteSheetCopy,
  formatUnreadBadge,
  formatVideoChatBanner,
  getLiveVideoChat,
  getTopicPermissions,
  isBotApiUser,
  isBuiltInBotUsername,
  isInGroupVideoChat,
  isPlushkinDm,
  isTopicMuted,
  isTopicWritableForUser,
  nextTopicMutedUntil,
  patchConversationList,
  resolveJumpTopicId,
  resolveTopicsBackTarget,
  TOPIC_FOREVER_MUTE_ISO,
  toComposerBotCommands,
  upsertTopic,
} from "@lsm/shared/client";
import { DEFAULT_BOT_FORM_PUBLIC } from "../src/components/chat/ChatBotEditorForm";
import {
  applyViewedMessageNotify,
  removeBan,
  resolveCallButtonAction,
  sumTopicUnread,
} from "../src/lib/chatTelegramHelpers";
import { resolveInAppInviteCode } from "../src/lib/inviteLinkIntercept";
import { countUnreadChats } from "../src/lib/uiHelpers";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const iso = (offsetMin: number) => new Date(NOW + offsetMin * 60_000).toISOString();

function topic(id: string, over: Partial<ConversationTopicDTO> = {}): ConversationTopicDTO {
  return {
    id,
    conversationId: "g1",
    title: `Тема ${id}`,
    iconEmoji: "💬",
    iconColor: "#3b82f6",
    isGeneral: false,
    isPinned: false,
    isClosed: false,
    createdById: "u1",
    unreadCount: 0,
    messageCount: 0,
    lastMessage: null,
    lastMessageAt: null,
    createdAt: iso(-600),
    updatedAt: iso(-600),
    ...over,
  };
}

test("resolveInAppInviteCode intercepts only same-origin /join links", () => {
  const origin = "https://comms.example";
  assert.equal(resolveInAppInviteCode("https://comms.example/join/Ab_12-xy", origin), "Ab_12-xy");
  assert.equal(resolveInAppInviteCode("/join/Ab_12-xy/", origin), "Ab_12-xy");
  assert.equal(resolveInAppInviteCode("https://evil.example/join/Ab_12-xy", origin), null);
  assert.equal(resolveInAppInviteCode("https://comms.example/chats/Ab_12-xy", origin), null);
  assert.equal(resolveInAppInviteCode("https://comms.example/join/abc", origin), null);
});

test("ChatBotEditorForm defaults new bots to private (isPublic = false) and built-in bots stay locked", () => {
  assert.equal(DEFAULT_BOT_FORM_PUBLIC, false);
  assert.equal(isBuiltInBotUsername("plushkin"), true);
  assert.equal(isBuiltInBotUsername("Helper_Bot"), true);
  assert.equal(isBuiltInBotUsername("release_bot"), false);
});

test("formatInviteSheetCopy surfaces cooldown/invalid reasons before submit", () => {
  const cooldown = formatInviteSheetCopy({
    conversationType: "group",
    requiresApproval: true,
    alreadyMember: false,
    valid: true,
    reason: "Повторная заявка доступна через 24 ч",
  });
  assert.equal(cooldown.canSubmit, false);
  assert.equal(cooldown.disabledReason, "Повторная заявка доступна через 24 ч");
  assert.equal(cooldown.cancelLabel, "Отмена");

  const ok = formatInviteSheetCopy({
    conversationType: "channel",
    requiresApproval: false,
    alreadyMember: false,
    valid: true,
  });
  assert.equal(ok.canSubmit, true);
  assert.equal(ok.disabledReason, null);
  assert.equal(ok.submitLabel, "Подписаться");
});

test("canPinForAllInConversation matches backend rules for dm, channel and closed forum topics", () => {
  assert.equal(canPinForAllInConversation("dm", "member", "employee", false), true);
  assert.equal(canPinForAllInConversation("channel", "member", "employee", true), false);
  assert.equal(canPinForAllInConversation("channel", "moderator", "employee", false), true);
  assert.equal(canPinForAllInConversation("group", "member", "employee", false), false);
  assert.equal(canPinForAllInConversation("group", "member", "employee", true), true);
  assert.equal(canPinForAllInConversation("group", "moderator", "employee", false), true);
});

test("bot commands flatten posting enabled bots for the Web composer", () => {
  const commands = toComposerBotCommands([
    {
      username: "release_bot",
      kind: "webhook",
      hasWebhook: true,
      isEnabled: true,
      canPost: true,
      commands: [{ command: "/deploy", description: "Выкатить релиз" }],
    },
    {
      username: "muted_bot",
      kind: "webhook",
      hasWebhook: true,
      isEnabled: true,
      canPost: false,
      commands: [{ command: "/hidden", description: "x" }],
    },
    {
      username: "paused_bot",
      kind: "webhook",
      hasWebhook: true,
      isEnabled: false,
      canPost: true,
      commands: [{ command: "/paused", description: "x" }],
    },
    {
      username: "helper_bot",
      kind: "api",
      hasWebhook: false,
      isEnabled: true,
      canPost: true,
      commands: [{ command: "/help", description: "Справка" }],
    },
  ]);
  assert.deepEqual(
    commands.map((c) => `${c.botUsername}${c.command}`),
    ["release_bot/deploy", "helper_bot/help"],
  );
});

function videoChat(over: Partial<ActiveGroupVideoChatDTO> = {}): ActiveGroupVideoChatDTO {
  return {
    id: "vc1",
    conversationId: "g1",
    callSessionId: "call-1",
    title: "Видеочат",
    startedById: "u1",
    startedByName: "Анна",
    withVideo: true,
    status: "active",
    participantCount: 3,
    participants: [],
    startedAt: iso(-5),
    ...over,
  };
}

test("live video chat helpers detect the active session and membership", () => {
  assert.equal(getLiveVideoChat(null), null);
  assert.equal(getLiveVideoChat(videoChat({ status: "ended" })), null);
  assert.equal(getLiveVideoChat(videoChat())?.id, "vc1");
  assert.equal(isInGroupVideoChat(videoChat(), "call-1"), true);
  assert.equal(isInGroupVideoChat(videoChat(), "other-call"), false);
  assert.equal(isInGroupVideoChat(videoChat({ status: "ended" }), "call-1"), false);
  assert.equal(isInGroupVideoChat(videoChat(), null), false);
});

test("patchConversationList patches one row immutably and skips unknown ids", () => {
  const rows = [
    { id: "g1", botCount: 0 },
    { id: "g2", botCount: 1 },
  ] as ConversationSummaryDTO[];
  const live = videoChat();
  const next = patchConversationList(rows, "g1", { activeVideoChat: live, botCount: 2 });
  assert.notEqual(next, rows);
  assert.equal(next[0]?.activeVideoChat, live);
  assert.equal(next[0]?.botCount, 2);
  assert.equal(next[1], rows[1], "untouched rows keep identity");
  assert.equal(rows[0]?.botCount, 0, "input is not mutated");
  assert.equal(patchConversationList(rows, "missing", { botCount: 9 }), rows);
  const fn = patchConversationList(rows, "g2", (c) => ({ botCount: (c.botCount ?? 0) + 1 }));
  assert.equal(fn[1]?.botCount, 2);
});

test("resolveTopicsBackTarget implements Topic -> Topics list -> Chats list on mobile", () => {
  assert.equal(
    resolveTopicsBackTarget({ isMobile: true, topicsEnabled: true, activeTopicId: "t1" }),
    "topics-list",
  );
  assert.equal(
    resolveTopicsBackTarget({ isMobile: true, topicsEnabled: true, activeTopicId: null }),
    "chats-list",
  );
  assert.equal(
    resolveTopicsBackTarget({ isMobile: false, topicsEnabled: true, activeTopicId: "t1" }),
    "chats-list",
  );
  assert.equal(
    resolveTopicsBackTarget({ isMobile: true, topicsEnabled: false, activeTopicId: "t1" }),
    "chats-list",
  );
});

test("formatGroupHeaderSubtitle uses Russian plurals and a single · separator", () => {
  assert.equal(formatGroupHeaderSubtitle(5), "5 участников");
  assert.equal(formatGroupHeaderSubtitle(1, 0), "1 участник");
  assert.equal(formatGroupHeaderSubtitle(3, 2), "3 участника · 2 бота");
  assert.equal(formatGroupHeaderSubtitle(21, 1), "21 участник · 1 бот");
});

test("Bot API DMs are bot chats, not the Plushkin assistant", () => {
  const bot = { role: "ai_agent", email: "bot.helper_bot@bots.lsm.local" };
  const plushkin = { role: "ai_agent", email: "plushkin@ai.lsm.local" };
  assert.equal(isBotApiUser(bot), true);
  assert.equal(isBotApiUser(plushkin), false);
  assert.equal(isBotApiUser({ role: "employee", email: "bot.x@bots.lsm.local" }), false);
  assert.equal(isBotApiUser(null), false);
  assert.equal(isPlushkinDm({ type: "dm", peerUser: plushkin }), true);
  assert.equal(isPlushkinDm({ type: "dm", peerUser: bot }), false);
  assert.equal(isPlushkinDm({ type: "group", peerUser: plushkin }), false);
});

test("countUnreadChats counts unread or marked chats outside the archive", () => {
  const rows = [
    { id: "a", unreadCount: 4 },
    { id: "b", unreadCount: 0, markedUnread: true },
    { id: "c", unreadCount: 0 },
    { id: "d", unreadCount: 7, isArchived: true },
  ] as ConversationSummaryDTO[];
  assert.equal(countUnreadChats(rows), 2);
  assert.equal(countUnreadChats([]), 0);
});

test("closed topics block reply and edit actions for regular members but allow moderators", () => {
  const closed = topic("closed", { isClosed: true });
  const open = topic("open", { isClosed: false });
  const memberPerms = getTopicPermissions({ memberRole: "member", canPost: true });
  const modPerms = getTopicPermissions({ memberRole: "moderator", canPost: true });
  const memberCanPostClosed = isTopicWritableForUser(closed, memberPerms, true);
  const modCanPostClosed = isTopicWritableForUser(closed, modPerms, true);
  assert.equal(memberCanPostClosed, false);
  assert.equal(modCanPostClosed, true);
  assert.equal(isTopicWritableForUser(open, memberPerms, true), true);
  assert.equal(isTopicWritableForUser(open, modPerms, false), false);

  const sample = {
    type: "text" as const,
    senderId: "me",
    content: "Привет",
    deletedAt: null,
    threadRootId: null,
  };
  assert.equal(
    canShowMessageAction("reply", sample, {
      currentUserId: "me",
      canPost: memberCanPostClosed,
      canModerate: false,
      isEmployee: true,
    }),
    false,
  );
  assert.equal(
    canShowMessageAction("edit", sample, {
      currentUserId: "me",
      canPost: memberCanPostClosed,
      canModerate: false,
      isEmployee: true,
    }),
    false,
  );
  assert.equal(
    canShowMessageAction("reply", sample, {
      currentUserId: "me",
      canPost: modCanPostClosed,
      canModerate: true,
      isEmployee: true,
    }),
    true,
  );
});

test("ban UI helpers use shared headings/meta without leading middot and remove bans immutably", () => {
  const bans: ConversationBanDTO[] = [
    {
      userId: "u1",
      displayName: "Борис",
      email: "boris@example.test",
      avatarUrl: null,
      bannedAt: "2026-12-16T10:00:00.000Z",
      bannedById: "admin1",
      bannedByName: "Анна",
    },
    {
      userId: "u2",
      displayName: "Вера",
      email: null,
      avatarUrl: null,
      bannedAt: "not-a-date",
      bannedById: null,
      bannedByName: null,
    },
  ];
  assert.ok(BANNED_MEMBERS_HEADING.length > 0);
  assert.ok(BANNED_MEMBERS_HINT.length > 0);
  const meta = formatBanMeta(bans[0]!);
  assert.ok(meta.dateLabel.length > 0);
  assert.equal(meta.actorLabel, "удалил(а) Анна");
  assert.doesNotMatch(meta.actorLabel ?? "", /^·/);
  assert.deepEqual(formatBanMeta(bans[1]!), { dateLabel: "", actorLabel: null });
  const after = removeBan(bans, "u1");
  assert.deepEqual(
    after.map((b) => b.userId),
    ["u2"],
  );
  assert.equal(bans.length, 2);
});

test("formatVideoChatBanner formats organizer-first subtitle and Russian participant plurals", () => {
  assert.deepEqual(
    formatVideoChatBanner({ title: "  ", startedByName: "Анна", participantCount: 0 }),
    {
      title: "Видеочат",
      subtitle: "Организатор: Анна · ожидание участников",
      liveLabel: "В эфире",
    },
  );
  assert.deepEqual(
    formatVideoChatBanner({ title: "Стендап", startedByName: "Анна", participantCount: 2 }),
    {
      title: "Стендап",
      subtitle: "Организатор: Анна · 2 участника",
      liveLabel: "В эфире",
    },
  );
  assert.equal(
    formatVideoChatBanner({ title: "Чат", startedByName: null, participantCount: 5 }).subtitle,
    "5 участников",
  );
});

test("canUserBulkDeleteMessages allows moderators any live message and employees only own", () => {
  const own = { senderId: "me", deletedAt: null, type: "text" as const };
  const other = { senderId: "u2", deletedAt: null, type: "text" as const };
  const sys = { senderId: "me", deletedAt: null, type: "system" as const };
  assert.equal(canUserBulkDeleteMessages([], "me", true), false);
  assert.equal(canUserBulkDeleteMessages([own], undefined, false), false);
  assert.equal(canUserBulkDeleteMessages([own], "me", false), true);
  assert.equal(canUserBulkDeleteMessages([own, other], "me", false), false);
  assert.equal(canUserBulkDeleteMessages([own, sys], "me", false), false);
  assert.equal(canUserBulkDeleteMessages([own, other], "me", true), true);
  assert.equal(canUserBulkDeleteMessages([{ ...other, deletedAt: iso(0) }], "me", true), false);
});

test("resolveCallButtonAction routes groups to drop-in audio chat and hides button for guests", () => {
  assert.equal(resolveCallButtonAction("dm", true), "direct");
  assert.equal(resolveCallButtonAction("dm", false), "direct");
  assert.equal(resolveCallButtonAction("group", true), "group_audio");
  assert.equal(resolveCallButtonAction("group", false), null);
  assert.equal(resolveCallButtonAction("channel", true), null);
  assert.equal(resolveCallButtonAction(undefined, true), null);
});

test("forum helpers preserve unread count on viewed notify, sum topic unreads and resolve jump topic", () => {
  const forum = {
    id: "g1",
    type: "group",
    topicsEnabled: true,
    unreadCount: 3,
    markedUnread: true,
  } as ConversationSummaryDTO;
  const plain = { ...forum, topicsEnabled: false };
  const notify = { messageId: "m2", senderName: "Борис", preview: "Hi", createdAt: iso(0) };
  assert.equal(applyViewedMessageNotify(forum, notify).unreadCount, 3);
  assert.equal(applyViewedMessageNotify(plain, notify).unreadCount, 0);
  assert.equal(sumTopicUnread([topic("a", { unreadCount: 2 }), topic("b", { unreadCount: 4 })]), 6);
  const topics = [topic("gen", { isGeneral: true }), topic("rel")];
  assert.equal(resolveJumpTopicId(forum, { topicId: "rel" }, topics), "rel");
  assert.equal(resolveJumpTopicId(forum, { topicId: null }, topics), "gen");
  assert.equal(resolveJumpTopicId(plain, { topicId: "rel" }, topics), null);
  assert.equal(formatUnreadBadge(42), "42");
  assert.equal(formatUnreadBadge(999), "999");
  assert.equal(formatUnreadBadge(1000), "999+");
});

test("topic mute helpers toggle mute state and preserve per-user mutedUntil on broadcast updates", () => {
  const topics = [topic("gen", { isGeneral: true }), topic("rel", { unreadCount: 3 })];
  assert.equal(isTopicMuted(topics[1], NOW), false);
  const nextMuted = nextTopicMutedUntil(topics[1], NOW);
  assert.equal(nextMuted, TOPIC_FOREVER_MUTE_ISO);

  const afterMute = applyTopicPreferences(topics, "rel", nextMuted);
  assert.equal(isTopicMuted(afterMute[1], NOW), true);
  assert.equal(isTopicMuted(afterMute[0], NOW), false);
  assert.equal(nextTopicMutedUntil(afterMute[1], NOW), null);

  const afterBroadcast = upsertTopic(
    afterMute,
    topic("rel", { title: "Релизы (переименовано)", unreadCount: 0, mutedUntil: null }),
    true,
  );
  const rel = afterBroadcast.find((t) => t.id === "rel");
  assert.equal(rel?.title, "Релизы (переименовано)");
  assert.equal(rel?.unreadCount, 3);
  assert.equal(rel?.mutedUntil, TOPIC_FOREVER_MUTE_ISO);
});
