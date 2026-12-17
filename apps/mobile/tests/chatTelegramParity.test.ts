import assert from "node:assert/strict";
import test from "node:test";
import {
  type ActiveGroupVideoChatDTO,
  CHAT_QUICK_REACTIONS,
  type ChatMessageDTO,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  canPinForAllInConversation,
  getTopicPermissions,
  MESSAGE_ACTION_LABELS,
  MESSAGE_ACTION_ORDER,
  type MessageActionContext,
  shouldCommitSwipeReply,
} from "@lsm/shared/client";
import { resolvePostEditComposerState } from "../src/components/chat/composerFormattingHelpers.ts";
import { resolveInChatSearchMode } from "../src/lib/chatSearchHelpers.ts";
import {
  cancelDeferredOpenEmojiPack,
  emitOpenEmojiPack,
  emitOpenEmojiPackDeferred,
  type MobileOpenEmojiPackTarget,
  subscribeOpenEmojiPack,
} from "../src/lib/emojiPackEvents.ts";
import { shouldShowLightboxBottomBar } from "../src/lib/imageLightboxMath.ts";
import {
  buildMemberActionSheetItems,
  buildMuteActionSheetItems,
  buildRoleActionSheetItems,
} from "../src/lib/memberModerationActions.ts";
import {
  buildComposerDraftKey,
  buildEndVideoChatConfirm,
  buildMessageMenuActions,
  buildTopicMenuActions,
  canEmbedTrailingMeta,
  clampSwipeBackOffset,
  computeChipScrollX,
  DOUBLE_TAP_REACTION,
  formatLiveBadge,
  getBubbleCornerRadii,
  getConversationRowBadges,
  isDoubleTap,
  isSwipeBackIntent,
  resolveComposerReadOnlyMessage,
  resolveTopicSwitchForJump,
  resolveVideoChatJoinWithVideo,
  SWIPE_BACK_EDGE_WIDTH,
  SWIPE_REPLY_ICON_RANGE,
  shouldCompleteSwipeBack,
  shouldShowPollResults,
  shouldWaitForTopicsBeforeJump,
  stripSensitiveUrlParams,
  totalTopicUnread,
} from "../src/lib/mobileChatTelegramHelpers.ts";

const T0 = Date.parse("2026-03-10T12:00:00.000Z");
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

function msg(over: Partial<ChatMessageDTO> & { id: string }): ChatMessageDTO {
  return {
    conversationId: "c1",
    senderId: "u1",
    senderName: "Анна",
    senderRole: "employee",
    type: "text",
    content: "привет",
    replyToId: null,
    pinnedAt: null,
    createdAt: iso(0),
    ...over,
  };
}

function topic(over: Partial<ConversationTopicDTO> & { id: string }): ConversationTopicDTO {
  return {
    conversationId: "c1",
    title: "Тема",
    iconEmoji: "💬",
    iconColor: "#3b82f6",
    isGeneral: false,
    isPinned: false,
    isClosed: false,
    createdById: null,
    unreadCount: 0,
    messageCount: 0,
    lastMessage: null,
    lastMessageAt: null,
    createdAt: iso(-86_400_000),
    updatedAt: iso(-86_400_000),
    ...over,
  };
}

function conv(over: Partial<ConversationSummaryDTO> = {}): ConversationSummaryDTO {
  return {
    id: "c1",
    type: "group",
    title: "Команда",
    isPublic: false,
    ...over,
  } as ConversationSummaryDTO;
}

