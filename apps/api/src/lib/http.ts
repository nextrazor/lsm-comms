import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { AgentCapability } from "@lsm/shared";
import { db } from "../db/index.js";
import { aiAgents, aiAgentSessions } from "../db/schema.js";
import {
  extractBearerToken,
  verifyAuthToken,
  type AnyAuthToken,
  type ConnectorTokenPayload,
  type UserTokenPayload,
} from "../services/auth.js";

export const uuidSchema = z.string().uuid();

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function isValidUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && uuidSchema.safeParse(value).success;
}

export function assertUuid(
  value: string | undefined | null,
  statusCode: 400 | 404 = 404,
  message = "Ресурс не найден",
): string {
  if (!isValidUuid(value)) {
    throw new HttpError(statusCode, message);
  }
  return value;
}

export function parseBody<S extends z.ZodTypeAny>(
  schema: S,
  body: unknown,
  errorMessage = "Validation error",
): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, errorMessage, parsed.error.flatten());
  }
  return parsed.data as z.output<S>;
}

export function pgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  return (err as { code?: string; cause?: { code?: string } }).code ??
    (err as { cause?: { code?: string } }).cause?.code;
}

export function isFileTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; statusCode?: number };
  return e.code === "FST_REQ_FILE_TOO_LARGE" || e.statusCode === 413;
}

export function extractCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === "lsm_comms_token" || name === "token" || name === "auth_token") {
      try {
        const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
        if (val) return val;
      } catch {
        // ignore malformed percent encoding
      }
    }
  }
  return null;
}

export function sanitizeS3FileName(raw: string, maxLen = 180): string {
  return raw
    .replace(/[\r\n"\\]/g, "_")
    .replace(/\.\.+/g, ".")
    .trim()
    .slice(0, maxLen) || "file";
}

export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

export async function requireAnyAuth(
  request: FastifyRequest,
  fallbackToken?: string | null,
): Promise<AnyAuthToken> {
  const token = extractBearerToken(request.headers.authorization) ?? fallbackToken ?? null;
  if (!token) {
    throw new HttpError(401, "Unauthorized");
  }
  const auth = await verifyAuthToken(token);
  if (!auth) {
    throw new HttpError(401, "Unauthorized");
  }
  return auth;
}

export async function requireUser(
  request: FastifyRequest,
  fallbackToken?: string | null,
): Promise<UserTokenPayload> {
  const token = extractBearerToken(request.headers.authorization) ?? fallbackToken ?? null;
  if (!token) {
    throw new HttpError(401, "Unauthorized");
  }
  const auth = await verifyAuthToken(token);
  if (!auth || auth.kind !== "user") {
    throw new HttpError(401, "Invalid user token");
  }
  return auth;
}

export async function requireEmployee(
  request: FastifyRequest,
  forbiddenMessage = "Внешним пользователям этот раздел недоступен",
): Promise<UserTokenPayload> {
  const auth = await requireUser(request);
  if (auth.role === "guest") {
    throw new HttpError(403, forbiddenMessage);
  }
  return auth;
}

export async function requireAdmin(
  request: FastifyRequest,
  forbiddenMessage = "Доступ только для администраторов",
): Promise<UserTokenPayload> {
  const auth = await requireUser(request);
  if (auth.role !== "admin") {
    throw new HttpError(403, forbiddenMessage);
  }
  return auth;
}

export async function resolveAgentSecretAuth(
  request: FastifyRequest,
): Promise<typeof aiAgents.$inferSelect | null> {
  const raw = request.headers["x-lsm-agent-secret"];
  const secret = Array.isArray(raw) ? raw[0] : raw;
  if (!secret || secret.length < 16) return null;

  const enabledAgents = await db.select().from(aiAgents).where(eq(aiAgents.enabled, true));
  const secretBuf = Buffer.from(secret, "utf8");
  for (const agent of enabledAgents) {
    const candidateBuf = Buffer.from(agent.webhookSecret, "utf8");
    if (candidateBuf.length === secretBuf.length && timingSafeEqual(candidateBuf, secretBuf)) {
      return agent;
    }
  }
  return null;
}

export async function requireConnectorSession(
  request: FastifyRequest,
  options?: {
    requiredCapability?: AgentCapability;
    requiredAnyCapabilities?: AgentCapability[];
    requireMeetingScope?: boolean;
    allowChatMention?: boolean;
    allowRecentDisconnectMs?: number;
  },
): Promise<{
  auth: ConnectorTokenPayload;
  agent: typeof aiAgents.$inferSelect;
  session: typeof aiAgentSessions.$inferSelect | null;
}> {
  const token = extractBearerToken(request.headers.authorization);
  if (!token) throw new HttpError(401, "Invalid connector token");

  const auth = await verifyAuthToken(token);
  if (!auth || auth.kind !== "connector") {
    throw new HttpError(401, "Invalid connector token");
  }

  if (auth.scope === "chat_mention") {
    if (!options?.allowChatMention || options?.requireMeetingScope) {
      throw new HttpError(403, "Chat mention token is not valid for this endpoint");
    }
  }

  if (options?.requiredCapability && !auth.capabilities.includes(options.requiredCapability)) {
    throw new HttpError(403, `Missing capability: ${options.requiredCapability}`);
  }
  if (
    options?.requiredAnyCapabilities &&
    !options.requiredAnyCapabilities.some((cap) => auth.capabilities.includes(cap))
  ) {
    throw new HttpError(
      403,
      `Missing capability: ${options.requiredAnyCapabilities.join(" or ")}`,
    );
  }

  const [agent] = await db
    .select()
    .from(aiAgents)
    .where(and(eq(aiAgents.id, auth.agentId), eq(aiAgents.enabled, true)))
    .limit(1);
  if (!agent) {
    throw new HttpError(401, "Agent is disabled or not found");
  }

  if (auth.scope === "chat_mention") {
    return { auth, agent, session: null };
  }

  const [session] = await db
    .select()
    .from(aiAgentSessions)
    .where(eq(aiAgentSessions.id, auth.sessionId))
    .limit(1);

  const graceMs = options?.allowRecentDisconnectMs ?? 0;
  const isRecentDisconnect =
    graceMs > 0 &&
    session?.status === "disconnected" &&
    session.endedAt !== null &&
    Date.now() - session.endedAt.getTime() <= graceMs;

  if (
    !session ||
    session.status === "error" ||
    (session.status === "disconnected" && !isRecentDisconnect)
  ) {
    throw new HttpError(401, "Agent session is no longer active");
  }

  return { auth, agent, session };
}

export const normalizeEtag = (raw: string): string => {
  const t = raw.trim();
  return t.startsWith('"') || t.startsWith('W/"') ? t : `"${t.replace(/"/g, "")}"`;
};

export function matchesIfNoneMatch(hdr: string | string[] | undefined, etag: string): boolean {
  if (!hdr) return false;
  const target = etag.replace(/^W\//, "");
  return (Array.isArray(hdr) ? hdr.join(",") : hdr)
    .split(",")
    .map((s) => s.trim())
    .some((c) => c === "*" || c.replace(/^W\//, "") === target);
}

export function sendJsonWithEtag<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: T,
  cacheControl = "private, no-cache",
): T | FastifyReply {
  const etag = `W/"${createHash("sha256").update(JSON.stringify(payload)).digest("base64url").slice(0, 22)}"`;
  reply.header("ETag", etag).header("Cache-Control", cacheControl);
  if (matchesIfNoneMatch(request.headers["if-none-match"], etag)) {
    return reply.code(304).send();
  }
  return payload;
}
