import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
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
  assert.deepEqual(res.json(), { error: "Сервис авторизации временно недоступен" });
  await app.close();
});
