import assert from "node:assert/strict";
import test from "node:test";
import {
  createProviderIncidentSchema,
  evaluateProviderFirstLineTriage,
  feedbackTriageSchema,
  isBuiltInBotUsername,
  isInternalFeedbackComment,
  type ProviderIncidentDTO,
  resolveFeedbackStatusFromReaction,
  resolveFeedbackStatusFromReactionList,
  submitFeedbackTicketSchema,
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
