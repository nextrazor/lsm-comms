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
import { users } from "./schema.js";

export const userMeetingNotificationPrefs = pgTable("user_meeting_notification_prefs", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  remindersEnabled: boolean("reminders_enabled").notNull().default(true),
  reminderMinutes: jsonb("reminder_minutes").$type<number[]>().notNull().default([15]),
  notifyNewMeetings: boolean("notify_new_meetings").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const meetingReminderDeliveries = pgTable(
  "meeting_reminder_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    eventKey: text("event_key").notNull(),
    occurrenceStartAt: timestamp("occurrence_start_at", { withTimezone: true }).notNull(),
    minutesBefore: integer("minutes_before").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("meeting_reminder_deliveries_unique").on(
      t.userId,
      t.source,
      t.eventKey,
      t.occurrenceStartAt,
      t.minutesBefore,
    ),
    index("meeting_reminder_deliveries_occ_idx").on(t.occurrenceStartAt),
  ],
);

export const userUnseenMeetings = pgTable(
  "user_unseen_meetings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    itemKey: text("item_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("user_unseen_meetings_unique").on(t.userId, t.source, t.itemKey),
    index("user_unseen_meetings_user_idx").on(t.userId, t.createdAt),
  ],
);
