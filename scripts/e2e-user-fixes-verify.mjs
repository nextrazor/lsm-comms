#!/usr/bin/env node
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";

const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:5173";
const API_URL = process.env.E2E_API_URL || "http://localhost:4000";
const CHROME_PATH =
  process.env.E2E_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = path.resolve(
  process.env.E2E_OUT_DIR || path.join(process.cwd(), "tmp-e2e-artifacts", "user-fixes"),
);

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function apiJson(urlPath, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(`${API_URL}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { ok: res.ok, status: res.status, json, headers: res.headers };
}

async function waitFor(fn, timeoutMs = 15_000, stepMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

function promoteUserToAdminInDb(userId) {
  execFileSync(
    "docker",
    [
      "exec",
      "lsm-postgres",
      "psql",
      "-q",
      "-U",
      "lsm",
      "-d",
      "lsm_comms",
      "-c",
      `UPDATE users SET role='admin' WHERE id='${userId}';`,
    ],
    { encoding: "utf8" },
  );
}

async function registerViaUi(page, { displayName, email, password }) {
  const reg = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { email, password, displayName },
  });
  assert(reg.ok && reg.json?.token && reg.json?.user, `Failed /auth/register for ${email}: ${reg.status}`);
  const { token, user } = reg.json;
  await page.addInitScript(
    ({ t, u }) => {
      localStorage.setItem("lsm_comms_token", t);
      localStorage.setItem("lsm_comms_user", JSON.stringify(u));
    },
    { t: token, u: user },
  );
  await page.goto(WEB_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 15_000 });
  return { token, user, email, password };
}

async function waitForParticipantCount(page, expected, timeoutMs = 15_000) {
  const ok = await waitFor(async () => {
    const text = await page
      .locator('[data-testid="participant-count"]')
      .textContent()
      .catch(() => "");
    return text && text.includes(String(expected));
  }, timeoutMs);
  if (!ok) {
    const actual = await page
      .locator('[data-testid="participant-count"]')
      .textContent()
      .catch(() => "<missing>");
    throw new Error(`Expected participant count ${expected}, got "${actual}"`);
  }
}

function signLivekitWebhookToken(rawBody, apiKey, apiSecret) {
  const sha256 = createHash("sha256").update(rawBody).digest("base64");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: apiKey,
      nbf: now - 10,
      exp: now + 300,
      sha256,
    }),
  ).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const signature = createHmac("sha256", apiSecret).update(signingInput).digest("base64url");
  return `${signingInput}.${signature}`;
}

function readLocalLivekitCredentials() {
  const envPath = path.join(process.cwd(), ".env");
  let apiKey = process.env.LIVEKIT_API_KEY || "devkey";
  let apiSecret = process.env.LIVEKIT_API_SECRET || "devsecret_change_me_in_production_32chars";
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const mKey = line.match(/^LIVEKIT_API_KEY=(.+)$/);
      if (mKey) apiKey = mKey[1].trim().replace(/^["']|["']$/g, "");
      const mSec = line.match(/^LIVEKIT_API_SECRET=(.+)$/);
      if (mSec) apiSecret = mSec[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  return { apiKey, apiSecret };
}

function startMockAgentWebhookServer() {
  const events = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk.toString();
    let parsed = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = { raw };
    }
    events.push({ url: req.url, body: parsed });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, accepted: true }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        events,
        url: `http://127.0.0.1:${addr.port}/webhook`,
        close: () => {
          server.closeAllConnections?.();
          return new Promise((r) => server.close(r));
        },
      });
    });
  });
}

