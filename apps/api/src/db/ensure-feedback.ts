import { pool } from "./index.js";

/** Idempotently ensures feedback bot, ticket, and L1 provider incident tables on API startup. */
export async function ensureFeedbackTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS provider_incidents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      provider TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      products JSONB NOT NULL DEFAULT '["lsm_ai","comms"]'::jsonb,
      source TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      severity TEXT NOT NULL DEFAULT 'degraded',
      status TEXT NOT NULL DEFAULT 'active',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      user_message TEXT NOT NULL,
      external_url TEXT,
      affected_components JSONB NOT NULL DEFAULT '[]'::jsonb,
      keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      resolved_at TIMESTAMPTZ,
      last_checked_at TIMESTAMPTZ,
      created_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS provider_incidents_ext_key_unique
      ON provider_incidents (external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS provider_incidents_status_provider_idx
      ON provider_incidents (status, provider);
    CREATE INDEX IF NOT EXISTS provider_incidents_started_idx
      ON provider_incidents (started_at);

    CREATE TABLE IF NOT EXISTS provider_health_checks (
      provider TEXT PRIMARY KEY,
      provider_name TEXT NOT NULL,
      products JSONB NOT NULL DEFAULT '["lsm_ai","comms"]'::jsonb,
      check_kind TEXT NOT NULL DEFAULT 'http_probe',
      endpoint_url TEXT,
      status TEXT NOT NULL DEFAULT 'unknown',
      indicator TEXT,
      summary TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER,
      active_incident_count INTEGER NOT NULL DEFAULT 0,
      last_checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS feedback_bots (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      product TEXT NOT NULL,
      bot_id UUID NOT NULL REFERENCES chat_bots(id) ON DELETE CASCADE,
      channel_conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
      ticket_prefix TEXT NOT NULL,
      next_ticket_seq INTEGER NOT NULL DEFAULT 1,
      is_enabled BOOLEAN NOT NULL DEFAULT true,
      auto_triage_enabled BOOLEAN NOT NULL DEFAULT true,
      ingest_token_hash TEXT,
      ingest_token_prefix TEXT,
      welcome_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS feedback_bots_product_unique ON feedback_bots (product);
    CREATE UNIQUE INDEX IF NOT EXISTS feedback_bots_bot_unique ON feedback_bots (bot_id);
    CREATE UNIQUE INDEX IF NOT EXISTS feedback_bots_token_hash_unique
      ON feedback_bots (ingest_token_hash) WHERE ingest_token_hash IS NOT NULL;

    CREATE TABLE IF NOT EXISTS feedback_tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      product TEXT NOT NULL,
      ticket_code TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'bot_dm',
      status TEXT NOT NULL DEFAULT 'new',
      category TEXT,
      author_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      author_email TEXT,
      author_login TEXT,
      dm_conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
      channel_conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      channel_post_message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      dm_anchor_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
      title TEXT,
      summary TEXT NOT NULL,
      metadata JSONB,
      matched_incident_id UUID REFERENCES provider_incidents(id) ON DELETE SET NULL,
      matched_provider TEXT,
      attachments_count INTEGER NOT NULL DEFAULT 0,
      resolved_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TIMESTAMPTZ,
      last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS feedback_tickets_code_unique ON feedback_tickets (ticket_code);
    CREATE UNIQUE INDEX IF NOT EXISTS feedback_tickets_post_unique
      ON feedback_tickets (channel_post_message_id);
    CREATE INDEX IF NOT EXISTS feedback_tickets_product_status_idx
      ON feedback_tickets (product, status, last_activity_at);
    CREATE INDEX IF NOT EXISTS feedback_tickets_dm_idx
      ON feedback_tickets (dm_conversation_id, last_activity_at);
    CREATE INDEX IF NOT EXISTS feedback_tickets_author_idx
      ON feedback_tickets (author_user_id, product);

    CREATE TABLE IF NOT EXISTS feedback_message_links (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_id UUID NOT NULL REFERENCES feedback_tickets(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,
      dm_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
      channel_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS feedback_msg_links_ticket_idx
      ON feedback_message_links (ticket_id, created_at);
    CREATE INDEX IF NOT EXISTS feedback_msg_links_dm_idx
      ON feedback_message_links (dm_message_id);
    CREATE INDEX IF NOT EXISTS feedback_msg_links_channel_idx
      ON feedback_message_links (channel_message_id);
  `);
}
