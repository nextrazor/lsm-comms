import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import zlib from "node:zlib";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const API_URL = (process.env.E2E_API_URL || process.env.API_URL || process.env.API_BASE || "http://localhost:4000").replace(/\/+$/, "");
export const WEB_URL = (process.env.E2E_WEB_URL || process.env.WEB_URL || process.env.WEB_BASE || "http://localhost:5173").replace(/\/+$/, "");
export const PLUSHKIN_URL = (process.env.PLUSHKIN_URL || "http://localhost:4150").replace(/\/+$/, "");
export const AGENT_URL = (process.env.AGENT_URL || "http://localhost:4100").replace(/\/+$/, "");
export const PLUSHKIN_SECRET = process.env.PLUSHKIN_WEBHOOK_SECRET || "dev_plushkin_webhook_secret_change_me";

export function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, timeoutMs = 15_000, stepMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(stepMs);
  }
  return null;
}

export function readDotEnv(envPath = path.join(ROOT, ".env")) {
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, eq).trim()] = v;
  }
  return out;
}

export function readAppVersion(relPath = "package.json") {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, relPath), "utf8"));
  const v = String(pkg.version || "").trim();
  assert(v, `Missing version in ${relPath}`);
  return v;
}

export function decodeJwtPayload(token) {
  const parts = String(token || "").split(".");
  assert(parts.length >= 2, "Invalid JWT structure");
  return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
}

export async function apiRaw(urlOrPath, { method = "GET", token, body, headers = {}, baseUrl = API_URL } = {}) {
  const url = /^https?:\/\//i.test(urlOrPath) ? urlOrPath : `${baseUrl}${urlOrPath}`;
  const isFormOrRaw = body instanceof FormData || Buffer.isBuffer(body) || typeof body === "string";
  const res = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined && !isFormOrRaw ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isFormOrRaw ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { ok: res.ok, status: res.status, headers: res.headers, text, data: parsed ?? {}, json: parsed };
}

export const apiJson = (urlOrPath, opts = {}) => apiRaw(urlOrPath, opts);

export function plushkinJson(urlPath, { method = "GET", body } = {}) {
  return apiRaw(urlPath, {
    method,
    body,
    baseUrl: PLUSHKIN_URL,
    headers: { "x-lsm-agent-secret": PLUSHKIN_SECRET },
  });
}

export function resolveChromePath() {
  const candidates = [
    process.env.E2E_CHROME_PATH,
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    (() => {
      try { return chromium.executablePath(); } catch { return null; }
    })(),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

export function launchBrowser(opts = {}) {
  const executablePath = opts.executablePath ?? resolveChromePath();
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: opts.args || [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--no-sandbox",
    ],
  });
}

export async function createUserSession(browser, opts = {}) {
  const label = opts.label || "USER";
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 900 },
    permissions: opts.permissions || ["camera", "microphone"],
    ...(opts.isMobile !== undefined ? { isMobile: opts.isMobile } : {}),
    ...(opts.hasTouch !== undefined ? { hasTouch: opts.hasTouch } : {}),
    ...(opts.acceptDownloads !== undefined ? { acceptDownloads: opts.acceptDownloads } : {}),
  });

  if (opts.xssProbe) {
    await context.addInitScript(() => {
      window.__xssTriggered = false;
      window.__xssPayloads = [];
      for (const kind of ["alert", "confirm", "prompt"]) {
        window[kind] = (msg) => {
          window.__xssTriggered = true;
          window.__xssPayloads.push(`${kind}:${String(msg ?? "")}`);
        };
      }
    });
  }

  const consoleErrors = opts.consoleErrors || [];
  const xssDialogs = opts.xssDialogs || [];
  const ignore = opts.ignoreConsolePatterns || [];

  const attachListeners = (page) => {
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (ignore.some((re) => re.test(text))) return;
      consoleErrors.push(`[${label}] ${text}`);
    });
    page.on("pageerror", (err) => consoleErrors.push(`[${label} PAGEERROR] ${err.message}`));
    page.on("dialog", async (dialog) => {
      if (opts.autoAcceptDialogs) await dialog.accept().catch(() => {});
      else {
        xssDialogs.push(`[${label}] ${dialog.type()}: ${dialog.message()}`);
        await dialog.dismiss().catch(() => {});
      }
    });
  };

  if (opts.xssProbe) context.on("page", attachListeners);
  const page = await context.newPage();
  if (!opts.xssProbe) attachListeners(page);

  return {
    context,
    page,
    consoleErrors,
    xssDialogs,
    close: () => context.close().catch(() => {}),
  };
}

