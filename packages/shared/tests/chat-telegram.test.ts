import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  adjustConversationTopicCount,
  applyTopicPreferences,
  BANNED_MEMBERS_HEADING,
  BANNED_MEMBERS_HINT,
  CHAT_LONG_PRESS_MS,
  CHAT_QUICK_REACTIONS,
  CHAT_THEME_TOKENS,
  canEditTopic,
  canPinForAllInConversation,
  canShowMessageAction,
  canUserBulkDeleteMessages,
  clampContextMenuPosition,
  createChatBotSchema,
  createGroupSchema,
  createInviteLinkSchema,
  createTopicSchema,
  extractGroupInviteCodeFromUrl,
  filterConnectedBotCommands,
  formatBanMeta,
  formatBotCountLabel,
  formatCommandsCountLabel,
  formatGroupHeaderSubtitle,
  formatGroupPrivacyLabel,
  formatInviteLinkMeta,
  formatInviteSheetCopy,
  formatParticipantsCount,
  formatPollVoteTotal,
  formatTopicsCountLabel,
  formatUnreadBadge,
  formatVideoChatBanner,
  formatVideoChatParticipantLabel,
  getAutomatedSenderBadge,
  getTopicPermissions,
  isBotApiUser,
  isBotUserMessage,
  isBuiltInBotUsername,
  isInviteLinkUsable,
  isPlushkinAiMessage,
  isPlushkinDm,
  isSystemMessagePreview,
  isTopicMuted,
  isTopicWritableForUser,
  MESSAGE_ACTION_LABELS,
  MESSAGE_ACTION_ORDER,
  nextTopicMutedUntil,
  parseBotSlashCommand,
  pluralRu,
  resolveJumpTopicId,
  shouldTriggerSwipeBack,
  sortTopics,
  TOPIC_FOREVER_MUTE_ISO,
  toComposerBotCommands,
  updateTopicPreferencesSchema,
  upsertTopic,
} from "../src/index.js";
import { pinnedOutboundRequest } from "../src/url-guard.js";

test("parseBotSlashCommand parses command, optional @bot target, and args", () => {
  assert.deepEqual(parseBotSlashCommand("/ping"), {
    command: "/ping",
    targetUsername: null,
    args: "",
  });
  assert.deepEqual(parseBotSlashCommand("  /roll@helper_bot 20  "), {
    command: "/roll",
    targetUsername: "helper_bot",
    args: "20",
  });
  assert.equal(parseBotSlashCommand("hello /ping"), null);
  assert.equal(parseBotSlashCommand("/"), null);
});

test("filterConnectedBotCommands only appends @bot suffix when command names collide", () => {
  const bots = [
    {
      botId: "b1",
      username: "helper_bot",
      displayName: "Помощник",
      commands: [
        { command: "/help", description: "Справка" },
        { command: "/roll", description: "Случайное число" },
      ],
    },
    {
      botId: "b2",
      username: "deploy_bot",
      displayName: "Deploy Bot",
      commands: [
        { command: "/help", description: "Справка деплоя" },
        { command: "/deploy", description: "Запуск деплоя" },
      ],
    },
  ];
  const all = filterConnectedBotCommands(bots, "/");
  assert.equal(all.length, 4);
  assert.equal(all[0]?.insertText, "/help@helper_bot ");
  assert.equal(all[1]?.insertText, "/roll ");
  assert.equal(all[2]?.insertText, "/help@deploy_bot ");
  assert.equal(all[3]?.insertText, "/deploy ");
  const filtered = filterConnectedBotCommands(bots, "dep");
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0]?.botUsername, "deploy_bot");
});

test("clampContextMenuPosition keeps menus inside viewport margins", () => {
  assert.deepEqual(clampContextMenuPosition(1420, 880, 240, 320, 1440, 900, 12), {
    left: 1188,
    top: 568,
  });
  assert.deepEqual(clampContextMenuPosition(-10, 4, 240, 320, 1440, 900, 12), {
    left: 12,
    top: 12,
  });
});

test("shouldTriggerSwipeBack honors threshold, velocity, and vertical lock", () => {
  assert.equal(shouldTriggerSwipeBack(130, 15, 0.2, 390), true);
  assert.equal(shouldTriggerSwipeBack(55, 8, 0.7, 390), true);
  assert.equal(shouldTriggerSwipeBack(55, 8, 0.1, 390), false);
  assert.equal(shouldTriggerSwipeBack(90, 160, 0.8, 390), false);
  assert.equal(shouldTriggerSwipeBack(-40, 0, -0.8, 390), false);
});

