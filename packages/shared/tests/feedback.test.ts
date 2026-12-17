import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBotDmQuickActions,
  buildBuiltInDmBotCommands,
  buildFeedbackThreadBotCommands,
  buildFeedbackThreadQuickActions,
  createProviderIncidentSchema,
  evaluateProviderFirstLineTriage,
  FEEDBACK_BOT_PRESETS,
  FEEDBACK_CONTROL_ACTIONS,
  FEEDBACK_CONTROL_EMOJIS,
  FEEDBACK_TERMINAL_REACTION_EMOJIS,
  feedbackTriageSchema,
  filterFeedbackChannelMessages,
  getMessageQuickReactions,
  hasCommandPrefix,
  isBotApiUser,
  isBuiltInBotUsername,
  isFeedbackBotUsername,
  isFeedbackTicketClosedStatus,
  isFeedbackTicketPostMessage,
  isInternalFeedbackComment,
  type ProviderIncidentDTO,
  parseFeedbackPostStatus,
  resolveBuiltInDmBotUsername,
  resolveFeedbackStatusFromReaction,
  resolveFeedbackStatusFromReactionList,
  submitFeedbackTicketSchema,
  toComposerBotCommands,
  toggleCommandPrefix,
  updateFeedbackBotSchema,
} from "../src/index.js";

