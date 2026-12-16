import { pool } from "./index.js";

/** Idempotently adds `reply_quote` and `formatting` columns on startup for zero-downtime upgrades. */
export async function ensureMessageFormattingAndQuoteColumns(): Promise<void> {
  await pool.query(`
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_quote TEXT;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS formatting JSONB;
    ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS reply_quote TEXT;
    ALTER TABLE scheduled_messages ADD COLUMN IF NOT EXISTS formatting JSONB;
  `);
}
