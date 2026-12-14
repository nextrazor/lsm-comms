import "../env.js";
import { pool } from "../db/index.js";

async function main(): Promise<void> {
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
    await pool.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'device_platform') THEN
          ALTER TYPE device_platform ADD VALUE IF NOT EXISTS 'android_realtime';
          ALTER TYPE device_platform ADD VALUE IF NOT EXISTS 'ios_realtime';
        END IF;
      END $$;
    `);
  } catch (err) {
    console.error("Failed to ensure PostgreSQL extensions:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
