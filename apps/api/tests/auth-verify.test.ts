import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { isTransientDbConnectionError } from "../src/db/index.js";
import { registerApiErrorHandler } from "../src/index.js";
import {
  AuthServiceUnavailableError,
  signUserToken,
  stopAuthCacheCleanup,
  verifyAuthToken,
} from "../src/services/auth.js";

test.after(() => {
  stopAuthCacheCleanup();
});

test("verifyAuthToken validates live user tokens and rejects invalid or blocked users", async () => {
  const token = await signUserToken({
    id: "11111111-1111-4111-8111-111111111111",
    role: "employee",
    displayName: "Ivan Petrov",
  });

  const valid = await verifyAuthToken(token, {
    resolveUserState: async () => ({
      role: "admin",
      displayName: "Ivan Petrov",
      isBlocked: false,
    }),
  });
  assert.deepEqual(valid, {
    kind: "user",
    sub: "11111111-1111-4111-8111-111111111111",
    role: "admin",
    displayName: "Ivan Petrov",
  });

  const blocked = await verifyAuthToken(token, {
    resolveUserState: async () => ({
      role: "employee",
      displayName: "Ivan Petrov",
      isBlocked: true,
    }),
  });
  assert.equal(blocked, null);

  const missing = await verifyAuthToken(token, {
    resolveUserState: async () => null,
  });
  assert.equal(missing, null);

  const tampered = await verifyAuthToken(`${token}corrupted`, {
    resolveUserState: async () => ({
      role: "employee",
      displayName: "Ivan Petrov",
      isBlocked: false,
    }),
  });
  assert.equal(tampered, null);
});

test("verifyAuthToken throws 503 AuthServiceUnavailableError on DB timeout instead of returning null", async () => {
  const token = await signUserToken({
    id: "22222222-2222-4222-8222-222222222222",
    role: "employee",
    displayName: "Anna Smirnova",
  });

  await assert.rejects(
    () =>
      verifyAuthToken(token, {
        resolveUserState: async () => {
          throw new Error("timeout exceeded when trying to connect");
        },
      }),
    (err: unknown) =>
      err instanceof AuthServiceUnavailableError &&
      err.statusCode === 503 &&
      err.message !== "Invalid token" &&
      err.message !== "Unauthorized",
  );
});

test("registerApiErrorHandler maps AuthServiceUnavailableError to HTTP 503 (never 401)", async () => {
  const app = Fastify({ logger: false });
  registerApiErrorHandler(app);
  app.get("/test-auth-503", async () => {
    throw new AuthServiceUnavailableError(new Error("timeout exceeded when trying to connect"));
  });

  const res = await app.inject({ method: "GET", url: "/test-auth-503" });
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers["retry-after"], "2");
  assert.deepEqual(res.json(), { error: "Сервис авторизации временно недоступен" });
  await app.close();
});

test("isTransientDbConnectionError classifies pool timeouts and PG connection errors cleanly", () => {
  const drizzleTimeout = new Error("Failed query: select 1", {
    cause: new Error("timeout exceeded when trying to connect"),
  });
  const terminatedTimeout = new Error("Failed query: select 1", {
    cause: new Error("Connection terminated due to connection timeout", {
      cause: new Error("Connection terminated unexpectedly"),
    }),
  });
  const pgTooMany = Object.assign(new Error("sorry, too many clients"), { code: "53300" });
  const sqlConstraint = Object.assign(new Error("duplicate key value violates unique constraint"), {
    code: "23505",
  });

  assert.equal(isTransientDbConnectionError(drizzleTimeout), true);
  assert.equal(isTransientDbConnectionError(terminatedTimeout), true);
  assert.equal(isTransientDbConnectionError(pgTooMany), true);
  assert.equal(isTransientDbConnectionError(sqlConstraint), false);
  assert.equal(isTransientDbConnectionError(new Error("Unexpected bug")), false);
});

test("registerApiErrorHandler maps transient PG connect timeout to HTTP 503 instead of 500", async () => {
  const app = Fastify({ logger: false });
  registerApiErrorHandler(app);
  app.get("/test-db-timeout", async () => {
    throw new Error("Failed query: select id from users", {
      cause: new Error("timeout exceeded when trying to connect"),
    });
  });
  app.get("/test-real-500", async () => {
    throw new Error("Unexpected programming failure");
  });

  const dbRes = await app.inject({ method: "GET", url: "/test-db-timeout" });
  assert.equal(dbRes.statusCode, 503);
  assert.equal(dbRes.headers["retry-after"], "2");
  assert.deepEqual(dbRes.json(), {
    error: "Сервер временно перегружен, повторите попытку через пару секунд",
  });

  const real500 = await app.inject({ method: "GET", url: "/test-real-500" });
  assert.equal(real500.statusCode, 500);
  assert.deepEqual(real500.json(), { error: "Internal server error" });
  await app.close();
});