test("formatVideoChatParticipantLabel and isBotUserMessage format Russian counts and badges", () => {
  assert.equal(formatVideoChatParticipantLabel(1), "1 участник");
  assert.equal(formatVideoChatParticipantLabel(3), "3 участника");
  assert.equal(formatVideoChatParticipantLabel(5), "5 участников");
  assert.equal(formatVideoChatParticipantLabel(21), "21 участник");
  assert.equal(isBotUserMessage({ senderRole: "ai_agent", type: "text" }), true);
  assert.equal(isBotUserMessage({ senderRole: "employee", type: "text" }), false);
});

test("group privacy defaults, topic/bot schemas, and invite link usability checks", () => {
  const grp = createGroupSchema.parse({ title: "Секретный чат" });
  assert.equal(grp.isPublic, false);
  assert.equal(grp.topicsEnabled, false);

  const topic = createTopicSchema.parse({ title: "Релизы" });
  assert.equal(topic.iconEmoji, "💬");
  assert.equal(topic.iconColor, "#3b82f6");

  const bot = createChatBotSchema.parse({
    username: "Alert_Bot",
    displayName: "Alert Bot",
    commands: [{ command: "status", description: "Статус" }],
  });
  assert.equal(bot.username, "alert_bot");
  assert.equal(bot.commands[0]?.command, "/status");

  const linkInput = createInviteLinkSchema.parse({});
  assert.equal(linkInput.requiresApproval, false);

  const now = Date.UTC(2026, 0, 10, 12, 0, 0);
  assert.equal(
    isInviteLinkUsable(
      { revokedAt: null, expiresAt: "2026-01-11T00:00:00.000Z", maxUses: 5, useCount: 4 },
      now,
    ),
    true,
  );
  assert.equal(
    isInviteLinkUsable(
      { revokedAt: null, expiresAt: "2026-01-11T00:00:00.000Z", maxUses: 5, useCount: 5 },
      now,
    ),
    false,
  );
  assert.equal(
    isInviteLinkUsable(
      { revokedAt: "2026-01-09T00:00:00.000Z", expiresAt: null, maxUses: null, useCount: 0 },
      now,
    ),
    false,
  );
  assert.equal(bot.isPublic, false);
});

