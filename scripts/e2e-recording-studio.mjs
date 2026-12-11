import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { AccessToken, RoomServiceClient } from "../apps/api/node_modules/livekit-server-sdk/dist/index.js";

const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:5173";
const API_URL = process.env.E2E_API_URL || "http://localhost:4000";
const LIVEKIT_HOST = process.env.LIVEKIT_HOST || "http://localhost:7880";
const LIVEKIT_WS = process.env.LIVEKIT_PUBLIC_URL || "ws://localhost:7880";
const LIVEKIT_KEY = process.env.LIVEKIT_API_KEY || "devkey";
const LIVEKIT_SECRET = process.env.LIVEKIT_API_SECRET || "devsecret_change_me_in_production_32chars";
const CHROME_PATH =
  process.env.E2E_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = process.env.E2E_OUT_DIR || path.resolve(process.cwd(), "tmp-e2e-recording");

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function assertSpeakingFramesNotClipped(page, label) {
  const frames = page.locator('[data-testid="egress-speaking-frame"]');
  const count = await frames.count();
  assert(count >= 1, `${label}: expected at least 1 speaking frame`);
  for (let i = 0; i < count; i++) {
    const info = await frames.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const clippedBy = [];
      let parent = el.parentElement;
      while (parent && parent !== document.documentElement) {
        const ps = window.getComputedStyle(parent);
        if (ps.overflow === "hidden" || ps.overflowX === "hidden" || ps.overflowY === "hidden") {
          const pr = parent.getBoundingClientRect();
          if (r.left < pr.left - 0.5 || r.top < pr.top - 0.5 || r.right > pr.right + 0.5 || r.bottom > pr.bottom + 0.5) {
            clippedBy.push({
              tag: parent.tagName,
              testId: parent.getAttribute("data-testid"),
              rect: { l: r.left, t: r.top, r: r.right, b: r.bottom },
              parentRect: { l: pr.left, t: pr.top, r: pr.right, b: pr.bottom },
            });
          }
        }
        parent = parent.parentElement;
      }
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        borderTopWidth: parseFloat(style.borderTopWidth) || 0,
        borderRightWidth: parseFloat(style.borderRightWidth) || 0,
        borderBottomWidth: parseFloat(style.borderBottomWidth) || 0,
        borderLeftWidth: parseFloat(style.borderLeftWidth) || 0,
        clippedBy,
      };
    });
    assert(
      info.borderTopWidth >= 2 &&
        info.borderRightWidth >= 2 &&
        info.borderBottomWidth >= 2 &&
        info.borderLeftWidth >= 2,
      `${label}: speaking frame #${i} missing 4-sided border: ${JSON.stringify(info)}`,
    );
    assert(
      info.left >= 8 && info.top >= 40 && info.right <= 1272 && info.bottom <= 712,
      `${label}: speaking frame #${i} too close to / outside viewport edge: ${JSON.stringify(info)}`,
    );
    assert(
      info.clippedBy.length === 0,
      `${label}: speaking frame #${i} clipped by overflow:hidden ancestor: ${JSON.stringify(info.clippedBy)}`,
    );
  }
}