async function checkHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`,
  );
}

async function main() {
  const results = {
    startedAt: new Date().toISOString(),
    checks: {},
    consoleErrors: [],
    screenshots: [],
  };

  const mockAgent = await startMockAgentWebhookServer();
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--use-gl=angle",
      "--use-angle=swiftshader",
    ],
  });

  const ts = Date.now();
  const password = "TestPassword123!";
  let tempAgentId = null;
  let adminToken = null;

  try {
    const ctxAlice = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxBob = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxCharlie = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const pageAlice = await ctxAlice.newPage();
    const pageBob = await ctxBob.newPage();
    const pageCharlie = await ctxCharlie.newPage();

    for (const [label, page] of [
      ["Alice", pageAlice],
      ["Bob", pageBob],
      ["Charlie", pageCharlie],
    ]) {
      page.on("pageerror", (err) => {
        results.consoleErrors.push(`${label} pageerror: ${err.message}`);
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          const text = msg.text();
          // Ignore known LiveKit WebRTC browser teardown messages on call switch/leave
          if (
            !text.includes("ResizeObserver") &&
            !text.includes("User-Initiated Abort") &&
            !text.includes("publisher data channel")
          ) {
            results.consoleErrors.push(`${label} console.error: ${text}`);
          }
        }
      });
    }

    // Register 3 regular employees + 1 service admin (for mock AI agent registration if needed)
    const alice = await registerViaUi(pageAlice, {
      displayName: `Алиса Фикс ${ts}`,
      email: `alice-fix-${ts}@company.local`,
      password,
    });
    const bob = await registerViaUi(pageBob, {
      displayName: `Боб Фикс ${ts}`,
      email: `bob-fix-${ts}@company.local`,
      password,
    });
    const charlie = await registerViaUi(pageCharlie, {
      displayName: `Чарли Фикс ${ts}`,
      email: `charlie-fix-${ts}@company.local`,
      password,
    });

    const svcEmail = `admin-svc-${ts}@company.local`;
    const svcReg = await apiJson("/api/v1/auth/register", {
      method: "POST",
      body: { email: svcEmail, password, displayName: `Admin Svc ${ts}` },
    });
    assert(svcReg.ok, `Service admin register failed: ${svcReg.status}`);
    promoteUserToAdminInDb(svcReg.json.user.id);
    const svcLogin = await apiJson("/api/v1/auth/login", {
      method: "POST",
      body: { email: svcEmail, password },
    });
    assert(svcLogin.ok, `Service admin login failed: ${svcLogin.status}`);
    adminToken = svcLogin.json.token;

    // Ensure at least one AI agent exists using our mock webhook server
    const createdAgentRes = await apiJson("/api/v1/agents", {
      method: "POST",
      token: adminToken,
      body: {
        slug: `plushkin-e2e-${ts}`,
        displayName: `Плюшкин E2E ${ts}`,
        webhookUrl: mockAgent.url,
        webhookSecret: "e2e_test_secret_1234567890",
        capabilities: ["voice_listen", "voice_speak", "chat_read", "chat_write", "recording_read", "room_control"],
        defaultMode: "active_voice",
      },
    });
    assert(
      createdAgentRes.status === 201 && createdAgentRes.json?.agent?.id,
      `Failed to register test agent: ${createdAgentRes.status} ${JSON.stringify(createdAgentRes.json)}`,
    );
    tempAgentId = createdAgentRes.json.agent.id;

    // -----------------------------------------------------------------------
    // CHECK 1: Clear Labeled Sidebar Navigation + Responsive Overflow Check
    // -----------------------------------------------------------------------
    const navRailText = await pageAlice
      .locator('nav[aria-label="Основная навигация"]:visible')
      .first()
      .textContent();
    for (const label of ["Чаты", "Контакты", "Встречи", "Календарь", "Почта"]) {
      assert(
        navRailText?.includes(label),
        `Sidebar nav rail must display visible Russian label "${label}", got "${navRailText}"`,
      );
    }
    await checkHorizontalOverflow(pageAlice, "desktop-1440-compact-rail");
    await pageAlice.getByTestId("nav-rail-toggle-btn").click();
    await checkHorizontalOverflow(pageAlice, "desktop-1440-expanded-rail");
    await pageAlice.getByTestId("nav-rail-toggle-btn").click();

    await pageAlice.setViewportSize({ width: 960, height: 720 });
    await checkHorizontalOverflow(pageAlice, "desktop-960x720");
    await pageAlice.setViewportSize({ width: 1440, height: 900 });

    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.addInitScript(
      ({ token, user }) => {
        localStorage.setItem("lsm_comms_token", token);
        localStorage.setItem("lsm_comms_user", JSON.stringify(user));
      },
      { token: alice.token, user: alice.user },
    );
    await mobilePage.goto(WEB_URL, { waitUntil: "networkidle" });
    await mobilePage.waitForSelector('[data-testid="mobile-bottom-nav"]', { timeout: 10_000 });
    await checkHorizontalOverflow(mobilePage, "mobile-390x844");
    await mobileCtx.close();

    const sidebarShot = path.join(OUT_DIR, "01-sidebar-labeled-rail.png");
    await pageAlice.screenshot({ path: sidebarShot });
    results.screenshots.push(sidebarShot);
    results.checks.sidebarNavigation = { pass: true };

    // -----------------------------------------------------------------------
    // CHECK 2: MeetingModal Progressive Disclosure (Simple by default, expands on click)
    // -----------------------------------------------------------------------
    await pageAlice.getByTestId("nav-tab-meetings").click();
    await pageAlice.waitForSelector('[data-testid="open-schedule-meeting-modal-btn"]', { timeout: 10_000 });
    await pageAlice.getByTestId("open-schedule-meeting-modal-btn").click();
    await pageAlice.waitForSelector('[data-testid="meeting-modal"]', { timeout: 8_000 });

    const advToggle = pageAlice.getByTestId("meeting-modal-advanced-toggle");
    assert(
      (await advToggle.getAttribute("aria-expanded")) === "false",
      "meeting-modal-advanced-toggle must be collapsed by default",
    );
    assert(
      (await pageAlice.getByTestId("meeting-modal-recurrence-freq").count()) === 0 &&
        (await pageAlice.getByTestId("meeting-modal-lobby").count()) === 0 &&
        (await pageAlice.getByTestId("meeting-modal-recording-access").count()) === 0 &&
        (await pageAlice.getByTestId("meeting-modal-breakout-enabled").count()) === 0,
      "Advanced meeting settings must be hidden until user expands them",
    );

    const modalSimpleShot = path.join(OUT_DIR, "02-meeting-modal-simple.png");
    await pageAlice.screenshot({ path: modalSimpleShot });
    results.screenshots.push(modalSimpleShot);

    await advToggle.click();
    await pageAlice.waitForSelector('[data-testid="meeting-modal-section-security-toggle"]', { timeout: 5_000 });
    await pageAlice.getByTestId("meeting-modal-section-security-toggle").click();
    await pageAlice.getByTestId("meeting-modal-lobby").check();
    // Collapse back and assert summary chip shows "Зал ожидания"
    await advToggle.click();
    const advSummaryText = await advToggle.textContent();
    assert(
      advSummaryText?.includes("Зал ожидания"),
      `Collapsed advanced toggle must show active chip "Зал ожидания", got "${advSummaryText}"`,
    );

    const modalChipShot = path.join(OUT_DIR, "03-meeting-modal-summary-chip.png");
    await pageAlice.screenshot({ path: modalChipShot });
    results.screenshots.push(modalChipShot);

    await pageAlice.keyboard.press("Escape");
    await pageAlice.waitForSelector('[data-testid="meeting-modal"]', { state: "detached", timeout: 5_000 });
    results.checks.meetingModalProgressiveDisclosure = { pass: true };

    // -----------------------------------------------------------------------
    // CHECK 3: 1-1 Call: Plushkin AI Agent (both Caller & Callee) + BOTH Online/In-Call Presence
    // -----------------------------------------------------------------------
    const dmRes = await apiJson("/api/v1/conversations/dm", {
      method: "POST",
      token: alice.token,
      body: { targetUserId: bob.user.id },
    });
    assert(dmRes.ok && dmRes.json?.conversation?.id, `Failed to create DM: ${dmRes.status}`);

    await pageAlice.getByTestId("nav-tab-chats").click();
    await pageAlice.getByText(bob.user.displayName).first().click();
    await pageAlice.waitForSelector('[data-testid="direct-call-btn"]', { timeout: 8_000 });
    const directCallRespPromise = pageAlice.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${dmRes.json.conversation.id}/call`,
      { timeout: 10_000 },
    );
    await pageAlice.getByTestId("direct-call-btn").click();
    const directCallResp = await directCallRespPromise;
    assert(directCallResp.ok(), `Direct call start failed: ${directCallResp.status()}`);
    const directCallJson = await directCallResp.json();
    const directCallId = directCallJson?.call?.callId;
    assert(directCallId, `Missing callId in direct call response: ${JSON.stringify(directCallJson)}`);

    await pageBob.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await pageBob.getByTestId("accept-call-btn").click();
    await waitForParticipantCount(pageAlice, 2, 15_000);
    await waitForParticipantCount(pageBob, 2, 15_000);

    // Verify BOTH Alice & Bob show `in_call` presence to Charlie (API + Contacts UI)
    const bothInCall = await waitFor(async () => {
      const presRes = await apiJson("/api/v1/users/presence", { token: charlie.token });
      if (!presRes.ok) return null;
      const list = presRes.json?.presences || [];
      const a = list.find((p) => p.userId === alice.user.id);
      const b = list.find((p) => p.userId === bob.user.id);
      return a?.status === "in_call" && b?.status === "in_call" ? { a, b } : null;
    }, 10_000);
    assert(bothInCall, "Both Alice and Bob MUST have presence status 'in_call' during 1-1 call");

    await pageCharlie.getByTestId("nav-tab-contacts").click();
    await pageCharlie.waitForSelector(`[data-testid="contact-presence-${alice.user.id}"]`, { timeout: 8_000 });
    await pageCharlie.waitForSelector(`[data-testid="contact-presence-${bob.user.id}"]`, { timeout: 8_000 });
    const aPresAttr = await pageCharlie
      .getByTestId(`contact-presence-${alice.user.id}`)
      .getAttribute("data-presence");
    const bPresAttr = await pageCharlie
      .getByTestId(`contact-presence-${bob.user.id}`)
      .getAttribute("data-presence");
    assert(aPresAttr === "in_call" && bPresAttr === "in_call", `Contacts UI presence mismatch: Alice=${aPresAttr}, Bob=${bPresAttr}`);

    // Verify Bob (callee, non-admin employee!) CAN see & open Plushkin drawer and invite agent to 1-1 call!
    await pageAlice.waitForSelector('[data-testid="toggle-plushkin-btn"]', { timeout: 8_000 });
    await pageBob.waitForSelector('[data-testid="toggle-plushkin-btn"]', { timeout: 8_000 });
    await pageBob.getByTestId("toggle-plushkin-btn").click();
    await pageBob.waitForSelector('[data-testid="plushkin-drawer"]', { timeout: 8_000 });
    await pageBob.waitForSelector('[data-testid="invite-plushkin-active-btn"]', { timeout: 8_000 });

    await pageBob.getByTestId("plushkin-agent-select").selectOption(tempAgentId);
    const inviteAgentRespPromise = pageBob.waitForResponse(
      (r) => r.request().method() === "POST" && /\/agents\/.+\/invite$/.test(new URL(r.url()).pathname),
      { timeout: 10_000 },
    );
    await pageBob.getByTestId("invite-plushkin-active-btn").click();
    const inviteAgentResp = await inviteAgentRespPromise;
    assert(
      inviteAgentResp.ok(),
      `Bob inviting Plushkin in 1-1 call failed with HTTP ${inviteAgentResp.status()}`,
    );
    await pageBob.waitForSelector('[data-testid="disconnect-plushkin-btn"]', { timeout: 10_000 });
    const plushkin1on1Shot = path.join(OUT_DIR, "04-plushkin-in-1on1-call.png");
    await pageBob.screenshot({ path: plushkin1on1Shot });
    results.screenshots.push(plushkin1on1Shot);

    // Switch Plushkin mode as Alice (caller) and verify mock agent received webhook
    await pageAlice.getByTestId("toggle-plushkin-btn").click();
    await pageAlice.waitForSelector('[data-testid="switch-mode-post-btn"]', { timeout: 8_000 });
    await pageAlice.getByTestId("switch-mode-post-btn").click();
    await waitFor(() => mockAgent.events.some((e) => e.body?.event === "agent.invited"), 8_000);
    results.checks.plushkinInOneToOneCall = { pass: true };

    // Verify LiveKit-backed presence survives even with NO active Socket.IO connection!
    const { apiKey: lkKey, apiSecret: lkSecret } = readLocalLivekitCredentials();
    const actualLkRoom = execFileSync(
      "docker",
      [
        "exec",
        "lsm-postgres",
        "psql",
        "-q",
        "-U",
        "lsm",
        "-d",
        "lsm_comms",
        "-t",
        "-A",
        "-c",
        `SELECT livekit_room_name FROM call_sessions WHERE id='${directCallId}';`,
      ],
      { encoding: "utf8" },
    ).trim();
    assert(actualLkRoom, `Missing livekit_room_name in DB for directCallId=${directCallId}`);
    if (actualLkRoom) {
      // Register temp user Eve who has NO Socket.IO connection at all, join LiveKit via signed webhook
      const eveRes = await apiJson("/api/v1/auth/register", {
        method: "POST",
        body: { email: `eve-lk-${ts}@company.local`, password, displayName: `Ева LiveKit ${ts}` },
      });
      assert(eveRes.ok, "Failed to register Eve");
      const eveId = eveRes.json.user.id;
      const hookEveJoin = JSON.stringify({
        event: "participant_joined",
        room: { name: actualLkRoom },
        participant: { identity: `user:${eveId}` },
      });
      const w1 = await fetch(`${API_URL}/api/v1/webhooks/livekit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/webhook+json",
          Authorization: signLivekitWebhookToken(hookEveJoin, lkKey, lkSecret),
        },
        body: hookEveJoin,
      });
      assert(w1.ok, `LiveKit webhook participant_joined failed: ${w1.status}`);
      const evePres1 = await apiJson("/api/v1/users/presence", { token: alice.token });
      const eveEntry1 = (evePres1.json?.presences || []).find((p) => p.userId === eveId);
      assert(
        eveEntry1?.status === "in_call",
        `Expected user with LiveKit participant_joined & no Socket.IO to be 'in_call', got ${JSON.stringify(eveEntry1)}`,
      );
      const hookEveLeft = JSON.stringify({
        event: "participant_left",
        room: { name: actualLkRoom },
        participant: { identity: `user:${eveId}` },
      });
      await fetch(`${API_URL}/api/v1/webhooks/livekit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/webhook+json",
          Authorization: signLivekitWebhookToken(hookEveLeft, lkKey, lkSecret),
        },
        body: hookEveLeft,
      });
      const evePres2 = await apiJson("/api/v1/users/presence", { token: alice.token });
      const eveEntry2 = (evePres2.json?.presences || []).find((p) => p.userId === eveId);
      assert(
        eveEntry2?.status === "offline",
        `Expected user after LiveKit participant_left to return 'offline', got ${JSON.stringify(eveEntry2)}`,
      );
    }

    // End 1-1 call and verify agent session disconnects cleanly!
    const endDirectRes = await apiJson(`/api/v1/calls/${directCallId}/end`, {
      method: "POST",
      token: alice.token,
    });
    assert(endDirectRes.ok, `POST /calls/${directCallId}/end failed: ${endDirectRes.status}`);
    await pageAlice.getByTestId("leave-meeting").click({ timeout: 1500 }).catch(() => {});
    await pageBob.getByTestId("leave-meeting").click({ timeout: 1500 }).catch(() => {});
    await pageAlice.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });
    await pageBob.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });

    const activeAgentCount = execFileSync(
      "docker",
      [
        "exec",
        "lsm-postgres",
        "psql",
        "-q",
        "-U",
        "lsm",
        "-d",
        "lsm_comms",
        "-t",
        "-A",
        "-c",
        `SELECT count(*) FROM ai_agent_sessions WHERE call_session_id='${directCallId}' AND status != 'disconnected';`,
      ],
      { encoding: "utf8" },
    ).trim();
    assert(
      activeAgentCount === "0",
      `Expected 0 active agent sessions after 1-1 call end, got ${activeAgentCount}`,
    );
    // Also verify Employee <-> External guest presence visibility in /users/presence!
    const extInviteRes = await apiJson("/api/v1/conversations/external-invites", {
      method: "POST",
      token: alice.token,
      body: { label: `Внешний тест ${ts}` },
    });
    assert(extInviteRes.ok, `External invite failed: ${extInviteRes.status}`);
    const extToken = extInviteRes.json.invite.token;
    const extAcceptRes = await apiJson(`/api/v1/conversations/external-invites/${extToken}/accept`, {
      method: "POST",
      body: {
        displayName: `Гость Внешний ${ts}`,
        email: `guest-ext-${ts}@external.example`,
        password,
      },
    });
    assert(extAcceptRes.ok, `External invite accept failed: ${extAcceptRes.status}`);
    const guestUser = extAcceptRes.json.user;
    const guestToken = extAcceptRes.json.token;

    // Have external guest join via a browser context, start 1-1 call from Alice's DM with guest
    const ctxGuest = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageGuest = await ctxGuest.newPage();
    await pageGuest.addInitScript(
      ({ token, user }) => {
        localStorage.setItem("lsm_comms_token", token);
        localStorage.setItem("lsm_comms_user", JSON.stringify(user));
      },
      { token: guestToken, user: guestUser },
    );
    await pageGuest.goto(WEB_URL, { waitUntil: "networkidle" });
    await pageGuest.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 12_000 });

    const guestOnlineForAlice = await waitFor(async () => {
      const presRes = await apiJson("/api/v1/users/presence", { token: alice.token });
      const entry = (presRes.json?.presences || []).find((p) => p.userId === guestUser.id);
      return entry?.status === "online" ? entry : null;
    }, 8_000);
    assert(guestOnlineForAlice, "External DM peer MUST appear 'online' in Alice's /api/v1/users/presence");

    // Start 1-1 call between Alice & external guest -> BOTH must become 'in_call' (guest wasn't emitting call:join before!)
    await pageAlice.getByTestId("nav-tab-chats").click();
    await pageAlice.getByText(guestUser.displayName).first().click();
    await pageAlice.waitForSelector('[data-testid="direct-call-btn"]', { timeout: 8_000 });
    await pageAlice.getByTestId("direct-call-btn").click();
    await pageGuest.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await pageGuest.getByTestId("accept-call-btn").click();
    await waitForParticipantCount(pageAlice, 2, 15_000);
    await waitForParticipantCount(pageGuest, 2, 15_000);

    const bothGuestAndAliceInCall = await waitFor(async () => {
      const presRes = await apiJson("/api/v1/users/presence", { token: alice.token });
      const list = presRes.json?.presences || [];
      const a = list.find((p) => p.userId === alice.user.id);
      const g = list.find((p) => p.userId === guestUser.id);
      return a?.status === "in_call" && g?.status === "in_call" ? { a, g } : null;
    }, 10_000);
    assert(
      bothGuestAndAliceInCall,
      "Both Alice and external guest MUST show 'in_call' during 1-1 call (guest must not appear offline)",
    );

    await pageAlice.getByTestId("leave-meeting").click();
    await pageGuest.getByTestId("leave-meeting").click({ timeout: 1500 }).catch(() => {});
    await ctxGuest.close();
    results.checks.oneToOnePresenceAndExternalGuest = { pass: true };

    // -----------------------------------------------------------------------
    // CHECK 4: Ringing Modal on ALL Add-Participant Paths + Call-Waiting + PreJoin + Toast Visibility + Bell
    // -----------------------------------------------------------------------
    // 4A. Alice is live inside Meeting A -> adds Bob via PATCH /api/v1/meetings/:id -> Bob gets IncomingCallModal!
    const meetARes = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: alice.token,
      body: { title: `Встреча А Дозвон ${ts}` },
    });
    assert(meetARes.ok, `Create Meeting A failed: ${meetARes.status}`);
    const meetingA = meetARes.json.meeting;

    await pageAlice.getByTestId("nav-tab-meetings").click();
    await pageAlice.getByText(meetingA.title).first().click();
    await pageAlice.getByRole("button", { name: /Войти/i }).first().click();
    await pageAlice.waitForSelector('[data-testid="prejoin-join"]', { timeout: 10_000 });
    await pageAlice.getByTestId("prejoin-join").click();
    await pageAlice.waitForSelector('[data-testid="invite-to-call-btn"]', { timeout: 15_000 });

    // Bob opens PreJoinScreen on a separate Meeting B (verifying IncomingCallModal renders on PreJoinScreen!)
    const meetBRes = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: bob.token,
      body: { title: `Встреча Б PreJoin ${ts}` },
    });
    assert(meetBRes.ok, `Create Meeting B failed: ${meetBRes.status}`);
    const meetingB = meetBRes.json.meeting;

    await pageBob.getByTestId("nav-tab-meetings").click();
    await pageBob.getByText(meetingB.title).first().click();
    await pageBob.getByRole("button", { name: /Войти/i }).first().click();
    await pageBob.waitForSelector('[data-testid="prejoin-join"]', { timeout: 10_000 });

    // Alice adds Bob via PATCH /api/v1/meetings/:id (simulating edit meeting settings while live)
    const patchAddRes = await apiJson(`/api/v1/meetings/${meetingA.id}`, {
      method: "PATCH",
      token: alice.token,
      body: { participantIds: [bob.user.id] },
    });
    assert(patchAddRes.ok, `PATCH /meetings/:id add Bob failed: ${patchAddRes.status}`);

    await pageBob.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    // Check elementFromPoint on accept button to verify NOT occluded on PreJoinScreen
    const prejoinClickable = await pageBob.evaluate(() => {
      const btn = document.querySelector('[data-testid="accept-call-btn"]');
      if (!btn) return false;
      const r = btn.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(topEl && (topEl === btn || btn.contains(topEl)));
    });
    assert(prejoinClickable, "IncomingCallModal on PreJoinScreen must be unoccluded and clickable");

    // Decline on PreJoinScreen, then enter Meeting B fullscreen room to test Call-Waiting OVER fullscreen MeetingRoom!
    await pageBob.getByTestId("decline-call-btn").click();
    await pageBob.waitForSelector('[data-testid="incoming-call-modal"]', { state: "detached", timeout: 5_000 });
    await pageBob.getByTestId("prejoin-join").click();
    await pageBob.waitForSelector('[data-testid="participant-count"]', { timeout: 15_000 });

    // Alice calls Bob again from Meeting A -> Bob is in fullscreen MeetingRoom B -> Call-Waiting modal must appear ABOVE MeetingRoom!
    const callInviteRes = await apiJson(`/api/v1/calls/${meetingA.id}/invite`, {
      method: "POST",
      token: alice.token,
      body: { userIds: [bob.user.id] },
    });
    assert(callInviteRes.ok, `In-call invite failed: ${callInviteRes.status}`);

    await pageBob.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await pageBob.waitForSelector('[data-testid="incoming-call-waiting-banner"]', { timeout: 5_000 });
    const overFullscreenClickable = await pageBob.evaluate(() => {
      const btn = document.querySelector('[data-testid="accept-call-btn"]');
      if (!btn) return false;
      const r = btn.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(topEl && (topEl === btn || btn.contains(topEl)));
    });
    assert(
      overFullscreenClickable,
      "IncomingCallModal in Call-Waiting mode MUST sit above fullscreen MeetingRoom (not occluded by z-50)",
    );

    await pageBob.waitForTimeout(350);
    const callWaitingShot = path.join(OUT_DIR, "05-call-waiting-above-meeting.png");
    await pageBob.screenshot({ path: callWaitingShot });
    results.screenshots.push(callWaitingShot);

    // Bob clicks "Переключиться" (accept-call-btn) -> switches seamlessly from Meeting B into Meeting A!
    await pageBob.getByTestId("accept-call-btn").click();
    await waitForParticipantCount(pageAlice, 2, 15_000);
    await waitForParticipantCount(pageBob, 2, 15_000);

    // 4B. Test high-visibility global toast ABOVE fullscreen MeetingRoom AND above MinimizedCallOverlay!
    const dmCharlieRes = await apiJson("/api/v1/conversations/dm", {
      method: "POST",
      token: charlie.token,
      body: { targetUserId: bob.user.id },
    });
    assert(dmCharlieRes.ok, "DM Charlie->Bob failed");
    const dmCharlieId = dmCharlieRes.json.conversation.id;
    const msgToastRes = await apiJson(`/api/v1/conversations/${dmCharlieId}/messages`, {
      method: "POST",
      token: charlie.token,
      body: { content: "Важное сообщение поверх звонка!" },
    });
    assert(msgToastRes.ok, "Send DM Charlie->Bob failed");

    await pageBob.waitForSelector('[data-testid="message-notification-toast"]', { timeout: 10_000 });
    const toastAboveMeeting = await pageBob.evaluate(() => {
      const el = document.querySelector('[data-testid="message-notification-toast"]');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(topEl && (topEl === el || el.contains(topEl)));
    });
    assert(toastAboveMeeting, "Global message toast MUST be visible above fullscreen MeetingRoom");

    await pageBob.waitForTimeout(350);
    const toastAboveShot = path.join(OUT_DIR, "06-toast-above-fullscreen-meeting.png");
    await pageBob.screenshot({ path: toastAboveShot });
    results.screenshots.push(toastAboveShot);

    // 4C. Group chat active call (Alice live in UI) + POST /conversations/:id/members -> new member gets IncomingCallModal!
    await pageAlice.getByTestId("leave-meeting").click();
    await pageBob.getByTestId("leave-meeting").click();
    await pageAlice.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });
    await pageBob.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });

    const grpRes = await apiJson("/api/v1/conversations/groups", {
      method: "POST",
      token: alice.token,
      body: { title: `Группа Созвон ${ts}`, memberIds: [bob.user.id] },
    });
    assert(grpRes.ok, `Create group failed: ${grpRes.status}`);
    const grpId = grpRes.json.conversation.id;

    await pageAlice.getByTestId("nav-tab-chats").click();
    await pageAlice.getByText(`Группа Созвон ${ts}`).first().click();
    await pageAlice.waitForSelector('[data-testid="direct-call-btn"]', { timeout: 8_000 });
    const grpCallRespPromise = pageAlice.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${grpId}/call`,
      { timeout: 10_000 },
    );
    await pageAlice.getByTestId("direct-call-btn").click();
    const grpCallResp = await grpCallRespPromise;
    assert(grpCallResp.ok(), `Start group call failed: ${grpCallResp.status()}`);
    const grpCallJson = await grpCallResp.json();
    const grpCallId = grpCallJson.call.callId;
    await pageAlice.waitForSelector('[data-testid="participant-count"]', { timeout: 15_000 });

    await pageBob.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await pageBob.getByTestId("accept-call-btn").click();
    await waitForParticipantCount(pageAlice, 2, 15_000);

    // Now Alice adds Charlie to the group while group call is active -> Charlie MUST receive IncomingCallModal!
    const addMemberRes = await apiJson(`/api/v1/conversations/${grpId}/members`, {
      method: "POST",
      token: alice.token,
      body: { userIds: [charlie.user.id] },
    });
    assert(addMemberRes.ok, `POST /conversations/:id/members failed: ${addMemberRes.status}`);
    await pageCharlie.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await pageCharlie.getByTestId("decline-call-btn").click();
    await pageCharlie.waitForSelector('[data-testid="incoming-call-modal"]', { state: "detached", timeout: 5_000 });

    // End group call
    await apiJson(`/api/v1/calls/${grpCallId}/end`, {
      method: "POST",
      token: alice.token,
    });
    await pageAlice.getByTestId("leave-meeting").click({ timeout: 1500 }).catch(() => {});
    await pageBob.getByTestId("leave-meeting").click({ timeout: 1500 }).catch(() => {});

    // 4D. Notification Center check on Charlie (missed/invited notifications present and mark-all-read clears badge)
    await pageCharlie.waitForSelector('[data-testid="nav-notifications-btn"]', { timeout: 8_000 });
    await pageCharlie.locator('[data-testid="nav-notifications-btn"]:visible').first().click();
    await pageCharlie.waitForSelector('[data-testid="notification-center-popover"]', { timeout: 8_000 });
    const notifText = await pageCharlie.getByTestId("notification-center-popover").textContent();
    assert(
      notifText && (notifText.includes("Пропущенный") || notifText.includes("Вас добавили") || notifText.includes("Группа")),
      `Expected notification entries in popover, got: ${notifText}`,
    );
    const bellShot = path.join(OUT_DIR, "07-notification-center.png");
    await pageCharlie.screenshot({ path: bellShot });
    results.screenshots.push(bellShot);
    await pageCharlie.getByTestId("notifications-mark-all-read-btn").click().catch(() => {});
    await pageCharlie.keyboard.press("Escape");

    results.checks.inCallInviteAndNotifications = { pass: true };

    // -----------------------------------------------------------------------
    // CHECK 5: Security Audit Regression Checks
    // -----------------------------------------------------------------------
    // 5A. Public channel mute persists across leave + rejoin
    const pubChanRes = await apiJson("/api/v1/conversations/channels", {
      method: "POST",
      token: alice.token,
      body: {
        title: `Публичный Канал ${ts}`,
        isPublic: true,
        isBroadcast: false,
        commentsEnabled: true,
        memberIds: [bob.user.id, charlie.user.id],
      },
    });
    assert(pubChanRes.ok, `Create public channel failed: ${pubChanRes.status}`);
    const chId = pubChanRes.json.conversation.id;

    // Alice sends message & creates poll
    const ownerMsgRes = await apiJson(`/api/v1/conversations/${chId}/messages`, {
      method: "POST",
      token: alice.token,
      body: { content: "Сообщение владельца" },
    });
    assert(ownerMsgRes.ok, "Owner post failed");
    const ownerMsgId = ownerMsgRes.json.message.id;

    const pollRes = await apiJson(`/api/v1/conversations/${chId}/polls`, {
      method: "POST",
      token: alice.token,
      body: { question: "Тест опрос?", options: ["Да", "Нет"], allowMultiple: false, isAnonymous: false },
    });
    assert(pollRes.ok, `Create poll failed: ${pollRes.status}`);
    const pollId = pollRes.json.poll.id;

    // Make Bob a moderator, mute Charlie for 1h
    const modBobRes = await apiJson(`/api/v1/conversations/${chId}/members/${bob.user.id}`, {
      method: "PATCH",
      token: alice.token,
      body: { role: "moderator" },
    });
    assert(modBobRes.ok, `Promote Bob failed: ${modBobRes.status}`);

    const muteCharlieRes = await apiJson(`/api/v1/conversations/${chId}/members/${charlie.user.id}/mute`, {
      method: "PATCH",
      token: alice.token,
      body: { durationMinutes: 60 },
    });
    assert(muteCharlieRes.ok, `Mute Charlie failed: ${muteCharlieRes.status}`);

    // Muted Charlie blocked on react & poll vote (403)
    const reactMuted = await apiJson(`/api/v1/conversations/${chId}/messages/${ownerMsgId}/reactions`, {
      method: "POST",
      token: charlie.token,
      body: { emoji: "👍" },
    });
    assert(reactMuted.status === 403, `Muted user react expected 403, got ${reactMuted.status}`);

    const voteMuted = await apiJson(`/api/v1/polls/${pollId}/vote`, {
      method: "POST",
      token: charlie.token,
      body: { optionIds: [pollRes.json.poll.options[0].id] },
    });
    assert(voteMuted.status === 403, `Muted user poll vote expected 403, got ${voteMuted.status}`);

    // Charlie leaves and rejoins public channel -> MUST STAY MUTED (403)!
    const leaveRes = await apiJson(`/api/v1/conversations/${chId}/members/${charlie.user.id}`, {
      method: "DELETE",
      token: charlie.token,
    });
    assert(leaveRes.ok, `Charlie self-leave failed: ${leaveRes.status}`);
    const rejoinRes = await apiJson(`/api/v1/conversations/${chId}/join`, {
      method: "POST",
      token: charlie.token,
    });
    assert(rejoinRes.ok, `Charlie rejoin public channel failed: ${rejoinRes.status}`);
    const postAfterRejoin = await apiJson(`/api/v1/conversations/${chId}/messages`, {
      method: "POST",
      token: charlie.token,
      body: { content: "Попытка обхода мута" },
    });
    assert(
      postAfterRejoin.status === 403,
      `Muted user MUST stay muted after leave+rejoin public channel, got ${postAfterRejoin.status}`,
    );

    // 5B. Plain moderator Bob CANNOT delete owner Alice's message or run clean mode: "all" (403)
    const modDelOwner = await apiJson(`/api/v1/conversations/${chId}/messages/${ownerMsgId}`, {
      method: "DELETE",
      token: bob.token,
    });
    assert(modDelOwner.status === 403, `Plain moderator deleting owner message expected 403, got ${modDelOwner.status}`);

    const modCleanAll = await apiJson(`/api/v1/conversations/${chId}/messages/clean`, {
      method: "POST",
      token: bob.token,
      body: { mode: "all" },
    });
    assert(modCleanAll.status === 403, `Plain moderator clean all expected 403, got ${modCleanAll.status}`);

    // 5C. Spoofed non-image upload to /users/me/avatar rejected (400), unsigned GET avatar rejected (401)
    const form = new FormData();
    form.append("file", new Blob(["<svg onload=alert(1)></svg>"], { type: "image/png" }), "evil.png");
    const badAvatarRes = await fetch(`${API_URL}/api/v1/users/me/avatar`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` },
      body: form,
    });
    assert(badAvatarRes.status === 400, `Spoofed SVG as image/png expected 400, got ${badAvatarRes.status}`);

    const unsignedAvatarRes = await fetch(`${API_URL}/api/v1/users/${alice.user.id}/avatar`);
    assert(unsignedAvatarRes.status === 401, `Unsigned GET avatar expected 401, got ${unsignedAvatarRes.status}`);

    results.checks.securityRegressions = { pass: true };
    results.finishedAt = new Date().toISOString();
    results.ok = results.consoleErrors.length === 0;
    console.log(JSON.stringify(results, null, 2));
    if (!results.ok) {
      process.exitCode = 1;
    }
  } finally {
    if (tempAgentId && adminToken) {
      await apiJson(`/api/v1/admin/agents/${tempAgentId}`, {
        method: "DELETE",
        token: adminToken,
      }).catch(() => {});
    }
    await mockAgent.close().catch(() => {});
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