test("swipe-back: restricted to left edge (x0 <= 44pt) so inner horizontal scrollers are never hijacked", () => {
  assert.equal(SWIPE_BACK_EDGE_WIDTH, 44);
  assert.equal(isSwipeBackIntent(20, 4, 0), true, "edge origin x0=0");
  assert.equal(isSwipeBackIntent(20, 4, 44), true, "inclusive edge boundary x0=44");
  assert.equal(
    isSwipeBackIntent(20, 4, 45),
    false,
    "past left edge: code blocks, tables & sliders keep horizontal scroll",
  );
  assert.equal(isSwipeBackIntent(60, 0, 180), false, "mid-screen drag rejected");
  assert.equal(isSwipeBackIntent(20, 4, -1), false, "negative x0 rejected");
  assert.equal(isSwipeBackIntent(12, 0, 10), false, "below minimum horizontal activation");
  assert.equal(isSwipeBackIntent(20, 15, 10), false, "diagonal scroll rejected");
  assert.equal(isSwipeBackIntent(-24, 0, 10), false, "left swipe belongs to swipe-to-reply");

  assert.equal(clampSwipeBackOffset(-20, 400), 0);
  assert.equal(clampSwipeBackOffset(520, 400), 400);
  assert.equal(clampSwipeBackOffset(150, 400), 150);

  assert.equal(shouldCompleteSwipeBack(130, 10, 0.1, 400), true, "past 28% of the width");
  assert.equal(shouldCompleteSwipeBack(60, 5, 0.1, 400), false, "short and slow");
  assert.equal(shouldCompleteSwipeBack(60, 5, 0.8, 400), true, "short but fast fling");
  assert.equal(shouldCompleteSwipeBack(200, 220, 0.9, 400), false, "diagonal drag is a scroll");
  assert.equal(shouldCompleteSwipeBack(-100, 0, 1, 400), false, "left swipe never goes back");
});

test("bubble corners sculpt grouped stacks and add a tail on the last bubble", () => {
  assert.deepEqual(
    getBubbleCornerRadii({ isMine: false, isFirstInGroup: true, isLastInGroup: true }),
    {
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomLeftRadius: 4,
      borderBottomRightRadius: 18,
    },
  );
  const incomingMiddle = getBubbleCornerRadii({
    isMine: false,
    isFirstInGroup: false,
    isLastInGroup: false,
  });
  assert.equal(incomingMiddle.borderTopLeftRadius, 6);
  assert.equal(incomingMiddle.borderBottomLeftRadius, 6);
  assert.equal(incomingMiddle.borderTopRightRadius, 18);

  const outgoingFirst = getBubbleCornerRadii({
    isMine: true,
    isFirstInGroup: true,
    isLastInGroup: false,
  });
  assert.equal(outgoingFirst.borderTopRightRadius, 18);
  assert.equal(outgoingFirst.borderBottomRightRadius, 6);
  const outgoingLast = getBubbleCornerRadii({
    isMine: true,
    isFirstInGroup: false,
    isLastInGroup: true,
  });
  assert.equal(outgoingLast.borderTopRightRadius, 6);
  assert.equal(outgoingLast.borderBottomRightRadius, 4);
  assert.equal(outgoingLast.borderBottomLeftRadius, 18);
});

test("double-tap detection uses a 300ms window and first shared quick reaction", () => {
  assert.equal(DOUBLE_TAP_REACTION, CHAT_QUICK_REACTIONS[0]);
  assert.equal(isDoubleTap(0, 1000), false, "no previous tap");
  assert.equal(isDoubleTap(1000, 1250), true);
  assert.equal(isDoubleTap(1000, 1301), false);
});

test("swipe-to-reply icon interpolation range aligns with shared commit threshold", () => {
  const [iconFull, iconHidden] = SWIPE_REPLY_ICON_RANGE;
  assert.equal(iconHidden, 0);
  assert.equal(shouldCommitSwipeReply(iconFull), true, "icon is fully visible at commit");
  assert.equal(shouldCommitSwipeReply(iconFull + 1), false, "icon range matches the threshold");
});

