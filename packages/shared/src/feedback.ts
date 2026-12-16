import { z } from "zod";
import type { AttachmentDTO } from "./types.js";

export const FEEDBACK_PRODUCTS = ["lsm_ai", "comms"] as const;
export type FeedbackProduct = (typeof FEEDBACK_PRODUCTS)[number];

export const FEEDBACK_TICKET_STATUSES = [
  "new",
  "in_progress",
  "waiting_user",
  "provider_issue",
  "resolved",
  "rejected",
] as const;
export type FeedbackTicketStatus = (typeof FEEDBACK_TICKET_STATUSES)[number];

export const FEEDBACK_TICKET_CATEGORIES = [
  "bug",
  "feature",
  "question",
  "provider_issue",
  "other",
] as const;
export type FeedbackTicketCategory = (typeof FEEDBACK_TICKET_CATEGORIES)[number];

export const FEEDBACK_TICKET_SOURCES = ["bot_dm", "api"] as const;
export type FeedbackTicketSource = (typeof FEEDBACK_TICKET_SOURCES)[number];

export const PROVIDER_INCIDENT_SEVERITIES = [
  "degraded",
  "partial_outage",
  "major_outage",
  "maintenance",
] as const;
export type ProviderIncidentSeverity = (typeof PROVIDER_INCIDENT_SEVERITIES)[number];

export const PROVIDER_INCIDENT_STATUSES = ["active", "monitoring", "resolved"] as const;
export type ProviderIncidentStatus = (typeof PROVIDER_INCIDENT_STATUSES)[number];

export const PROVIDER_INCIDENT_SOURCES = ["auto_statuspage", "auto_probe", "manual"] as const;
export type ProviderIncidentSource = (typeof PROVIDER_INCIDENT_SOURCES)[number];

export const PROVIDER_HEALTH_STATUSES = [
  "operational",
  "degraded",
  "outage",
  "maintenance",
  "unknown",
] as const;
export type ProviderHealthStatus = (typeof PROVIDER_HEALTH_STATUSES)[number];

export const FEEDBACK_TOKEN_HEADER = "X-Feedback-Token";

export interface FeedbackBotPreset {
  readonly product: FeedbackProduct;
  readonly botUsername: string;
  readonly botEmail: string;
  readonly botDisplayName: string;
  readonly botDescription: string;
  readonly channelTitle: string;
  readonly channelDescription: string;
  readonly ticketPrefix: string;
  readonly welcomeMessage: string;
}

export const FEEDBACK_BOT_PRESETS: Record<FeedbackProduct, FeedbackBotPreset> = {
  lsm_ai: {
    product: "lsm_ai",
    botUsername: "lsm_ai_feedback",
    botEmail: "lsm-ai-feedback-bot@bots.lsm.local",
    botDisplayName: "Обратная связь · LSM.AI",
    botDescription:
      "Приём обращений, багов, скриншотов и файлов по LSM.AI v3 + первая линия по статусу ИИ-провайдеров.",
    channelTitle: "LSM.AI · Обратная связь",
    channelDescription:
      "Входящие обращения пользователей LSM.AI v3 (из бота и API). Комментарии под постом доставляются автору, реакции меняют статус.",
    ticketPrefix: "AI",
    welcomeMessage:
      "Привет! Я бот обратной связи **LSM.AI**. Просто напишите сообщение, приложите скриншоты или файлы — я проверю статус ИИ-провайдеров и передам обращение команде. Команды: `/incidents` (статус провайдеров), `/status` (мои обращения), `/new` (новое обращение), `/close` (закрыть текущее).",
  },
  comms: {
    product: "comms",
    botUsername: "comms_feedback",
    botEmail: "comms-feedback-bot@bots.lsm.local",
    botDisplayName: "Обратная связь · LSM.Comms",
    botDescription:
      "Приём обращений, багов, скриншотов и файлов по LSM.Comms + первая линия по статусу сервисов и провайдеров.",
    channelTitle: "LSM.Comms · Обратная связь",
    channelDescription:
      "Входящие обращения пользователей LSM.Comms (ВКС, чаты, звонки, почта, Плюшкин, клиенты). Комментарии под постом доставляются автору, реакции меняют статус.",
    ticketPrefix: "COMMS",
    welcomeMessage:
      "Привет! Я бот обратной связи **LSM.Comms**. Напишите, что случилось или какую идею предлагаете, приложите скриншоты или файлы — я проверю статус сервисов и передам обращение команде. Команды: `/incidents` (статус сервисов), `/status` (мои обращения), `/new` (новое обращение), `/close` (закрыть текущее).",
  },
};

export const FEEDBACK_STATUS_META: Record<
  FeedbackTicketStatus,
  { readonly emoji: string; readonly label: string }
