import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env.js";

const parsedMax = Number(process.env.DB_POOL_MAX);

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 18,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 15_000,
  idle_in_transaction_session_timeout: 10_000,
  allowExitOnIdle: true,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error:", err);
});

export const db = drizzle(pool);
