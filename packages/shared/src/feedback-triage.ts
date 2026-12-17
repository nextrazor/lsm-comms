import type {
  FeedbackProduct,
  FeedbackTicketStatus,
  FeedbackTriageResultDTO,
  ProviderIncidentDTO,
} from "./feedback.js";

export interface FeedbackControlAction {
  readonly status: FeedbackTicketStatus;
  readonly emoji: string;
  readonly label: string;
  readonly shortLabel: string;
}

/** Ordered support-team control actions shown under feedback channel posts and in quick reactions. */
export const FEEDBACK_CONTROL_ACTIONS: readonly FeedbackControlAction[] = [
  { status: "in_progress", emoji: "👀", label: "В работе", shortLabel: "В работе" },
  { status: "resolved", emoji: "✅", label: "Выполнено", shortLabel: "Выполнено" },
  { status: "rejected", emoji: "❌", label: "Отклонено", shortLabel: "Отклонено" },
  { status: "waiting_user", emoji: "❓", label: "Ждёт уточнения", shortLabel: "Уточнить" },
  { status: "provider_issue", emoji: "⚠️", label: "Проблема провайдера", shortLabel: "Провайдер" },
];

export const FEEDBACK_CONTROL_EMOJIS: readonly string[] = FEEDBACK_CONTROL_ACTIONS.map(
  (a) => a.emoji,
);

/** Reaction emojis that map to terminal (closed) ticket statuses and must be cleared on reopen. */
export const FEEDBACK_TERMINAL_REACTION_EMOJIS: readonly string[] = [
  "✅",
  "☑️",
  "☑",
  "✔️",
  "✔",
  "🎉",
  "❌",
  "🚫",
];

const REACTION_TO_STATUS: ReadonlyMap<string, FeedbackTicketStatus> = new Map([
  ["👀", "in_progress"],
  ["🔧", "in_progress"],
  ["⚙️", "in_progress"],
  ["⚙", "in_progress"],
  ["🛠", "in_progress"],
  ["🛠️", "in_progress"],
  ["✅", "resolved"],
  ["☑️", "resolved"],
  ["☑", "resolved"],
  ["✔️", "resolved"],
  ["✔", "resolved"],
  ["🎉", "resolved"],
  ["❌", "rejected"],
  ["🚫", "rejected"],
  ["❓", "waiting_user"],
  ["💬", "waiting_user"],
  ["⚠️", "provider_issue"],
  ["⚠", "provider_issue"],
  ["🔥", "provider_issue"],
  ["🌐", "provider_issue"],
]);

const STATUS_PRIORITY: readonly FeedbackTicketStatus[] = [
  "resolved",
  "rejected",
  "provider_issue",
  "waiting_user",
  "in_progress",
];

export function resolveFeedbackStatusFromReaction(emoji: string): FeedbackTicketStatus | null {
  return REACTION_TO_STATUS.get(emoji.trim()) ?? null;
}

export function resolveFeedbackStatusFromReactionList(
  emojis: readonly string[],
): FeedbackTicketStatus | null {
  const matched = new Set<FeedbackTicketStatus>();
  for (const e of emojis) {
    const st = resolveFeedbackStatusFromReaction(e);
    if (st) matched.add(st);
  }
  for (const candidate of STATUS_PRIORITY) {
    if (matched.has(candidate)) return candidate;
  }
  return null;
}