function defaultE2eEmail(displayName) {
  const slug = String(displayName || "user").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 12) || "user";
  return `e2e-${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@lsm.local`;
}

export async function registerApiUser({ displayName, email = defaultE2eEmail(displayName), password = "Password123!" }) {
  const res = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { displayName, email, password },
  });
  assert(res.ok && res.data?.token && res.data?.user?.id, `Register failed for ${email}: ${res.status} ${res.text}`);
  return { token: res.data.token, user: res.data.user, email, password };
}

export async function registerUserViaUi(page, { displayName, email = defaultE2eEmail(displayName), password = "Password123!", waitSelector = '[data-testid="nav-tab-chats"]' }) {
  await page.goto(WEB_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Регистрация" }).click();
  await page.getByPlaceholder("Иван Петров").fill(displayName);
  await page.getByPlaceholder("name@company.local").fill(email);
  await page.getByPlaceholder("Минимум 8 символов").fill(password);
  await page.getByPlaceholder("Повторите пароль").fill(password);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.waitForSelector(waitSelector, { timeout: 15_000 });
  const token = await page.evaluate(() => localStorage.getItem("lsm_comms_token"));
  const me = await apiJson("/api/v1/auth/me", { token });
  assert(me.ok && me.data?.user?.id, `auth/me failed for ${email}: ${me.status}`);
  return { token, user: me.data.user, email, password };
}

export async function loginUserViaUi(page, { email, password = "Password123!", waitSelector = '[data-testid="nav-tab-chats"]' }) {
  await page.goto(WEB_URL, { waitUntil: "networkidle" });
  await page.getByPlaceholder("name@company.local").fill(email);
  await page.getByPlaceholder("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForSelector(waitSelector, { timeout: 15_000 });
  const token = await page.evaluate(() => localStorage.getItem("lsm_comms_token"));
  return { token };
}

export async function loginWithToken(page, token, { waitSelector = null, extraStorage = {}, clearKeys = [] } = {}) {
  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ tok, extra, clear }) => {
    localStorage.setItem("lsm_comms_token", tok);
    for (const k of clear) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, { tok: token, extra: extraStorage, clear: clearKeys });
  await page.reload({ waitUntil: "networkidle" });
  if (waitSelector) await page.waitForSelector(waitSelector, { timeout: 15_000 });
}

export function psql(sql) {
  const container = process.env.E2E_PG_CONTAINER || "lsm-postgres";
  const user = process.env.E2E_PG_USER || "lsm";
  const db = process.env.E2E_PG_DB || "lsm_comms";
  const out = execFileSync("docker", ["exec", container, "psql", "-q", "-U", user, "-d", db, "-t", "-A", "-c", sql], { encoding: "utf8" });
  return out.split("\n").map((l) => l.trim()).filter(Boolean)[0] ?? "";
}

export function promoteAdmin(userIdOrEmail) {
  const safe = String(userIdOrEmail).replace(/[^a-zA-Z0-9@._+-]/g, "");
  const col = safe.includes("@") ? "email" : "id";
  psql(`UPDATE users SET role = 'admin' WHERE ${col} = '${safe}';`);
}

