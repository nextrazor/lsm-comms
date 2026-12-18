import { pool } from "./index.js";

/** Idempotently ensures collaborative whiteboard tables and indexes exist on API startup. */
export async function ensureWhiteboardTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS whiteboards (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'standalone',
      owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
      edit_policy TEXT NOT NULL DEFAULT 'all_participants',
      access_policy TEXT NOT NULL DEFAULT 'owner_only',
      elements_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      app_state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      revision INTEGER NOT NULL DEFAULT 0,
      element_count INTEGER NOT NULL DEFAULT 0,
      last_edited_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      last_edited_by_name TEXT,
      last_edited_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      deleted_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE whiteboards ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
    ALTER TABLE whiteboards ADD COLUMN IF NOT EXISTS deleted_by_id UUID REFERENCES users(id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS whiteboards_slug_unique ON whiteboards (slug);
    CREATE INDEX IF NOT EXISTS whiteboards_owner_updated_idx ON whiteboards (owner_id, updated_at);
    CREATE INDEX IF NOT EXISTS whiteboards_scope_updated_idx ON whiteboards (scope, updated_at);
    CREATE INDEX IF NOT EXISTS whiteboards_deleted_at_idx ON whiteboards (deleted_at) WHERE deleted_at IS NOT NULL;

    CREATE TABLE IF NOT EXISTS whiteboard_folders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'sky',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS whiteboard_folders_user_order_idx
      ON whiteboard_folders (user_id, sort_order, created_at);

    CREATE TABLE IF NOT EXISTS whiteboard_folder_items (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      whiteboard_id UUID NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      folder_id UUID NOT NULL REFERENCES whiteboard_folders(id) ON DELETE CASCADE,
      added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, whiteboard_id)
    );
    CREATE INDEX IF NOT EXISTS whiteboard_folder_items_folder_idx
      ON whiteboard_folder_items (folder_id);

    CREATE TABLE IF NOT EXISTS meeting_whiteboards (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      call_session_id UUID NOT NULL REFERENCES call_sessions(id) ON DELETE CASCADE,
      breakout_room_id UUID REFERENCES breakout_rooms(id) ON DELETE CASCADE,
      whiteboard_id UUID NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active_on_stage BOOLEAN NOT NULL DEFAULT false,
      created_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS meeting_whiteboards_meeting_board_main_unique
      ON meeting_whiteboards (call_session_id, whiteboard_id)
      WHERE breakout_room_id IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS meeting_whiteboards_meeting_board_breakout_unique
      ON meeting_whiteboards (call_session_id, breakout_room_id, whiteboard_id)
      WHERE breakout_room_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS meeting_whiteboards_meeting_idx
      ON meeting_whiteboards (call_session_id, breakout_room_id, sort_order);
    CREATE INDEX IF NOT EXISTS meeting_whiteboards_board_idx
      ON meeting_whiteboards (whiteboard_id);

    CREATE TABLE IF NOT EXISTS whiteboard_shares (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      whiteboard_id UUID NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL,
      target_id UUID NOT NULL,
      can_edit BOOLEAN NOT NULL DEFAULT true,
      granted_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS whiteboard_shares_board_target_unique
      ON whiteboard_shares (whiteboard_id, target_type, target_id);
    CREATE INDEX IF NOT EXISTS whiteboard_shares_target_idx
      ON whiteboard_shares (target_type, target_id);

    CREATE TABLE IF NOT EXISTS whiteboard_files (
      id TEXT NOT NULL,
      whiteboard_id UUID NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      s3_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (whiteboard_id, id)
    );
    CREATE INDEX IF NOT EXISTS whiteboard_files_board_idx
      ON whiteboard_files (whiteboard_id, created_at);
  `);
}
