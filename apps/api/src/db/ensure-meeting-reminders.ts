import { pool } from "./index.js";

/** Idempotently ensures meeting reminder & unseen-meeting tables and push preference columns exist. */
export async function ensureMeetingReminderTables(): Promise<void> {
  await pool.query(`
    ALTER TABLE push_subscriptions
      ADD COLUMN IF NOT EXISTS notify_meetings BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE device_tokens
      ADD COLUMN IF NOT EXISTS notify_meetings BOOLEAN NOT NULL DEFAULT true;

    CREATE TABLE IF NOT EXISTS user_meeting_notification_prefs (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      reminders_enabled BOOLEAN NOT NULL DEFAULT true,
      reminder_minutes JSONB NOT NULL DEFAULT '[15]'::jsonb,
      notify_new_meetings BOOLEAN NOT NULL DEFAULT true,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS meeting_reminder_deliveries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      event_key TEXT NOT NULL,
      occurrence_start_at TIMESTAMPTZ NOT NULL,
      minutes_before INTEGER NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS meeting_reminder_deliveries_unique
      ON meeting_reminder_deliveries (user_id, source, event_key, occurrence_start_at, minutes_before);
    CREATE INDEX IF NOT EXISTS meeting_reminder_deliveries_occ_idx
      ON meeting_reminder_deliveries (occurrence_start_at);

    CREATE TABLE IF NOT EXISTS user_unseen_meetings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      item_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS user_unseen_meetings_unique
      ON user_unseen_meetings (user_id, source, item_key);
    CREATE INDEX IF NOT EXISTS user_unseen_meetings_user_idx
      ON user_unseen_meetings (user_id, created_at);
  `);
}
