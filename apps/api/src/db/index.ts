import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env.js";

const parsedMax = Number(process.env.DB_POOL_MAX);
const maxConnections = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 18;
const minConnections = process.env.NODE_ENV === "test" ? 0 : Math.min(4, maxConnections);

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: maxConnections,
  min: minConnections,
  idleTimeoutMillis: 120_000,
  connectionTimeoutMillis: 15_000,
  statement_timeout: 15_000,
  idle_in_transaction_session_timeout: 10_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
  allowExitOnIdle: true,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error:", err);
});

const TRANSIENT_DB_CODES = new Set([
  "08000",
  "08001",
  "08003",
  "08006",
  "53300",
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
]);

const TRANSIENT_DB_MESSAGE_RE =
  /timeout exceeded when trying to connect|connection terminated due to connection timeout|connection terminated unexpectedly|sorry, too many clients already|remaining connection slots are reserved/i;

export function isTransientDbConnectionError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current === "object") {
      const rec = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof rec.code === "string" && TRANSIENT_DB_CODES.has(rec.code)) return true;
      if (typeof rec.message === "string" && TRANSIENT_DB_MESSAGE_RE.test(rec.message)) return true;
      current = rec.cause;
    } else {
      break;
    }
  }
  return false;
}

export const db = drizzle(pool);
