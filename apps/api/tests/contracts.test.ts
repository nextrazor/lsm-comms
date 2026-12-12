import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import test, { after, before, mock } from "node:test";
import {
  type AgentCapability,
  adminUpdateUserSchema,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
} from "@lsm/shared";
import { encryptSecret } from "@lsm/shared/crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { db, pool } from "../src/db/index.js";
import {
  aiAgentConfigs,
  aiAgentSessions,
  aiAgents,
  lobbyRequests,
  users,
} from "../src/db/schema.js";
import { env } from "../src/env.js";
import { registerApiErrorHandler } from "../src/index.js";
import {
  assertUuid,
  escapeLikePattern,
  extractCookieToken,
  HttpError,
  isFileTooLargeError,
  isValidUuid,
  parseBody,
  requireConnectorSession,
  sanitizeS3FileName,
  sendJsonWithEtag,
} from "../src/lib/http.js";
import { toAttachmentDto, toRecordingDto, toToolLogDto } from "../src/lib/serializers.js";
import { attachSocketServer, stopSocketTimers } from "../src/realtime/socket.js";
import { registerAdminRoutes } from "../src/routes/admin.js";
import { registerAiConfigRoutes } from "../src/routes/ai-config.js";
import { registerAuthRoutes } from "../src/routes/auth.js";
import { registerConnectorRoutes } from "../src/routes/connector.js";
import { registerConversationRoutes } from "../src/routes/conversations.js";
import { registerExchangeRoutes, stopExchangeRouteTimers } from "../src/routes/exchange.js";
import { registerMeetingRoutes } from "../src/routes/meetings.js";
import { registerPushRoutes } from "../src/routes/push.js";
import { registerUpdateRoutes } from "../src/routes/updates.js";
import { getPublicAiConfig } from "../src/services/ai-config.js";
import {
  extractBearerToken,
  hashPassword,
  invalidateUserAuthCache,
  signConnectorToken,
  signGuestToken,
  signUserToken,
  stopAuthCacheCleanup,
  verifyAuthToken,
  verifyPassword,
} from "../src/services/auth.js";
import { encryptExchangePassword, toExchangeAccountDto } from "../src/services/exchange-sync.js";
import { publicUserSelectColumns, toPublicUser } from "../src/services/user-profile.js";