test("message context menu follows shared MESSAGE_ACTION_ORDER and RU labels", () => {
  const ctx: MessageActionContext = {
    currentUserId: "me",
    canPost: true,
    canModerate: false,
    isEmployee: true,
    conversationType: "group",
  };
  const own = msg({ id: "m1", senderId: "me" });
  const keys = (m: ChatMessageDTO, c: MessageActionContext) =>
    buildMessageMenuActions(m, c).map((a) => a.key);
  assert.deepEqual(
    keys(own, ctx),
    MESSAGE_ACTION_ORDER.filter((k) => k !== "discuss"),
  );

  const foreign = buildMessageMenuActions(msg({ id: "m2", senderId: "x", pinnedAt: iso(0) }), ctx);
  assert.deepEqual(
    foreign.map((a) => a.key),
    ["reply", "pin", "copy", "forward", "select"],
  );
  assert.equal(foreign.find((a) => a.key === "pin")?.label, MESSAGE_ACTION_LABELS.unpin);

  const moderated = buildMessageMenuActions(msg({ id: "m3", senderId: "x" }), {
    ...ctx,
    canModerate: true,
  });
  assert.equal(moderated.at(-1)?.key, "delete");
  assert.equal(moderated.at(-1)?.destructive, true);

  const guest = { ...ctx, isEmployee: false, canPost: false };
  assert.deepEqual(keys(own, guest), ["copy", "delete"], "guests: no pin/forward/select/edit");
  assert.deepEqual(keys(msg({ id: "m4", deletedAt: iso(1) }), ctx), []);
  assert.deepEqual(keys(msg({ id: "m5", type: "system" }), ctx), [], "system rows have no menu");
});

test("closed-topic composer banner copy distinguishes closed topics from channels and mute", () => {
  assert.equal(
    resolveComposerReadOnlyMessage({
      isChatMuted: false,
      chatMuteBanner: null,
      isThreadCommentsBlocked: false,
      myRole: "member",
      isTopicClosed: true,
    }),
    "Тема закрыта для новых сообщений",
  );
  assert.equal(
    resolveComposerReadOnlyMessage({
      isChatMuted: false,
      chatMuteBanner: null,
      isThreadCommentsBlocked: false,
      myRole: "member",
      isTopicClosed: false,
    }),
    "Публиковать сообщения могут только администраторы канала",
  );
  assert.equal(
    resolveComposerReadOnlyMessage({
      isChatMuted: false,
      chatMuteBanner: null,
      isThreadCommentsBlocked: false,
      myRole: "readonly",
      isTopicClosed: true,
    }),
    "У вас режим только чтения в этом чате",
  );
  assert.equal(
    resolveComposerReadOnlyMessage({
      isChatMuted: true,
      chatMuteBanner: "Мут до 18:00",
      isThreadCommentsBlocked: false,
      myRole: "member",
      isTopicClosed: true,
    }),
    "Мут до 18:00",
  );
  assert.equal(
    resolveComposerReadOnlyMessage({
      isChatMuted: false,
      chatMuteBanner: null,
      isThreadCommentsBlocked: true,
      myRole: "member",
      isTopicClosed: false,
    }),
    "Комментарии под этим постом отключены",
  );
});

test("topic-scoped composer draft keys isolate drafts per topic and thread", () => {
  assert.equal(buildComposerDraftKey("c1"), "c1");
  assert.equal(buildComposerDraftKey("c1", { topicId: "t-dev" }), "c1:topic:t-dev");
  assert.equal(buildComposerDraftKey("c1", { topicId: "t-gen" }), "c1:topic:t-gen");
  assert.equal(
    buildComposerDraftKey("c1", { threadRootId: "m-root", topicId: "t-dev" }),
    "c1:m-root",
    "thread root takes precedence over topic",
  );
});

