import type {
  FeedbackMetadataDTO,
  FeedbackProduct,
  FeedbackTicketCategory,
  FeedbackTicketSource,
  FeedbackTicketStatus,
  ProviderHealthStatus,
  ProviderIncidentSeverity,
  ProviderIncidentSource,
  ProviderIncidentStatus,
} from "@lsm/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { conversations, messages, users } from "./schema.js";
import { chatBots } from "./schema-chat-telegram.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();

export const providerIncidents = pgTable(
  "provider_incidents",
  {
    id: pk(),
    provider: text("provider").notNull(),
    providerName: text("provider_name").notNull(),
    products: jsonb("products").$type<FeedbackProduct[]>().notNull().default(["lsm_ai", "comms"]),
    source: text("source").$type<ProviderIncidentSource>().notNull().default("manual"),
    externalKey: text("external_key"),
    severity: text("severity").$type<ProviderIncidentSeverity>().notNull().default("degraded"),
    status: text("status").$type<ProviderIncidentStatus>().notNull().default("active"),
    title: text("title").notNull(),
    description: text("description").notNull(),
    userMessage: text("user_message").notNull(),
    externalUrl: text("external_url"),
    affectedComponents: jsonb("affected_components").$type<string[]>().notNull().default([]),
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
    startedAt: tsNow("started_at"),
    resolvedAt: ts("resolved_at"),
    lastCheckedAt: ts("last_checked_at"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("provider_incidents_ext_key_unique")
      .on(t.externalKey)
      .where(sql`${t.externalKey} IS NOT NULL`),
    index("provider_incidents_status_provider_idx").on(t.status, t.provider),
    index("provider_incidents_started_idx").on(t.startedAt),
  ],
);

export const providerHealthChecks = pgTable("provider_health_checks", {
  provider: text("provider").primaryKey(),
  providerName: text("provider_name").notNull(),
  products: jsonb("products").$type<FeedbackProduct[]>().notNull().default(["lsm_ai", "comms"]),
  checkKind: text("check_kind")
    .$type<"statuspage_v2" | "http_probe" | "internal_health">()
    .notNull()
    .default("http_probe"),
  endpointUrl: text("endpoint_url"),
  status: text("status").$type<ProviderHealthStatus>().notNull().default("unknown"),
  indicator: text("indicator"),
  summary: text("summary").notNull().default(""),
  latencyMs: integer("latency_ms"),
  activeIncidentCount: integer("active_incident_count").notNull().default(0),
  lastCheckedAt: tsNow("last_checked_at"),
  lastError: text("last_error"),
});

export const feedbackBots = pgTable(
  "feedback_bots",
  {
    id: pk(),
    product: text("product").$type<FeedbackProduct>().notNull(),
    botId: uuid("bot_id")
      .notNull()
      .references(() => chatBots.id, { onDelete: "cascade" }),
    channelConversationId: uuid("channel_conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    ticketPrefix: text("ticket_prefix").notNull(),
    nextTicketSeq: integer("next_ticket_seq").notNull().default(1),
    isEnabled: boolean("is_enabled").notNull().default(true),
    autoTriageEnabled: boolean("auto_triage_enabled").notNull().default(true),
    ingestTokenHash: text("ingest_token_hash"),
    ingestTokenPrefix: text("ingest_token_prefix"),
    welcomeMessage: text("welcome_message"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("feedback_bots_product_unique").on(t.product),
    uniqueIndex("feedback_bots_bot_unique").on(t.botId),
    uniqueIndex("feedback_bots_token_hash_unique")
      .on(t.ingestTokenHash)
      .where(sql`${t.ingestTokenHash} IS NOT NULL`),
  ],
);

export const feedbackTickets = pgTable(
  "feedback_tickets",
  {
    id: pk(),
    product: text("product").$type<FeedbackProduct>().notNull(),
    ticketCode: text("ticket_code").notNull(),
    source: text("source").$type<FeedbackTicketSource>().notNull().default("bot_dm"),
    status: text("status").$type<FeedbackTicketStatus>().notNull().default("new"),
    category: text("category").$type<FeedbackTicketCategory>(),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    authorEmail: text("author_email"),
    authorLogin: text("author_login"),
    dmConversationId: uuid("dm_conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    channelConversationId: uuid("channel_conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    channelPostMessageId: uuid("channel_post_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    dmAnchorMessageId: uuid("dm_anchor_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    title: text("title"),
    summary: text("summary").notNull(),
    metadata: jsonb("metadata").$type<FeedbackMetadataDTO | null>(),
    matchedIncidentId: uuid("matched_incident_id").references(() => providerIncidents.id, {
      onDelete: "set null",
    }),
    matchedProvider: text("matched_provider"),
    attachmentsCount: integer("attachments_count").notNull().default(0),
    resolvedById: uuid("resolved_by_id").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: ts("resolved_at"),
    lastActivityAt: tsNow("last_activity_at"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("feedback_tickets_code_unique").on(t.ticketCode),
    uniqueIndex("feedback_tickets_post_unique").on(t.channelPostMessageId),
    index("feedback_tickets_product_status_idx").on(t.product, t.status, t.lastActivityAt),
    index("feedback_tickets_dm_idx").on(t.dmConversationId, t.lastActivityAt),
    index("feedback_tickets_author_idx").on(t.authorUserId, t.product),
  ],
);

export const feedbackMessageLinks = pgTable(
  "feedback_message_links",
  {
    id: pk(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => feedbackTickets.id, { onDelete: "cascade" }),
    direction: text("direction")
      .$type<"user_to_channel" | "channel_to_user" | "bot_notice">()
      .notNull(),
    dmMessageId: uuid("dm_message_id").references(() => messages.id, { onDelete: "set null" }),
    channelMessageId: uuid("channel_message_id").references(() => messages.id, {
      onDelete: "set null",
    }),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("feedback_msg_links_ticket_idx").on(t.ticketId, t.createdAt),
    index("feedback_msg_links_dm_idx").on(t.dmMessageId),
    index("feedback_msg_links_channel_idx").on(t.channelMessageId),
  ],
);