function makeIncident(overrides: Partial<ProviderIncidentDTO> = {}): ProviderIncidentDTO {
  const now = "2026-12-16T12:00:00.000Z";
  return {
    id: "inc-1",
    provider: "anthropic",
    providerName: "Anthropic (Claude)",
    products: ["lsm_ai", "comms"],
    source: "auto_statuspage",
    severity: "partial_outage",
    status: "active",
    title: "Elevated 529 errors on Claude API",
    description: "Upstream capacity spike",
    userMessage: "Сбой на стороне Anthropic (Claude). Попробуйте позже.",
    externalUrl: "https://status.claude.com/incidents/123",
    affectedComponents: ["Claude API", "Claude Code"],
    keywords: ["claude", "sonnet"],
    startedAt: now,
    resolvedAt: null,
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("feedback reaction mapping resolves status and respects priority on lists", () => {
  assert.equal(resolveFeedbackStatusFromReaction("👀"), "in_progress");
  assert.equal(resolveFeedbackStatusFromReaction("🔧"), "in_progress");
  assert.equal(resolveFeedbackStatusFromReaction("✅"), "resolved");
  assert.equal(resolveFeedbackStatusFromReaction("❌"), "rejected");
  assert.equal(resolveFeedbackStatusFromReaction("❓"), "waiting_user");
  assert.equal(resolveFeedbackStatusFromReaction("⚠️"), "provider_issue");
  assert.equal(resolveFeedbackStatusFromReaction("❤️"), null);

  assert.equal(resolveFeedbackStatusFromReactionList(["👀", "✅"]), "resolved");
  assert.equal(resolveFeedbackStatusFromReactionList(["👀", "⚠️"]), "provider_issue");
  assert.equal(resolveFeedbackStatusFromReactionList(["❤️", "👍"]), null);
});

test("isInternalFeedbackComment detects /internal, #internal, and lock prefix", () => {
  assert.equal(isInternalFeedbackComment("/internal уточним у бэкенда"), true);
  assert.equal(isInternalFeedbackComment("  #INTERNAL скрытая заметка"), true);
  assert.equal(isInternalFeedbackComment("🔒 для команды"), true);
  assert.equal(isInternalFeedbackComment("Привет! Поправили в новом релизе."), false);
});

test("isBuiltInBotUsername includes both feedback bots", () => {
  assert.equal(isBuiltInBotUsername("lsm_ai_feedback"), true);
  assert.equal(isBuiltInBotUsername("COMMS_FEEDBACK"), true);
  assert.equal(isBuiltInBotUsername("custom_support_bot"), false);
});

test("evaluateProviderFirstLineTriage matches active incident by provider, keyword, or product scope", () => {
  const claudeInc = makeIncident();
  const livekitInc = makeIncident({
    id: "inc-lk",
    provider: "comms_livekit",
    providerName: "LiveKit (ВКС)",
    products: ["comms"],
    title: "TURN degraded",
    userMessage: "ВКС временно недоступен на стороне LiveKit.",
    affectedComponents: ["LiveKit TURN"],
    keywords: ["livekit", "звонок"],
  });

  const hit = evaluateProviderFirstLineTriage({
    product: "lsm_ai",
    text: "Claude Sonnet перестал отвечать в чате",
    activeIncidents: [claudeInc, livekitInc],
  });
  assert.equal(hit.isProviderIssue, true);
  assert.equal(hit.confidence, "high");
  assert.equal(hit.matchedIncident?.id, "inc-1");
  assert.equal(hit.activeIncidents.length, 1);

  // Comms-only incident must not leak into lsm_ai triage
  const scopedOut = evaluateProviderFirstLineTriage({
    product: "lsm_ai",
    text: "Не подключается звонок через LiveKit",
    activeIncidents: [livekitInc],
  });
  assert.equal(scopedOut.isProviderIssue, false);
  assert.equal(scopedOut.activeIncidents.length, 0);

  // Generic outage wording matches an active partial outage on the same product
  const genericHit = evaluateProviderFirstLineTriage({
    product: "comms",
    text: "Всё падает с ошибкой 503 и таймаут",
    activeIncidents: [livekitInc],
  });
  assert.equal(genericHit.isProviderIssue, true);
  assert.equal(genericHit.confidence, "medium");
  assert.equal(genericHit.matchedIncident?.id, "inc-lk");
});

test("evaluateProviderFirstLineTriage detects provider overload signatures even without active incidents", () => {
  const overload = evaluateProviderFirstLineTriage({
    product: "lsm_ai",
    text: "Не удалось отправить запрос",
    errorText: "ModelProxy returned: account pool exhausted",
    activeIncidents: [],
  });
  assert.equal(overload.isProviderIssue, true);
  assert.equal(overload.confidence, "medium");
  assert.equal(overload.matchedIncident, null);
  assert.ok(
    overload.userMessage?.includes("Anthropic") || overload.userMessage?.includes("ModelProxy"),
  );

  const codexCapacity = evaluateProviderFirstLineTriage({
    product: "lsm_ai",
    text: "Ошибка чата",
    errorText: "Selected model is at capacity",
    activeIncidents: [],
  });
  assert.equal(codexCapacity.isProviderIssue, true);
  assert.equal(codexCapacity.detectedProvider, "openai");

  const normalBug = evaluateProviderFirstLineTriage({
    product: "lsm_ai",
    text: "Кнопка экспорта таблицы в Markdown не сохраняет ширину столбцов",
    activeIncidents: [],
  });
  assert.equal(normalBug.isProviderIssue, false);
  assert.equal(normalBug.userMessage, null);
});

test("feedback Zod schemas validate ticket submission, triage, bot update, and incident creation", () => {
  const parsedTicket = submitFeedbackTicketSchema.parse({
    message: "Сломался рендер Mermaid-диаграмм",
    title: "Баг Mermaid",
    author: { name: "Анна", email: "anna@example.com" },
    metadata: { appVersion: "0.8.6", os: "macOS" },
    attachments: [{ fileName: "screen.png", mimeType: "image/png", base64: "iVBORw0KGgo=" }],
  });
  assert.equal(parsedTicket.category, "bug");
  assert.equal(parsedTicket.attachments.length, 1);

  assert.throws(() => updateFeedbackBotSchema.parse({}));
  assert.throws(() =>
    createProviderIncidentSchema.parse({
      provider: "INVALID SPACE!",
      providerName: "Bad",
      title: "x",
      description: "y",
      userMessage: "z",
    }),
  );
  const triageIn = feedbackTriageSchema.parse({
    product: "comms",
    text: "Нет звука в звонке",
  });
  assert.equal(triageIn.product, "comms");
});

test("toComposerBotCommands includes feedback and helper built-in bots while filtering custom api bots", () => {
  const cmds = toComposerBotCommands([
    {
      username: "lsm_ai_feedback",
      kind: "api",
      hasWebhook: false,
      isEnabled: true,
      canPost: true,
      commands: [
        { command: "/incidents", description: "Статус провайдеров" },
        { command: "/status", description: "Мои обращения" },
      ],
    },
    {
      username: "comms_feedback",
      kind: "api",
      hasWebhook: false,
      isEnabled: true,
      canPost: true,
      commands: [{ command: "/new", description: "Новое обращение" }],
    },
    {
      username: "helper_bot",
      kind: "api",
      hasWebhook: false,
      isEnabled: true,
      canPost: true,
      commands: [{ command: "/ping", description: "Проверка связи" }],
    },
    {
      username: "custom_api_bot",
      kind: "api",
      hasWebhook: false,
      isEnabled: true,
      canPost: true,
      commands: [{ command: "/secret", description: "Should be skipped" }],
    },
  ]);

  assert.deepEqual(
    cmds.map((c) => `${c.botUsername}:${c.command}`),
    [
      "lsm_ai_feedback:/incidents",
      "lsm_ai_feedback:/status",
      "comms_feedback:/new",
      "helper_bot:/ping",
    ],
  );
});

test("bot DM recognition, fallback commands, and quick-action buttons work for built-in and custom bots", () => {
  assert.equal(
    isBotApiUser({ role: "ai_agent", email: FEEDBACK_BOT_PRESETS.lsm_ai.botEmail }),
    true,
  );
  assert.equal(
    isBotApiUser({ role: "ai_agent", email: FEEDBACK_BOT_PRESETS.comms.botEmail }),
    true,
  );
  assert.equal(isBotApiUser({ role: "ai_agent", email: "helper-bot@lsm.local" }), true);
  assert.equal(isBotApiUser({ role: "ai_agent", email: "plushkin@ai.lsm.local" }), false);
  assert.equal(isBotApiUser({ role: "employee", email: "user@lsm.local" }), false);

  assert.equal(
    resolveBuiltInDmBotUsername(FEEDBACK_BOT_PRESETS.lsm_ai.botEmail),
    "lsm_ai_feedback",
  );
  assert.equal(resolveBuiltInDmBotUsername(FEEDBACK_BOT_PRESETS.comms.botEmail), "comms_feedback");
  assert.equal(resolveBuiltInDmBotUsername("helper-bot@lsm.local"), "helper_bot");
  assert.equal(resolveBuiltInDmBotUsername("custom@bots.lsm.local"), null);

  assert.equal(isFeedbackBotUsername("lsm_ai_feedback"), true);
  assert.equal(isFeedbackBotUsername("COMMS_FEEDBACK"), true);
  assert.equal(isFeedbackBotUsername("helper_bot"), false);

  const fallbackFb = buildBuiltInDmBotCommands("lsm_ai_feedback");
  assert.deepEqual(
    fallbackFb.map((c) => c.command),
    ["/new", "/incidents", "/status", "/close", "/help"],
  );
  const fbActions = buildBotDmQuickActions("lsm_ai_feedback", fallbackFb);
  assert.equal(fbActions.length, 5);
  assert.equal(
    fbActions.every((a) => a.mode === "send"),
    true,
  );

  const helperActions = buildBotDmQuickActions(
    "helper_bot",
    buildBuiltInDmBotCommands("helper_bot"),
  );
  assert.equal(helperActions.find((a) => a.command === "/decide")?.mode, "insert");
  assert.equal(helperActions.find((a) => a.command === "/ping")?.mode, "send");

  const customActions = buildBotDmQuickActions("release_bot", [
    { command: "/deploy", description: "Deploy build", botUsername: "release_bot" },
  ]);
  assert.equal(customActions.length, 1);
  assert.equal(customActions[0]?.mode, "insert");
  assert.equal(customActions[0]?.insertText, "/deploy ");
});

test("feedback thread quick actions and /internal prefix toggle behave idempotently", () => {
  const threadCmds = buildFeedbackThreadBotCommands("lsm_ai_feedback");
  assert.equal(threadCmds.length, 1);
  assert.equal(threadCmds[0]?.command, "/internal");

  const threadActions = buildFeedbackThreadQuickActions();
  assert.equal(threadActions[0]?.mode, "toggle_prefix");
  assert.equal(threadActions[0]?.command, "/internal");

  assert.equal(hasCommandPrefix("", "/internal"), false);
  assert.equal(hasCommandPrefix("/internal check logs", "/internal"), true);
  assert.equal(hasCommandPrefix("  /INTERNAL", "/internal"), true);
  assert.equal(hasCommandPrefix("/internalize", "/internal"), false);

  const added = toggleCommandPrefix("Проверим логи", "/internal");
  assert.deepEqual(added, { nextText: "/internal Проверим логи", active: true });

  const removed = toggleCommandPrefix(added.nextText, "/internal");
  assert.deepEqual(removed, { nextText: "Проверим логи", active: false });

  const emptyToggle = toggleCommandPrefix("", "/internal");
  assert.deepEqual(emptyToggle, { nextText: "/internal ", active: true });
  assert.deepEqual(toggleCommandPrefix(emptyToggle.nextText, "/internal"), {
    nextText: "",
    active: false,
  });
});

test("feedback channel post detection, quick reactions, and hide-resolved filtering work end-to-end", () => {
  assert.deepEqual(FEEDBACK_CONTROL_EMOJIS, ["👀", "✅", "❌", "❓", "⚠️"]);
  assert.equal(FEEDBACK_CONTROL_ACTIONS.length, 5);
  assert.ok(FEEDBACK_TERMINAL_REACTION_EMOJIS.includes("✅"));
  assert.ok(FEEDBACK_TERMINAL_REACTION_EMOJIS.includes("❌"));

  assert.equal(parseFeedbackPostStatus("### [AI-0001] Тест\nСтатус: 🆕 **Новое**\nТекст"), "new");
  assert.equal(
    parseFeedbackPostStatus("### [AI-0002] Тест\nСтатус: 👀 **В работе**\nТекст"),
    "in_progress",
  );
  assert.equal(
    parseFeedbackPostStatus("### [AI-0003] Тест\nСтатус: ✅ **Выполнено**\nТекст"),
    "resolved",
  );
  assert.equal(
    parseFeedbackPostStatus("### [AI-0004] Тест\nСтатус: ❌ **Отклонено**\nТекст"),
    "rejected",
  );
  assert.equal(
    parseFeedbackPostStatus("### [AI-0005] Тест\nСтатус: ❓ **Ждёт уточнения**\nТекст"),
    "waiting_user",
  );
  assert.equal(
    parseFeedbackPostStatus("### [AI-0006] Тест\nСтатус: ⚠️ **Проблема провайдера**\nТекст"),
    "provider_issue",
  );
  assert.equal(parseFeedbackPostStatus("Обычное сообщение"), null);

  assert.equal(isFeedbackTicketClosedStatus("resolved"), true);
  assert.equal(isFeedbackTicketClosedStatus("rejected"), true);
  assert.equal(isFeedbackTicketClosedStatus("new"), false);
  assert.equal(isFeedbackTicketClosedStatus("in_progress"), false);

  const activePost = {
    id: "m-1",
    senderRole: "ai_agent",
    threadRootId: null,
    deletedAt: null,
    content: "### [AI-0001] Баг\nСтатус: 🆕 **Новое**\nНе открывается окно",
  };
  const resolvedPost = {
    id: "m-2",
    senderRole: "ai_agent",
    threadRootId: null,
    deletedAt: null,
    content: "### [AI-0002] Готово\nСтатус: ✅ **Выполнено**\nИсправлено",
  };
  const rejectedPost = {
    id: "m-3",
    senderRole: "ai_agent",
    threadRootId: null,
    deletedAt: null,
    content: "### [AI-0003] Дубль\nСтатус: ❌ **Отклонено**\nДубликат",
  };
  const manualAnnouncement = {
    id: "m-4",
    senderRole: "admin",
    threadRootId: null,
    deletedAt: null,
    content: "Обновление дежурств на неделю",
  };
  const threadReply = {
    id: "m-5",
    senderRole: "ai_agent",
    threadRootId: "m-1",
    deletedAt: null,
    content: "### [AI-0001] Баг\nСтатус: 🆕 **Новое**",
  };

  assert.equal(isFeedbackTicketPostMessage(activePost), true);
  assert.equal(isFeedbackTicketPostMessage(manualAnnouncement), false);
  assert.equal(isFeedbackTicketPostMessage(threadReply), false);
  assert.equal(
    isFeedbackTicketPostMessage({ ...activePost, deletedAt: "2026-12-17T00:00:00.000Z" }),
    false,
  );

  assert.deepEqual(
    getMessageQuickReactions({ isFeedbackPost: true, defaultReactions: ["👍", "❤️"] }),
    FEEDBACK_CONTROL_EMOJIS,
  );
  assert.deepEqual(
    getMessageQuickReactions({ isFeedbackPost: false, defaultReactions: ["👍", "❤️"] }),
    ["👍", "❤️"],
  );

  const allMsgs = [activePost, resolvedPost, rejectedPost, manualAnnouncement];
  const filtered = filterFeedbackChannelMessages(allMsgs, {
    isFeedbackChannel: true,
    hideResolved: true,
  });
  assert.deepEqual(
    filtered.visible.map((m) => m.id),
    ["m-1", "m-4"],
  );
  assert.equal(filtered.activeTicketCount, 1);
  assert.equal(filtered.hiddenResolvedCount, 2);
  assert.equal(filtered.totalResolvedCount, 2);

  // Highlighted resolved post remains visible when jumping to it
  const jumped = filterFeedbackChannelMessages(allMsgs, {
    isFeedbackChannel: true,
    hideResolved: true,
    alwaysVisibleId: "m-2",
  });
  assert.deepEqual(
    jumped.visible.map((m) => m.id),
    ["m-1", "m-2", "m-4"],
  );
  assert.equal(jumped.hiddenResolvedCount, 1);

  // Reopened ticket (status badge changed back to 🆕) automatically returns to the active feed
  const reopened = filterFeedbackChannelMessages(
    [
      activePost,
      {
        ...resolvedPost,
        content: resolvedPost.content.replace("✅ **Выполнено**", "🆕 **Новое**"),
      },
      rejectedPost,
      manualAnnouncement,
    ],
    { isFeedbackChannel: true, hideResolved: true },
  );
  assert.deepEqual(
    reopened.visible.map((m) => m.id),
    ["m-1", "m-2", "m-4"],
  );
  assert.equal(reopened.activeTicketCount, 2);
  assert.equal(reopened.hiddenResolvedCount, 1);
});