test("topics: menu actions, unread sum, jump switching, and initial-jump topicsLoaded guard", () => {
  const moderator = getTopicPermissions({ memberRole: "moderator", canPost: true });
  const platformAdmin = getTopicPermissions({
    memberRole: "member",
    userRole: "admin",
    canPost: true,
  });
  const member = getTopicPermissions({ memberRole: "member", canPost: true });
  assert.deepEqual(buildTopicMenuActions({ isGeneral: true }, member, false), ["mute"]);
  assert.deepEqual(buildTopicMenuActions({ isGeneral: true }, moderator, true), [
    "mute",
    "edit",
    "close",
  ]);
  assert.deepEqual(buildTopicMenuActions({ isGeneral: false }, platformAdmin, true), [
    "mute",
    "edit",
    "pin",
    "close",
    "delete",
  ]);
  assert.deepEqual(buildTopicMenuActions({ isGeneral: true }, moderator, true, false), [
    "edit",
    "close",
  ]);
  assert.equal(
    totalTopicUnread([topic({ id: "a", unreadCount: 3 }), topic({ id: "b", unreadCount: -1 })]),
    3,
  );

  const forum = conv({ topicsEnabled: true });
  const plain = conv({ topicsEnabled: false });
  const topics = [
    { id: "g", isGeneral: true },
    { id: "dev", isGeneral: false },
  ];
  assert.equal(resolveTopicSwitchForJump(forum, { topicId: "dev" }, topics, "g"), "dev");
  assert.equal(resolveTopicSwitchForJump(forum, { topicId: "dev" }, topics, "dev"), null);
  assert.equal(resolveTopicSwitchForJump(forum, { topicId: null }, topics, "dev"), "g");
  assert.equal(resolveTopicSwitchForJump(forum, { topicId: null }, topics, null), "g");
  assert.equal(resolveTopicSwitchForJump(plain, { topicId: "dev" }, topics, null), null);

  assert.equal(
    shouldWaitForTopicsBeforeJump({
      topicsEnabled: true,
      isThread: false,
      activeTopicId: null,
      topicsLoaded: false,
    }),
    true,
    "waits until topicsLoaded so General can resolve",
  );
  assert.equal(
    shouldWaitForTopicsBeforeJump({
      topicsEnabled: true,
      isThread: false,
      activeTopicId: null,
      topicsLoaded: true,
    }),
    false,
  );
  assert.equal(
    shouldWaitForTopicsBeforeJump({
      topicsEnabled: true,
      isThread: false,
      activeTopicId: "dev",
      topicsLoaded: false,
    }),
    false,
    "already inside a topic",
  );
  assert.equal(
    shouldWaitForTopicsBeforeJump({
      topicsEnabled: false,
      isThread: false,
      activeTopicId: null,
      topicsLoaded: false,
    }),
    false,
    "non-forum group never waits",
  );
});

test("canPinForAll parity: group members pin when topic writable, channels require moderator/admin", () => {
  assert.equal(canPinForAllInConversation("dm", "member", "employee", true), true);
  assert.equal(canPinForAllInConversation("group", "member", "employee", true), true);
  assert.equal(canPinForAllInConversation("group", "member", "employee", false), false);
  assert.equal(canPinForAllInConversation("group", "moderator", "employee", false), true);
  assert.equal(canPinForAllInConversation("channel", "member", "employee", true), false);
  assert.equal(canPinForAllInConversation("channel", "admin", "employee", true), true);
  assert.equal(canPinForAllInConversation("channel", "member", "admin", false), true);
});

test("live video chat confirm alert and join camera default", () => {
  let ended = 0;
  const confirm = buildEndVideoChatConfirm(() => {
    ended += 1;
  });
  assert.equal(confirm.title, "Завершить видеочат для всех?");
  assert.deepEqual(
    confirm.buttons.map((b) => [b.text, b.style]),
    [
      ["Отмена", "cancel"],
      ["Завершить", "destructive"],
    ],
  );
  assert.equal(confirm.buttons[0]?.onPress, undefined, "cancel never ends the chat");
  confirm.buttons[1]?.onPress?.();
  assert.equal(ended, 1);

  assert.equal(resolveVideoChatJoinWithVideo({ withVideo: false }), false);
  assert.equal(resolveVideoChatJoinWithVideo({ withVideo: true }), true);
  assert.equal(resolveVideoChatJoinWithVideo(null), true);
});

