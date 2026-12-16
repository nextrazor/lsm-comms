import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { AgentCapability, PublicUser, UserRole } from "@lsm/shared";
import { eq } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { env } from "../env.js";

const scrypt = promisify(scryptCb);
const jwtKey = new TextEncoder().encode(env.JWT_SECRET);

interface CachedUserAuthState {
  role: UserRole;
  displayName: string;
  isBlocked: boolean;
  expiresAt: number;
}
interface CachedVerifiedJwt {
  payload: AnyAuthToken;
  expMs: number;
}
interface CachedPublicUser {
  user: PublicUser;
  expMs: number;
}
const USER_AUTH_CACHE_TTL_MS = 5_000;
const USER_AUTH_CACHE_MAX_SIZE = 2_000;
const JWT_CACHE_TTL_MS = 3_000;
const JWT_CACHE_MAX_SIZE = 1_000;
const userAuthStateCache = new Map<string, CachedUserAuthState>();
const verifiedJwtCache = new Map<string, CachedVerifiedJwt>();
const publicUserCache = new Map<string, CachedPublicUser>();

function pruneMap<V>(
  map: Map<string, V>,
  maxSize: number,
  now: number,
  getExp: (v: V) => number,
): void {
  for (const [k, e] of map) if (getExp(e) <= now) map.delete(k);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function pruneAllAuthCaches(now = Date.now()): void {
  pruneMap(userAuthStateCache, USER_AUTH_CACHE_MAX_SIZE, now, (v) => v.expiresAt);
  pruneMap(verifiedJwtCache, JWT_CACHE_MAX_SIZE, now, (v) => v.expMs);
  pruneMap(publicUserCache, USER_AUTH_CACHE_MAX_SIZE, now, (v) => v.expMs);
}

const authCacheCleanupTimer = setInterval(() => pruneAllAuthCaches(), 30_000);
authCacheCleanupTimer.unref?.();

export function stopAuthCacheCleanup(): void {
  clearInterval(authCacheCleanupTimer);
}

const dirInvalidators = new Set<() => void>();
export const onEmployeeDirectoryInvalidate = (fn: () => void): void => {
  dirInvalidators.add(fn);
};
export const invalidateEmployeeDirectoryCache = (): void => {
  for (const fn of dirInvalidators) fn();
};

export function invalidateUserAuthCache(userId?: string): void {
  if (!userId) {
    userAuthStateCache.clear();
    verifiedJwtCache.clear();
    publicUserCache.clear();
    return;
  }
  userAuthStateCache.delete(userId);
  publicUserCache.delete(userId);
  for (const [tok, entry] of verifiedJwtCache) {
    if (entry.payload.kind === "user" && entry.payload.sub === userId) verifiedJwtCache.delete(tok);
  }
}

export function getCachedPublicUser(userId: string): PublicUser | null {
  const now = Date.now();
  const cached = publicUserCache.get(userId);
  if (!cached) return null;
  if (cached.expMs > now) return cached.user;
  publicUserCache.delete(userId);
  return null;
}

export function setCachedPublicUser(userId: string, user: PublicUser): void {
  const now = Date.now();
  publicUserCache.delete(userId);
  publicUserCache.set(userId, { user, expMs: now + JWT_CACHE_TTL_MS });
  if (publicUserCache.size > USER_AUTH_CACHE_MAX_SIZE)
    pruneMap(publicUserCache, USER_AUTH_CACHE_MAX_SIZE, now, (v) => v.expMs);
}

async function resolveUserAuthState(userId: string): Promise<CachedUserAuthState | null> {
  const now = Date.now();
  const cached = userAuthStateCache.get(userId);
  if (cached) {
    if (cached.expiresAt > now) return cached;
    userAuthStateCache.delete(userId);
  }
  const [row] = await db
    .select({ role: users.role, displayName: users.displayName, isBlocked: users.isBlocked })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) {
    userAuthStateCache.delete(userId);
    return null;
  }
  const state: CachedUserAuthState = {
    role: row.role,
    displayName: row.displayName,
    isBlocked: row.isBlocked,
    expiresAt: now + USER_AUTH_CACHE_TTL_MS,
  };
  userAuthStateCache.delete(userId);
  userAuthStateCache.set(userId, state);
  if (userAuthStateCache.size > USER_AUTH_CACHE_MAX_SIZE)
    pruneMap(userAuthStateCache, USER_AUTH_CACHE_MAX_SIZE, now, (v) => v.expiresAt);
  return state;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${((await scrypt(password, salt, 64)) as Buffer).toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, hexKey] = storedHash.split(":");
  if (!salt || !hexKey) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const keyBuf = Buffer.from(hexKey, "hex");
  return derived.length === keyBuf.length && timingSafeEqual(derived, keyBuf);
}

export interface UserTokenPayload {
  kind: "user";
  sub: string;
  role: UserRole;
  displayName: string;
}
export interface GuestTokenPayload {
  kind: "guest";
  sub: string;
  displayName: string;
  meetingId: string;
  conversationId: string;
  readonly?: boolean;
}
export interface ConnectorTokenPayload {
  kind: "connector";
  sub: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  conversationId: string;
  capabilities: AgentCapability[];
  scope?: "meeting" | "chat_mention";
}
export type AnyAuthToken = UserTokenPayload | GuestTokenPayload | ConnectorTokenPayload;
export interface RecordingDownloadTokenPayload {
  kind: "recording_download";
  sub: string;
  recordingId: string;
  agentId: string;
}

