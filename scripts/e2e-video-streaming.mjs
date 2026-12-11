import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const API_URL = process.env.E2E_API_URL || "http://localhost:4000";
const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:5173";
const CHROME_PATH =
  process.env.E2E_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = process.env.E2E_OUT_DIR || path.resolve(process.cwd(), "tmp-e2e-video-streaming");

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function apiJson(endpoint, { method = "GET", token, body } = {}) {
  const res = await fetch(`${API_URL}${endpoint}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { ok: res.ok, status: res.status, json };
}

async function attachWebRtcAndDisplayProbes(page, { mock4kDisplay = false } = {}) {
  await page.addInitScript(
    ({ mock4kDisplay }) => {
      window.__lsmPeerConnections = [];
      const NativePC = window.RTCPeerConnection;
      window.RTCPeerConnection = function (...args) {
        const pc = new NativePC(...args);
        window.__lsmPeerConnections.push(pc);
        return pc;
      };
      window.RTCPeerConnection.prototype = NativePC.prototype;
      window.RTCPeerConnection.generateCertificate = NativePC.generateCertificate;

      if (mock4kDisplay) {
        window.__getDisplayMediaCalls = 0;
        window.__activeMockScreenTrack = null;

        const createSynthetic4kDisplayStream = (constraints) => {
          window.__getDisplayMediaCalls += 1;

          // Determine requested width/height/fps (defaults to native 4K 3840x2160 @ 60fps canvas)
          const extractNum = (v, fallback) => {
            if (typeof v === "number" && v > 0) return v;
            if (v && typeof v === "object") {
              if (typeof v.exact === "number") return v.exact;
              if (typeof v.ideal === "number") return v.ideal;
              if (typeof v.max === "number") return v.max;
            }
            return fallback;
          };

          const videoReq =
            constraints && typeof constraints.video === "object" ? constraints.video : {};
          const canvas = document.createElement("canvas");
          canvas.width = Math.min(3840, Math.max(640, Math.round(extractNum(videoReq.width, 3840))));
          canvas.height = Math.min(
            2160,
            Math.max(360, Math.round(extractNum(videoReq.height, 2160))),
          );
          let targetFps = Math.min(60, Math.max(5, Math.round(extractNum(videoReq.frameRate, 60))));

          const ctx = canvas.getContext("2d", { alpha: false });
          let frame = 0;

          const draw = () => {
            frame += 1;
            const w = canvas.width;
            const h = canvas.height;
            const scale = w / 1280;
            ctx.fillStyle = "#0b1120";
            ctx.fillRect(0, 0, w, h);

            // Crisp monospace code lines to test text clarity & encoder load
            ctx.font = `${Math.max(10, Math.round(14 * scale))}px monospace`;
            for (let i = 0; i < 28; i++) {
              ctx.fillStyle = i % 3 === 0 ? "#38bdf8" : i % 3 === 1 ? "#e2e8f0" : "#86efac";
              ctx.fillText(
                `${String(i + 1).padStart(2, "0")} | LSM.Comms Stream [${w}x${h} @ ${targetFps}fps] frame=${frame} :: export const QUALITY = "CRYSTAL_CLEAR";`,
                Math.round(24 * scale),
                Math.round((30 + i * 18) * scale),
              );
            }

            // Moving animated target to generate genuine motion delta
            const size = Math.round(160 * scale);
            const x = (frame * 23) % Math.max(1, w - size);
            const y = Math.round(h * 0.58 + Math.sin(frame / 8) * 110 * scale);
            ctx.fillStyle = `hsl(${(frame * 7) % 360}, 85%, 55%)`;
            ctx.fillRect(x, y, size, size);
          };

          draw();
          let timer = setInterval(draw, Math.max(8, Math.floor(1000 / targetFps)));

          const stream = canvas.captureStream(60);
          const videoTrack = stream.getVideoTracks()[0];
          window.__activeMockScreenTrack = videoTrack;

          // Make applyConstraints dynamically resize canvas & adjust draw cadence just like Chrome display capture
          const origApply = videoTrack.applyConstraints?.bind(videoTrack);
          videoTrack.applyConstraints = async (nextConstraints = {}) => {
            const nextW = extractNum(nextConstraints.width, canvas.width);
            const nextH = extractNum(nextConstraints.height, canvas.height);
            const nextFps = extractNum(nextConstraints.frameRate, targetFps);
            if (nextW > 0 && nextH > 0) {
              canvas.width = Math.min(3840, Math.max(320, Math.round(nextW)));
              canvas.height = Math.min(2160, Math.max(180, Math.round(nextH)));
            }
            if (nextFps > 0 && nextFps !== targetFps) {
              targetFps = Math.min(60, Math.max(5, Math.round(nextFps)));
              clearInterval(timer);
              timer = setInterval(draw, Math.max(8, Math.floor(1000 / targetFps)));
            }
            draw();
            if (origApply) {
              try {
                await origApply(nextConstraints);
              } catch {
                // ignore canvas track constraint rejections
              }
            }
          };

          const origGetSettings = videoTrack.getSettings.bind(videoTrack);
          videoTrack.getSettings = () => ({
            ...origGetSettings(),
            width: canvas.width,
            height: canvas.height,
            frameRate: targetFps,
          });

          const origStop = videoTrack.stop.bind(videoTrack);
          videoTrack.stop = () => {
            clearInterval(timer);
            origStop();
          };

          return stream;
        };

        if (navigator.mediaDevices) {
          navigator.mediaDevices.getDisplayMedia = async (constraints) =>
            createSynthetic4kDisplayStream(constraints);
        }
      }
    },
    { mock4kDisplay },
  );
}

async function loginInBrowser(page, token) {
  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.evaluate((t) => {
    localStorage.setItem("lsm_comms_token", t);
    localStorage.removeItem("lsm_comms_media_prefs");
  }, token);
  await page.reload({ waitUntil: "networkidle" });
}

/**
 * Samples real WebRTC outbound or inbound video stats over `windowMs`.
 * Returns the highest-pixel-area active stream matching the desired criteria (e.g., screen share).
 */
async function measureVideoRtpStats(page, direction = "outbound-rtp", windowMs = 2600) {
  const grab = async () =>
    page.evaluate(async (direction) => {
      const pcs = window.__lsmPeerConnections || [];
      const rows = [];
      for (const pc of pcs) {
        if (pc.connectionState !== "connected") continue;
        try {
          const stats = await pc.getStats();
          const codecs = new Map();
          stats.forEach((r) => {
            if (r.type === "codec" && r.mimeType) {
              codecs.set(r.id, r.mimeType.replace(/^video\//i, "").toUpperCase());
            }
          });
          // Map track/sender parameters if outbound
          const senderInfoByTrackId = new Map();
          if (direction === "outbound-rtp") {
            for (const sender of pc.getSenders()) {
              if (sender.track && sender.track.kind === "video") {
                const params = sender.getParameters?.() || {};
                senderInfoByTrackId.set(sender.track.id, {
                  contentHint: sender.track.contentHint || "",
                  degradationPreference: params.degradationPreference || "",
                  maxBitrate: params.encodings?.[params.encodings.length - 1]?.maxBitrate || 0,
                  maxFramerate: params.encodings?.[params.encodings.length - 1]?.maxFramerate || 0,
                  scaleResolutionDownBy:
                    params.encodings?.[params.encodings.length - 1]?.scaleResolutionDownBy || 1,
                });
              }
            }
          }
          const mediaSourceTrackId = new Map();
          stats.forEach((r) => {
            if (r.type === "media-source" && r.trackIdentifier) {
              mediaSourceTrackId.set(r.id, r.trackIdentifier);
            }
          });

          stats.forEach((r) => {
            if (r.type === direction && r.kind === "video") {
              const trackId = r.mediaSourceId ? mediaSourceTrackId.get(r.mediaSourceId) : null;
              const senderInfo = trackId ? senderInfoByTrackId.get(trackId) || null : null;
              rows.push({
                id: r.id,
                timestamp: r.timestamp,
                width: r.frameWidth || 0,
                height: r.frameHeight || 0,
                reportedFps: r.framesPerSecond || 0,
                bytes: direction === "outbound-rtp" ? r.bytesSent || 0 : r.bytesReceived || 0,
                frames: direction === "outbound-rtp" ? r.framesEncoded || 0 : r.framesDecoded || 0,
                framesDropped: r.framesDropped || 0,
                qpSum: r.qpSum || 0,
                codec: codecs.get(r.codecId) || "UNKNOWN",
                limitation: r.qualityLimitationReason || "none",
                active: r.active !== false,
                senderInfo,
                isMockScreenTrack: Boolean(
                  trackId &&
                    window.__activeMockScreenTrack &&
                    trackId === window.__activeMockScreenTrack.id,
                ),
              });
            }
          });
        } catch {
          // ignore
        }
      }
      return rows;
    }, direction);

  const t0 = await grab();
  await new Promise((r) => setTimeout(r, windowMs));
  const t1 = await grab();

  const merged = [];
  for (const r1 of t1) {
    const r0 = t0.find((x) => x.id === r1.id);
    if (!r0) continue;
    const dt = Math.max(0.1, (r1.timestamp - r0.timestamp) / 1000);
    const dBytes = Math.max(0, r1.bytes - r0.bytes);
    const dFrames = Math.max(0, r1.frames - r0.frames);
    const dQp = Math.max(0, r1.qpSum - r0.qpSum);
    merged.push({
      id: r1.id,
      width: r1.width,
      height: r1.height,
      fps: Number((dFrames / dt).toFixed(1)),
      reportedFps: r1.reportedFps,
      kbps: Math.round((dBytes * 8) / dt / 1000),
      avgQp: dFrames > 0 && dQp > 0 ? Number((dQp / dFrames).toFixed(1)) : null,
      codec: r1.codec,
      limitation: r1.limitation,
      framesDropped: r1.framesDropped,
      senderInfo: r1.senderInfo,
      isMockScreenTrack: r1.isMockScreenTrack,
      dFrames,
      dBytes,
    });
  }
  return merged;
}

function pickScreenStream(rows) {
  const tagged = rows.filter((r) => r.isMockScreenTrack && r.dFrames > 0);
  if (tagged.length > 0) {
    return tagged.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  }
  const active = rows.filter((r) => r.dFrames > 0 && r.width > 0);
  if (active.length === 0) return null;
  // Screen share is always the highest pixel area / highest bitrate stream vs fake 640x480 camera
  return active.sort((a, b) => b.width * b.height - a.width * a.height || b.kbps - a.kbps)[0];
}

/**
 * Waits for WebRTC TWCC BWE ramp-up to reach the target resolution & codec on outbound-rtp,
 * then samples publisher and (optionally) subscriber concurrently over 2.6s.
 */
async function waitAndMeasurePair(
  pubPage,
  subPage,
  { expectedWidth, expectedHeight, expectedCodec, minFps = 0, timeoutMs = 10_000 },
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = pickScreenStream(await measureVideoRtpStats(pubPage, "outbound-rtp", 1000));
    if (
      probe &&
      probe.width === expectedWidth &&
      probe.height === expectedHeight &&
      (!expectedCodec || probe.codec === expectedCodec) &&
      probe.fps >= minFps
    ) {
      break;
    }
  }
  const [pubRows, subRows] = await Promise.all([
    measureVideoRtpStats(pubPage, "outbound-rtp", 2600),
    subPage ? measureVideoRtpStats(subPage, "inbound-rtp", 2600) : Promise.resolve([]),
  ]);
  return {
    pub: pickScreenStream(pubRows),
    sub: subPage ? pickScreenStream(subRows) : null,
  };
}

async function main() {
  const report = {
    startedAt: new Date().toISOString(),
    checks: {},
    metrics: {},
    screenshots: [],
    consoleErrors: [],
  };

  const tag = Date.now().toString().slice(-6);
  const password = "Password123!";

  const aliceReg = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { email: `vs_alice_${tag}@lsm.local`, password, displayName: `Алиса Стрим ${tag}` },
  });
  assert(aliceReg.ok, `Register Alice failed: ${aliceReg.status}`);
  const aliceToken = aliceReg.json.token;

  const bobReg = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { email: `vs_bob_${tag}@lsm.local`, password, displayName: `Боб Стрим ${tag}` },
  });
  assert(bobReg.ok, `Register Bob failed: ${bobReg.status}`);
  const bobToken = bobReg.json.token;

  const meetingRes = await apiJson("/api/v1/meetings", {
    method: "POST",
    token: aliceToken,
    body: { title: `Тест стриминга видео ${tag}` },
  });
  assert(meetingRes.ok, `Create meeting failed: ${meetingRes.status}`);
  const meetingSlug = meetingRes.json.meeting.inviteSlug;

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });

  const aliceCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ["microphone", "camera"],
  });
  const bobCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ["microphone", "camera"],
  });

  const alicePage = await aliceCtx.newPage();
  const bobPage = await bobCtx.newPage();

  for (const [label, p] of [
    ["alice", alicePage],
    ["bob", bobPage],
  ]) {
    p.on("console", (msg) => {
      if (msg.type() === "error") {
        report.consoleErrors.push(`[${label}] ${msg.text()}`);
      }
    });
    p.on("pageerror", (err) => {
      report.consoleErrors.push(`[${label}:pageerror] ${err.message}`);
    });
  }

  await attachWebRtcAndDisplayProbes(alicePage, { mock4kDisplay: true });
  await attachWebRtcAndDisplayProbes(bobPage, { mock4kDisplay: false });

  await loginInBrowser(alicePage, aliceToken);
  await loginInBrowser(bobPage, bobToken);

  // 1. Pre-Join verification (before conference)
  console.log("[1/7] Opening Pre-Join & testing pre-conference video streaming settings...");
  await alicePage.goto(`${WEB_URL}/m/${meetingSlug}`, { waitUntil: "networkidle" });
  await alicePage.waitForSelector('[data-testid="prejoin-screen"]', { timeout: 20_000 });
  await alicePage.waitForSelector('[data-testid="prejoin-video-stream-section"]', {
    timeout: 10_000,
  });

  // Verify progressive disclosure: ONLY 3 standard presets visible by default, advanced settings collapsed!
  const prejoinAdvancedInitiallyVisible = await alicePage
    .locator('[data-testid="prejoin-stream-screen-advanced-section"]')
    .isVisible();
  assert(
    !prejoinAdvancedInitiallyVisible,
    "Expected PreJoin advanced streaming section to be collapsed by default (only 3 standard presets shown)",
  );
  report.checks.prejoinCollapsedByDefault = true;

  // Select "Активный" (720p 60fps low compression) for Screen Share before joining
  await alicePage.click('[data-testid="prejoin-stream-screen-preset-active"]');
  const prejoinBadge = await alicePage.textContent(
    '[data-testid="prejoin-stream-screen-bitrate-badge"]',
  );
  assert(
    prejoinBadge && prejoinBadge.includes("6.0") && prejoinBadge.includes("VP8"),
    `Unexpected PreJoin bitrate badge for active preset: ${prejoinBadge}`,
  );

  // Check localStorage persistence
  const savedPrejoin = await alicePage.evaluate(() =>
    JSON.parse(localStorage.getItem("lsm_comms_media_prefs") || "{}"),
  );
  assert(
    savedPrejoin?.screenShareStream?.presetId === "active" &&
      savedPrejoin?.screenShareStream?.resolution === "720p" &&
      savedPrejoin?.screenShareStream?.frameRate === 60 &&
      savedPrejoin?.screenShareStream?.compression === "low",
    `Expected persisted active preset in localStorage, got: ${JSON.stringify(savedPrejoin?.screenShareStream)}`,
  );

  // Also test switching to Camera tab in PreJoin
  await alicePage.click('[data-testid="prejoin-stream-target-camera"]');
  await alicePage.waitForSelector('[data-testid="prejoin-stream-camera-preset-universal"]', {
    timeout: 5_000,
  });
  await alicePage.click('[data-testid="prejoin-stream-target-screen"]');
  await new Promise((r) => setTimeout(r, 220));

  const s1 = path.join(OUT_DIR, "01-prejoin-streaming.png");
  await alicePage.screenshot({ path: s1, fullPage: true });
  report.screenshots.push(s1);
  report.checks.prejoinSettingsAndPersistence = true;

  // 2. Join meeting as Alice and Bob
  console.log("[2/7] Joining meeting room as Alice (publisher) & Bob (subscriber)...");
  await alicePage.click('[data-testid="prejoin-join"]');
  await alicePage.waitForSelector('[data-testid="toggle-screen"]', { timeout: 25_000 });

  await bobPage.goto(`${WEB_URL}/m/${meetingSlug}`, { waitUntil: "networkidle" });
  await bobPage.waitForSelector('[data-testid="prejoin-join"]', { timeout: 20_000 });
  await bobPage.click('[data-testid="prejoin-join"]');
  await bobPage.waitForSelector('[data-testid="toggle-mic"]', { timeout: 25_000 });

  // Wait for LiveKit connection ready
  await alicePage.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="toggle-screen"]');
      return btn && !btn.hasAttribute("disabled");
    },
    { timeout: 20_000 },
  );

  // 3. Start Screen Share with Pre-Join "Активный" (720p · 60 fps low compression)
  console.log("[3/7] Starting screen share with Pre-Join 'Активный' (720p 60fps low compression)...");
  await alicePage.click('[data-testid="toggle-screen"]');
  await alicePage.waitForSelector('[data-testid="screen-active-profile-pill"]', { timeout: 15_000 });
  const pillActive = (
    await alicePage.textContent('[data-testid="screen-active-profile-pill"]')
  )?.trim();
  assert(pillActive === "720p·60", `Expected active pill '720p·60', got '${pillActive}'`);

  // Wait for WebRTC BWE ramp-up & measure publisher + subscriber concurrently
  const { pub: activePub, sub: activeSub } = await waitAndMeasurePair(alicePage, bobPage, {
    expectedWidth: 1280,
    expectedHeight: 720,
    timeoutMs: 12_000,
  });
  console.log("  ACTIVE 720p60 PUB:", JSON.stringify(activePub));
  console.log("  ACTIVE 720p60 SUB:", JSON.stringify(activeSub));

  assert(activePub && activePub.width === 1280 && activePub.height === 720, `Expected 1280x720 outbound, got ${JSON.stringify(activePub)}`);
  assert(activePub.fps >= 42, `Expected >=42fps in Active 60fps preset, got ${activePub.fps}`);
  assert(activePub.senderInfo?.contentHint === "motion", `Expected contentHint=motion, got ${activePub.senderInfo?.contentHint}`);
  assert(activePub.senderInfo?.degradationPreference === "maintain-resolution", `Expected maintain-resolution on screen share, got ${activePub.senderInfo?.degradationPreference}`);
  assert(activeSub && activeSub.width === 1280 && activeSub.height === 720, `Expected Bob inbound 1280x720, got ${JSON.stringify(activeSub)}`);
  report.metrics.active_720p60 = { pub: activePub, sub: activeSub };
  report.checks.active720p60Live = true;

  // Open Screen Settings Popover & verify progressive disclosure + live telemetry HUD
  await alicePage.click('[data-testid="screen-settings-chevron"]');
  await alicePage.waitForSelector('[data-testid="screen-settings-popover"]', { timeout: 5_000 });
  const popoverAdvCollapsed = !(await alicePage
    .locator('[data-testid="screen-stream-advanced-section"]')
    .isVisible());
  assert(
    popoverAdvCollapsed,
    "Expected screen popover advanced section to be collapsed by default when using a standard preset",
  );
  report.checks.popoverCollapsedByDefault = true;
  await alicePage.waitForSelector('[data-testid="screen-stream-live-stats"]', { timeout: 8_000 });
  const liveStatsText720 = await alicePage.textContent('[data-testid="screen-stream-live-stats"]');
  assert(
    liveStatsText720 && liveStatsText720.includes("1280×720"),
    `Expected live stats to include 1280×720, got: ${liveStatsText720}`,
  );
  const s2 = path.join(OUT_DIR, "02-active-720p60-popover.png");
  await alicePage.screenshot({ path: s2 });
  report.screenshots.push(s2);
  report.checks.liveTelemetryHud = true;

  // 4. Hot-switch mid-share -> "Универсальный" (1080p · 30 fps) WITHOUT stopping share!
  console.log("[4/7] Hot-switching mid-share -> 'Универсальный' (1080p 30fps)...");
  await alicePage.click('[data-testid="screen-stream-preset-universal"]');
  await alicePage.waitForFunction(
    () => document.querySelector('[data-testid="screen-active-profile-pill"]')?.textContent?.trim() === "1080p·30",
    { timeout: 10_000 },
  );
  const { pub: univPub, sub: univSub } = await waitAndMeasurePair(alicePage, bobPage, {
    expectedWidth: 1920,
    expectedHeight: 1080,
    timeoutMs: 10_000,
  });
  console.log("  UNIVERSAL 1080p30 PUB:", JSON.stringify(univPub));
  console.log("  UNIVERSAL 1080p30 SUB:", JSON.stringify(univSub));

  const pickerCallsAfterUniv = await alicePage.evaluate(() => window.__getDisplayMediaCalls);
  assert(pickerCallsAfterUniv === 1, `Expected 0 picker restarts, got ${pickerCallsAfterUniv} getDisplayMedia calls`);
  assert(univPub && univPub.width === 1920 && univPub.height === 1080, `Expected 1920x1080 outbound, got ${JSON.stringify(univPub)}`);
  assert(univPub.fps >= 20 && univPub.fps <= 36, `Expected ~30fps outbound, got ${univPub.fps}`);
  assert(univSub && univSub.width === 1920 && univSub.height === 1080, `Expected Bob inbound 1920x1080, got ${JSON.stringify(univSub)}`);
  report.metrics.universal_1080p30 = { pub: univPub, sub: univSub };
  report.checks.hotSwitchUniversal1080p30 = true;

  // 5. Hot-switch mid-share -> "Чистый текст" (4K · 12 fps, VP9) WITHOUT reopening picker!
  console.log("[5/7] Hot-switching mid-share (with live VP8 -> VP9 codec upgrade!) -> 'Чистый текст' (4K 12fps)...");
  await alicePage.click('[data-testid="screen-stream-preset-clean_text"]');
  await alicePage.waitForFunction(
    () => document.querySelector('[data-testid="screen-active-profile-pill"]')?.textContent?.trim() === "4K·12",
    { timeout: 10_000 },
  );
  const { pub: textPub, sub: textSub } = await waitAndMeasurePair(alicePage, bobPage, {
    expectedWidth: 3840,
    expectedHeight: 2160,
    expectedCodec: "VP9",
    minFps: 8,
    timeoutMs: 14_000,
  });
  console.log("  CLEAN TEXT 4K12 PUB:", JSON.stringify(textPub));
  console.log("  CLEAN TEXT 4K12 SUB:", JSON.stringify(textSub));

  const pickerCallsAfter4k = await alicePage.evaluate(() => window.__getDisplayMediaCalls);
  assert(pickerCallsAfter4k === 1, `Expected 0 picker restarts during VP8->VP9 upgrade, got ${pickerCallsAfter4k}`);
  assert(textPub && textPub.width === 3840 && textPub.height === 2160, `Expected 3840x2160 outbound, got ${JSON.stringify(textPub)}`);
  assert(textPub.fps >= 7 && textPub.fps <= 16, `Expected ~12fps outbound in Clean Text 4K, got ${textPub.fps}`);
  assert(textPub.codec === "VP9", `Expected VP9 codec in Clean Text 4K, got ${textPub.codec}`);
  // LiveKit forces contentHint="motion" on VP9/AV1 screenshare (L1T3 Chrome >5fps workaround) while maintaining full 4K resolution
  assert(
    textPub.senderInfo?.contentHint === "motion" || textPub.senderInfo?.contentHint === "text",
    `Unexpected contentHint for VP9 4K12: ${textPub.senderInfo?.contentHint}`,
  );
  assert(textPub.senderInfo?.degradationPreference === "maintain-resolution", `Expected maintain-resolution, got ${textPub.senderInfo?.degradationPreference}`);
  assert(textSub && textSub.width === 3840 && textSub.height === 2160, `Expected Bob inbound 3840x2160, got ${JSON.stringify(textSub)}`);
  report.metrics.clean_text_4k12 = { pub: textPub, sub: textSub };
  report.checks.hotSwitchCleanText4k12Vp9 = true;

  const s3 = path.join(OUT_DIR, "03-clean-text-4k12-publisher.png");
  await alicePage.screenshot({ path: s3 });
  report.screenshots.push(s3);

  const s4 = path.join(OUT_DIR, "04-clean-text-4k12-subscriber.png");
  await bobPage.screenshot({ path: s4 });
  report.screenshots.push(s4);

  // 6. Expand "Расширенные настройки" -> Extra presets (2K Retina + Data Saver) + Manual Custom Selectors + Camera Popover + Full Modal
  console.log("[6/7] Expanding 'Расширенные настройки' -> extra presets (2K Retina, Data Saver), manual custom controls, Camera popover & Full Modal...");
  await alicePage.click('[data-testid="screen-stream-advanced-toggle"]');
  await alicePage.waitForSelector('[data-testid="screen-stream-advanced-section"]', {
    timeout: 5_000,
  });
  await alicePage.click('[data-testid="screen-stream-preset-retina_qhd"]');
  const { pub: qhdPub } = await waitAndMeasurePair(alicePage, null, {
    expectedWidth: 2560,
    expectedHeight: 1440,
    timeoutMs: 10_000,
  });
  console.log("  RETINA 2K30 PUB:", JSON.stringify(qhdPub));
  assert(qhdPub && qhdPub.width === 2560 && qhdPub.height === 1440, `Expected 2560x1440 in Retina 2K, got ${JSON.stringify(qhdPub)}`);
  report.metrics.retina_1440p30 = { pub: qhdPub };

  await alicePage.click('[data-testid="screen-stream-preset-data_saver"]');
  const { pub: saverPub } = await waitAndMeasurePair(alicePage, null, {
    expectedWidth: 960,
    expectedHeight: 540,
    timeoutMs: 10_000,
  });
  console.log("  DATA SAVER 540p15 PUB:", JSON.stringify(saverPub));
  assert(saverPub && saverPub.width === 960 && saverPub.height === 540, `Expected 960x540 in Data Saver, got ${JSON.stringify(saverPub)}`);
  assert(saverPub.kbps <= 1100, `Expected <=1100kbps in Data Saver, got ${saverPub.kbps}kbps`);
  report.metrics.data_saver_540p15 = { pub: saverPub };

  // Manual resolution + FPS controls -> 1080p + 60fps + low compression (advanced section is already open)
  await alicePage.selectOption('[data-testid="screen-stream-resolution"]', "1080p");
  await alicePage.selectOption('[data-testid="screen-stream-fps"]', "60");
  await alicePage.click('[data-testid="screen-stream-compression-low"]');
  const { pub: fhd60Pub } = await waitAndMeasurePair(alicePage, null, {
    expectedWidth: 1920,
    expectedHeight: 1080,
    timeoutMs: 12_000,
  });
  console.log("  CUSTOM/CINEMA 1080p60 PUB:", JSON.stringify(fhd60Pub));
  assert(fhd60Pub && fhd60Pub.width === 1920 && fhd60Pub.height === 1080 && fhd60Pub.fps >= 42, `Expected 1920x1080 @ >=42fps, got ${JSON.stringify(fhd60Pub)}`);
  report.metrics.cinema_1080p60 = { pub: fhd60Pub };
  report.checks.extraPresetsAndCustomControls = true;

  // Open Camera Popover & verify Camera streaming controls
  await alicePage.click('[data-testid="camera-settings-chevron"]');
  await alicePage.waitForSelector('[data-testid="camera-stream-panel"]', { timeout: 5_000 });
  await alicePage.click('[data-testid="camera-stream-preset-active"]');
  report.checks.cameraPopoverStreamingControls = true;

  // Open Full Settings Modal & verify both Screen & Camera streaming tabs
  await alicePage.click('[data-testid="camera-open-full-settings"]');
  await alicePage.waitForSelector('[data-testid="modal-video-stream-section"]', { timeout: 5_000 });
  const s5 = path.join(OUT_DIR, "05-modal-video-settings.png");
  await alicePage.screenshot({ path: s5 });
  report.screenshots.push(s5);
  await alicePage.click('[data-testid="modal-stream-target-camera"]');
  await alicePage.waitForSelector('[data-testid="modal-stream-camera-panel"]', { timeout: 5_000 });
  report.checks.fullSettingsModalStreamingControls = true;

  // 7. Verify Desktop Electron Screen Picker HTML + Preset selection IPC payload
  console.log("[7/7] Verifying Desktop Screen Picker UI preset bar & IPC payload...");
  const pickerPage = await aliceCtx.newPage();
  await pickerPage.setViewportSize({ width: 780, height: 620 });
  await pickerPage.addInitScript(() => {
    window.__selectedPayload = null;
    window.lsmScreenPicker = {
      getSources: async () => ({
        theme: "dark",
        platform: "darwin",
        selectedPreset: "universal",
        permissionError: null,
        sources: [
          {
            id: "screen:0:0",
            name: "Экран 1 (Retina 4K)",
            kind: "screen",
            thumbnailDataUrl:
              "data:image/svg+xml;base64," +
              btoa(
                '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="210"><rect width="360" height="210" fill="#1e293b"/><text x="20" y="110" fill="#38bdf8" font-family="monospace" font-size="18">Display 1 - 3840x2160</text></svg>',
              ),
            appIconDataUrl: null,
          },
          {
            id: "window:101:0",
            name: "VS Code — video-presets.ts",
            kind: "window",
            thumbnailDataUrl:
              "data:image/svg+xml;base64," +
              btoa(
                '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="210"><rect width="360" height="210" fill="#0f172a"/><text x="20" y="110" fill="#a7f3d0" font-family="monospace" font-size="16">IDE Window - Code</text></svg>',
              ),
            appIconDataUrl: null,
          },
        ],
      }),
      openSystemSettings: async () => {},
      selectSource: async (sourceId, withSystemAudio, presetId) => {
        window.__selectedPayload = { sourceId, withSystemAudio, presetId };
      },
      cancel: async () => {},
    };
  });

  const pickerUrl = pathToFileURL(
    path.resolve(process.cwd(), "apps/desktop/src/ui/screen-picker.html"),
  ).toString();
  await pickerPage.goto(`${pickerUrl}?theme=dark`, { waitUntil: "domcontentloaded" });
  await pickerPage.waitForSelector('.item[data-source-id="window:101:0"]', { timeout: 5_000 });
  // Verify Desktop Picker shows only 3 standard presets initially, extra row hidden
  const desktopExtraHiddenInitially = !(await pickerPage.locator("#presetExtraRow").isVisible());
  assert(
    desktopExtraHiddenInitially,
    "Expected Desktop screen picker extra presets row to be hidden by default",
  );
  report.checks.desktopPickerCollapsedByDefault = true;

  await pickerPage.click('.item[data-source-id="window:101:0"]');
  await pickerPage.click('.preset-chip[data-preset="clean_text"]');
  await new Promise((r) => setTimeout(r, 220));

  const s6 = path.join(OUT_DIR, "06-desktop-screen-picker.png");
  await pickerPage.screenshot({ path: s6 });
  report.screenshots.push(s6);

  // Also test expanding "Настройки" drawer in Desktop Picker and selecting an extra preset then switching back to clean_text
  await pickerPage.click("#presetMoreBtn");
  await pickerPage.waitForSelector('#presetExtraRow .preset-chip[data-preset="retina_qhd"]', {
    state: "visible",
    timeout: 5_000,
  });
  await pickerPage.click('.preset-chip[data-preset="clean_text"]');

  await pickerPage.click("#shareBtn");
  const pickedPayload = await pickerPage.evaluate(() => window.__selectedPayload);
  assert(
    pickedPayload?.sourceId === "window:101:0" &&
      pickedPayload?.withSystemAudio === true &&
      pickedPayload?.presetId === "clean_text",
    `Unexpected Desktop picker payload: ${JSON.stringify(pickedPayload)}`,
  );
  report.checks.desktopScreenPickerPresetSync = true;

  assert(
    report.consoleErrors.length === 0,
    `Console errors detected: ${JSON.stringify(report.consoleErrors)}`,
  );

  report.finishedAt = new Date().toISOString();
  report.passed = true;

  const reportPath = path.join(OUT_DIR, "report.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log("\n=== E2E VIDEO STREAMING VERIFICATION PASSED ===");
  console.log(`Report saved to: ${reportPath}`);

  await browser.close();
}

main().catch((err) => {
  console.error("\nE2E VIDEO STREAMING FAILED:", err);
  process.exit(1);
});