test("pluralRu, domain formatters, AI vs bot classification, canonical topic sort, and invite URL extraction", () => {
  const cases: Array<[number, string]> = [
    [0, "0 тем"],
    [1, "1 тема"],
    [2, "2 темы"],
    [4, "4 темы"],
    [5, "5 тем"],
    [11, "11 тем"],
    [14, "14 тем"],
    [21, "21 тема"],
    [22, "22 темы"],
    [25, "25 тем"],
    [111, "111 тем"],
  ];
  for (const [n, expected] of cases) {
    assert.equal(`${n} ${pluralRu(n, "тема", "темы", "тем")}`, expected);
    assert.equal(formatTopicsCountLabel(n), expected);
  }
  assert.equal(formatParticipantsCount(21), "21 участник");
  assert.equal(formatBotCountLabel(2), "2 бота");
  assert.equal(formatCommandsCountLabel(5), "5 команд");
  assert.equal(formatGroupHeaderSubtitle(5), "5 участников");
  assert.equal(formatGroupHeaderSubtitle(3, 2), "3 участника · 2 бота");
  assert.equal(formatGroupHeaderSubtitle(21, 1), "21 участник · 1 бот");
  assert.equal(formatGroupPrivacyLabel("group", false), "Приватная группа");

  const botPeer = { role: "ai_agent", email: "bot.helper_bot@bots.lsm.local" };
  const plushkinPeer = { role: "ai_agent", email: "plushkin@ai.lsm.local" };
  assert.equal(isBotApiUser(botPeer), true);
  assert.equal(isBotApiUser(plushkinPeer), false);
  assert.equal(isBotApiUser({ role: "employee", email: "bot.x@bots.lsm.local" }), false);
  assert.equal(isBotApiUser(null), false);
  assert.equal(isPlushkinDm({ type: "dm", peerUser: plushkinPeer }), true);
  assert.equal(isPlushkinDm({ type: "dm", peerUser: botPeer }), false);
  assert.equal(isPlushkinDm({ type: "group", peerUser: plushkinPeer }), false);
  assert.equal(formatGroupPrivacyLabel("channel", true), "Публичный канал");
  assert.equal(
    formatInviteLinkMeta(
      {
        useCount: 0,
        maxUses: 10,
        expiresAt: "2026-01-11T12:00:00.000Z",
        revokedAt: null,
        requiresApproval: true,
      },
      Date.UTC(2026, 0, 10, 12, 0, 0),
    ),
    "0 из 10 · истекает через 24 ч · по заявке",
  );
  assert.equal(isPlushkinAiMessage({ type: "text", aiMeta: null }), false);
  assert.equal(
    getAutomatedSenderBadge({ senderRole: "ai_agent", type: "text", aiMeta: null }),
    "бот",
  );
  assert.equal(
    getAutomatedSenderBadge({
      senderRole: "ai_agent",
      type: "text",
      aiMeta: { mode: "fast", promptMessageId: "req-1" },
    }),
    "AI",
  );
  assert.equal(extractGroupInviteCodeFromUrl("https://lsm.local/join/AbCdEf12"), "AbCdEf12");
  assert.equal(extractGroupInviteCodeFromUrl("lsmcomms://join/AbCdEf12?foo=1"), "AbCdEf12");
  assert.equal(extractGroupInviteCodeFromUrl("https://lsm.local/chat-invite/AbCdEf12"), null);

  const sorted = sortTopics([
    {
      id: "t-gen",
      isGeneral: true,
      isPinned: false,
      lastMessageAt: null,
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "t-pin",
      isGeneral: false,
      isPinned: true,
      lastMessageAt: null,
      createdAt: "2026-01-02T00:00:00Z",
    },
    {
      id: "t-new",
      isGeneral: false,
      isPinned: false,
      lastMessageAt: "2026-01-05T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
    },
  ]);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ["t-pin", "t-gen", "t-new"],
  );
});

