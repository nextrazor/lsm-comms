import type { PlushkinResponseStyle } from "@lsm/shared";
import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema.js";

export const userAiPreferences = pgTable("user_ai_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  responseStyle: text("response_style")
    .$type<PlushkinResponseStyle>()
    .notNull()
    .default("balanced"),
  customInstructions: text("custom_instructions").notNull().default(""),
  memoryNotes: jsonb("memory_notes").$type<string[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export * from "./schema-chat-telegram.js";
export * from "./schema-release-channels.js";
export * from "./schema-system-metrics.js";