const INTERNAL_COMMENT_RE = /^(?:\/internal\b|#internal\b|🔒)/i;

export function isInternalFeedbackComment(content: string): boolean {
  return INTERNAL_COMMENT_RE.test(content.trim());
}

/** True when a ticket status represents a completed/closed ticket (`resolved` or `rejected`). */
export function isFeedbackTicketClosedStatus(
  status: FeedbackTicketStatus | null | undefined,
): boolean {
  return status === "resolved" || status === "rejected";
}

const FEEDBACK_POST_HEADER_RE = /^### \[[A-Z0-9_-]+-\d+\]/m;
const FEEDBACK_POST_STATUS_LINE_RE = /^Статус:\s*(\S+)/m;

/** Parses the ticket status from a feedback channel post's `Статус: <emoji> **...**` line. */
export function parseFeedbackPostStatus(content: string): FeedbackTicketStatus | null {
  const m = FEEDBACK_POST_STATUS_LINE_RE.exec(content);
  const emoji = m?.[1]?.trim();
  if (!emoji) return null;
  if (emoji === "🆕") return "new";
  return resolveFeedbackStatusFromReaction(emoji);
}

export interface FeedbackPostMessageLike {
  readonly id: string;
  readonly content: string;
  readonly senderRole?: string | null;
  readonly threadRootId?: string | null;
  readonly deletedAt?: string | null;
}

/** True when a channel message is a top-level feedback ticket post published by a feedback bot. */
export function isFeedbackTicketPostMessage(
  msg: Pick<FeedbackPostMessageLike, "content" | "senderRole" | "threadRootId" | "deletedAt">,
): boolean {
  if (msg.deletedAt || msg.threadRootId || msg.senderRole !== "ai_agent") return false;
  return FEEDBACK_POST_HEADER_RE.test(msg.content) && parseFeedbackPostStatus(msg.content) !== null;
}

/** Returns feedback control emojis for feedback ticket posts, otherwise the default quick reactions. */
export function getMessageQuickReactions(opts: {
  isFeedbackPost: boolean;
  defaultReactions: readonly string[];
}): readonly string[] {
  return opts.isFeedbackPost ? FEEDBACK_CONTROL_EMOJIS : opts.defaultReactions;
}

export interface FeedbackChannelFilterResult<T> {
  readonly visible: T[];
  readonly hiddenResolvedCount: number;
  readonly activeTicketCount: number;
  readonly totalResolvedCount: number;
}

/**
 * Filters a feedback channel's messages on the client: hides `resolved`/`rejected` ticket posts
 * when `hideResolved` is enabled while always keeping non-ticket messages and `alwaysVisibleId`.
 */
export function filterFeedbackChannelMessages<T extends FeedbackPostMessageLike>(
  messages: readonly T[],
  opts: {
    isFeedbackChannel: boolean;
    hideResolved: boolean;
    alwaysVisibleId?: string | null;
  },
): FeedbackChannelFilterResult<T> {
  if (!opts.isFeedbackChannel) {
    return {
      visible: [...messages],
      hiddenResolvedCount: 0,
      activeTicketCount: 0,
      totalResolvedCount: 0,
    };
  }
  const visible: T[] = [];
  let hiddenResolvedCount = 0;
  let activeTicketCount = 0;
  let totalResolvedCount = 0;
  for (const msg of messages) {
    if (!isFeedbackTicketPostMessage(msg)) {
      visible.push(msg);
      continue;
    }
    const status = parseFeedbackPostStatus(msg.content);
    if (isFeedbackTicketClosedStatus(status)) {
      totalResolvedCount += 1;
      if (opts.hideResolved && msg.id !== opts.alwaysVisibleId) {
        hiddenResolvedCount += 1;
        continue;
      }
    } else {
      activeTicketCount += 1;
    }
    visible.push(msg);
  }
  return { visible, hiddenResolvedCount, activeTicketCount, totalResolvedCount };
}

interface ProviderSignatureRule {
  readonly provider: string;
  readonly providerName: string;
  readonly patterns: readonly RegExp[];
  readonly overloadPatterns?: readonly RegExp[];
  readonly fallbackUserMessage: string;
}

const PROVIDER_SIGNATURE_RULES: readonly ProviderSignatureRule[] = [
  {
    provider: "anthropic",
    providerName: "Anthropic (Claude)",
    patterns: [/\bclaude\b/i, /\banthropic\b/i, /\bsonnet\b/i, /\bopus\b/i, /\bhaiku\b/i],
    overloadPatterns: [
      /\baccount\s+pool\s+exhausted\b/i,
      /\boverloaded_error\b/i,
      /\b529\b/i,
      /claude\s+не\s+справляется/i,
    ],
    fallbackUserMessage:
      "Похоже, проблема на стороне провайдера Anthropic (Claude) или его пула моделей. Попробуйте повторить запрос позже или переключиться на другую модель.",
  },
  {
    provider: "openai",
    providerName: "OpenAI (ChatGPT / Codex)",
    patterns: [/\bopenai\b/i, /\bchatgpt\b/i, /\bcodex\b/i, /\bgpt-[45]/i],
    overloadPatterns: [
      /\bselected\s+model\s+is\s+at\s+capacity\b/i,
      /chatgpt\s+не\s+справляется/i,
      /\brate_limit_exceeded\b/i,
    ],
    fallbackUserMessage:
      "Похоже, проблема на стороне провайдера OpenAI (ChatGPT / Codex): модель перегружена или достигнут лимит. Попробуйте позже или выберите другую модель.",
  },
  {
    provider: "modelproxy",
    providerName: "ModelProxy",
    patterns: [/\bmodelproxy\b/i, /\bmodel[\s_-]*proxy\b/i, /прокси\s+модел/i],
    overloadPatterns: [/\baccount\s+pool\s+exhausted\b/i, /\b502\b|\b503\b|\b504\b/i],
    fallbackUserMessage:
      "Похоже, проблема на стороне шлюза ModelProxy (перегрузка пула или недоступность API). Попробуйте повторить позже или сменить модель.",
  },
  {
    provider: "glm",
    providerName: "Z.AI (GLM)",
    patterns: [/\bglm\b/i, /\bz\.ai\b/i, /\bzhipu\b/i],
    fallbackUserMessage:
      "Похоже, проблема на стороне провайдера Z.AI (GLM). Попробуйте позже или выберите другую модель.",
  },
  {
    provider: "comms_livekit",
    providerName: "LiveKit (ВКС / WebRTC)",
    patterns: [
      /\blivekit\b/i,
      /\bwebrtc\b/i,
      /\bturn\b/i,
      /\bice\s+failed\b/i,
      /звонок\s+не\s+подключа/i,
      /вкс\s+не\s+работа/i,
    ],
    fallbackUserMessage:
      "Похоже, сейчас есть проблема на стороне медиа-сервера ВКС (LiveKit / TURN). Команда уже в курсе и проверяет соединение.",
  },
  {
    provider: "comms_s3",
    providerName: "S3 Хранилище",
    patterns: [/\bs3\b/i, /\bseaweed/i, /\bselcloud\b/i, /вложени[яей]\s+не\s+загружа/i],
    fallbackUserMessage:
      "Похоже, проблема на стороне объектного хранилища файлов (S3). Попробуйте загрузить файл чуть позже.",
  },
  {
    provider: "comms_oidc",
    providerName: "Корпоративный SSO (Keycloak)",
    patterns: [/\boidc\b/i, /\bkeycloak\b/i, /\bsso\b/i, /не\s+пускает\s+по\s+sso/i],
    fallbackUserMessage:
      "Похоже, проблема на стороне сервиса корпоративной авторизации (SSO / Keycloak).",
  },
  {
    provider: "comms_ai_agent",
    providerName: "ИИ-агент Плюшкин",
    patterns: [/плюшкин/i, /\bplushkin\b/i, /\bstt\b/i, /\btts\b/i, /транскрибац/i],
    fallbackUserMessage:
      "Похоже, сейчас есть временная проблема на стороне сервиса ИИ-агента «Плюшкин».",
  },
];

const GENERIC_OUTAGE_TEXT_RE =
  /\b(502|503|504|529|429|timeout|overloaded|unavailable|rate\s*limit|at\s*capacity|network\s*error)\b|не\s+отвеча|не\s+работает|лежит|падает|перегруж|ошибка\s+провайдера|таймаут/i;

function normalizeProviderKey(raw: string | undefined | null): string | null {
  const s = raw?.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("anthropic") || s.includes("claude")) return "anthropic";
  if (s.includes("openai") || s.includes("codex") || s.includes("chatgpt")) return "openai";
  if (s.includes("modelproxy")) return "modelproxy";
  if (s.includes("glm") || s.includes("z.ai")) return "glm";
  if (s.includes("livekit")) return "comms_livekit";
  if (s.includes("s3") || s.includes("seaweed")) return "comms_s3";
  if (s.includes("oidc") || s.includes("keycloak") || s.includes("sso")) return "comms_oidc";
  return s;
}