test("pinnedOutboundRequest supports POST bodies, byte limits, and blocks DNS rebinding", async () => {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += String(chunk);
    });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/huge") {
        res.end(JSON.stringify({ pad: "x".repeat(80_000) }));
      } else {
        res.end(JSON.stringify({ method: req.method, echo: raw }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === "object");

  try {
    let calls = 0;
    const pinnedRes = await pinnedOutboundRequest(
      `http://rebind-pinned-${Date.now()}.example.test:${addr.port}/hook`,
      {
        method: "POST",
        body: JSON.stringify({ pinned: true }),
        headers: { "content-type": "application/json" },
        requireHttps: false,
        allowPrivateNetwork: true,
        timeoutMs: 3000,
        maxRedirects: 0,
        maxBytes: 64 * 1024,
        allowedContentTypes: ["application/json"],
        lookupImpl: async () => {
          calls += 1;
          if (calls > 1) throw new Error("DNS must be pinned, not re-resolved");
          return [{ address: "127.0.0.1", family: 4 }];
        },
      },
    );
    assert.equal(pinnedRes.ok, true);
    assert.equal(calls, 1);

    const blockedRebind = await pinnedOutboundRequest(
      `http://rebind-blocked-${Date.now()}.example.test:${addr.port}/hook`,
      {
        method: "POST",
        body: "{}",
        requireHttps: false,
        allowPrivateNetwork: false,
        timeoutMs: 3000,
        maxRedirects: 0,
        maxBytes: 64 * 1024,
        lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
      },
    );
    assert.equal(blockedRebind.ok, false);

    const okPost = await pinnedOutboundRequest(`http://127.0.0.1:${addr.port}/hook`, {
      method: "POST",
      body: JSON.stringify({ cmd: "/ping" }),
      headers: { "content-type": "application/json" },
      requireHttps: false,
      allowPrivateNetwork: true,
      timeoutMs: 3000,
      maxRedirects: 0,
      maxBytes: 64 * 1024,
      allowedContentTypes: ["application/json"],
    });
    assert.equal(okPost.ok, true);
    if (okPost.ok) {
      const parsed = JSON.parse(okPost.bodyText) as { method: string; echo: string };
      assert.equal(parsed.method, "POST");
      assert.equal(parsed.echo, '{"cmd":"/ping"}');
    }

    const capped = await pinnedOutboundRequest(`http://127.0.0.1:${addr.port}/huge`, {
      method: "POST",
      body: "{}",
      requireHttps: false,
      allowPrivateNetwork: true,
      timeoutMs: 3000,
      maxRedirects: 0,
      maxBytes: 64 * 1024,
    });
    assert.equal(capped.ok, true);
    if (capped.ok) {
      assert.equal(Buffer.byteLength(capped.bodyText) <= 64 * 1024, true);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("chat-telegram-ux SSOT: reactions, theme tokens, topic perms, context actions and poll labels", () => {
  assert.deepEqual(CHAT_QUICK_REACTIONS, ["👍", "❤️", "🔥", "😂", "👏", "👀"]);
  assert.equal(CHAT_LONG_PRESS_MS, 380);
  assert.equal(CHAT_THEME_TOKENS.dark.accentFill, "#2f6fde");
  assert.equal(CHAT_THEME_TOKENS.light.bubbleIn, "#ffffff");

  const memberPerms = getTopicPermissions({
    memberRole: "member",
    userRole: "employee",
    canPost: true,
  });
  assert.deepEqual(memberPerms, {
    canCreate: true,
    canModerate: false,
    canManage: false,
    canPostClosed: false,
  });
  const modPerms = getTopicPermissions({
    memberRole: "moderator",
    userRole: "employee",
    canPost: true,
  });
  assert.equal(modPerms.canModerate, true);
  assert.equal(modPerms.canManage, false);
  assert.equal(modPerms.canPostClosed, true);
  const platformAdminPerms = getTopicPermissions({
    memberRole: "member",
    userRole: "admin",
    canPost: false,
  });
  assert.equal(platformAdminPerms.canManage, true);
  assert.equal(platformAdminPerms.canCreate, false);

  assert.equal(canEditTopic({ createdById: "u1", isGeneral: false }, memberPerms, "u1"), true);
  assert.equal(canEditTopic({ createdById: "u2", isGeneral: false }, memberPerms, "u1"), false);
  assert.equal(canEditTopic({ createdById: "u1", isGeneral: true }, memberPerms, "u1"), false);
  assert.equal(canEditTopic({ createdById: "u1", isGeneral: true }, modPerms, "u2"), true);

  const textMsg = {
    type: "text" as const,
    senderId: "u1",
    content: "Привет",
    deletedAt: null,
    threadRootId: null,
    commentCount: 0,
  };
  const empCtx = {
    currentUserId: "u1",
    canPost: true,
    canModerate: false,
    isEmployee: true,
    isThread: false,
    conversationType: "channel" as const,
    commentsEnabled: true,
  };
  assert.equal(canShowMessageAction("edit", textMsg, empCtx), true);
  assert.equal(canShowMessageAction("edit", textMsg, { ...empCtx, canPost: false }), false);
  assert.equal(canShowMessageAction("select", textMsg, empCtx), true);
  assert.equal(canShowMessageAction("pin", textMsg, empCtx), true);
  assert.equal(canShowMessageAction("pin", textMsg, { ...empCtx, isThread: true }), false);
  assert.equal(canShowMessageAction("discuss", textMsg, empCtx), true);
  assert.equal(canShowMessageAction("delete", textMsg, empCtx), true);

  const guestCtx = { ...empCtx, currentUserId: "g1", isEmployee: false };
  assert.equal(canShowMessageAction("react", textMsg, guestCtx), false);
  assert.equal(canShowMessageAction("pin", textMsg, guestCtx), false);
  assert.equal(canShowMessageAction("forward", textMsg, guestCtx), false);
  assert.equal(canShowMessageAction("select", textMsg, guestCtx), false);
  assert.equal(canShowMessageAction("delete", textMsg, guestCtx), false);
  assert.equal(
    canShowMessageAction("reply", { ...textMsg, deletedAt: "2026-01-01" }, empCtx),
    false,
  );
  assert.equal(canShowMessageAction("copy", { ...textMsg, type: "system" }, empCtx), false);

  assert.equal(formatPollVoteTotal(0), "Нет голосов");
  assert.equal(formatPollVoteTotal(1), "1 голос");
  assert.equal(formatPollVoteTotal(2), "2 голоса");
  assert.equal(formatPollVoteTotal(5), "5 голосов");
  assert.equal(isSystemMessagePreview("system", "text"), true);
  assert.equal(isSystemMessagePreview("employee", "call_log"), true);
  assert.equal(isSystemMessagePreview("employee", "text"), false);
  assert.equal(
    adjustConversationTopicCount(
      [{ id: "g1", topicCount: 2 } as Parameters<typeof adjustConversationTopicCount>[0][number]],
      "g1",
      1,
    )[0]?.topicCount,
    3,
  );
});

test("SSOT iter-4 helpers: banner format, menu order/labels, jump/write rules, bulk delete, bot command filter", () => {
  assert.deepEqual(
    formatVideoChatBanner({ title: "Ретро", startedByName: "Алиса", participantCount: 0 }),
    { title: "Ретро", subtitle: "Организатор: Алиса · ожидание участников", liveLabel: "В эфире" },
  );
  assert.deepEqual(formatVideoChatBanner({ title: "", startedByName: null, participantCount: 3 }), {
    title: "Видеочат",
    subtitle: "3 участника",
    liveLabel: "В эфире",
  });
  assert.deepEqual(
    [...MESSAGE_ACTION_ORDER],
    ["reply", "edit", "pin", "copy", "forward", "discuss", "select", "delete"],
  );
  assert.equal(MESSAGE_ACTION_LABELS.copy, "Копировать");
  assert.equal(isTopicWritableForUser({ isClosed: true }, { canPostClosed: false }, true), false);
  assert.equal(isTopicWritableForUser({ isClosed: true }, { canPostClosed: true }, true), true);
  assert.equal(isTopicWritableForUser({ isClosed: false }, { canPostClosed: false }, false), false);
  assert.equal(
    resolveJumpTopicId({ type: "group", topicsEnabled: true }, { topicId: null }, [
      { id: "gen", isGeneral: true },
    ]),
    "gen",
  );
  assert.equal(
    resolveJumpTopicId({ type: "group", topicsEnabled: false }, { topicId: "t1" }, [
      { id: "gen", isGeneral: true },
    ]),
    null,
  );
  assert.equal(formatUnreadBadge(1000), "999+");
  assert.equal(formatUnreadBadge(42), "42");
  const msgs = [
    { senderId: "u1", deletedAt: null, type: "text" as const },
    { senderId: "u2", deletedAt: null, type: "text" as const },
  ];
  assert.equal(canUserBulkDeleteMessages([msgs[0]!], "u1", false), true);
  assert.equal(canUserBulkDeleteMessages(msgs, "u1", false), false);
  assert.equal(canUserBulkDeleteMessages(msgs, "u1", true), true);
  assert.deepEqual(
    toComposerBotCommands([
      {
        username: "disabled_bot",
        canPost: true,
        isEnabled: false,
        kind: "webhook",
        hasWebhook: true,
        commands: [{ command: "/off", description: "x" }],
      },
      {
        username: "push_only_bot",
        canPost: true,
        isEnabled: true,
        kind: "api",
        hasWebhook: false,
        commands: [{ command: "/push", description: "x" }],
      },
      {
        username: "helper_bot",
        canPost: true,
        isEnabled: true,
        kind: "api",
        hasWebhook: false,
        commands: [{ command: "/ping", description: "pong" }],
      },
      {
        username: "hook_bot",
        canPost: true,
        isEnabled: true,
        kind: "webhook",
        hasWebhook: true,
        commands: [{ command: "/status", description: "ok" }],
      },
    ]).map((c) => `${c.botUsername}${c.command}`),
    ["helper_bot/ping", "hook_bot/status"],
  );
  assert.equal(CHAT_THEME_TOKENS.light.danger, "#dc2626");
  assert.equal(CHAT_THEME_TOKENS.dark.bubbleOutText, "#f3f7fd");
});

test("SSOT iter-5 helpers: built-in bot check, ban meta, invite sheet copy, pin-for-all, hidden display chars", () => {
  assert.equal(isBuiltInBotUsername("plushkin"), true);
  assert.equal(isBuiltInBotUsername("HELPER_BOT"), true);
  assert.equal(isBuiltInBotUsername("deploy_bot"), false);

  assert.equal(BANNED_MEMBERS_HEADING, "Заблокированные участники");
  assert.ok(BANNED_MEMBERS_HINT.includes("инвайт-ссылке"));
  const banMeta = formatBanMeta({
    bannedAt: "2026-02-01T10:15:00.000Z",
    bannedByName: "Алиса",
  });
  assert.equal(banMeta.actorLabel, "удалил(а) Алиса");
  assert.ok(banMeta.dateLabel.length > 0 && !banMeta.dateLabel.startsWith("·"));
  assert.equal(formatBanMeta({ bannedAt: "bad-date", bannedByName: null }).actorLabel, null);

  const cooldownInvite = formatInviteSheetCopy({
    conversationType: "group",
    requiresApproval: false,
    alreadyMember: false,
    valid: true,
    reason: "Подождите 24 часа после выхода",
  });
  assert.equal(cooldownInvite.canSubmit, false);
  assert.equal(cooldownInvite.disabledReason, "Подождите 24 часа после выхода");
  assert.equal(cooldownInvite.cancelLabel, "Отмена");

  const channelInvite = formatInviteSheetCopy({
    conversationType: "channel",
    requiresApproval: true,
    alreadyMember: false,
    valid: true,
    reason: undefined,
  });
  assert.equal(channelInvite.title, "Приглашение в канал");
  assert.equal(channelInvite.approvalBadge, "Вступление по одобрению администратора");
  assert.equal(channelInvite.submitLabel, "Подать заявку");
  assert.equal(channelInvite.canSubmit, true);

  assert.equal(canPinForAllInConversation("channel", "member", "employee", true), false);
  assert.equal(canPinForAllInConversation("channel", "moderator", "employee", false), true);
  assert.equal(canPinForAllInConversation("group", "member", "employee", false), false);
  assert.equal(canPinForAllInConversation("group", "member", "employee", true), true);
  assert.equal(canPinForAllInConversation("dm", "member", "employee", true), true);

  assert.throws(() =>
    createChatBotSchema.parse({ username: "clean_bot", displayName: "Иван П\u200Bетров" }),
  );
});

test("topic mute schema and helpers toggle mutedUntil and preserve per-user mute across broadcasts", () => {
  const now = Date.parse("2026-06-01T12:00:00.000Z");
  assert.equal(updateTopicPreferencesSchema.parse({ mutedUntil: null }).mutedUntil, null);
  assert.equal(
    updateTopicPreferencesSchema.parse({ mutedUntil: TOPIC_FOREVER_MUTE_ISO }).mutedUntil,
    TOPIC_FOREVER_MUTE_ISO,
  );
  assert.throws(() => updateTopicPreferencesSchema.parse({ mutedUntil: "not-a-date" }));

  const future = new Date(now + 60_000).toISOString();
  const past = new Date(now - 60_000).toISOString();
  assert.equal(isTopicMuted({ mutedUntil: null }, now), false);
  assert.equal(isTopicMuted({ mutedUntil: past }, now), false);
  assert.equal(isTopicMuted({ mutedUntil: future }, now), true);
  assert.equal(nextTopicMutedUntil({ mutedUntil: null }, now), TOPIC_FOREVER_MUTE_ISO);
  assert.equal(nextTopicMutedUntil({ mutedUntil: future }, now), null);

  const baseTopic = {
    id: "t1",
    conversationId: "c1",
    title: "Релизы",
    iconEmoji: "🚀",
    iconColor: "#3b82f6",
    isGeneral: false,
    isPinned: false,
    isClosed: false,
    createdById: "u1",
    unreadCount: 4,
    mutedUntil: null as string | null,
    messageCount: 10,
    lastMessage: null,
    lastMessageAt: null,
    createdAt: past,
    updatedAt: past,
  };
  const mutedList = applyTopicPreferences([baseTopic], "t1", TOPIC_FOREVER_MUTE_ISO);
  assert.equal(mutedList[0]?.mutedUntil, TOPIC_FOREVER_MUTE_ISO);

  // Broadcast topic:updated carries unreadCount=0, mutedUntil=null — local per-user state must survive.
  const afterBroadcast = upsertTopic(
    mutedList,
    { ...baseTopic, title: "Релизы v2", unreadCount: 0, mutedUntil: null },
    true,
  );
  assert.equal(afterBroadcast[0]?.title, "Релизы v2");
  assert.equal(afterBroadcast[0]?.unreadCount, 4);
  assert.equal(afterBroadcast[0]?.mutedUntil, TOPIC_FOREVER_MUTE_ISO);
});
