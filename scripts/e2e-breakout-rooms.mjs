#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const API_URL = (process.env.API_URL || process.env.E2E_API_URL || "http://localhost:4000").replace(
  /\/+$/,
  "",
);
const WEB_URL = (process.env.WEB_URL || process.env.E2E_WEB_URL || "http://localhost:5173").replace(
  /\/+$/,
  "",
);
const CHROME_PATH =
  process.env.CHROME_PATH ||
  process.env.E2E_CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = process.env.E2E_OUT_DIR || path.resolve(process.cwd(), "tmp-e2e-artifacts");

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function decodeJwtPayload(token) {
  const parts = String(token || "").split(".");
  if (parts.length < 2) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

async function apiJson(urlPath, { method = "GET", token, body } = {}) {
  const res = await fetch(`${API_URL}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function saveScreenshot(page, results, filename) {
  await page.waitForTimeout(350);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  results.screenshots.push(fullPath);
  return fullPath;
}

async function setupContextAndPage(browser, label, results, withClipboard = false) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: withClipboard
      ? ["camera", "microphone", "clipboard-read", "clipboard-write"]
      : ["camera", "microphone"],
  });

  await context.addInitScript(() => {
    window.__lsmPeerConnections = [];
    const NativePC = window.RTCPeerConnection;
    window.RTCPeerConnection = function (...args) {
      const pc = new NativePC(...args);
      window.__lsmPeerConnections.push(pc);
      return pc;
    };
    window.RTCPeerConnection.prototype = NativePC.prototype;
  });

  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (
        !text.includes("User-Initiated Abort") &&
        !text.includes("publisher data channel")
      ) {
        results.consoleErrors.push(`[${label}] ${text}`);
      }
    }
  });
  page.on("pageerror", (err) => {
    results.consoleErrors.push(`[${label} PAGEERROR] ${err.message}`);
  });

  return { context, page };
}

async function registerEmployee(page, name, email) {
  const password = "Password123!";
  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Регистрация" }).click();
  await page.getByPlaceholder("Иван Петров").fill(name);
  await page.getByPlaceholder("name@company.local").fill(email);
  await page.getByTestId("auth-password").fill(password);
  await page.getByTestId("register-confirm-password").fill(password);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();

  await page.waitForSelector('[data-testid="nav-tab-meetings"]', { timeout: 15_000 });
  await page.waitForSelector('[data-testid="self-socket-status-dot"][title="Соединение активно"]', {
    timeout: 15_000,
  });

  const token = await page.evaluate(() => localStorage.getItem("lsm_comms_token"));
  assert(token, `Missing auth token after registering ${email}`);
  const payload = decodeJwtPayload(token);
  const userId = payload?.sub;
  assert(userId, `Could not extract userId from token for ${email}`);

  return {
    name,
    email,
    userId,
    identity: `user:${userId}`,
    token,
  };
}

async function collectWebRtcStats(page) {
  return page.evaluate(async () => {
    const allPcs = window.__lsmPeerConnections || [];
    const activePcs = allPcs.filter((pc) => pc.connectionState !== "closed");
    const summary = {
      totalPeerConnections: allPcs.length,
      activePeerConnectionCount: activePcs.length,
      connectionStates: activePcs.map((pc) => pc.connectionState),
      hasConnectedPc: activePcs.some((pc) => pc.connectionState === "connected"),
      audioOutboundBytes: 0,
      audioInboundBytes: 0,
      videoOutboundBytes: 0,
      videoInboundBytes: 0,
      bytesSent: 0,
      bytesReceived: 0,
      videoFramesDecoded: 0,
      videoFramesEncoded: 0,
    };

    for (const pc of activePcs) {
      const stats = await pc.getStats();
      stats.forEach((report) => {
        if (report.type === "outbound-rtp") {
          const sent = report.bytesSent || 0;
          summary.bytesSent += sent;
          if (report.kind === "audio" || report.mediaType === "audio") {
            summary.audioOutboundBytes += sent;
          } else if (report.kind === "video" || report.mediaType === "video") {
            summary.videoOutboundBytes += sent;
            summary.videoFramesEncoded += report.framesEncoded || 0;
          }
        }
        if (report.type === "inbound-rtp") {
          const recv = report.bytesReceived || 0;
          summary.bytesReceived += recv;
          if (report.kind === "audio" || report.mediaType === "audio") {
            summary.audioInboundBytes += recv;
          } else if (report.kind === "video" || report.mediaType === "video") {
            summary.videoInboundBytes += recv;
            summary.videoFramesDecoded += report.framesDecoded || 0;
          }
        }
      });
    }

    const videos = [...document.querySelectorAll("video")].map((v) => ({
      w: v.videoWidth,
      h: v.videoHeight,
      paused: v.paused,
      readyState: v.readyState,
    }));
    const audios = [...document.querySelectorAll("audio")].map((a) => ({
      paused: a.paused,
      muted: a.muted,
      readyState: a.readyState,
    }));
    const rtcStatus =
      document.querySelector('[data-testid="rtc-status"]')?.textContent?.trim() || null;
    const participantCountText =
      document.querySelector('[data-testid="participant-count"]')?.textContent?.trim() || null;

    return {
      ...summary,
      videos,
      audios,
      rtcStatus,
      participantCountText,
    };
  });
}

async function waitForParticipantCount(page, expectedCount, timeout = 20_000) {
  await page.waitForFunction(
    (expected) => {
      const btn = document.querySelector('[data-testid="participant-count"]');
      if (!btn) return false;
      const numSpan = btn.querySelector("span.tabular-nums");
      const raw = (numSpan?.textContent ?? btn.textContent ?? "").trim();
      const match = raw.match(/(\d+)/);
      return match ? Number(match[1]) === expected : false;
    },
    expectedCount,
    { timeout },
  );
}

async function getParticipantCountLabel(page) {
  return page.evaluate(() => {
    const btn = document.querySelector('[data-testid="participant-count"]');
    if (!btn) return null;
    return (btn.querySelector("span.tabular-nums")?.textContent ?? btn.textContent ?? "").trim();
  });
}

async function waitForPreJoinAndEnter(page, { guestName } = {}) {
  await page.waitForSelector('[data-testid="prejoin-screen"]', { timeout: 15_000 });
  await page.waitForFunction(
    () => {
      const v = document.querySelector('[data-testid="prejoin-video"]');
      return Boolean(v && v.videoWidth > 0 && v.videoHeight > 0 && !v.paused);
    },
    { timeout: 15_000 },
  );

  if (guestName) {
    await page.getByTestId("prejoin-guest-name").fill(guestName);
  }
  await page.getByTestId("prejoin-join").click();
  await page.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', {
    timeout: 20_000,
  });
}

async function waitForWebRtcMediaFlow(
  page,
  label,
  { requireInbound = true, timeoutMs = 20_000, verifyDelta = false } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let latest = null;
  while (Date.now() < deadline) {
    latest = await collectWebRtcStats(page);
    const ok =
      latest.hasConnectedPc &&
      latest.bytesSent > 0 &&
      latest.audioOutboundBytes > 0 &&
      (!requireInbound || (latest.bytesReceived > 0 && latest.audioInboundBytes > 0));
    if (ok) {
      if (!verifyDelta) return latest;
      await page.waitForTimeout(1200);
      const next = await collectWebRtcStats(page);
      const deltaOk =
        next.hasConnectedPc &&
        next.bytesSent > latest.bytesSent &&
        (!requireInbound || next.bytesReceived > latest.bytesReceived);
      if (deltaOk) {
        return next;
      }
      latest = next;
    }
    await page.waitForTimeout(400);
  }

  throw new Error(
    `WebRTC media flow check timed out for ${label} (requireInbound=${requireInbound}): ${JSON.stringify(
      latest,
    )}`,
  );
}

async function waitForBreakoutSwitchSettled(page, { expectInRoomName = null, timeout = 20_000 } = {}) {
  await page.waitForSelector('[data-testid="breakout-switching-overlay"]', {
    state: "detached",
    timeout,
  });
  await page.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', { timeout });
  if (expectInRoomName === null) {
    await page.waitForSelector('[data-testid="breakout-active-banner"]', {
      state: "detached",
      timeout,
    });
  } else {
    await page.waitForSelector('[data-testid="breakout-active-banner"]', { timeout });
    await page.waitForFunction(
      (expectedName) => {
        const banner = document.querySelector('[data-testid="breakout-active-banner"]');
        return Boolean(banner && banner.textContent?.includes(expectedName));
      },
      expectInRoomName,
      { timeout },
    );
  }
}

async function ensureBreakoutPanelOpen(page) {
  const panelCount = await page.getByTestId("breakout-rooms-panel").count();
  if (panelCount === 0) {
    await page.getByTestId("toggle-breakouts-btn").click();
    await page.waitForSelector('[data-testid="breakout-rooms-panel"]', { timeout: 8_000 });
  }
}

async function main() {
  const results = {
    startedAt: new Date().toISOString(),
    apiUrl: API_URL,
    webUrl: WEB_URL,
    passed: false,
    checks: {},
    consoleErrors: [],
    stats: {},
    screenshots: [],
  };

  const healthRes = await fetch(`${API_URL}/health`);
  assert(healthRes.ok, `API health check failed: ${healthRes.status}`);

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });

  try {
    const [orgCtx, modCtx, memCtx, guestCtx] = await Promise.all([
      setupContextAndPage(browser, "ORGANIZER", results, true),
      setupContextAndPage(browser, "MODERATOR", results),
      setupContextAndPage(browser, "MEMBER", results),
      setupContextAndPage(browser, "GUEST", results),
    ]);

    const pageOrganizer = orgCtx.page;
    const pageModerator = modCtx.page;
    const pageMember = memCtx.page;
    const pageGuest = guestCtx.page;

    const runTag = Date.now();
    const organizerName = "Олег Организатор";
    const moderatorName = "Мария Модератор";
    const memberName = "Денис Участник";
    const guestName = "Анна Гость";

    const organizer = await registerEmployee(
      pageOrganizer,
      organizerName,
      `bo_org_${runTag}@company.local`,
    );
    const moderator = await registerEmployee(
      pageModerator,
      moderatorName,
      `bo_mod_${runTag}@company.local`,
    );
    const member = await registerEmployee(
      pageMember,
      memberName,
      `bo_mem_${runTag}@company.local`,
    );

    // =========================================================================
    // STAGE 1: Progressive Disclosure + 4 Participants Join Main Room
    // =========================================================================
    await pageOrganizer.getByTestId("nav-tab-meetings").click();
    await pageOrganizer.waitForSelector('[data-testid="open-schedule-meeting-modal-btn"]', {
      timeout: 8_000,
    });
    await pageOrganizer.getByTestId("open-schedule-meeting-modal-btn").click();
    await pageOrganizer.waitForSelector('[data-testid="meeting-modal"]', { timeout: 8_000 });

    const meetingTitle = `Breakout E2E (${runTag})`;
    await pageOrganizer.getByTestId("meeting-modal-title").fill(meetingTitle);

    // Progressive Disclosure in MeetingModal: advanced & special settings collapsed by default
    const advancedToggle = pageOrganizer.getByTestId("meeting-modal-advanced-toggle");
    assert(
      (await advancedToggle.getAttribute("aria-expanded")) === "false",
      "MeetingModal advanced settings toggle must be collapsed by default",
    );
    await advancedToggle.click();

    const modalSpecialToggle = pageOrganizer.getByTestId("meeting-modal-special-settings-toggle");
    assert(
      (await modalSpecialToggle.getAttribute("aria-expanded")) === "false",
      "MeetingModal special settings toggle must be collapsed by default",
    );
    assert(
      (await pageOrganizer.getByTestId("meeting-modal-breakout-enabled").count()) === 0,
      "meeting-modal-breakout-enabled must not be visible while special settings are collapsed",
    );

    // Verify expanding reveals unchecked toggle, then collapse again (default false)
    await modalSpecialToggle.click();
    await pageOrganizer.waitForSelector('[data-testid="meeting-modal-breakout-enabled"]', {
      timeout: 5_000,
    });
    assert(
      !(await pageOrganizer.getByTestId("meeting-modal-breakout-enabled").isChecked()),
      "meeting-modal-breakout-enabled must default to false",
    );
    await modalSpecialToggle.click();
    assert(
      (await pageOrganizer.getByTestId("meeting-modal-breakout-enabled").count()) === 0,
      "meeting-modal-breakout-enabled should hide again when collapsed",
    );

    await pageOrganizer.getByTestId("meeting-modal-section-security-toggle").click();
    assert(
      await pageOrganizer.getByTestId("meeting-modal-allow-external").isChecked(),
      "allowExternalGuests should default to true",
    );
    assert(
      !(await pageOrganizer.getByTestId("meeting-modal-lobby").isChecked()),
      "lobbyEnabled should default to false",
    );

    const createMeetingRespPromise = pageOrganizer.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/meetings",
      { timeout: 15_000 },
    );
    await pageOrganizer.getByTestId("meeting-modal-submit").click();
    const createMeetingResp = await createMeetingRespPromise;
    assert(createMeetingResp.ok(), `Create meeting failed: ${createMeetingResp.status()}`);
    const createdMeetingData = await createMeetingResp.json();
    const meeting = createdMeetingData.meeting;
    assert(meeting?.id && meeting?.inviteSlug, "Meeting response missing id or inviteSlug");
    assert(
      meeting.breakoutRoomsEnabled === false,
      `Expected breakoutRoomsEnabled=false by default, got ${meeting.breakoutRoomsEnabled}`,
    );

    const meetingId = meeting.id;
    const slug = meeting.inviteSlug;

    // Organizer joins from meetings dashboard
    await pageOrganizer.waitForSelector(`[data-testid="join-meeting-${meetingId}"]`, {
      timeout: 10_000,
    });
    await pageOrganizer.getByTestId(`join-meeting-${meetingId}`).click();
    await waitForPreJoinAndEnter(pageOrganizer);

    // Moderator, Member, and Guest join via /m/:slug
    await Promise.all([
      (async () => {
        await pageModerator.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "domcontentloaded" });
        await waitForPreJoinAndEnter(pageModerator);
      })(),
      (async () => {
        await pageMember.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "domcontentloaded" });
        await waitForPreJoinAndEnter(pageMember);
      })(),
      (async () => {
        await pageGuest.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "domcontentloaded" });
        await waitForPreJoinAndEnter(pageGuest, { guestName });
      })(),
    ]);

    await Promise.all([
      waitForParticipantCount(pageOrganizer, 4),
      waitForParticipantCount(pageModerator, 4),
      waitForParticipantCount(pageMember, 4),
      waitForParticipantCount(pageGuest, 4),
    ]);

    const mainRoomStats = await Promise.all([
      waitForWebRtcMediaFlow(pageOrganizer, "ORGANIZER(main)"),
      waitForWebRtcMediaFlow(pageModerator, "MODERATOR(main)"),
      waitForWebRtcMediaFlow(pageMember, "MEMBER(main)"),
      waitForWebRtcMediaFlow(pageGuest, "GUEST(main)"),
    ]);

    // No breakout button in header for ANY participant while disabled
    for (const [who, pg] of [
      ["ORGANIZER", pageOrganizer],
      ["MODERATOR", pageModerator],
      ["MEMBER", pageMember],
      ["GUEST", pageGuest],
    ]) {
      assert(
        (await pg.getByTestId("toggle-breakouts-btn").count()) === 0,
        `${who} must NOT see toggle-breakouts-btn when breakoutRoomsEnabled=false`,
      );
    }

    // Progressive disclosure inside MediaEffectsModal on Organizer
    await pageOrganizer.getByTestId("open-media-settings").click();
    await pageOrganizer.waitForSelector('[data-testid="media-effects-modal"]', { timeout: 8_000 });
    const mediaSpecialToggle = pageOrganizer.getByTestId("media-modal-special-settings-toggle");
    assert(
      (await mediaSpecialToggle.getAttribute("aria-expanded")) === "false",
      "MediaEffectsModal special settings toggle must be collapsed by default",
    );
    assert(
      (await pageOrganizer.getByTestId("toggle-breakout-rooms-btn").count()) === 0,
      "toggle-breakout-rooms-btn must be hidden until special settings are expanded",
    );

    results.checks.stage1ProgressiveDisclosure = {
      pass: true,
      meetingId,
      slug,
      participantCountAll4: 4,
      mainWebRtcActive: mainRoomStats.every((s) => s.hasConnectedPc && s.bytesSent > 0 && s.bytesReceived > 0),
    };

    // =========================================================================
    // STAGE 2: Enable Breakouts & Assign Moderator
    // =========================================================================
    await mediaSpecialToggle.click();
    await pageOrganizer.waitForSelector('[data-testid="toggle-breakout-rooms-btn"]', {
      timeout: 5_000,
    });
    assert(
      (await pageOrganizer.getByTestId("toggle-breakout-rooms-btn").getAttribute("aria-checked")) ===
        "false",
      "toggle-breakout-rooms-btn should initially be unchecked",
    );
    await pageOrganizer.getByTestId("toggle-breakout-rooms-btn").click();
    await pageOrganizer.waitForSelector(
      '[data-testid="toggle-breakout-rooms-btn"][aria-checked="true"]',
      { timeout: 8_000 },
    );
    await pageOrganizer.waitForSelector('[data-testid="media-modal-open-breakouts-btn"]', {
      timeout: 5_000,
    });

    await pageOrganizer.keyboard.press("Escape");
    await pageOrganizer.waitForSelector('[data-testid="media-effects-modal"]', {
      state: "detached",
      timeout: 5_000,
    });

    // Organizer opens Participants panel & promotes Moderator
    await pageOrganizer.getByTestId("participant-count").click();
    await pageOrganizer.waitForSelector('[data-testid="participants-panel"]', { timeout: 8_000 });
    const modRow = pageOrganizer.getByTestId(`meeting-participant-row-${moderator.identity}`);
    await modRow.waitFor({ state: "visible", timeout: 8_000 });
    await modRow.getByTestId("moderate-toggle-role-btn").click();
    await modRow.getByTestId("meeting-participant-moderator-badge").waitFor({
      state: "visible",
      timeout: 10_000,
    });

    // Both Organizer and Moderator now see toggle-breakouts-btn; Member & Guest still do NOT
    await Promise.all([
      pageOrganizer.waitForSelector('[data-testid="toggle-breakouts-btn"]', { timeout: 10_000 }),
      pageModerator.waitForSelector('[data-testid="toggle-breakouts-btn"]', { timeout: 10_000 }),
    ]);
    assert(
      (await pageMember.getByTestId("toggle-breakouts-btn").count()) === 0,
      "Member must STILL NOT see toggle-breakouts-btn before breakout session opens",
    );
    assert(
      (await pageGuest.getByTestId("toggle-breakouts-btn").count()) === 0,
      "Guest must STILL NOT see toggle-breakouts-btn before breakout session opens",
    );

    await saveScreenshot(pageOrganizer, results, "breakouts-01-setup-moderator.png");

    results.checks.stage2EnableBreakoutsAndAssignModerator = {
      pass: true,
      organizerHasBreakoutsBtn: true,
      moderatorHasBreakoutsBtn: true,
      memberAndGuestHidden: true,
    };

    // =========================================================================
    // STAGE 3: Create & Auto-Assign Rooms (Draft, 10s countdown)
    // =========================================================================
    await pageOrganizer.getByTestId("toggle-breakouts-btn").click();
    await pageOrganizer.waitForSelector('[data-testid="breakout-rooms-panel"]', { timeout: 8_000 });

    assert(
      (await pageOrganizer.getByTestId("breakout-room-count-value").textContent())?.trim() === "2",
      "Default room count should be 2",
    );
    await pageOrganizer.getByTestId("breakout-mode-automatic").click();
    await pageOrganizer.getByTestId("breakout-options-toggle").click();
    await pageOrganizer.waitForSelector('[data-testid="breakout-opt-countdown"]', {
      timeout: 5_000,
    });
    await pageOrganizer.getByTestId("breakout-opt-countdown").selectOption("10");

    assert(
      !(await pageOrganizer.getByTestId("breakout-opt-self-select").isChecked()),
      "allowSelfSelect should be false for automatic mode",
    );
    assert(
      await pageOrganizer.getByTestId("breakout-opt-auto-move").isChecked(),
      "autoMoveParticipants should default to true",
    );
    assert(
      !(await pageOrganizer.getByTestId("breakout-opt-include-managers").isChecked()),
      "includeManagers should default to false",
    );

    await pageOrganizer.getByTestId("breakout-create-btn").click();
    await pageOrganizer.waitForSelector('[data-testid="breakout-open-all-btn"]', { timeout: 10_000 });
    await pageOrganizer.waitForSelector('[data-testid="breakout-room-card-0"]', { timeout: 5_000 });
    await pageOrganizer.waitForSelector('[data-testid="breakout-room-card-1"]', { timeout: 5_000 });

    // Query API state to inspect exact room IDs, names, and assignments
    const draftStateRes = await apiJson(`/api/v1/meetings/${meetingId}/breakouts`, {
      token: organizer.token,
    });
    assert(draftStateRes.ok, `GET breakouts failed: ${draftStateRes.status}`);
    const draftSession = draftStateRes.data?.session;
    assert(draftSession?.status === "draft", `Expected draft status, got ${draftSession?.status}`);
    assert(
      draftSession.rooms?.length === 2,
      `Expected 2 rooms, got ${draftSession.rooms?.length}`,
    );
    assert(
      draftSession.countdownSeconds === 10,
      `Expected countdownSeconds=10, got ${draftSession.countdownSeconds}`,
    );

    const guestParticipantDto = draftSession.participants.find((p) => p.isExternal);
    const memberParticipantDto = draftSession.participants.find(
      (p) => p.identity === member.identity,
    );
    const orgParticipantDto = draftSession.participants.find(
      (p) => p.identity === organizer.identity,
    );
    const modParticipantDto = draftSession.participants.find(
      (p) => p.identity === moderator.identity,
    );

    assert(guestParticipantDto?.assignedRoomId, "Guest should be auto-assigned to a room");
    assert(memberParticipantDto?.assignedRoomId, "Member should be auto-assigned to a room");
    assert(
      guestParticipantDto.assignedRoomId !== memberParticipantDto.assignedRoomId,
      "Member and Guest must be distributed across separate rooms (1 in each)",
    );
    assert(
      !orgParticipantDto?.assignedRoomId && !modParticipantDto?.assignedRoomId,
      "Organizer and Moderator must remain unassigned in main room",
    );

    const guestIdentity = guestParticipantDto.identity;
    const roomAIndex = draftSession.rooms.findIndex(
      (r) => r.id === memberParticipantDto.assignedRoomId,
    );
    const roomBIndex = draftSession.rooms.findIndex(
      (r) => r.id === guestParticipantDto.assignedRoomId,
    );
    const roomA = {
      index: roomAIndex,
      id: draftSession.rooms[roomAIndex].id,
      name: draftSession.rooms[roomAIndex].name,
    };
    const roomB = {
      index: roomBIndex,
      id: draftSession.rooms[roomBIndex].id,
      name: draftSession.rooms[roomBIndex].name,
    };

    const card0Text = await pageOrganizer.getByTestId("breakout-room-card-0").textContent();
    const card1Text = await pageOrganizer.getByTestId("breakout-room-card-1").textContent();
    assert(
      (card0Text?.includes(memberName) && card1Text?.includes(guestName)) ||
        (card0Text?.includes(guestName) && card1Text?.includes(memberName)),
      `Expected Member & Guest distributed across card 0 and card 1 in UI, got card0="${card0Text}" card1="${card1Text}"`,
    );

    await saveScreenshot(pageOrganizer, results, "breakouts-02-draft-assigned.png");

    results.checks.stage3CreateAndAutoAssign = {
      pass: true,
      roomA,
      roomB,
      guestIdentity,
      countdownSeconds: 10,
    };

    // =========================================================================
    // STAGE 4: Open All Rooms + Isolation + Negative Security Checks
    // =========================================================================
    await pageOrganizer.getByTestId("breakout-open-all-btn").click();

    await Promise.all([
      waitForBreakoutSwitchSettled(pageMember, { expectInRoomName: roomA.name, timeout: 25_000 }),
      waitForBreakoutSwitchSettled(pageGuest, { expectInRoomName: roomB.name, timeout: 25_000 }),
    ]);

    await Promise.all([
      waitForParticipantCount(pageOrganizer, 2),
      waitForParticipantCount(pageModerator, 2),
      waitForParticipantCount(pageMember, 1),
      waitForParticipantCount(pageGuest, 1),
    ]);

    assert((await getParticipantCountLabel(pageOrganizer)) === "2", "Organizer count must be 2");
    assert((await getParticipantCountLabel(pageModerator)) === "2", "Moderator count must be 2");
    assert((await getParticipantCountLabel(pageMember)) === "1", "Member count must be 1");
    assert((await getParticipantCountLabel(pageGuest)) === "1", "Guest count must be 1");

    // Extract Guest token from sessionStorage (executed outside browser page to avoid console 403 error logs)
    const guestRecovery = await pageGuest.evaluate(() => {
      const raw = window.sessionStorage.getItem("lsm_comms_active_call_recovery_v1");
      return raw ? JSON.parse(raw) : null;
    });
    const guestToken = guestRecovery?.guestChatToken;
    assert(guestToken, "Guest chatToken missing from sessionStorage");

    // Verify guestToken is valid on GET /breakouts (200) before asserting 403 on restricted actions
    const guestStateCheck = await apiJson(`/api/v1/meetings/${meetingId}/breakouts`, {
      token: guestToken,
    });
    assert(guestStateCheck.status === 200, `Expected guest GET breakouts 200, got ${guestStateCheck.status}`);

    const unauthCheck = await apiJson(`/api/v1/meetings/${meetingId}/breakouts`);
    assert(unauthCheck.status === 401, `Expected 401 without token, got ${unauthCheck.status}`);

    const memberBroadcastForbidden = await apiJson(
      `/api/v1/meetings/${meetingId}/breakouts/broadcast`,
      { method: "POST", token: member.token, body: { message: "Unauthorized broadcast" } },
    );
    assert(
      memberBroadcastForbidden.status === 403,
      `Expected 403 when member calls broadcast, got ${memberBroadcastForbidden.status}`,
    );

    const guestBroadcastForbidden = await apiJson(
      `/api/v1/meetings/${meetingId}/breakouts/broadcast`,
      { method: "POST", token: guestToken, body: { message: "Unauthorized guest broadcast" } },
    );
    assert(
      guestBroadcastForbidden.status === 403,
      `Expected 403 when guest calls broadcast, got ${guestBroadcastForbidden.status}`,
    );

    const memberCloseForbidden = await apiJson(`/api/v1/meetings/${meetingId}/breakouts/close`, {
      method: "POST",
      token: member.token,
      body: {},
    });
    assert(
      memberCloseForbidden.status === 403,
      `Expected 403 when member calls close, got ${memberCloseForbidden.status}`,
    );

    const guestCloseForbidden = await apiJson(`/api/v1/meetings/${meetingId}/breakouts/close`, {
      method: "POST",
      token: guestToken,
      body: {},
    });
    assert(
      guestCloseForbidden.status === 403,
      `Expected 403 when guest calls close, got ${guestCloseForbidden.status}`,
    );

    const memberOtherRoomForbidden = await apiJson(`/api/v1/meetings/${meetingId}/breakouts/join`, {
      method: "POST",
      token: member.token,
      body: { roomId: roomB.id },
    });
    assert(
      memberOtherRoomForbidden.status === 403,
      `Expected 403 when member tries joining roomB while allowSelfSelect=false, got ${memberOtherRoomForbidden.status}`,
    );

    const guestOtherRoomForbidden = await apiJson(`/api/v1/meetings/${meetingId}/breakouts/join`, {
      method: "POST",
      token: guestToken,
      body: { roomId: roomA.id },
    });
    assert(
      guestOtherRoomForbidden.status === 403,
      `Expected 403 when guest tries joining roomA while allowSelfSelect=false, got ${guestOtherRoomForbidden.status}`,
    );

    await saveScreenshot(pageOrganizer, results, "breakouts-03-opened-isolated.png");

    results.checks.stage4OpenIsolationAndSecurity = {
      pass: true,
      counts: { organizer: 2, moderator: 2, member: 1, guest: 1 },
      security401: unauthCheck.status,
      memberForbidden: {
        broadcast: memberBroadcastForbidden.status,
        close: memberCloseForbidden.status,
        otherRoomJoin: memberOtherRoomForbidden.status,
      },
      guestForbidden: {
        broadcast: guestBroadcastForbidden.status,
        close: guestCloseForbidden.status,
        otherRoomJoin: guestOtherRoomForbidden.status,
      },
    };

    // =========================================================================
    // STAGE 5: Organizer & Moderator Hop Between Rooms + Real WebRTC
    // =========================================================================
    await ensureBreakoutPanelOpen(pageModerator);
    await pageModerator.getByTestId(`breakout-join-room-${roomA.index}`).click();
    await waitForBreakoutSwitchSettled(pageModerator, {
      expectInRoomName: roomA.name,
      timeout: 25_000,
    });

    await Promise.all([
      waitForParticipantCount(pageModerator, 2),
      waitForParticipantCount(pageMember, 2),
      waitForParticipantCount(pageOrganizer, 1),
      waitForParticipantCount(pageGuest, 1),
    ]);

    const [modRoomAStats, memberRoomAStats] = await Promise.all([
      waitForWebRtcMediaFlow(pageModerator, "MODERATOR(roomA)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(pageMember, "MEMBER(roomA)", { verifyDelta: true }),
    ]);

    // Moderator hops DIRECTLY from roomA to roomB via panel button
    await ensureBreakoutPanelOpen(pageModerator);
    await pageModerator.getByTestId(`breakout-join-room-${roomB.index}`).click();
    await waitForBreakoutSwitchSettled(pageModerator, {
      expectInRoomName: roomB.name,
      timeout: 25_000,
    });

    await Promise.all([
      waitForParticipantCount(pageModerator, 2),
      waitForParticipantCount(pageGuest, 2),
      waitForParticipantCount(pageMember, 1),
      waitForParticipantCount(pageOrganizer, 1),
    ]);

    const [modRoomBStats, guestRoomBStats] = await Promise.all([
      waitForWebRtcMediaFlow(pageModerator, "MODERATOR(roomB)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(pageGuest, "GUEST(roomB)", { verifyDelta: true }),
    ]);

    await saveScreenshot(pageModerator, results, "breakouts-04-moderator-hop.png");

    // Organizer hops into roomA, verifies WebRTC, then returns to main; Moderator returns to main
    await ensureBreakoutPanelOpen(pageOrganizer);
    await pageOrganizer.getByTestId(`breakout-join-room-${roomA.index}`).click();
    await waitForBreakoutSwitchSettled(pageOrganizer, {
      expectInRoomName: roomA.name,
      timeout: 25_000,
    });
    await Promise.all([
      waitForParticipantCount(pageOrganizer, 2),
      waitForParticipantCount(pageMember, 2),
    ]);
    const orgRoomAStats = await waitForWebRtcMediaFlow(pageOrganizer, "ORGANIZER(roomA)", {
      verifyDelta: true,
    });

    await pageOrganizer.getByTestId("breakout-banner-return-main-btn").click();
    await waitForBreakoutSwitchSettled(pageOrganizer, { expectInRoomName: null, timeout: 25_000 });

    await ensureBreakoutPanelOpen(pageModerator);
    await pageModerator.getByTestId("breakout-join-main-btn").click();
    await waitForBreakoutSwitchSettled(pageModerator, { expectInRoomName: null, timeout: 25_000 });

    await Promise.all([
      waitForParticipantCount(pageOrganizer, 2),
      waitForParticipantCount(pageModerator, 2),
      waitForParticipantCount(pageMember, 1),
      waitForParticipantCount(pageGuest, 1),
    ]);

    results.checks.stage5HoppingAndWebRtc = {
      pass: true,
      roomAWebRtc: {
        modAudioIn: modRoomAStats.audioInboundBytes,
        modAudioOut: modRoomAStats.audioOutboundBytes,
        memberAudioIn: memberRoomAStats.audioInboundBytes,
        memberAudioOut: memberRoomAStats.audioOutboundBytes,
      },
      roomBWebRtc: {
        modAudioIn: modRoomBStats.audioInboundBytes,
        modAudioOut: modRoomBStats.audioOutboundBytes,
        guestAudioIn: guestRoomBStats.audioInboundBytes,
        guestAudioOut: guestRoomBStats.audioOutboundBytes,
      },
      orgRoomAAudioIn: orgRoomAStats.audioInboundBytes,
    };

    // =========================================================================
    // STAGE 6: Broadcast + Ask for Help + Live Move + Isolated Room Chat
    // =========================================================================
    await ensureBreakoutPanelOpen(pageOrganizer);
    const broadcastText = "Осталась 1 минута!";
    await pageOrganizer.getByTestId("breakout-broadcast-input").fill(broadcastText);
    await pageOrganizer.getByTestId("breakout-broadcast-send-btn").click();

    await Promise.all([
      pageMember.waitForSelector(
        `[data-testid="breakout-broadcast-banner"]:has-text("${broadcastText}")`,
        { timeout: 10_000 },
      ),
      pageGuest.waitForSelector(
        `[data-testid="breakout-broadcast-banner"]:has-text("${broadcastText}")`,
        { timeout: 10_000 },
      ),
    ]);

    // Guest in roomB clicks "Позвать ведущего" -> Moderator & Organizer see toast -> Moderator joins roomB
    await pageGuest.getByTestId("breakout-banner-ask-help-btn").click();
    await Promise.all([
      pageModerator.waitForSelector('[data-testid="breakout-help-toast"]', { timeout: 10_000 }),
      pageOrganizer.waitForSelector('[data-testid="breakout-help-toast"]', { timeout: 10_000 }),
    ]);

    await pageModerator
      .locator('[data-testid="breakout-help-toast"] [data-testid^="breakout-help-toast-join-"]')
      .first()
      .click();
    await waitForBreakoutSwitchSettled(pageModerator, {
      expectInRoomName: roomB.name,
      timeout: 25_000,
    });
    await Promise.all([
      waitForParticipantCount(pageModerator, 2),
      waitForParticipantCount(pageGuest, 2),
      pageModerator.waitForSelector('[data-testid="breakout-help-toast"]', {
        state: "detached",
        timeout: 10_000,
      }),
      pageOrganizer.waitForSelector('[data-testid="breakout-help-toast"]', {
        state: "detached",
        timeout: 10_000,
      }),
    ]);

    // Moderator returns to main room before Organizer moves Guest
    await ensureBreakoutPanelOpen(pageModerator);
    await pageModerator.getByTestId("breakout-join-main-btn").click();
    await waitForBreakoutSwitchSettled(pageModerator, { expectInRoomName: null, timeout: 25_000 });
    await waitForParticipantCount(pageModerator, 2);

    // Live Move: Organizer moves Guest from roomB -> roomA via breakout-move-select-<guestIdentity>
    await ensureBreakoutPanelOpen(pageOrganizer);
    const guestMoveSelect = pageOrganizer.getByTestId(`breakout-move-select-${guestIdentity}`);
    await guestMoveSelect.waitFor({ state: "visible", timeout: 10_000 });
    await guestMoveSelect.selectOption(roomA.id);

    await waitForBreakoutSwitchSettled(pageGuest, {
      expectInRoomName: roomA.name,
      timeout: 25_000,
    });
    await Promise.all([
      waitForParticipantCount(pageMember, 2),
      waitForParticipantCount(pageGuest, 2),
    ]);

    await Promise.all([
      waitForWebRtcMediaFlow(pageMember, "MEMBER(roomA+guest)", { verifyDelta: false }),
      waitForWebRtcMediaFlow(pageGuest, "GUEST(roomA+member)", { verifyDelta: false }),
    ]);

    // Isolated Room Chat: Member & Guest open chat, verify room tab is active, send message
    await pageMember.getByTestId("toggle-chat-btn").click();
    await pageGuest.getByTestId("toggle-chat-btn").click();
    await pageMember.waitForSelector('[data-testid="breakout-chat-tab-room"]', { timeout: 8_000 });
    await pageGuest.waitForSelector('[data-testid="breakout-chat-tab-room"]', { timeout: 8_000 });
    await pageMember.waitForSelector('[data-testid="breakout-room-chat-input"]', {
      timeout: 8_000,
    });

    const roomChatText = "Привет в нашем зале!";
    await pageMember.getByTestId("breakout-room-chat-input").fill(roomChatText);
    await pageMember.getByTestId("breakout-room-chat-send-btn").click();

    await Promise.all([
      pageMember.waitForSelector(
        `[data-testid="breakout-room-chat-message"]:has-text("${roomChatText}")`,
        { timeout: 10_000 },
      ),
      pageGuest.waitForSelector(
        `[data-testid="breakout-room-chat-message"]:has-text("${roomChatText}")`,
        { timeout: 10_000 },
      ),
    ]);

    // Verify main room chat (Organizer) does NOT receive breakout room chat message
    await pageOrganizer.getByTestId("toggle-chat-btn").click();
    await pageOrganizer.waitForTimeout(800);
    assert(
      (await pageOrganizer.getByTestId("breakout-room-chat-message").count()) === 0,
      "Organizer in main room must not see breakout room chat messages",
    );
    const orgHasRoomChatLeak = await pageOrganizer.evaluate(
      (txt) => document.body.innerText.includes(txt),
      roomChatText,
    );
    assert(!orgHasRoomChatLeak, "Breakout room chat message leaked into Organizer main chat!");

    // Also verify Member's Main Chat tab does not include the room-only message, then switch back
    await pageMember.getByTestId("breakout-chat-tab-main").click();
    await pageMember.waitForSelector('[data-testid="breakout-room-chat-input"]', {
      state: "detached",
      timeout: 5_000,
    });
    const memberMainTabHasRoomMsg = await pageMember.evaluate(
      (txt) => document.body.innerText.includes(txt),
      roomChatText,
    );
    assert(!memberMainTabHasRoomMsg, "Room chat message leaked into Member main chat tab!");
    await pageMember.getByTestId("breakout-chat-tab-room").click();
    await pageMember.waitForSelector(
      `[data-testid="breakout-room-chat-message"]:has-text("${roomChatText}")`,
      { timeout: 5_000 },
    );

    await saveScreenshot(pageGuest, results, "breakouts-05-help-and-room-chat.png");

    // Re-open Breakout panel on Organizer for Stage 7
    await ensureBreakoutPanelOpen(pageOrganizer);

    results.checks.stage6BroadcastHelpMoveAndRoomChat = {
      pass: true,
      broadcastDelivered: true,
      helpRequestedAndResolvedByMod: true,
      guestMovedLiveToRoomA: true,
      roomChatIsolated: true,
    };

    // =========================================================================
    // STAGE 7: Close All Rooms + 10s Countdown + Return Everyone + Media Preserved
    // =========================================================================
    for (const [who, pg] of [
      ["ORGANIZER", pageOrganizer],
      ["MODERATOR", pageModerator],
      ["MEMBER", pageMember],
      ["GUEST", pageGuest],
    ]) {
      const micActive = await pg.getByTestId("toggle-mic").getAttribute("data-active");
      const camActive = await pg.getByTestId("toggle-camera").getAttribute("data-active");
      assert(micActive === "true", `${who} mic expected active before close`);
      assert(camActive === "true", `${who} camera expected active before close`);
    }

    await pageOrganizer.getByTestId("breakout-close-all-btn").click();

    // Closing countdown banner appears for Member & Guest inside roomA
    await Promise.all([
      pageMember.waitForSelector('[data-testid="breakout-closing-banner"]', { timeout: 10_000 }),
      pageGuest.waitForSelector('[data-testid="breakout-closing-banner"]', { timeout: 10_000 }),
    ]);

    // Wait for 10s countdown to finish & everyone to return automatically to main room
    await Promise.all([
      waitForBreakoutSwitchSettled(pageMember, { expectInRoomName: null, timeout: 25_000 }),
      waitForBreakoutSwitchSettled(pageGuest, { expectInRoomName: null, timeout: 25_000 }),
      pageMember.waitForSelector('[data-testid="breakout-closing-banner"]', {
        state: "detached",
        timeout: 25_000,
      }),
      pageGuest.waitForSelector('[data-testid="breakout-closing-banner"]', {
        state: "detached",
        timeout: 25_000,
      }),
    ]);

    await Promise.all([
      waitForParticipantCount(pageOrganizer, 4, 20_000),
      waitForParticipantCount(pageModerator, 4, 20_000),
      waitForParticipantCount(pageMember, 4, 20_000),
      waitForParticipantCount(pageGuest, 4, 20_000),
    ]);

    // Verify all 4 participants preserve mic & camera and stream live WebRTC in main room
    const finalStatsList = await Promise.all([
      waitForWebRtcMediaFlow(pageOrganizer, "ORGANIZER(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(pageModerator, "MODERATOR(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(pageMember, "MEMBER(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(pageGuest, "GUEST(final)", { verifyDelta: true }),
    ]);

    const finalEntries = [
      ["ORGANIZER", pageOrganizer, finalStatsList[0]],
      ["MODERATOR", pageModerator, finalStatsList[1]],
      ["MEMBER", pageMember, finalStatsList[2]],
      ["GUEST", pageGuest, finalStatsList[3]],
    ];

    for (const [who, pg, stats] of finalEntries) {
      assert(
        (await getParticipantCountLabel(pg)) === "4",
        `${who} final participant count expected 4`,
      );
      assert(
        (await pg.getByTestId("toggle-mic").getAttribute("data-active")) === "true",
        `${who} mic must remain enabled after returning to main room`,
      );
      assert(
        (await pg.getByTestId("toggle-camera").getAttribute("data-active")) === "true",
        `${who} camera must remain enabled after returning to main room`,
      );
      assert(
        stats.hasConnectedPc && stats.bytesSent > 0 && stats.bytesReceived > 0,
        `${who} final WebRTC stats incomplete: ${JSON.stringify(stats)}`,
      );
      results.stats[who.toLowerCase()] = stats;
    }

    await saveScreenshot(pageOrganizer, results, "breakouts-06-returned-main.png");

    assert(
      results.consoleErrors.length === 0,
      `Unexpected browser console errors: ${results.consoleErrors.join(" | ")}`,
    );

    results.checks.stage7CloseCountdownReturnAndMediaPreserved = {
      pass: true,
      returnedCountAll4: 4,
      allMicAndCameraPreserved: true,
      zeroConsoleErrors: true,
    };
    results.passed = true;
    results.finishedAt = new Date().toISOString();
  } catch (err) {
    results.error = err instanceof Error ? err.stack || err.message : String(err);
    results.finishedAt = new Date().toISOString();
    throw err;
  } finally {
    const reportPath = path.join(OUT_DIR, "breakouts-report.json");
    fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));
    await browser.close().catch(() => {});
  }

  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("E2E BREAKOUT ROOMS FAILED:", err);
  process.exit(1);
});