function getLivekitCreds(apiKey, apiSecret) {
  const env = readDotEnv();
  return {
    key: apiKey || process.env.LIVEKIT_API_KEY || env.LIVEKIT_API_KEY || "devkey",
    secret: apiSecret || process.env.LIVEKIT_API_SECRET || env.LIVEKIT_API_SECRET || "devsecret_change_me_in_production_32chars",
  };
}

function signHs256Jwt(payloadObj, secret) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const signingInput = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payloadObj)}`;
  const sig = createHmac("sha256", secret).update(signingInput).digest("base64url");
  return `${signingInput}.${sig}`;
}

export function signLivekitJwt({ identity, roomName, name = "E2E User", hidden = false, recorder = false, ttlSec = 3600, apiKey, apiSecret }) {
  const { key, secret } = getLivekitCreds(apiKey, apiSecret);
  const now = Math.floor(Date.now() / 1000);
  return signHs256Jwt({
    iss: key,
    sub: identity,
    nbf: now - 10,
    exp: now + ttlSec,
    name,
    video: {
      roomJoin: true,
      room: roomName,
      canPublish: !recorder,
      canSubscribe: true,
      ...(hidden ? { hidden: true } : {}),
      ...(recorder ? { recorder: true } : {}),
    },
  }, secret);
}

export function signLivekitWebhook(rawBody, apiKey, apiSecret) {
  const { key, secret } = getLivekitCreds(apiKey, apiSecret);
  const now = Math.floor(Date.now() / 1000);
  const sha256 = createHash("sha256").update(rawBody).digest("base64");
  return signHs256Jwt({ iss: key, nbf: now - 10, exp: now + 300, sha256 }, secret);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

export function makeTestPng(filePath = null, width = 320, height = 180) {
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    for (let x = 0; x < width; x += 1) {
      const i = row + 1 + x * 4;
      const accent = x >= 44 && x < 140 && y >= 50 && y < 130;
      const card = x >= 24 && x < width - 24 && y >= 24 && y < height - 24;
      raw[i] = accent ? 52 : card ? 79 : 24;
      raw[i + 1] = accent ? 211 : card ? 70 : 24;
      raw[i + 2] = accent ? 153 : card ? 229 : 27;
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const buf = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  if (filePath) fs.writeFileSync(filePath, buf);
  return filePath || buf;
}

export async function connectSocket(token, conversationId = null) {
  const { io } = require(path.join(ROOT, "apps/web/node_modules/socket.io-client"));
  const socket = io(API_URL, { auth: { token }, transports: ["websocket"] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Socket.IO connect timeout")), 8_000);
    socket.on("connect", () => {
      clearTimeout(t);
      if (conversationId) socket.emit("conversation:join", conversationId);
      resolve();
    });
    socket.on("connect_error", (err) => { clearTimeout(t); reject(err); });
  });
  return socket;
}

export class ReportWriter {
  constructor(suite, initial = {}) {
    this.suite = suite;
    this.outDir = path.resolve(process.env.E2E_OUT_DIR || process.env.SCREENSHOT_DIR || path.join(ROOT, "tmp-e2e-artifacts", suite));
    fs.mkdirSync(this.outDir, { recursive: true });
    this.data = { startedAt: new Date().toISOString(), webUrl: WEB_URL, apiUrl: API_URL, checks: {}, screenshots: [], consoleErrors: [], ...initial };
  }
  path(name) { return path.join(this.outDir, name); }
  async screenshot(page, name, opts = {}) {
    const fullPath = this.path(name);
    await page.screenshot({ path: fullPath, ...opts });
    this.data.screenshots.push(fullPath);
    return fullPath;
  }
  save(extra = {}, filename = "report.json") {
    Object.assign(this.data, extra, { finishedAt: new Date().toISOString() });
    const out = this.path(filename);
    fs.writeFileSync(out, `${JSON.stringify(this.data, null, 2)}\n`);
    return out;
  }
}