test("conversation row badges and folder chip scroll offset", () => {
  assert.deepEqual(getConversationRowBadges(conv()), { liveCount: null, isBotDm: false });
  const active = { status: "active", participantCount: 5 } as ActiveGroupVideoChatDTO;
  assert.deepEqual(
    getConversationRowBadges(conv({ isPublic: true, botCount: 2, activeVideoChat: active })),
    { liveCount: 5, isBotDm: false },
  );
  const peerBot = { role: "ai_agent", email: "bot.helper@bots.lsm.local" };
  assert.equal(
    getConversationRowBadges(
      conv({ type: "dm", peerUser: peerBot } as Partial<ConversationSummaryDTO>),
    ).isBotDm,
    true,
  );
  assert.equal(getConversationRowBadges(conv({ type: "dm" })).isBotDm, false);
  const ended = { status: "ended", participantCount: 2 } as ActiveGroupVideoChatDTO;
  assert.equal(getConversationRowBadges(conv({ activeVideoChat: ended })).liveCount, null);

  assert.equal(formatLiveBadge(3), "В эфире · 3");
  assert.equal(formatLiveBadge(-2), "В эфире · 0");
  assert.equal(computeChipScrollX(300, 80, 360), 160);
  assert.equal(computeChipScrollX(10, 60, 360), 0);
});

test("canEmbedTrailingMeta embeds time inside paragraphs but keeps code/lists separate", () => {
  assert.equal(canEmbedTrailingMeta(""), false);
  assert.equal(canEmbedTrailingMeta("Обычное сообщение в чате"), true);
  assert.equal(canEmbedTrailingMeta("Заголовок\n\nФинальный абзац"), true);
  assert.equal(canEmbedTrailingMeta("```ts\nconst a = 1;\n```"), false);
  assert.equal(canEmbedTrailingMeta("- Первый пункт\n- Второй пункт"), false);
});

test("member moderation ActionSheet builders expose all actions without Android 3-button truncation", () => {
  const member = {
    userId: "u2",
    displayName: "Елена Крылова",
    email: "qa_user3@lsm.local",
    role: "member",
  } as ConversationMemberDTO;

  let removed = 0;
  const fullActions = buildMemberActionSheetItems({
    member,
    activeMuteLabel: "Мут до 17.12, 23:24",
    canManageMembers: true,
    onProfile: () => {},
    onOpenRoles: () => {},
    onOpenMute: () => {},
    onRemove: () => {
      removed += 1;
    },
  });
  assert.deepEqual(
    fullActions.map((it) => it.label),
    ["Профиль", "Изменить роль…", "Мут (активен)…", "Удалить из чата"],
  );
  fullActions[3]?.onPress();
  assert.equal(removed, 1);

  const modActions = buildMemberActionSheetItems({
    member,
    activeMuteLabel: null,
    canManageMembers: false,
    onProfile: () => {},
    onOpenRoles: () => {},
    onOpenMute: () => {},
    onRemove: () => {},
  });
  assert.deepEqual(
    modActions.map((it) => it.label),
    ["Профиль", "Замутить в чате…"],
  );

  assert.equal(buildRoleActionSheetItems("member", () => {}).length, 3);
  assert.equal(buildMuteActionSheetItems(null, () => {}).length, 4);
  const mutedOptions = buildMuteActionSheetItems("Мут навсегда", () => {});
  assert.equal(mutedOptions.length, 5);
  assert.equal(mutedOptions[0]?.label, "Снять мут");
});

test("resolveInChatSearchMode selects feed vs global/attachment endpoints accurately", () => {
  assert.deepEqual(
    resolveInChatSearchMode({
      query: "   ",
      attachmentsOnly: false,
      onlyCurrentChat: true,
      conversationId: "conv-1",
    }),
    { active: false, useGlobalEndpoint: false },
  );
  assert.deepEqual(
    resolveInChatSearchMode({
      query: "релиз",
      attachmentsOnly: false,
      onlyCurrentChat: true,
      conversationId: "conv-1",
    }),
    { active: true, useGlobalEndpoint: false, conversationId: "conv-1" },
  );
  assert.deepEqual(
    resolveInChatSearchMode({
      query: "",
      attachmentsOnly: true,
      onlyCurrentChat: true,
      conversationId: "conv-1",
    }),
    { active: true, useGlobalEndpoint: true, conversationId: "conv-1" },
  );
  assert.deepEqual(
    resolveInChatSearchMode({
      query: "отчёт",
      attachmentsOnly: true,
      onlyCurrentChat: false,
      conversationId: "conv-1",
    }),
    { active: true, useGlobalEndpoint: true, conversationId: undefined },
  );
});

