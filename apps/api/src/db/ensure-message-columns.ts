import { pool } from "./index.js";

/** Idempotently adds recent schema columns on startup for zero-downtime upgrades. */
export async function ensureMessageFormattingAndQuoteColumns(): Promise<void> {
  await pool.query(`
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_quote TEXT;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS formatting JSONB;
    ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS reply_quote TEXT;
    ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS formatting JSONB;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS auto_start_recording BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS auto_generate_summary BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS send_summary_by_email BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS first_login_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS contact_quick_tags JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS update_download_max_mbps INTEGER NOT NULL DEFAULT 12;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS update_download_during_calls_max_mbps INTEGER NOT NULL DEFAULT 4;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS update_download_max_concurrent INTEGER NOT NULL DEFAULT 4;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS auto_deploy_build_max_cpus INTEGER NOT NULL DEFAULT 2;
    ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS docker_build_cache_keep_gb INTEGER NOT NULL DEFAULT 8;
    ALTER TABLE exchange_external_events ADD COLUMN IF NOT EXISTS body_text TEXT;
    ALTER TABLE exchange_external_events ADD COLUMN IF NOT EXISTS body_html TEXT;
    ALTER TABLE exchange_external_events ADD COLUMN IF NOT EXISTS details_hydrated_at TIMESTAMPTZ;
    ALTER TABLE meeting_participants ADD COLUMN IF NOT EXISTS is_optional BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS optional_external_attendee_emails JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS empty_room_since TIMESTAMPTZ;
    ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS paused_recording_state JSONB;
    CREATE TABLE IF NOT EXISTS conversation_topic_preferences (
      topic_id UUID NOT NULL REFERENCES conversation_topics(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      muted_until TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (topic_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS conv_topic_prefs_user_idx
      ON conversation_topic_preferences (user_id);
  `);

  // Idempotently backfill first_login_at / last_login_at for users who already logged in before this migration.
  await pool.query(`
    WITH activity AS (
      SELECT actor_id AS user_id, MIN(created_at) AS first_at, MAX(created_at) AS last_at
      FROM audit_logs
      WHERE actor_id IS NOT NULL AND action IN ('auth.login_success', 'auth.register')
      GROUP BY actor_id
      UNION ALL
      SELECT user_id, MIN(created_at), MAX(updated_at) FROM device_tokens GROUP BY user_id
      UNION ALL
      SELECT user_id, MIN(created_at), MAX(updated_at) FROM push_subscriptions GROUP BY user_id
      UNION ALL
      SELECT sender_id AS user_id, MIN(created_at), MAX(created_at) FROM messages WHERE sender_id IS NOT NULL GROUP BY sender_id
      UNION ALL
      SELECT user_id, MIN(created_at), MAX(updated_at) FROM exchange_accounts GROUP BY user_id
      UNION ALL
      SELECT user_id, MIN(created_at), MAX(updated_at) FROM chat_folders GROUP BY user_id
    ),
    agg AS (
      SELECT user_id, MIN(first_at) AS first_at, MAX(last_at) AS last_at
      FROM activity
      GROUP BY user_id
    )
    UPDATE users u
    SET
      first_login_at = COALESCE(u.first_login_at, agg.first_at),
      last_login_at = COALESCE(u.last_login_at, agg.last_at)
    FROM agg
    WHERE u.id = agg.user_id
      AND (u.first_login_at IS NULL OR u.last_login_at IS NULL);
  `);
}
