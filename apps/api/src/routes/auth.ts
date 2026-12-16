import { loginSchema, registerSchema } from "@lsm/shared";
import { count, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { HttpError, parseBody, pgErrorCode, requireUser as requireUserHttp } from "../lib/http.js";
import { recordAuditLog } from "../services/audit.js";
import {
  getCachedPublicUser,
  hashPassword,
  invalidateEmployeeDirectoryCache,
  invalidateUserAuthCache,
  setCachedPublicUser,
  signUserToken,
  verifyPassword,
} from "../services/auth.js";
import {
  consumeOidcExchangeTicket,
  createOidcLoginRedirectUrl,
  getAuthProvidersResponse,
  getOidcRuntimeConfig,
  handleOidcCallback,
  renderMobileOidcBounceHtml,
} from "../services/oidc.js";
import { autoSubscribeUserToReleaseChannels } from "../services/release-channels.js";
import { markUserActivatedIfNeeded, recordUserLogin } from "../services/user-activity.js";
import { publicUserSelectColumns, toPublicUser } from "../services/user-profile.js";

const oidcExchangeSchema = z.object({
  ticket: z.string().trim().min(16).max(256),
});

const RATE_WINDOW_MS = 60_000;
const ipRateMap = new Map<string, { count: number; resetAt: number }>();
const emailFailMap = new Map<string, { count: number; resetAt: number }>();

function consumeRateSlot(
  map: Map<string, { count: number; resetAt: number }>,
  key: string,
  max: number,
): boolean {
  const now = Date.now();
  if (map.size > 1_000) for (const [k, v] of map) if (v.resetAt <= now) map.delete(k);
  const cur = map.get(key);
  if (!cur || cur.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (cur.count >= max) return false;
  cur.count += 1;
  return true;
}

export async function getPublicUserOrThrow(userId: string, notFoundMsg = "User not found") {
  const cached = getCachedPublicUser(userId);
  if (cached) return cached;
  const [user] = await db
    .select(publicUserSelectColumns)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new HttpError(404, notFoundMsg);
  const pub = toPublicUser(user);
  setCachedPublicUser(userId, pub);
  return pub;
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/auth/providers", async () => getAuthProvidersResponse());

  app.get<{ Querystring: { client?: string; next?: string } }>(
    "/api/v1/auth/oidc/login",
    async (request, reply) => {
      if (!consumeRateSlot(ipRateMap, request.ip, 100)) {
        throw new HttpError(429, "Слишком много попыток входа через SSO. Повторите позже.");
      }
      const redirectUrl = await createOidcLoginRedirectUrl({
        client: request.query.client,
        next: request.query.next,
      });
      reply.header("Cache-Control", "no-store");
      return reply.redirect(redirectUrl);
    },
  );

  app.get<{
    Querystring: { code?: string; state?: string; error?: string; error_description?: string };
  }>("/api/v1/auth/oidc/callback", async (request, reply) => {
    const result = await handleOidcCallback({
      code: request.query.code,
      state: request.query.state,
      error: request.query.error,
      errorDescription: request.query.error_description,
      ipAddress: request.ip,
    });
    reply.header("Cache-Control", "no-store");
    if (result.client === "mobile") {
      return reply
        .type("text/html; charset=utf-8")
        .send(renderMobileOidcBounceHtml(result.redirectUrl, Boolean(result.error)));
    }
    return reply.redirect(result.redirectUrl);
  });

  app.post("/api/v1/auth/oidc/exchange", async (request, reply) => {
    if (!consumeRateSlot(ipRateMap, request.ip, 100)) {
      throw new HttpError(429, "Слишком много попыток обмена кода SSO. Повторите позже.");
    }
    const { ticket } = parseBody(oidcExchangeSchema, request.body);
    reply.header("Cache-Control", "no-store");
    return consumeOidcExchangeTicket(ticket);
  });

  app.post("/api/v1/auth/register", async (request, reply) => {
    if (!getOidcRuntimeConfig().localAuthEnabled) {
      throw new HttpError(
        403,
        "Локальная регистрация отключена. Используйте вход через корпоративный SSO.",
      );
    }
    if (!consumeRateSlot(ipRateMap, request.ip, 100)) {
      throw new HttpError(429, "Слишком много попыток регистрации. Повторите позже.");
    }
    const data = parseBody(registerSchema, request.body);
    const email = data.email.toLowerCase();
    const passwordHash = await hashPassword(data.password);

    let created: typeof users.$inferSelect | undefined;
    try {
      created = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(742091823)`);
        const existing = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, email))
          .limit(1);
        if (existing.length > 0) return undefined;
        const [totalRow] = await tx.select({ total: count() }).from(users);
        const now = new Date();
        const [inserted] = await tx
          .insert(users)
          .values({
            email,
            passwordHash,
            displayName: data.displayName,
            role: (totalRow?.total ?? 0) === 0 ? "admin" : "employee",
            authProvider: "local",
            firstLoginAt: now,
            lastLoginAt: now,
          })
          .returning();
        return inserted;
      });
    } catch (err) {
      if (pgErrorCode(err) === "23505")
        throw new HttpError(409, "Пользователь с таким email уже существует");
      throw err;
    }
    if (!created) throw new HttpError(409, "Пользователь с таким email уже существует");

    invalidateEmployeeDirectoryCache();
    if (created.role === "admin" || created.role === "employee") {
      void autoSubscribeUserToReleaseChannels(created.id);
    }
    const pub = toPublicUser(created);
    setCachedPublicUser(created.id, pub);
    const token = await signUserToken({
      id: created.id,
      role: created.role,
      displayName: created.displayName,
    });
    void recordAuditLog({
      actorId: created.id,
      actorName: created.displayName,
      actorRole: created.role,
      action: "auth.register",
      targetType: "user",
      targetId: created.id,
      summary: `Регистрация пользователя ${created.displayName} (${created.email ?? "без email"}) с ролью ${created.role}`,
      ipAddress: request.ip,
    });
    return reply.code(201).send({ token, user: pub });
  });

  app.post("/api/v1/auth/login", async (request) => {
    if (!getOidcRuntimeConfig().localAuthEnabled) {
      throw new HttpError(
        403,
        "Локальный вход по паролю отключён. Используйте вход через корпоративный SSO.",
      );
    }
    if (!consumeRateSlot(ipRateMap, request.ip, 100)) {
      throw new HttpError(429, "Слишком много попыток входа. Повторите позже.");
    }
    const data = parseBody(loginSchema, request.body);
    const email = data.email.toLowerCase();
    const emailEntry = emailFailMap.get(email);
    if (emailEntry && emailEntry.resetAt > Date.now() && emailEntry.count >= 15) {
      throw new HttpError(429, "Слишком много неудачных попыток входа. Повторите через минуту.");
    }

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user?.passwordHash) {
      consumeRateSlot(emailFailMap, email, 15);
      void recordAuditLog({
        actorName: email,
        actorRole: "anonymous",
        action: "auth.login_failed",
        targetType: "user",
        summary: `Неудачная попытка входа для ${email} (пользователь не найден)`,
        ipAddress: request.ip,
      });
      throw new HttpError(401, "Неверный email или пароль");
    }
    if (user.isBlocked) {
      void recordAuditLog({
        actorId: user.id,
        actorName: user.displayName,
        actorRole: user.role,
        action: "auth.login_blocked",
        targetType: "user",
        targetId: user.id,
        summary: `Попытка входа заблокированного пользователя ${user.displayName}`,
        metadata: { reason: user.blockedReason ?? null },
        ipAddress: request.ip,
      });
      throw new HttpError(
        403,
        user.blockedReason
          ? `Учетная запись заблокирована администратором: ${user.blockedReason}`
          : "Учетная запись заблокирована администратором",
      );
    }
    if (!(await verifyPassword(data.password, user.passwordHash))) {
      consumeRateSlot(emailFailMap, email, 15);
      void recordAuditLog({
        actorId: user.id,
        actorName: user.displayName,
        actorRole: user.role,
        action: "auth.login_failed",
        targetType: "user",
        targetId: user.id,
        summary: `Неудачная попытка входа для ${user.displayName} (неверный пароль)`,
        ipAddress: request.ip,
      });
      throw new HttpError(401, "Неверный email или пароль");
    }

    emailFailMap.delete(email);
    const now = new Date();
    await recordUserLogin(user.id, now);
    invalidateUserAuthCache(user.id);
    const pub = toPublicUser({ ...user, firstLoginAt: user.firstLoginAt ?? now });
    setCachedPublicUser(user.id, pub);
    const token = await signUserToken({
      id: user.id,
      role: user.role,
      displayName: user.displayName,
    });
    void recordAuditLog({
      actorId: user.id,
      actorName: user.displayName,
      actorRole: user.role,
      action: "auth.login_success",
      targetType: "user",
      targetId: user.id,
      summary: `Успешный вход пользователя ${user.displayName}`,
      ipAddress: request.ip,
    });
    return { token, user: pub };
  });

  app.get("/api/v1/auth/me", async (request) => {
    const auth = await requireUserHttp(request);
    void markUserActivatedIfNeeded(auth.sub);
    return { user: await getPublicUserOrThrow(auth.sub, "User not found") };
  });
}