test("shouldShowLightboxBottomBar hides gallery pager while zoomed in", () => {
  assert.equal(
    shouldShowLightboxBottomBar({
      chromeVisible: true,
      zoomed: false,
      hasCaption: false,
      totalCount: 12,
    }),
    true,
  );
  assert.equal(
    shouldShowLightboxBottomBar({
      chromeVisible: true,
      zoomed: true,
      hasCaption: true,
      totalCount: 12,
    }),
    false,
  );
  assert.equal(
    shouldShowLightboxBottomBar({
      chromeVisible: false,
      zoomed: false,
      hasCaption: true,
      totalCount: 4,
    }),
    false,
  );
});

test("emitOpenEmojiPackDeferred fires outside component lifecycle and yields to direct/cancel", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received: MobileOpenEmojiPackTarget[] = [];
  const unsub = subscribeOpenEmojiPack((target) => {
    received.push(target);
  });
  try {
    emitOpenEmojiPackDeferred({ mode: "create" }, 180);
    t.mock.timers.tick(179);
    assert.equal(received.length, 0);
    t.mock.timers.tick(1);
    assert.deepEqual(received, [{ mode: "create" }]);

    // Direct emit cancels any stale pending deferred emit
    emitOpenEmojiPackDeferred({ slug: "old-pack" }, 180);
    emitOpenEmojiPack({ slug: "new-pack" });
    t.mock.timers.tick(250);
    assert.deepEqual(received, [{ mode: "create" }, { slug: "new-pack" }]);

    // Explicit cancel prevents firing
    emitOpenEmojiPackDeferred({ itemId: "item-1" }, 180);
    cancelDeferredOpenEmojiPack();
    t.mock.timers.tick(250);
    assert.equal(received.length, 2);
  } finally {
    cancelDeferredOpenEmojiPack();
    unsub();
    t.mock.timers.reset();
  }
});

test("stripSensitiveUrlParams removes auth tokens while keeping path and benign params", () => {
  assert.equal(
    stripSensitiveUrlParams(
      "https://comms.example.test/api/v1/attachments/a1?download=1&token=secret.jwt.here",
    ),
    "https://comms.example.test/api/v1/attachments/a1?download=1",
  );
  assert.equal(
    stripSensitiveUrlParams(
      "http://10.0.2.2:4000/img.png?access_token=abc&jwt=xyz&auth=123&size=full",
    ),
    "http://10.0.2.2:4000/img.png?size=full",
  );
  assert.equal(
    stripSensitiveUrlParams("https://comms.example.test/plain.png?v=2"),
    "https://comms.example.test/plain.png?v=2",
  );
  assert.equal(stripSensitiveUrlParams("not a valid url"), "not a valid url");
});

test("shouldShowPollResults hides percentages until voted, closed, or read-only", () => {
  const unvoted = {
    closedAt: null,
    options: [{ votedByMe: false }, { votedByMe: false }],
  };
  assert.equal(shouldShowPollResults(unvoted, true), false);
  assert.equal(shouldShowPollResults(unvoted, false), true);
  assert.equal(shouldShowPollResults({ ...unvoted, closedAt: "2026-05-01T10:00:00Z" }, true), true);
  assert.equal(
    shouldShowPollResults(
      {
        closedAt: null,
        options: [{ votedByMe: true }, { votedByMe: false }],
      },
      true,
    ),
    true,
  );
});

test("resolvePostEditComposerState restores pre-edit draft and partial quote safely", () => {
  const reply = msg({ id: "m-orig", content: "Привет мир" });
  assert.deepEqual(
    resolvePostEditComposerState({
      text: "Мой черновик",
      replyTo: reply,
      replyQuote: "Привет",
    }),
    { text: "Мой черновик", replyTo: reply, replyQuote: "Привет" },
  );
  assert.deepEqual(resolvePostEditComposerState(null), {
    text: "",
    replyTo: null,
    replyQuote: null,
  });
});