const signJwt = (payload: Record<string, unknown>, sub: string, exp: string) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(jwtKey);

export const signUserToken = (user: { id: string; role: UserRole; displayName: string }) =>
  signJwt({ kind: "user", role: user.role, displayName: user.displayName }, user.id, "7d");

export const signShortLivedUserToken = (
  user: { id: string; role: UserRole; displayName: string },
  ttl = "10m",
) => signJwt({ kind: "user", role: user.role, displayName: user.displayName }, user.id, ttl);

export const signGuestToken = (input: {
  identity: string;
  displayName: string;
  meetingId: string;
  conversationId: string;
  readonly?: boolean;
}) =>
  signJwt(
    {
      kind: "guest",
      displayName: input.displayName,
      meetingId: input.meetingId,
      conversationId: input.conversationId,
      ...(input.readonly ? { readonly: true } : {}),
    },
    input.identity,
    "12h",
  );

export const signConnectorToken = (input: {
  sessionId: string;
  agentId: string;
  agentName: string;
  conversationId: string;
  capabilities: AgentCapability[];
  scope?: "meeting" | "chat_mention";
  ttl?: string;
}) =>
  signJwt(
    {
      kind: "connector",
      sessionId: input.sessionId,
      agentId: input.agentId,
      agentName: input.agentName,
      conversationId: input.conversationId,
      capabilities: input.capabilities,
      scope: input.scope ?? "meeting",
    },
    `agent:${input.agentId}`,
    input.ttl ?? "4h",
  );

export async function signRecordingDownloadToken(input: {
  recordingId: string;
  agentId: string;
  ttlSeconds?: number;
}): Promise<{ token: string; expiresAt: string }> {
  const ttl = input.ttlSeconds ?? 6 * 60 * 60;
  return {
    token: await signJwt(
      { kind: "recording_download", recordingId: input.recordingId, agentId: input.agentId },
      `agent:${input.agentId}`,
      `${ttl}s`,
    ),
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
  };
}

export async function verifyRecordingDownloadToken(
  token: string,
): Promise<RecordingDownloadTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, jwtKey);
    if (
      payload.kind !== "recording_download" ||
      typeof payload.sub !== "string" ||
      typeof payload.recordingId !== "string" ||
      typeof payload.agentId !== "string"
    )
      return null;
    return {
      kind: "recording_download",
      sub: payload.sub,
      recordingId: payload.recordingId,
      agentId: payload.agentId,
    };
  } catch {
    return null;
  }
}

export class AuthServiceUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(cause?: unknown) {
    super("Сервис авторизации временно недоступен");
    this.name = "AuthServiceUnavailableError";
    if (cause !== undefined) this.cause = cause;
  }
}

export interface VerifyAuthTokenOptions {
  resolveUserState?: (
    userId: string,
  ) => Promise<Pick<CachedUserAuthState, "role" | "displayName" | "isBlocked"> | null>;
}

export async function verifyAuthToken(
  token: string,
  opts?: VerifyAuthTokenOptions,
): Promise<AnyAuthToken | null> {
  const now = Date.now();
  const useCache = !opts?.resolveUserState;
  if (useCache) {
    const cached = verifiedJwtCache.get(token);
    if (cached) {
      if (cached.expMs > now) return cached.payload;
      verifiedJwtCache.delete(token);
    }
  }
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, jwtKey));
  } catch {
    return null;
  }
  if (typeof payload.sub !== "string" || !payload.sub || typeof payload.kind !== "string") {
    return null;
  }
  let authToken: AnyAuthToken | null = null;
  if (payload.kind === "user") {
    let live: Pick<CachedUserAuthState, "role" | "displayName" | "isBlocked"> | null;
    try {
      live = await (opts?.resolveUserState ?? resolveUserAuthState)(payload.sub);
    } catch (err) {
      throw new AuthServiceUnavailableError(err);
    }
    if (!live || live.isBlocked) return null;
    authToken = {
      kind: "user",
      sub: payload.sub,
      role: live.role,
      displayName: live.displayName,
    };
  } else if (payload.kind === "guest") {
    authToken = {
      kind: "guest",
      sub: payload.sub,
      displayName: String(payload.displayName ?? "Guest"),
      meetingId: String(payload.meetingId ?? ""),
      conversationId: String(payload.conversationId ?? ""),
      ...(payload.readonly === true ? { readonly: true } : {}),
    };
  } else if (payload.kind === "connector") {
    authToken = {
      kind: "connector",
      sub: payload.sub,
      sessionId: String(payload.sessionId ?? ""),
      agentId: String(payload.agentId ?? ""),
      agentName: String(payload.agentName ?? "AI Agent"),
      conversationId: String(payload.conversationId ?? ""),
      capabilities: (payload.capabilities as AgentCapability[]) ?? [],
      scope: payload.scope === "chat_mention" ? "chat_mention" : "meeting",
    };
  }
  if (!authToken) return null;
  if (useCache) {
    const jwtExpMs = typeof payload.exp === "number" ? payload.exp * 1000 : Infinity;
    const expMs = Math.min(now + JWT_CACHE_TTL_MS, jwtExpMs);
    if (expMs > now) {
      verifiedJwtCache.delete(token);
      verifiedJwtCache.set(token, { payload: authToken, expMs });
      if (verifiedJwtCache.size > JWT_CACHE_MAX_SIZE)
        pruneMap(verifiedJwtCache, JWT_CACHE_MAX_SIZE, now, (v) => v.expMs);
    }
  }
  return authToken;
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const [scheme, token] = authHeader.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}