> = {
  new: { emoji: "🆕", label: "Новое" },
  in_progress: { emoji: "👀", label: "В работе" },
  waiting_user: { emoji: "❓", label: "Ждёт уточнения" },
  provider_issue: { emoji: "⚠️", label: "Проблема провайдера" },
  resolved: { emoji: "✅", label: "Выполнено" },
  rejected: { emoji: "❌", label: "Отклонено" },
};

export const PROVIDER_SEVERITY_LABELS: Record<ProviderIncidentSeverity, string> = {
  degraded: "Деградация",
  partial_outage: "Частичный сбой",
  major_outage: "Крупный сбой",
  maintenance: "Техработы",
};

// --- Zod Schemas ---

export const feedbackProductSchema = z.enum(FEEDBACK_PRODUCTS);
export const feedbackTicketStatusSchema = z.enum(FEEDBACK_TICKET_STATUSES);
export const feedbackTicketCategorySchema = z.enum(FEEDBACK_TICKET_CATEGORIES);
export const providerIncidentSeveritySchema = z.enum(PROVIDER_INCIDENT_SEVERITIES);
export const providerIncidentStatusSchema = z.enum(PROVIDER_INCIDENT_STATUSES);

export const feedbackAttachmentInputSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120).default("application/octet-stream"),
  base64: z
    .string()
    .min(4)
    .max(28 * 1024 * 1024),
});
export type FeedbackAttachmentInput = z.infer<typeof feedbackAttachmentInputSchema>;

export const feedbackMetadataSchema = z
  .object({
    appVersion: z.string().trim().max(80).optional(),
    os: z.string().trim().max(80).optional(),
    arch: z.string().trim().max(40).optional(),
    provider: z.string().trim().max(80).optional(),
    model: z.string().trim().max(120).optional(),
    errorCode: z.string().trim().max(120).optional(),
    errorText: z.string().trim().max(4000).optional(),
    mode: z.string().trim().max(40).optional(),
    contour: z.string().trim().max(80).optional(),
    externalRef: z.string().trim().max(200).optional(),
    diagnostics: z.string().trim().max(8000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  })
  .strict();
export type FeedbackMetadataDTO = z.infer<typeof feedbackMetadataSchema>;

export const submitFeedbackTicketSchema = z.object({
  message: z.string().trim().min(1).max(8000),
  title: z.string().trim().max(160).optional(),
  category: feedbackTicketCategorySchema.optional().default("bug"),
  author: z
    .object({
      name: z.string().trim().min(1).max(120),
      email: z.string().trim().email().max(200).optional(),
      login: z.string().trim().max(120).optional(),
    })
    .optional(),
  metadata: feedbackMetadataSchema.optional(),
  attachments: z.array(feedbackAttachmentInputSchema).max(10).optional().default([]),
});
export type SubmitFeedbackTicketInput = z.infer<typeof submitFeedbackTicketSchema>;

export const submitFeedbackCommentSchema = z.object({
  message: z.string().trim().min(1).max(8000),
  authorName: z.string().trim().min(1).max(120).optional(),
  attachments: z.array(feedbackAttachmentInputSchema).max(10).optional().default([]),
});
export type SubmitFeedbackCommentInput = z.infer<typeof submitFeedbackCommentSchema>;

export const feedbackTriageSchema = z.object({
  product: feedbackProductSchema,
  text: z.string().trim().min(1).max(8000),
  provider: z.string().trim().max(80).optional(),
  errorCode: z.string().trim().max(120).optional(),
  errorText: z.string().trim().max(4000).optional(),
});
export type FeedbackTriageInput = z.infer<typeof feedbackTriageSchema>;

export const updateFeedbackBotSchema = z
  .object({
    isEnabled: z.boolean().optional(),
    autoTriageEnabled: z.boolean().optional(),
    channelConversationId: z.string().uuid().nullable().optional(),
    welcomeMessage: z.string().trim().max(2000).nullable().optional(),
  })
  .refine(
    (d) =>
      d.isEnabled !== undefined ||
      d.autoTriageEnabled !== undefined ||
      d.channelConversationId !== undefined ||
      d.welcomeMessage !== undefined,
    { message: "Необходимо передать хотя бы одно поле для обновления" },
  );
export type UpdateFeedbackBotInput = z.infer<typeof updateFeedbackBotSchema>;

export const createProviderIncidentSchema = z.object({
  provider: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9_.-]+$/, "Код провайдера: латиница, цифры, '_', '-' или '.'"),
  providerName: z.string().trim().min(2).max(120),
  products: z.array(feedbackProductSchema).min(1).default(["lsm_ai", "comms"]),
  severity: providerIncidentSeveritySchema.default("degraded"),
  status: providerIncidentStatusSchema.default("active"),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(4000),
  userMessage: z.string().trim().min(3).max(2000),
  externalUrl: z.string().trim().url().max(500).nullable().optional(),
  affectedComponents: z.array(z.string().trim().min(1).max(120)).max(20).optional().default([]),
  keywords: z.array(z.string().trim().min(2).max(60)).max(30).optional().default([]),
});
export type CreateProviderIncidentInput = z.infer<typeof createProviderIncidentSchema>;

