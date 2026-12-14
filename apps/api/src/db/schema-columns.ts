import { boolean, timestamp } from "drizzle-orm/pg-core";

export const pushPrefColumns = () => ({
  notifyMessages: boolean("notify_messages").notNull().default(true),
  notifyCalls: boolean("notify_calls").notNull().default(true),
  notifyMail: boolean("notify_mail").notNull().default(true),
  privacyHideContent: boolean("privacy_hide_content").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
});