function incidentMatchesProvider(incident: ProviderIncidentDTO, providerKey: string): boolean {
  const incKey = incident.provider.toLowerCase();
  if (incKey === providerKey) return true;
  if (providerKey === "modelproxy" && incKey.startsWith("modelproxy")) return true;
  if (incKey.startsWith("modelproxy") && (providerKey === "anthropic" || providerKey === "openai"))
    return true;
  return false;
}

/**
 * Pure L1 triage: matches a user's feedback message/metadata against active provider incidents
 * and known upstream overload/outage signatures.
 */
export function evaluateProviderFirstLineTriage(input: {
  product: FeedbackProduct;
  text: string;
  providerHint?: string | null;
  errorCode?: string | null;
  errorText?: string | null;
  activeIncidents: readonly ProviderIncidentDTO[];
}): FeedbackTriageResultDTO {
  const scopedIncidents = input.activeIncidents.filter(
    (inc) => inc.status !== "resolved" && inc.products.includes(input.product),
  );
  const haystack = [
    input.text,
    input.providerHint ?? "",
    input.errorCode ?? "",
    input.errorText ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  const haystackLower = haystack.toLowerCase();

  let detectedProvider = normalizeProviderKey(input.providerHint);
  let matchedRule: ProviderSignatureRule | null = null;
  let hasExplicitOverloadSignature = false;

  for (const rule of PROVIDER_SIGNATURE_RULES) {
    const overloadHit = rule.overloadPatterns?.some((re) => re.test(haystack)) ?? false;
    const patternHit = rule.patterns.some((re) => re.test(haystack));
    if (overloadHit) {
      detectedProvider = rule.provider;
      matchedRule = rule;
      hasExplicitOverloadSignature = true;
      break;
    }
    if (!detectedProvider && patternHit) {
      detectedProvider = rule.provider;
      matchedRule = rule;
    } else if (detectedProvider === rule.provider && !matchedRule) {
      matchedRule = rule;
    }
  }

  for (const inc of scopedIncidents) {
    const kwHit = inc.keywords.some(
      (kw) => kw.length >= 2 && haystackLower.includes(kw.toLowerCase()),
    );
    const compHit = inc.affectedComponents.some(
      (c) => c.length >= 3 && haystackLower.includes(c.toLowerCase()),
    );
    const providerHit = detectedProvider ? incidentMatchesProvider(inc, detectedProvider) : false;
    if (kwHit || compHit || providerHit) {
      return {
        isProviderIssue: true,
        confidence: "high",
        detectedProvider: inc.provider,
        matchedIncident: inc,
        activeIncidents: scopedIncidents,
        userMessage: inc.userMessage,
      };
    }
  }

  if (GENERIC_OUTAGE_TEXT_RE.test(haystack) && scopedIncidents.length > 0) {
    const top =
      scopedIncidents.find((i) => i.severity === "major_outage") ??
      scopedIncidents.find((i) => i.severity === "partial_outage") ??
      scopedIncidents[0]!;
    return {
      isProviderIssue: true,
      confidence: "medium",
      detectedProvider: top.provider,
      matchedIncident: top,
      activeIncidents: scopedIncidents,
      userMessage: top.userMessage,
    };
  }

  if (hasExplicitOverloadSignature && matchedRule) {
    return {
      isProviderIssue: true,
      confidence: "medium",
      detectedProvider: matchedRule.provider,
      matchedIncident: null,
      activeIncidents: scopedIncidents,
      userMessage: matchedRule.fallbackUserMessage,
    };
  }

  return {
    isProviderIssue: false,
    confidence: "low",
    detectedProvider,
    matchedIncident: null,
    activeIncidents: scopedIncidents,
    userMessage: null,
  };
}