export const updateProviderIncidentSchema = z
  .object({
    severity: providerIncidentSeveritySchema.optional(),
    status: providerIncidentStatusSchema.optional(),
    products: z.array(feedbackProductSchema).min(1).optional(),
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(3).max(4000).optional(),
    userMessage: z.string().trim().min(3).max(2000).optional(),
    externalUrl: z.string().trim().url().max(500).nullable().optional(),
    affectedComponents: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
    keywords: z.array(z.string().trim().min(2).max(60)).max(30).optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: "Необходимо передать хотя бы одно поле для обновления",
  });
export type UpdateProviderIncidentInput = z.infer<typeof updateProviderIncidentSchema>;

// --- Public & Admin DTOs ---

export interface ProviderIncidentDTO {
  id: string;
  provider: string;
  providerName: string;
  products: FeedbackProduct[];
  source: ProviderIncidentSource;
  severity: ProviderIncidentSeverity;
  status: ProviderIncidentStatus;
  title: string;
  description: string;
  userMessage: string;
  externalUrl: string | null;
  affectedComponents: string[];
  keywords: string[];
  startedAt: string;
  resolvedAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderHealthCheckDTO {
  provider: string;
  providerName: string;
  products: FeedbackProduct[];
  checkKind: "statuspage_v2" | "http_probe" | "internal_health";
  endpointUrl: string | null;
  status: ProviderHealthStatus;
  indicator: string | null;
  summary: string;
  latencyMs: number | null;
  activeIncidentCount: number;
  lastCheckedAt: string;
  lastError: string | null;
}

export interface ProviderIncidentsResponseDTO {
  ok: boolean;
  product: FeedbackProduct | "all";
  checkedAt: string;
  hasActiveIssues: boolean;
  overallStatus: ProviderHealthStatus;
  incidents: ProviderIncidentDTO[];
  providers: ProviderHealthCheckDTO[];
}

export interface FeedbackTriageResultDTO {
  isProviderIssue: boolean;
  confidence: "high" | "medium" | "low";
  detectedProvider: string | null;
  matchedIncident: ProviderIncidentDTO | null;
  activeIncidents: ProviderIncidentDTO[];
  userMessage: string | null;
}

export interface FeedbackBotConfigDTO {
  id: string;
  product: FeedbackProduct;
  botId: string;
  botUserId: string;
  botUsername: string;
  botDisplayName: string;
  channelConversationId: string | null;
  channelTitle: string | null;
  ticketPrefix: string;
  isEnabled: boolean;
  autoTriageEnabled: boolean;
  hasIngestToken: boolean;
  ingestTokenPrefix: string | null;
  welcomeMessage: string | null;
  openTicketsCount: number;
  totalTicketsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackTicketDTO {
  id: string;
  product: FeedbackProduct;
  ticketCode: string;
  source: FeedbackTicketSource;
  status: FeedbackTicketStatus;
  category: FeedbackTicketCategory | null;
  authorUserId: string | null;
  authorName: string;
  authorEmail: string | null;
  authorLogin: string | null;
  channelConversationId: string;
  channelPostMessageId: string;
  title: string | null;
  summary: string;
  metadata: FeedbackMetadataDTO | null;
  matchedIncidentId: string | null;
  matchedProvider: string | null;
  linkedCommsUser: boolean;
  attachmentsCount: number;
  resolvedAt: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackTicketCommentDTO {
  id: string;
  senderName: string;
  fromSupport: boolean;
  content: string;
  attachments: AttachmentDTO[];
  createdAt: string;
}

export interface FeedbackTicketDetailDTO {
  ok: boolean;
  ticket: FeedbackTicketDTO;
  matchedIncident: ProviderIncidentDTO | null;
  comments: FeedbackTicketCommentDTO[];
}

export interface FeedbackSubmitResponseDTO {
  ok: boolean;
  ticket: FeedbackTicketDTO;
  triage: FeedbackTriageResultDTO;
}

export interface AdminFeedbackOverviewDTO {
  bots: FeedbackBotConfigDTO[];
  incidents: ProviderIncidentDTO[];
  providers: ProviderHealthCheckDTO[];
  recentTickets: FeedbackTicketDTO[];
  channels: Array<{ id: string; title: string; commentsEnabled: boolean }>;
}