const u = (d: string) =>
  `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
const [ADMIN_ID, EMP_ID, GUEST_ID, BLOCKED_ID] = [u("1"), u("2"), u("3"), u("4")];
const [CONV_ID, AGENT_ID, SESSION_ID, LOBBY_ID] = [u("5"), u("6"), u("7"), u("8")];

type Method = "GET" | "POST" | "PATCH" | "PUT";
let app: FastifyInstance;

const isHttp = (status: number) => (e: unknown) =>
  e instanceof HttpError && e.statusCode === status;
const mkGuest = () =>
  signGuestToken({
    identity: "guest:1",
    displayName: "G",
    meetingId: SESSION_ID,
    conversationId: CONV_ID,
  });
const mkConn = (scope: "meeting" | "chat_mention", capabilities: AgentCapability[]) =>
  signConnectorToken({
    sessionId: scope === "meeting" ? SESSION_ID : "chat-mention:1",
    agentId: AGENT_ID,
    agentName: "Plushkin",
    conversationId: CONV_ID,
    capabilities,
    scope,
  });

before(async () => {
  app = Fastify({ logger: false });
  registerApiErrorHandler(app);
  app.get("/_test/etag", (r, rep) => sendJsonWithEtag(r, rep, { v: 1 }));
  app.get("/_test/err", () => {
    throw new HttpError(422, "Unprocessable", { field: "email" });
  });
  app.get("/_test/err-extra", () => {
    throw new HttpError(502, "Egress failed", undefined, { detail: "timeout", error: "spoofed" });
  });
  app.get("/_test/boom", () => {
    throw new Error("secret postgres dsn");
  });
  for (const reg of [
    registerAuthRoutes,
    registerAdminRoutes,
    registerAiConfigRoutes,
    registerMeetingRoutes,
    registerConversationRoutes,
    registerExchangeRoutes,
    registerUpdateRoutes,
    registerConnectorRoutes,
    registerPushRoutes,
  ]) {
    await reg(app);
  }
  await app.ready();
});

after(async () => {
  await app.close();
  stopExchangeRouteTimers();
  stopSocketTimers();
  stopAuthCacheCleanup();
  await pool.end();
});

const req = (
  method: Method,
  url: string,
  auth?: string,
  payload?: object,
  headers?: Record<string, string>,
) =>
  app.inject({
    method,
    url,
    headers: { ...(auth ? { authorization: auth } : {}), ...headers },
    ...(payload ? { payload } : {}),
  });

function mockDbSelect(t: test.TestContext, resolver: (table: unknown) => unknown[]) {
  const m = mock.method(db, "select", () => {
    const api = {
      from(table: unknown) {
        let rows = resolver(table);
        const chain: Record<string, unknown> = {
          where: () => chain,
          limit(n: number) {
            rows = rows.slice(0, n);
            return chain;
          },
          then: (onF: (v: unknown[]) => unknown, onR?: (e: unknown) => unknown) =>
            Promise.resolve(rows).then(onF, onR),
        };
        return chain;
      },
    };
    return api as unknown as ReturnType<typeof db.select>;
  });
  t.after(() => {
    m.mock.restore();
    invalidateUserAuthCache();
  });
  return m;
}

test("http helpers: parseBody, assertUuid, token parsing, sanitization, ETag & Fastify errors", async () => {
  const parsed = parseBody(adminUpdateUserSchema, { role: "employee", storageQuotaMb: 512, x: 1 });
  assert.deepEqual(parsed, { role: "employee", storageQuotaMb: 512 });
  assert.equal("x" in parsed, false);

  assert.throws(
    () => parseBody(adminUpdateUserSchema, { role: "root", storageQuotaMb: -5 }, "Bad patch"),
    (err: unknown) => {
      const ok = err instanceof HttpError && err.statusCode === 400 && err.message === "Bad patch";
      const fe = ok ? (err.details as { fieldErrors: Record<string, string[]> }).fieldErrors : {};
      return ok && Boolean(fe.role?.length && fe.storageQuotaMb?.length);
    },
  );

  for (const good of [ADMIN_ID, "0195b6f0-7c4a-7a32-9b1c-8e4f2d1a0b3c"]) {
    assert.equal(isValidUuid(good) && assertUuid(good, 400) === good, true);
  }
  for (const bad of ["", null, undefined, "not-a-uuid", "../../etc/passwd", "' OR 1=1--"]) {
    assert.equal(isValidUuid(bad), false);
    assert.throws(() => assertUuid(bad, 400), isHttp(400));
    assert.throws(() => assertUuid(bad), isHttp(404));
  }

  for (const [hdr, exp] of [
    ["Bearer tok.123", "tok.123"],
    ["bearer lower", "lower"],
    ["Basic abc", null],
    ["Bearer ", null],
    [undefined, null],
  ] as const) {
    assert.equal(extractBearerToken(hdr), exp);
  }
  assert.equal(extractCookieToken("a=1; lsm_comms_token=abc%2Bdef; t=1"), "abc+def");
  assert.equal(extractCookieToken("token=%E0%A4%A; auth_token=fallback"), "fallback");
  assert.equal(sanitizeS3FileName('..\\../bad\r\n"name\\/.txt'), "._._bad___name__.txt");
  assert.equal(sanitizeS3FileName("   "), "file");
  assert.equal(escapeLikePattern("100%_test\\path"), "100\\%\\_test\\\\path");
  assert.equal(isFileTooLargeError({ code: "FST_REQ_FILE_TOO_LARGE" }), true);

  const first = await req("GET", "/_test/etag");
  const etag = String(first.headers.etag);
  assert.equal(first.statusCode, 200);
  assert.match(etag, /^W\/"[A-Za-z0-9_-]{22}"$/);
  const hit304 = await req("GET", "/_test/etag", undefined, undefined, { "if-none-match": etag });
  assert.equal(hit304.statusCode, 304);
  assert.equal(hit304.body, "");
  assert.deepEqual((await req("GET", "/_test/err")).json(), {
    error: "Unprocessable",
    details: { field: "email" },
  });
  const extraErr = await req("GET", "/_test/err-extra");
  assert.equal(extraErr.statusCode, 502);
  assert.deepEqual(extraErr.json(), { detail: "timeout", error: "Egress failed" });
  const boom = await req("GET", "/_test/boom");
  assert.equal(boom.statusCode, 500);
  assert.deepEqual(boom.json(), { error: "Internal server error" });
});

test("auth tokens & connector guard: scrypt, live DB role, blocking, cache invalidation & caps", async (t) => {
  const hash = await hashPassword("Str0ng!Pass#2026");
  assert.equal(await verifyPassword("Str0ng!Pass#2026", hash), true);
  assert.equal(await verifyPassword("wrong", hash), false);
  assert.equal(await verifyPassword("Str0ng!Pass#2026", "no-colon"), false);

  const dbRows = new Map<unknown, unknown[]>([
    [users, [{ role: "employee", displayName: "Live", isBlocked: false }]],
  ]);
  const selectMock = mockDbSelect(t, (tbl) => dbRows.get(tbl) ?? []);

  // Live DB role overrides stale JWT role claim; invalidateUserAuthCache revokes immediately
  const staleJwt = await signUserToken({ id: EMP_ID, role: "admin", displayName: "Stale" });
  assert.deepEqual(await verifyAuthToken(staleJwt), {
    kind: "user",
    sub: EMP_ID,
    role: "employee",
    displayName: "Live",
  });
  dbRows.set(users, [{ role: "employee", displayName: "Live", isBlocked: true }]);
  invalidateUserAuthCache(EMP_ID);
  assert.equal(await verifyAuthToken(staleJwt), null);

  // Stateless guest token verifies without DB access; tampered token is rejected
  const dbBefore = selectMock.mock.callCount();
  const guestJwt = await mkGuest();
  assert.equal((await verifyAuthToken(guestJwt))?.kind, "guest");
  assert.equal(await verifyAuthToken(`${guestJwt}x`), null);
  assert.equal(selectMock.mock.callCount(), dbBefore);

  type ConnReq = Parameters<typeof requireConnectorSession>[0];
  type ConnOpts = Parameters<typeof requireConnectorSession>[1];
  const mkReq = (tok: string) => ({ headers: { authorization: `Bearer ${tok}` } }) as ConnReq;
  const [mentionJwt, meetingJwt] = await Promise.all([
    mkConn("chat_mention", ["chat_read"]),
    mkConn("meeting", ["chat_read", "chat_write"]),
  ]);
  for (const [tok, opts, status] of [
    [mentionJwt, undefined, 403],
    [meetingJwt, { requiredCapability: "room_control" }, 403],
    [meetingJwt, { requiredAnyCapabilities: ["voice_speak"] }, 403],
    [meetingJwt, undefined, 401],
  ] as Array<[string, ConnOpts, number]>) {
    await assert.rejects(() => requireConnectorSession(mkReq(tok), opts), isHttp(status));
  }
  dbRows.set(aiAgents, [{ id: AGENT_ID, enabled: true }]);
  dbRows.set(aiAgentSessions, [
    { id: SESSION_ID, status: "disconnected", endedAt: new Date(Date.now() - 2_000) },
  ]);
  await assert.rejects(() => requireConnectorSession(mkReq(meetingJwt)), isHttp(401));
  const graced = await requireConnectorSession(mkReq(meetingJwt), {
    requiredAnyCapabilities: ["voice_speak", "chat_write"],
    allowRecentDisconnectMs: 10_000,
  });
  assert.equal(graced.auth.agentId, AGENT_ID);
});

test("Fastify routes: missing/malformed auth (401) & role/cross-kind gating (403/401)", async (t) => {
  let row = { role: "employee", displayName: "Emp", isBlocked: false };
  const selectMock = mockDbSelect(t, (tbl) => (tbl === users ? [row] : []));

  for (const [m, url, body] of [
    ["GET", "/api/v1/auth/me"],
    ["GET", "/api/v1/admin/overview"],
    ["PUT", "/api/v1/admin/ai-config", { agentName: "Bot" }],
    ["GET", "/api/v1/admin/releases"],
    ["GET", "/api/v1/meetings"],
    ["GET", `/api/v1/conversations/${CONV_ID}/messages`],
    ["GET", "/api/v1/exchange/account"],
    ["GET", "/api/v1/push/subscriptions"],
    ["GET", `/api/v1/connector/conversations/${CONV_ID}/messages`],
    ["POST", `/api/v1/connector/conversations/${CONV_ID}/messages`, {}],
  ] as Array<[Method, string, object?]>) {
    for (const hdr of [undefined, "Basic dXNlcjpwYXNz", "Bearer ", "Bearer invalid.jwt.tok"]) {
      assert.equal((await req(m, url, hdr, body)).statusCode, 401, `${m} ${url}`);
    }
  }
  assert.equal(selectMock.mock.callCount(), 0);

  const emp = `Bearer ${await signUserToken({ id: EMP_ID, role: "employee", displayName: "Emp" })}`;
  const guestU = `Bearer ${await signUserToken({ id: GUEST_ID, role: "guest", displayName: "G" })}`;
  const blk = `Bearer ${await signUserToken({ id: BLOCKED_ID, role: "admin", displayName: "Blk" })}`;
  const mtgGuest = `Bearer ${await mkGuest()}`;

  for (const [m, url, body] of [
    ["GET", "/api/v1/admin/overview"],
    ["PUT", "/api/v1/admin/ai-config", { agentName: "Bot" }],
    ["GET", "/api/v1/admin/releases"],
    ["POST", "/api/v1/agents", {}],
  ] as Array<[Method, string, object?]>) {
    assert.equal((await req(m, url, emp, body)).statusCode, 403, `emp ${m} ${url}`);
  }
  row = { role: "guest", displayName: "G", isBlocked: false };
  for (const url of ["/api/v1/meetings", "/api/v1/exchange/account", "/api/v1/admin/overview"]) {
    assert.equal((await req("GET", url, guestU)).statusCode, 403, `guest ${url}`);
  }
  row = { role: "admin", displayName: "Blk", isBlocked: true };
  for (const [url, hdr] of [
    ["/api/v1/auth/me", blk],
    ["/api/v1/auth/me", mtgGuest],
    ["/api/v1/admin/overview", mtgGuest],
    [`/api/v1/connector/conversations/${CONV_ID}/messages`, emp],
  ] as const) {
    assert.equal((await req("GET", url, hdr)).statusCode, 401, `401 ${url}`);
  }
});

test("Fastify routes: invalid UUIDs, Zod bodies, XSS callback & SSRF guards reject before DB", async (t) => {
  const selectMock = mockDbSelect(t, (tbl) =>
    tbl === users ? [{ role: "admin", displayName: "Admin", isBlocked: false }] : [],
  );

  for (const [m, url, status, body] of [
    ["GET", "/api/v1/updates/check?platform=invalid&version=bad", 400],
    ["GET", "/api/v1/updates/download/not-a-uuid", 400],
    ["GET", "/api/v1/updates/electron/stable/latest-mac.yml?arch=mips", 400],
    ["POST", "/api/v1/auth/login", 400, { email: "bad", password: "" }],
  ] as Array<[Method, string, number, object?]>) {
    assert.equal((await req(m, url, undefined, body)).statusCode, status, `${m} ${url}`);
  }
  const xss = await req(
    "GET",
    "/api/v1/admin/ai-config/oauth/callback?error=%3Cscript%3Ealert(1)%3C/script%3E",
  );
  assert.equal(xss.statusCode, 400);
  assert.match(String(xss.headers["content-security-policy"]), /default-src 'none'/);
  assert.equal(xss.body.includes("<script>"), false);
  assert.equal(xss.body.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
  assert.equal(selectMock.mock.callCount(), 0);

  invalidateUserAuthCache();
  const adminTok = await signUserToken({ id: ADMIN_ID, role: "admin", displayName: "Admin" });
  const adminHdr = `Bearer ${adminTok}`;
  assert.equal((await verifyAuthToken(adminTok))?.kind, "user");
  const dbAfterAuth = selectMock.mock.callCount();

  for (const [m, url, status, body] of [
    ["PATCH", "/api/v1/admin/users/'%20OR%201=1--", 404, { role: "guest" }],
    ["PATCH", `/api/v1/admin/users/${EMP_ID}`, 400, { role: "superadmin" }],
    ["PATCH", `/api/v1/admin/releases/${CONV_ID}`, 400, {}],
    ["PUT", "/api/v1/admin/ai-config", 400, { llmTemperature: 9.5 }],
    ["POST", "/api/v1/meetings", 400, { title: "" }],
    ["GET", "/api/v1/conversations/not-a-uuid/messages", 404],
    ["POST", "/api/v1/exchange/test", 400, { ewsUrl: "bad", email: "x", username: "" }],
  ] as Array<[Method, string, number, object?]>) {
    assert.equal((await req(m, url, adminHdr, body)).statusCode, status, `${m} ${url}`);
  }

  const pushKeys = { p256dh: "B".repeat(32), auth: "A".repeat(16) };
  for (const endpoint of [
    "https://127.0.0.1/p",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/p",
    "http://93.184.216.34/no-tls",
    "file:///etc/passwd",
  ]) {
    const body = { endpoint, keys: pushKeys };
    assert.equal((await req("POST", "/api/v1/push/subscriptions", adminHdr, body)).statusCode, 400);
  }
  const secret = "s".repeat(24);
  for (const bad of [
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "file:///etc/passwd",
  ]) {
    const ews = { ewsUrl: bad, email: "u@corp.local", username: "u", password: "pw" };
    const agent = {
      slug: "s",
      displayName: "S",
      webhookUrl: bad,
      webhookSecret: secret,
      capabilities: ["chat_read"],
    };
    for (const [m, url, body] of [
      ["POST", "/api/v1/agents", agent],
      ["PATCH", `/api/v1/admin/agents/${AGENT_ID}`, { webhookUrl: bad }],
      ["PUT", "/api/v1/admin/ai-config", { llmBaseUrl: bad, jiraBaseUrl: bad }],
      ["POST", "/api/v1/exchange/test", ews],
    ] as Array<[Method, string, object]>) {
      assert.equal((await req(m, url, adminHdr, body)).statusCode, 400, `${m} ${url} ${bad}`);
    }
  }
  assert.equal(selectMock.mock.callCount(), dbAfterAuth);
});

test("Socket.IO io.use middleware: auth validation, lobby tokens & single-settlement guard", async (t) => {
  const secret = "lobby-secret-token-value-123";
  const secretHash = createHash("sha256").update(secret).digest("hex");
  mockDbSelect(t, (tbl) => (tbl === lobbyRequests ? [{ waitingTokenHash: secretHash }] : []));
  const io = attachSocketServer(http.createServer());
  t.after(() => io.close());

  type Sock = { handshake: { auth?: Record<string, unknown> }; data: Record<string, unknown> };
  type Mw = (socket: Sock, next: (err?: Error) => void) => void;
  const fns = (io.of("/") as unknown as { _fns: Mw[] })._fns;
  assert.equal(fns.length, 1);
  const mw = fns[0]!;
  const runSock = (handshake: Sock["handshake"]) =>
    new Promise<{ err: Error | undefined; calls: number; data: Record<string, unknown> }>((res) => {
      const socket: Sock = { handshake, data: {} };
      let calls = 0;
      mw(socket, (err) => {
        calls += 1;
        queueMicrotask(() => res({ err, calls, data: socket.data }));
      });
    });

  const [guestJwt, connJwt] = await Promise.all([mkGuest(), mkConn("meeting", ["chat_read"])]);
  for (const [auth, errMsg, kind] of [
    [{}, "Unauthorized", null],
    [{ lobbyRequestId: LOBBY_ID }, "Unauthorized", null],
    [{ token: "tampered.jwt.value" }, "Invalid token", null],
    [{ lobbyRequestId: LOBBY_ID, waitingToken: "wrong" }, "Invalid lobby token", null],
    [{ token: guestJwt }, undefined, "guest"],
    [{ token: connJwt }, undefined, "connector"],
    [{ lobbyRequestId: LOBBY_ID, waitingToken: secret }, undefined, "lobby"],
  ] as const) {
    const out = await runSock({ auth });
    assert.equal(out.calls, 1);
    assert.equal(out.err?.message, errMsg);
    if (kind) assert.equal((out.data.auth as { kind: string }).kind, kind);
  }

  // Single-settlement guard: sync throw inside next() must NOT re-enter next(err) via .catch
  for (const auth of [{ token: guestJwt }, {}]) {
    let calls = 0;
    mw({ handshake: { auth }, data: {} }, () => {
      calls += 1;
      throw new Error("downstream boom");
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(calls, 1);
  }
  const throwingHs = Object.defineProperty({}, "auth", {
    get: () => {
      throw new Error("getter boom");
    },
  });
  const caught = await runSock(throwingHs);
  assert.equal(caught.calls, 1);
  assert.equal(caught.err?.message, "getter boom");
});

test("serializers & DTO redaction: strip passwordHash, encrypted secrets, S3 keys & tool payloads", async (t) => {
  const now = new Date("2026-06-15T10:00:00.000Z");
  const leaked = <T extends object>(dto: T, keys: string[], raw?: string) =>
    keys.some((k) => k in dto) || (raw ? JSON.stringify(dto).includes(raw) : false);

  assert.equal(leaked(publicUserSelectColumns, ["passwordHash", "avatarS3Key"]), false);
  const pubUser = toPublicUser({
    id: EMP_ID,
    email: "a@lsm.local",
    displayName: "A",
    role: "employee",
    authProvider: "local",
    avatarUrl: `/api/v1/users/${EMP_ID}/avatar?v=42`,
    ...{ passwordHash: "salt:secret", avatarS3Key: "a/s.png", isBlocked: true },
  });
  assert.equal(leaked(pubUser, ["passwordHash", "avatarS3Key", "isBlocked"], "salt:secret"), false);
  assert.ok(pubUser.avatarUrl?.includes("&sig="));

  const encPass = encryptExchangePassword("exchange-pw-secret");
  type Row<F extends (arg: never) => unknown> = Parameters<F>[0];
  const exchDto = toExchangeAccountDto({
    id: CONV_ID,
    userId: EMP_ID,
    ewsUrl: "https://mail.corp.local/EWS/Exchange.asmx",
    encryptedPassword: encPass,
    updatedAt: now,
    mailSettings: { defaultReplyAction: "invalid" },
  } as unknown as Row<typeof toExchangeAccountDto>);
  assert.equal(leaked(exchDto, ["encryptedPassword", "userId"], encPass), false);
  assert.deepEqual(exchDto.mailSettings, DEFAULT_EXCHANGE_MAIL_SETTINGS);

  const encKey = env.AI_CONFIG_ENCRYPTION_KEY ?? env.EXCHANGE_ENCRYPTION_KEY ?? env.JWT_SECRET;
  const secretNames =
    "llmApiKey modelProxyApiKey oauthClientSecret oauthAccessToken oauthRefreshToken serverSttApiKey ttsApiKey jiraToken confluenceToken webSearchApiKey".split(
      " ",
    );
  const secrets = Object.fromEntries(secretNames.map((k, i) => [k, `sentinel-${i}-${k}`]));
  const encryptedSecrets = encryptSecret(JSON.stringify(secrets), encKey);
  mockDbSelect(t, (tbl) =>
    tbl === aiAgentConfigs ? [{ id: "default", encryptedSecrets, updatedAt: now }] : [],
  );

  const pubAi = await getPublicAiConfig();
  assert.equal(pubAi.hasLlmApiKey && pubAi.hasJiraToken && pubAi.oauthConnected, true);
  assert.equal(leaked(pubAi, ["encryptedSecrets", ...secretNames]), false);
  for (const val of Object.values(secrets)) {
    assert.equal(JSON.stringify(pubAi).includes(val), false);
  }

  const base = { id: CONV_ID, createdAt: now };
  const att = toAttachmentDto({ ...base, s3Key: "a/s.pdf" } as Row<typeof toAttachmentDto>);
  const rec = toRecordingDto({
    ...base,
    egressId: "EG",
    mode: "audio_only",
    layout: "speaker",
  } as Row<typeof toRecordingDto>);
  const tool = toToolLogDto({
    ...base,
    inputJson: { k: "s" },
    outputJson: { o: "s" },
  } as unknown as Row<typeof toToolLogDto>);
  assert.equal(
    leaked(att, ["s3Key"]) ||
      leaked(rec, ["egressId"]) ||
      leaked(tool, ["inputJson", "outputJson"]),
    false,
  );
  assert.equal(att.url, `/api/v1/attachments/${CONV_ID}`);
  assert.equal(rec.layout, null);
});