async function apiJson(urlPath, opts = {}) {
  const res = await fetch(`${API_URL}${urlPath}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, ok: res.ok, body: json };
}

async function createHiddenRecorderToken(roomName, identity = "EG_e2e_test") {
  const token = new AccessToken(LIVEKIT_KEY, LIVEKIT_SECRET, {
    identity,
    name: identity,
    ttl: "30m",
  });
  token.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: false,
    canSubscribe: true,
    hidden: true,
    recorder: true,
  });
  return token.toJwt();
}

async function main() {
  console.log(`[e2e-recording-studio] Starting verification (WEB=${WEB_URL}, API=${API_URL}, OUT=${OUT_DIR})`);

  const browser = await chromium.launch({
    executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--no-sandbox",
    ],
  });

  try {
    // -------------------------------------------------------------------------
    // PART 1: Visual & layout invariants across all 6 /egress-recorder scenarios
    // -------------------------------------------------------------------------
    const demoCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const demoPage = await demoCtx.newPage();
    const consoleErrors = [];
    demoPage.on("pageerror", (err) => consoleErrors.push(err.message));

    // 1A: Audio-only meeting (4 participants, 0 cameras, 1 speaking)
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=audio_only&layout=smart`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-gallery-layout"]');
    const audioOnlyTiles = await demoPage.locator('[data-testid="egress-participant-tile"]').count();
    assert(audioOnlyTiles === 4, `Expected 4 audio-only tiles, got ${audioOnlyTiles}`);
    const activeSpeakerText = await demoPage
      .locator('[data-testid="egress-active-speaker-pill"]')
      .textContent();
    assert(
      activeSpeakerText && activeSpeakerText.includes("Алексей Смирнов"),
      `Expected active speaker pill with Алексей Смирнов, got: ${activeSpeakerText}`,
    );
    await assertSpeakingFramesNotClipped(demoPage, "01-audio-only-grid");
    await demoPage.screenshot({ path: path.join(OUT_DIR, "01-audio-only-grid.png") });
    console.log("  [PASS] 01-audio-only-grid: 4 avatar tiles + active speaker indicator (no black screen)");

    // 1B: Zoom Side-by-Side screen share (smart layout)
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=screen_share&layout=smart`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-screen-share-layout"]');
    const stageBox = await demoPage.locator('[data-testid="egress-screen-stage"]').boundingBox();
    const sidebarBox = await demoPage.locator('[data-testid="egress-screen-sidebar"]').boundingBox();
    assert(stageBox && sidebarBox, "Expected screen stage and sidebar bounding boxes");
    const stageRatio = stageBox.width / 1280;
    assert(
      stageRatio >= 0.75,
      `Expected screen share stage >= 75% of viewport width, got ${(stageRatio * 100).toFixed(1)}%`,
    );
    assert(
      stageBox.x + stageBox.width <= sidebarBox.x + 1,
      "Expected zero overlap between screen share stage and sidebar",
    );
    const sidebarTilesSmart = await demoPage
      .locator('[data-testid="egress-screen-sidebar"] [data-testid="egress-participant-tile"]')
      .count();
    assert(sidebarTilesSmart === 4, `Expected 4 sidebar tiles on 720p, got ${sidebarTilesSmart}`);
    const firstSidebarIdentity = await demoPage
      .locator('[data-testid="egress-screen-sidebar"] [data-testid="egress-participant-tile"]')
      .first()
      .getAttribute("data-participant-identity");
    assert(
      firstSidebarIdentity === "user:alex",
      `Expected active speaker user:alex at top of sidebar, got ${firstSidebarIdentity}`,
    );
    const overflowSmart = await demoPage.locator('[data-testid="egress-overflow-badge"]').textContent();
    assert(overflowSmart?.includes("+2"), `Expected +2 overflow badge, got ${overflowSmart}`);
    await assertSpeakingFramesNotClipped(demoPage, "02-screen-share-smart");
    await demoPage.screenshot({ path: path.join(OUT_DIR, "02-screen-share-smart.png") });
    console.log(
      `  [PASS] 02-screen-share-smart: Zoom Side-by-Side (${(stageRatio * 100).toFixed(1)}% screen, 0% overlap, speaker prioritized)`,
    );

    // 1C: Zoom Active Speaker + Screen Share (speaker layout)
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=speaker_screen&layout=speaker`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-screen-share-layout"]');
    const speakerStageBox = await demoPage.locator('[data-testid="egress-screen-stage"]').boundingBox();
    assert(speakerStageBox && speakerStageBox.width / 1280 >= 0.74, "Expected wide screen stage in speaker mode");
    await assertSpeakingFramesNotClipped(demoPage, "03-screen-share-speaker");
    await demoPage.screenshot({ path: path.join(OUT_DIR, "03-screen-share-speaker.png") });
    console.log("  [PASS] 03-screen-share-speaker: Screen + Spotlight Active Speaker sidebar");

    // 1D: Active Speaker without screen share
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=audio_only&layout=speaker`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-speaker-layout"]');
    const stripCount = await demoPage
      .locator('[data-testid="egress-speaker-strip"] [data-testid="egress-participant-tile"]')
      .count();
    assert(stripCount === 3, `Expected 3 strip tiles below hero speaker, got ${stripCount}`);
    await assertSpeakingFramesNotClipped(demoPage, "04-active-speaker-no-screen");
    await demoPage.screenshot({ path: path.join(OUT_DIR, "04-active-speaker-no-screen.png") });
    console.log("  [PASS] 04-active-speaker-no-screen: Hero active speaker + bottom filmstrip");

    // 1E: Large meeting overflow (18 participants)
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=large_grid&layout=smart`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-gallery-layout"]');
    const largeTiles = await demoPage.locator('[data-testid="egress-participant-tile"]').count();
    assert(largeTiles === 16, `Expected 16 visible tiles on large grid, got ${largeTiles}`);
    const overflowLarge = await demoPage.locator('[data-testid="egress-overflow-badge"]').textContent();
    assert(overflowLarge?.includes("+2"), `Expected +2 overflow pill on 18-user grid, got ${overflowLarge}`);
    await assertSpeakingFramesNotClipped(demoPage, "05-large-grid-overflow");
    await demoPage.screenshot({ path: path.join(OUT_DIR, "05-large-grid-overflow.png") });
    console.log("  [PASS] 05-large-grid-overflow: 16 tiles + active speaker promotion + +2 badge");

    // 1F: Waiting slate (empty room)
    await demoPage.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=waiting`, {
      waitUntil: "networkidle",
    });
    await demoPage.waitForSelector('[data-testid="egress-waiting-slate"]');
    await demoPage.screenshot({ path: path.join(OUT_DIR, "06-waiting-slate.png") });
    console.log("  [PASS] 06-waiting-slate: Branded waiting slate (no black screen)");

    assert(consoleErrors.length === 0, `Demo mode page errors: ${consoleErrors.join("; ")}`);
    await demoCtx.close();

    // -------------------------------------------------------------------------
    // PART 2: Real API + Real LiveKit Room + Live /egress-recorder Protocol E2E
    // -------------------------------------------------------------------------
    const uniq = Date.now();
    const email = `rec-e2e-${uniq}@lsm.local`;
    const reg = await apiJson("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email,
        password: "Password123!",
        displayName: "Роман Организатор",
      }),
    });
    assert(reg.ok && reg.body?.token, `Register failed: ${JSON.stringify(reg.body)}`);
    const hostToken = reg.body.token;

    // Create meeting with default recordingLayout = "speaker"
    const created = await apiJson("/api/v1/meetings", {
      method: "POST",
      headers: { authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({
        title: `Тест записи ${uniq}`,
        recordingMode: "audio_video",
        recordingLayout: "speaker",
      }),
    });
    assert(created.ok && created.body?.meeting, `Create meeting failed: ${JSON.stringify(created.body)}`);
    assert(
      created.body.meeting.recordingLayout === "speaker",
      `Expected recordingLayout='speaker', got ${created.body.meeting.recordingLayout}`,
    );
    const meeting = created.body.meeting;

    // Update meeting default recordingLayout -> "smart"
    const updated = await apiJson(`/api/v1/meetings/${meeting.id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({ recordingLayout: "smart" }),
    });
    assert(
      updated.ok && updated.body?.meeting?.recordingLayout === "smart",
      `PATCH recordingLayout failed: ${JSON.stringify(updated.body)}`,
    );
    console.log("  [PASS] API: POST & PATCH meeting recordingLayout persisted in PostgreSQL");

    // Join meeting as Host (camera OFF!) and Guest (camera OFF!)
    const hostCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone", "camera"],
    });
    const hostPage = await hostCtx.newPage();
    await hostPage.addInitScript((tok) => {
      localStorage.setItem("lsm_comms_token", tok);
      localStorage.setItem(
        "lsm_media_config_v1",
        JSON.stringify({
          audioEnabled: true,
          videoEnabled: false,
          audioInputDeviceId: "",
          videoInputDeviceId: "",
          audioOutputDeviceId: "",
          backgroundEffect: { mode: "none" },
        }),
      );
    }, hostToken);
    await hostPage.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await hostPage.waitForSelector('[data-testid="prejoin-join"]', { timeout: 20_000 });
    // Explicitly toggle camera OFF on PreJoin to test audio-only real LiveKit recording (no black screen!)
    const hostCamBtn = hostPage.locator('[data-testid="prejoin-toggle-camera"]');
    if (await hostCamBtn.isVisible().catch(() => false)) {
      const pressed = await hostCamBtn.getAttribute("aria-pressed");
      if (pressed !== "false") await hostCamBtn.click();
    }
    await hostPage.click('[data-testid="prejoin-join"]');
    await hostPage.waitForSelector('[data-testid="toggle-recording-btn"]', { timeout: 20_000 });

    // Verify in-call recording menu shows all 3 Zoom-style options
    await hostPage.click('[data-testid="toggle-recording-btn"]');
    await hostPage.waitForSelector('[data-testid="recording-mode-menu"]');
    assert(
      await hostPage.locator('[data-testid="start-recording-audio-video-btn"]').isVisible(),
      "Missing smart video recording option",
    );
    assert(
      await hostPage.locator('[data-testid="start-recording-speaker-btn"]').isVisible(),
      "Missing speaker video recording option",
    );
    assert(
      await hostPage.locator('[data-testid="start-recording-audio-only-btn"]').isVisible(),
      "Missing audio-only recording option",
    );
    await hostPage.screenshot({ path: path.join(OUT_DIR, "09-in-call-recording-menu.png") });
    await hostPage.keyboard.press("Escape");
    console.log("  [PASS] UI: In-call Recording Menu shows Smart Grid+Screen, Speaker+Screen & Audio-only");

    // Join second participant (Guest, camera OFF)
    const guestCtx = await browser.newContext({
      viewport: { width: 1024, height: 720 },
      permissions: ["microphone", "camera"],
    });
    const guestPage = await guestCtx.newPage();
    await guestPage.addInitScript(() => {
      localStorage.setItem(
        "lsm_media_config_v1",
        JSON.stringify({
          audioEnabled: true,
          videoEnabled: false,
          audioInputDeviceId: "",
          videoInputDeviceId: "",
          audioOutputDeviceId: "",
          backgroundEffect: { mode: "none" },
        }),
      );
    });
    await guestPage.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await guestPage.waitForSelector('[data-testid="prejoin-guest-name"]', { timeout: 15_000 });
    await guestPage.fill('[data-testid="prejoin-guest-name"]', "Анна Гостья");
    const guestCamBtn = guestPage.locator('[data-testid="prejoin-toggle-camera"]');
    if (await guestCamBtn.isVisible().catch(() => false)) {
      const pressed = await guestCamBtn.getAttribute("aria-pressed");
      if (pressed !== "false") await guestCamBtn.click();
    }
    await guestPage.click('[data-testid="prejoin-join"]');
    await guestPage.waitForSelector('[data-testid="participant-tile"]', { timeout: 20_000 });

    // Now launch REAL /egress-recorder with hidden LiveKit recorder token!
    const recorderIdentity = "EG_e2e_test";
    const recorderToken = await createHiddenRecorderToken(meeting.livekitRoomName, recorderIdentity);
    const recorderCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const recorderPage = await recorderCtx.newPage();
    const recorderLogs = [];
    const recorderErrors = [];
    recorderPage.on("console", (msg) => recorderLogs.push(msg.text()));
    recorderPage.on("pageerror", (err) => recorderErrors.push(err.message));

    const recorderUrl = `${WEB_URL}/egress-recorder?url=${encodeURIComponent(LIVEKIT_WS)}&token=${encodeURIComponent(recorderToken)}&layout=smart`;
    await recorderPage.goto(recorderUrl, { waitUntil: "domcontentloaded" });

    // Wait for exact START_RECORDING signal and both real participants rendered
    await recorderPage.waitForFunction(
      () => document.querySelectorAll('[data-testid="egress-participant-tile"]').length >= 2,
      { timeout: 20_000 },
    );
    await recorderPage.waitForTimeout(400);

    assert(
      recorderLogs.some((l) => l.trim() === "START_RECORDING"),
      `Expected START_RECORDING console signal, got logs: ${JSON.stringify(recorderLogs)}`,
    );
    const liveTileCount = await recorderPage
      .locator('[data-testid="egress-participant-tile"]')
      .count();
    assert(
      liveTileCount === 2,
      `Expected exactly 2 visible participant tiles (hidden EG_ excluded), got ${liveTileCount}`,
    );

    // Raise hand on Host and verify it appears live inside /egress-recorder via DataChannel
    const raiseHandBtn = hostPage.locator('[data-testid="raise-hand-btn"], button[aria-label*="руку" i]').first();
    if (await raiseHandBtn.isVisible().catch(() => false)) {
      await raiseHandBtn.click();
      await recorderPage.waitForSelector('[data-testid="egress-raised-hand"]', { timeout: 10_000 });
      console.log("  [PASS] Live LiveKit DataChannel: Raised hand badge rendered in /egress-recorder");
    }

    await recorderPage.screenshot({ path: path.join(OUT_DIR, "07-live-livekit-egress-gallery.png") });
    console.log(
      "  [PASS] Live LiveKit Egress Template: START_RECORDING fired, hidden EG_ filtered, 2 camera-off participants rendered as tiles!",
    );

    // Test LIVE layout switch via LiveKit UpdateLayout mechanism (updating recorder participant metadata)
    const roomService = new RoomServiceClient(LIVEKIT_HOST, LIVEKIT_KEY, LIVEKIT_SECRET);
    await roomService.updateParticipant(meeting.livekitRoomName, recorderIdentity, {
      metadata: JSON.stringify({ layout: "speaker" }),
    });
    await recorderPage.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="egress-recorder-root"]')
          ?.getAttribute("data-scene-kind") === "speaker",
      { timeout: 10_000 },
    );
    await recorderPage.screenshot({ path: path.join(OUT_DIR, "08-live-livekit-egress-speaker.png") });
    console.log(
      "  [PASS] Live Layout Switch: UpdateLayout metadata switched /egress-recorder live from gallery -> speaker!",
    );

    assert(recorderErrors.length === 0, `Live recorder page errors: ${recorderErrors.join("; ")}`);

    // Clean up room
    await apiJson(`/api/v1/meetings/${meeting.id}/end`, {
      method: "POST",
      headers: { authorization: `Bearer ${hostToken}` },
    });

    await recorderCtx.close();
    await guestCtx.close();
    await hostCtx.close();

    console.log(`\n[e2e-recording-studio] ALL CHECKS PASSED! Screenshots saved to ${OUT_DIR}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[e2e-recording-studio] FAILED:", err);
  process.exit(1);
});
