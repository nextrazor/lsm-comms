import "../env.js";
import { pool } from "../db/index.js";

async function main(): Promise<void> {
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
  } catch (err) {
    console.error("Failed to ensure PostgreSQL extensions:", err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
