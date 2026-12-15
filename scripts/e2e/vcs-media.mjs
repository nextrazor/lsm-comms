import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  apiJson,
  assert,
  createUserSession,
  launchBrowser,
  loginWithToken,
  ReportWriter,
  ROOT,
  readDotEnv,
  registerApiUser,
  signLivekitJwt,
  sleep,
  WEB_URL,
} from "../lib/e2e.mjs";
import { attachWebRtcProbes, collectRtpStats, joinViaPreJoin } from "../lib/webrtc.mjs";

const require = createRequire(import.meta.url);

async function measureVideoRtpStats(page, direction = "outbound-rtp", windowMs = 2600) {
  const grab = () =>
    page.evaluate(async (dir) => {
      const rows = [];
      for (const pc of window.__lsmPeerConnections || []) {
        if (pc.connectionState !== "connected") continue;
        try {
          const stats = await pc.getStats();
          const codecs = new Map();
          const mediaSource = new Map();
          const senders = new Map();
          stats.forEach((r) => {
            if (r.type === "codec" && r.mimeType)
              codecs.set(r.id, r.mimeType.replace(/^video\//i, "").toUpperCase());
            if (r.type === "media-source" && r.trackIdentifier)
              mediaSource.set(r.id, r.trackIdentifier);
          });
          if (dir === "outbound-rtp") {
            for (const s of pc.getSenders()) {
              if (s.track?.kind !== "video") continue;
              const p = s.getParameters?.() || {};
              senders.set(s.track.id, {
                contentHint: s.track.contentHint || "",
                degradationPreference: p.degradationPreference || "",
              });
            }
          }
          stats.forEach((r) => {
            if (r.type !== dir || r.kind !== "video") return;
            const tid = r.mediaSourceId ? mediaSource.get(r.mediaSourceId) : null;
            rows.push({
              id: r.id,
              timestamp: r.timestamp,
              width: r.frameWidth || 0,
              height: r.frameHeight || 0,
              bytes: dir === "outbound-rtp" ? r.bytesSent || 0 : r.bytesReceived || 0,
              frames: dir === "outbound-rtp" ? r.framesEncoded || 0 : r.framesDecoded || 0,
              codec: codecs.get(r.codecId) || "UNKNOWN",
              senderInfo: tid ? senders.get(tid) || null : null,
              isMockScreenTrack: Boolean(
                tid && window.__activeMockScreenTrack && tid === window.__activeMockScreenTrack.id,
              ),
            });
          });
        } catch {}
      }
      return rows;
    }, direction);

  const t0 = await grab();
  await sleep(windowMs);
  const t1 = await grab();
  return t1
    .map((r1) => {
      const r0 = t0.find((x) => x.id === r1.id);
      if (!r0) return null;
      const dt = Math.max(0.1, (r1.timestamp - r0.timestamp) / 1000);
      const dBytes = Math.max(0, r1.bytes - r0.bytes);
      const dFrames = Math.max(0, r1.frames - r0.frames);
      return {
        width: r1.width,
        height: r1.height,
        fps: Number((dFrames / dt).toFixed(1)),
        kbps: Math.round((dBytes * 8) / dt / 1000),
        codec: r1.codec,
        senderInfo: r1.senderInfo,
        isMockScreenTrack: r1.isMockScreenTrack,
        dFrames,
      };
    })
    .filter(Boolean);
}

function pickScreenStream(rows) {
  const tagged = rows.filter((r) => r.isMockScreenTrack && r.dFrames > 0);
  if (tagged.length) return tagged.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const active = rows.filter((r) => r.dFrames > 0 && r.width > 0);
  return (
    active.sort((a, b) => b.width * b.height - a.width * a.height || b.kbps - a.kbps)[0] || null
  );
}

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
    )
      break;
  }
  const [pubRows, subRows] = await Promise.all([
    measureVideoRtpStats(pubPage, "outbound-rtp", 2600),
    subPage ? measureVideoRtpStats(subPage, "inbound-rtp", 2600) : [],
  ]);
  return { pub: pickScreenStream(pubRows), sub: subPage ? pickScreenStream(subRows) : null };
}

async function runVideoStreaming() {
  const report = new ReportWriter("vcs-video-streaming", { metrics: {} });
  const tag = Date.now().toString().slice(-6);
  const [alice, bob] = await Promise.all([
    registerApiUser({ email: `vs_alice_${tag}@lsm.local`, displayName: `Алиса Стрим ${tag}` }),
    registerApiUser({ email: `vs_bob_${tag}@lsm.local`, displayName: `Боб Стрим ${tag}` }),
  ]);
  const meetingSlug = (
    await apiJson("/api/v1/meetings", {
      method: "POST",
      token: alice.token,
      body: { title: `Тест стриминга ${tag}` },
    })
  ).data.meeting.inviteSlug;

  const browser = await launchBrowser({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });
  try {
    const sA = await createUserSession(browser, {
      label: "alice",
      consoleErrors: report.data.consoleErrors,
    });
    const sB = await createUserSession(browser, {
      label: "bob",
      consoleErrors: report.data.consoleErrors,
    });
    await attachWebRtcProbes(sA.page, { mock4kDisplay: true });
    await attachWebRtcProbes(sB.page);
    await Promise.all([
      loginWithToken(sA.page, alice.token, { clearKeys: ["lsm_comms_media_prefs"] }),
      loginWithToken(sB.page, bob.token, { clearKeys: ["lsm_comms_media_prefs"] }),
    ]);

    await sA.page.goto(`${WEB_URL}/m/${meetingSlug}`, { waitUntil: "networkidle" });
    await sA.page.getByTestId("prejoin-advanced-audio-video-toggle").click();
    await sA.page.waitForSelector('[data-testid="prejoin-video-stream-section"]', {
      timeout: 10_000,
    });
    await sA.page.waitForSelector('[data-testid="prejoin-stream-camera-preset-universal"]', {
      timeout: 5_000,
    });
    await sA.page.click('[data-testid="prejoin-stream-target-screen"]');
    assert(
      !(await sA.page
        .locator('[data-testid="prejoin-stream-screen-advanced-section"]')
        .isVisible()),
      "PreJoin advanced should be collapsed",
    );
    await sA.page.click('[data-testid="prejoin-stream-screen-preset-active"]');
    const badge = await sA.page.textContent('[data-testid="prejoin-stream-screen-bitrate-badge"]');
    assert(badge?.includes("6.0") && badge?.includes("VP8"), `Unexpected badge: ${badge}`);
    await sA.page.waitForFunction(
      () => {
        const prefs = JSON.parse(localStorage.getItem("lsm_comms_media_prefs") || "{}");
        return (
          prefs?.screenShareStream?.presetId === "active" &&
          prefs.screenShareStream.frameRate === 60
        );
      },
      { timeout: 2000 },
    );
    await sA.page.click('[data-testid="prejoin-stream-target-camera"]');
    await sA.page.waitForSelector('[data-testid="prejoin-stream-camera-preset-universal"]', {
      timeout: 5_000,
    });
    await sA.page.click('[data-testid="prejoin-stream-target-screen"]');
    await sleep(220);
    await report.screenshot(sA.page, "01-prejoin-streaming.png", { fullPage: true });

    await sA.page.click('[data-testid="prejoin-join"]');
    await sA.page.waitForSelector('[data-testid="toggle-screen"]:not([disabled])', {
      timeout: 25_000,
    });
    await sB.page.goto(`${WEB_URL}/m/${meetingSlug}`, { waitUntil: "networkidle" });
    await joinViaPreJoin(sB.page, { waitConnected: false });
    await sB.page.waitForSelector('[data-testid="toggle-mic"]', { timeout: 25_000 });

    await sA.page.click('[data-testid="toggle-screen"]');
    await sA.page.waitForSelector('[data-testid="screen-active-profile-pill"]', {
      timeout: 15_000,
    });
    assert(
      (await sA.page.textContent('[data-testid="screen-active-profile-pill"]'))?.trim() ===
        "720p·60",
      "Expected pill 720p·60",
    );

    const { pub: actPub, sub: actSub } = await waitAndMeasurePair(sA.page, sB.page, {
      expectedWidth: 1280,
      expectedHeight: 720,
      timeoutMs: 12_000,
    });
    assert(
      actPub?.width === 1280 &&
        actPub.fps >= 42 &&
        actPub.senderInfo?.contentHint === "motion" &&
        actPub.senderInfo?.degradationPreference === "maintain-resolution",
      `Bad 720p60 pub: ${JSON.stringify(actPub)}`,
    );
    assert(
      actSub?.width === 1280 && actSub.height === 720,
      `Bad 720p60 sub: ${JSON.stringify(actSub)}`,
    );
    report.data.metrics.active_720p60 = { pub: actPub, sub: actSub };

    await sA.page.click('[data-testid="screen-settings-chevron"]');
    await sA.page.waitForSelector('[data-testid="screen-settings-popover"]', { timeout: 5_000 });
    assert(
      !(await sA.page.locator('[data-testid="screen-stream-advanced-section"]').isVisible()),
      "Popover advanced should be collapsed",
    );
    await sA.page.waitForSelector('[data-testid="screen-stream-live-stats"]', { timeout: 8_000 });
    assert(
      (await sA.page.textContent('[data-testid="screen-stream-live-stats"]'))?.includes("1280×720"),
      "Live stats missing 1280×720",
    );
    await report.screenshot(sA.page, "02-active-720p60-popover.png");

    await sA.page.click('[data-testid="screen-stream-preset-universal"]');
    await sA.page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="screen-active-profile-pill"]')
          ?.textContent?.trim() === "1080p·30",
      { timeout: 10_000 },
    );
    const { pub: univPub, sub: univSub } = await waitAndMeasurePair(sA.page, sB.page, {
      expectedWidth: 1920,
      expectedHeight: 1080,
      timeoutMs: 10_000,
    });
    assert(
      (await sA.page.evaluate(() => window.__getDisplayMediaCalls)) === 1,
      "Expected 0 picker restarts",
    );
    assert(
      univPub?.width === 1920 && univPub.fps >= 20 && univPub.fps <= 36 && univSub?.width === 1920,
      `Bad 1080p30: ${JSON.stringify({ univPub, univSub })}`,
    );
    report.data.metrics.universal_1080p30 = { pub: univPub, sub: univSub };

    await sA.page.click('[data-testid="screen-stream-preset-clean_text"]');
    await sA.page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="screen-active-profile-pill"]')
          ?.textContent?.trim() === "4K·12",
      { timeout: 10_000 },
    );
    const { pub: txtPub, sub: txtSub } = await waitAndMeasurePair(sA.page, sB.page, {
      expectedWidth: 3840,
      expectedHeight: 2160,
      expectedCodec: "VP9",
      minFps: 8,
      timeoutMs: 14_000,
    });
    assert(
      (await sA.page.evaluate(() => window.__getDisplayMediaCalls)) === 1,
      "Expected 0 restarts during VP9 upgrade",
    );
    assert(
      txtPub?.width === 3840 &&
        txtPub.codec === "VP9" &&
        txtPub.fps >= 7 &&
        txtPub.fps <= 16 &&
        txtSub?.width === 3840,
      `Bad 4K12 VP9: ${JSON.stringify({ txtPub, txtSub })}`,
    );
    report.data.metrics.clean_text_4k12 = { pub: txtPub, sub: txtSub };
    await report.screenshot(sA.page, "03-clean-text-4k12-publisher.png");
    await report.screenshot(sB.page, "04-clean-text-4k12-subscriber.png");

    await sA.page.click('[data-testid="screen-stream-advanced-toggle"]');
    await sA.page.click('[data-testid="screen-stream-preset-retina_qhd"]');
    const { pub: qhdPub } = await waitAndMeasurePair(sA.page, null, {
      expectedWidth: 2560,
      expectedHeight: 1440,
    });
    assert(qhdPub?.width === 2560, `Expected 2560x1440, got ${JSON.stringify(qhdPub)}`);
    await sA.page.click('[data-testid="screen-stream-preset-data_saver"]');
    const { pub: saverPub } = await waitAndMeasurePair(sA.page, null, {
      expectedWidth: 960,
      expectedHeight: 540,
    });
    assert(
      saverPub?.width === 960 && saverPub.kbps <= 1100,
      `Bad Data Saver: ${JSON.stringify(saverPub)}`,
    );
    await sA.page.selectOption('[data-testid="screen-stream-resolution"]', "1080p");
    await sA.page.selectOption('[data-testid="screen-stream-fps"]', "60");
    await sA.page.click('[data-testid="screen-stream-compression-low"]');
    const { pub: fhd60Pub } = await waitAndMeasurePair(sA.page, null, {
      expectedWidth: 1920,
      expectedHeight: 1080,
      timeoutMs: 12_000,
    });
    assert(
      fhd60Pub?.width === 1920 && fhd60Pub.fps >= 42,
      `Bad custom 1080p60: ${JSON.stringify(fhd60Pub)}`,
    );

    await sA.page.click('[data-testid="camera-settings-chevron"]');
    await sA.page.click('[data-testid="camera-stream-preset-active"]');
    await sA.page.click('[data-testid="camera-open-full-settings"]');
    await sA.page.waitForSelector('[data-testid="modal-video-stream-section"]', { timeout: 5_000 });
    await report.screenshot(sA.page, "05-modal-video-settings.png");
    await sA.page.click('[data-testid="modal-stream-target-camera"]');
    await sA.page.waitForSelector('[data-testid="modal-stream-camera-panel"]', { timeout: 5_000 });

    const pickerPage = await sA.context.newPage();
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
              name: "Экран 1",
              kind: "screen",
              thumbnailDataUrl:
                "data:image/svg+xml;base64," +
                btoa(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="210"><rect width="360" height="210" fill="#1e293b"/></svg>',
                ),
              appIconDataUrl: null,
            },
            {
              id: "window:101:0",
              name: "VS Code",
              kind: "window",
              thumbnailDataUrl:
                "data:image/svg+xml;base64," +
                btoa(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="210"><rect width="360" height="210" fill="#0f172a"/></svg>',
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
    await pickerPage.goto(
      `${pathToFileURL(path.join(ROOT, "apps/desktop/src/ui/screen-picker.html"))}?theme=dark`,
    );
    await pickerPage.waitForSelector('.item[data-source-id="window:101:0"]', { timeout: 5_000 });
    assert(
      !(await pickerPage.locator("#presetExtraRow").isVisible()),
      "Desktop picker extra row must be hidden",
    );
    await pickerPage.click('.item[data-source-id="window:101:0"]');
    await pickerPage.click('.preset-chip[data-preset="clean_text"]');
    await report.screenshot(pickerPage, "06-desktop-screen-picker.png");
    await pickerPage.click("#presetMoreBtn");
    await pickerPage.waitForSelector('#presetExtraRow .preset-chip[data-preset="retina_qhd"]', {
      state: "visible",
      timeout: 5_000,
    });
    await pickerPage.click('.preset-chip[data-preset="clean_text"]');
    await pickerPage.click("#shareBtn");
    const picked = await pickerPage.evaluate(() => window.__selectedPayload);
    assert(
      picked?.sourceId === "window:101:0" &&
        picked?.withSystemAudio === true &&
        picked?.presetId === "clean_text",
      `Bad picker payload: ${JSON.stringify(picked)}`,
    );

    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ passed: true, checks: { allPassed: true } });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

async function runNoiseSuppression() {
  const report = new ReportWriter("vcs-noise-suppression", { metrics: {} });
  const tag = Date.now().toString().slice(-6);
  const [alice, bob] = await Promise.all([
    registerApiUser({ email: `ns_alice_${tag}@lsm.local`, displayName: `Алиса Шум ${tag}` }),
    registerApiUser({ email: `ns_bob_${tag}@lsm.local`, displayName: `Боб Шум ${tag}` }),
  ]);
  const slug = (
    await apiJson("/api/v1/meetings", {
      method: "POST",
      token: alice.token,
      body: { title: `Тест шумодава ${tag}` },
    })
  ).data.meeting.inviteSlug;
  await apiJson("/api/v1/conversations/dm", {
    method: "POST",
    token: alice.token,
    body: { targetUserId: bob.user.id },
  });

  const browser = await launchBrowser({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });
  try {
    const sA = await createUserSession(browser, {
      label: "alice",
      viewport: { width: 1366, height: 860 },
      consoleErrors: report.data.consoleErrors,
    });
    const sB = await createUserSession(browser, {
      label: "bob",
      viewport: { width: 1280, height: 800 },
      consoleErrors: report.data.consoleErrors,
    });
    await attachWebRtcProbes(sA.page, { mockAudioWorklet: true });
    await attachWebRtcProbes(sB.page, { mockAudioWorklet: true });
    await Promise.all([
      loginWithToken(sA.page, alice.token, { clearKeys: ["lsm_comms_media_prefs"] }),
      loginWithToken(sB.page, bob.token, { clearKeys: ["lsm_comms_media_prefs"] }),
    ]);

    await sA.page.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "networkidle" });
    await sA.page.getByTestId("prejoin-advanced-audio-video-toggle").click();
    await sA.page.getByTestId("prejoin-noise-suppression-section").waitFor({ timeout: 15_000 });
    await sA.page.getByTestId("prejoin-ns-enhanced").click();
    await sA.page.getByTestId("prejoin-ns-strength").fill("80");
    await sleep(400);
    await report.screenshot(sA.page, "01-prejoin-noise-suppression.png");

    await sA.page.getByTestId("prejoin-join").click();
    await sA.page.getByTestId("toggle-mic").waitFor({ timeout: 20_000 });
    await sleep(2500);

    await sA.page.getByTestId("mic-settings-chevron").click();
    await sA.page.getByTestId("mic-noise-suppression-section").waitFor({ timeout: 5_000 });
    assert(
      (await sA.page.getByTestId("mic-ns-strength").inputValue()) === "80",
      "Expected strength=80 carried from PreJoin",
    );
    await report.screenshot(sA.page, "02-meeting-mic-popover-enhanced.png");

    const wLog = await sA.page.evaluate(() => window.__lsmWorkletLog);
    assert(
      wLog?.created?.some((w) => w.name === "@sapphi-red/web-noise-suppressor/rnnoise"),
      `Missing RNNoise AudioWorklet: ${JSON.stringify(wLog)}`,
    );

    await sA.page.getByTestId("mic-ns-strength").fill("45");
    await sleep(400);
    assert(
      (await sA.page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("lsm_comms_media_prefs") || "{}").noiseSuppression
            ?.strength,
      )) === 45,
      "Strength 45 not persisted",
    );

    const rtp1 = await collectRtpStats(sA.page);
    await sleep(1500);
    const rtp2 = await collectRtpStats(sA.page);
    assert(
      rtp2.audioOutboundBytes > rtp1.audioOutboundBytes,
      "Outbound audio RTP did not grow under DSP",
    );

    for (const m of ["off", "standard", "enhanced"]) {
      await sA.page.getByTestId(`mic-ns-${m}`).click();
      await sleep(250);
      assert(
        (await sA.page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("lsm_comms_media_prefs") || "{}").noiseSuppression
              ?.mode,
        )) === m,
        `Mode ${m} not persisted`,
      );
    }

    await sA.page.getByRole("button", { name: /Все настройки/i }).click();
    await sA.page.getByTestId("modal-noise-suppression-section").waitFor({ timeout: 5_000 });
    await sA.page.getByTestId("modal-ns-strength").fill("75");
    await sleep(300);
    await report.screenshot(sA.page, "03-meeting-full-settings-modal.png");
    await sA.page.keyboard.press("Escape");
    await sA.page.getByTestId("leave-meeting").click();
    await sleep(800);

    await sA.page.goto(WEB_URL, { waitUntil: "networkidle" });
    await sA.page.getByText(`Боб Шум ${tag}`).first().click();
    await sA.page.getByTestId("direct-call-btn").click();
    await sB.page.getByTestId("accept-call-btn").click();
    await Promise.all(
      [sA.page, sB.page].map((p) => p.getByTestId("toggle-mic").waitFor({ timeout: 20_000 })),
    );
    await sleep(2500);
    await sA.page.getByTestId("mic-settings-chevron").click();
    assert(
      (await sA.page.getByTestId("mic-ns-strength").inputValue()) === "75",
      "Strength 75 not persisted to direct call",
    );
    await report.screenshot(sA.page, "04-direct-call-mic-popover.png");

    const d1 = await collectRtpStats(sA.page);
    await sleep(1500);
    const d2 = await collectRtpStats(sA.page);
    assert(
      d2.audioOutboundBytes > d1.audioOutboundBytes && d2.audioInboundBytes > d1.audioInboundBytes,
      "Direct call bidirectional audio RTP failed",
    );
    await sA.page.getByTestId("leave-meeting").click();
    report.save({
      status: "PASSED",
      metrics: {
        meetingDelta: rtp2.audioOutboundBytes - rtp1.audioOutboundBytes,
        directOutDelta: d2.audioOutboundBytes - d1.audioOutboundBytes,
        directInDelta: d2.audioInboundBytes - d1.audioInboundBytes,
      },
    });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

async function assertSpeakingFramesNotClipped(page, label) {
  const frames = page.locator('[data-testid="egress-speaking-frame"]');
  const count = await frames.count();
  assert(count >= 1, `${label}: expected >= 1 speaking frame`);
  for (let i = 0; i < count; i += 1) {
    const info = await frames.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      const clipped = [];
      let p = el.parentElement;
      while (p && p !== document.documentElement) {
        const ps = getComputedStyle(p);
        if ([ps.overflow, ps.overflowX, ps.overflowY].includes("hidden")) {
          const pr = p.getBoundingClientRect();
          if (
            r.left < pr.left - 0.5 ||
            r.top < pr.top - 0.5 ||
            r.right > pr.right + 0.5 ||
            r.bottom > pr.bottom + 0.5
          )
            clipped.push(p.tagName);
        }
        p = p.parentElement;
      }
      return {
        l: r.left,
        t: r.top,
        r: r.right,
        b: r.bottom,
        borders: [
          st.borderTopWidth,
          st.borderRightWidth,
          st.borderBottomWidth,
          st.borderLeftWidth,
        ].map((x) => parseFloat(x) || 0),
        clipped,
      };
    });
    assert(
      info.borders.every((w) => w >= 2),
      `${label}: frame #${i} missing border`,
    );
    assert(
      info.l >= 8 && info.t >= 40 && info.r <= 1272 && info.b <= 712 && !info.clipped.length,
      `${label}: frame #${i} clipped: ${JSON.stringify(info)}`,
    );
  }
}

async function runRecordingStudio() {
  const { RoomServiceClient } = require(
    path.join(ROOT, "apps/api/node_modules/livekit-server-sdk/dist/index.js"),
  );
  const env = readDotEnv();
  const LK_HOST = process.env.LIVEKIT_HOST || "http://localhost:7880";
  const LK_WS = process.env.LIVEKIT_PUBLIC_URL || "ws://localhost:7880";
  const LK_KEY = process.env.LIVEKIT_API_KEY || env.LIVEKIT_API_KEY || "devkey";
  const LK_SEC =
    process.env.LIVEKIT_API_SECRET ||
    env.LIVEKIT_API_SECRET ||
    "devsecret_change_me_in_production_32chars";
  const report = new ReportWriter("vcs-recording-studio");
  const browser = await launchBrowser({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });
  try {
    const demoSess = await createUserSession(browser, {
      label: "demo",
      viewport: { width: 1280, height: 720 },
      consoleErrors: report.data.consoleErrors,
    });
    const dp = demoSess.page;
    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=audio_only&layout=smart`, {
      waitUntil: "networkidle",
    });
    await dp.waitForSelector('[data-testid="egress-gallery-layout"]');
    assert(
      (await dp.locator('[data-testid="egress-participant-tile"]').count()) === 4,
      "Expected 4 audio-only tiles",
    );
    assert(
      (await dp.locator('[data-testid="egress-active-speaker-pill"]').textContent())?.includes(
        "Алексей Смирнов",
      ),
      "Missing speaker pill",
    );
    await assertSpeakingFramesNotClipped(dp, "01-audio-only-grid");
    await report.screenshot(dp, "01-audio-only-grid.png");

    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=screen_share&layout=smart`, {
      waitUntil: "networkidle",
    });
    await dp.waitForSelector('[data-testid="egress-screen-share-layout"]');
    const sb = await dp.locator('[data-testid="egress-screen-stage"]').boundingBox();
    const sbb = await dp.locator('[data-testid="egress-screen-sidebar"]').boundingBox();
    assert(
      sb && sbb && sb.width / 1280 >= 0.75 && sb.x + sb.width <= sbb.x + 1,
      "Bad screen stage layout",
    );
    assert(
      (await dp
        .locator('[data-testid="egress-screen-sidebar"] [data-testid="egress-participant-tile"]')
        .count()) === 4,
      "Expected 4 sidebar tiles",
    );
    assert(
      (await dp
        .locator('[data-testid="egress-screen-sidebar"] [data-testid="egress-participant-tile"]')
        .first()
        .getAttribute("data-participant-identity")) === "user:alex",
      "Expected user:alex first",
    );
    assert(
      (await dp.locator('[data-testid="egress-overflow-badge"]').textContent())?.includes("+2"),
      "Expected +2 overflow",
    );
    await assertSpeakingFramesNotClipped(dp, "02-screen-share-smart");
    await report.screenshot(dp, "02-screen-share-smart.png");

    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=speaker_screen&layout=speaker`, {
      waitUntil: "networkidle",
    });
    const spb = await dp.locator('[data-testid="egress-screen-stage"]').boundingBox();
    assert(spb && spb.width / 1280 >= 0.74, "Expected wide screen stage in speaker mode");
    await assertSpeakingFramesNotClipped(dp, "03-screen-share-speaker");
    await report.screenshot(dp, "03-screen-share-speaker.png");

    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=audio_only&layout=speaker`, {
      waitUntil: "networkidle",
    });
    await dp.waitForSelector('[data-testid="egress-speaker-layout"]');
    assert(
      (await dp
        .locator('[data-testid="egress-speaker-strip"] [data-testid="egress-participant-tile"]')
        .count()) === 3,
      "Expected 3 strip tiles",
    );
    await assertSpeakingFramesNotClipped(dp, "04-active-speaker-no-screen");
    await report.screenshot(dp, "04-active-speaker-no-screen.png");

    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=large_grid&layout=smart`, {
      waitUntil: "networkidle",
    });
    assert(
      (await dp.locator('[data-testid="egress-participant-tile"]').count()) === 16,
      "Expected 16 tiles in large grid",
    );
    assert(
      (await dp.locator('[data-testid="egress-overflow-badge"]').textContent())?.includes("+2"),
      "Expected +2 on 18-user grid",
    );
    await assertSpeakingFramesNotClipped(dp, "05-large-grid-overflow");
    await report.screenshot(dp, "05-large-grid-overflow.png");

    await dp.goto(`${WEB_URL}/egress-recorder?demo=1&scenario=waiting`, {
      waitUntil: "networkidle",
    });
    await dp.waitForSelector('[data-testid="egress-waiting-slate"]');
    await report.screenshot(dp, "06-waiting-slate.png");
    await demoSess.close();

    const uniq = Date.now();
    const host = await registerApiUser({
      email: `rec-e2e-${uniq}@lsm.local`,
      displayName: "Роман Организатор",
    });
    const created = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: host.token,
      body: {
        title: `Тест записи ${uniq}`,
        recordingMode: "audio_video",
        recordingLayout: "speaker",
      },
    });
    assert(
      created.ok && created.data.meeting.recordingLayout === "speaker",
      "Create speaker meeting failed",
    );
    const meeting = created.data.meeting;
    assert(
      (
        await apiJson(`/api/v1/meetings/${meeting.id}`, {
          method: "PATCH",
          token: host.token,
          body: { recordingLayout: "smart" },
        })
      ).data.meeting.recordingLayout === "smart",
      "PATCH recordingLayout failed",
    );

    const hostS = await createUserSession(browser, {
      label: "host",
      viewport: { width: 1280, height: 800 },
    });
    const guestS = await createUserSession(browser, {
      label: "guest",
      viewport: { width: 1024, height: 720 },
    });
    const mediaOff = JSON.stringify({
      audioEnabled: true,
      videoEnabled: false,
      audioInputDeviceId: "",
      videoInputDeviceId: "",
      audioOutputDeviceId: "",
      backgroundEffect: { mode: "none" },
    });
    await loginWithToken(hostS.page, host.token, {
      extraStorage: { lsm_media_config_v1: mediaOff },
    });
    await hostS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await joinViaPreJoin(hostS.page, { cameraOff: true, waitConnected: false });
    await hostS.page.waitForSelector('[data-testid="toggle-recording-btn"]', { timeout: 20_000 });
    await hostS.page.click('[data-testid="toggle-recording-btn"]');
    await hostS.page.waitForSelector('[data-testid="recording-mode-menu"]');
    for (const id of [
      "start-recording-audio-video-btn",
      "start-recording-speaker-btn",
      "start-recording-audio-only-btn",
    ]) {
      assert(await hostS.page.locator(`[data-testid="${id}"]`).isVisible(), `Missing ${id}`);
    }
    await report.screenshot(hostS.page, "09-in-call-recording-menu.png");
    await hostS.page.keyboard.press("Escape");

    await guestS.page.addInitScript(
      (m) => localStorage.setItem("lsm_media_config_v1", m),
      mediaOff,
    );
    await guestS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await joinViaPreJoin(guestS.page, {
      guestName: "Анна Гостья",
      cameraOff: true,
      waitConnected: false,
    });
    await guestS.page.waitForSelector('[data-testid="participant-tile"]', { timeout: 20_000 });

    const recId = "EG_e2e_test";
    const recTok = signLivekitJwt({
      identity: recId,
      roomName: meeting.livekitRoomName,
      name: recId,
      hidden: true,
      recorder: true,
      apiKey: LK_KEY,
      apiSecret: LK_SEC,
    });
    const recS = await createUserSession(browser, {
      label: "recorder",
      viewport: { width: 1280, height: 720 },
      consoleErrors: report.data.consoleErrors,
    });
    const recLogs = [];
    recS.page.on("console", (m) => recLogs.push(m.text()));
    await recS.page.goto(
      `${WEB_URL}/egress-recorder?url=${encodeURIComponent(LK_WS)}&token=${encodeURIComponent(recTok)}&layout=smart`,
      { waitUntil: "domcontentloaded" },
    );
    await recS.page.waitForFunction(
      () => document.querySelectorAll('[data-testid="egress-participant-tile"]').length >= 2,
      { timeout: 20_000 },
    );
    await sleep(400);
    assert(
      recLogs.some((l) => l.trim() === "START_RECORDING"),
      `Missing START_RECORDING: ${JSON.stringify(recLogs)}`,
    );
    assert(
      (await recS.page.locator('[data-testid="egress-participant-tile"]').count()) === 2,
      "Hidden EG_ must be excluded",
    );

    const raiseBtn = hostS.page
      .locator('[data-testid="raise-hand-btn"], button[aria-label*="руку" i]')
      .first();
    if (await raiseBtn.isVisible().catch(() => false)) {
      await raiseBtn.click();
      await recS.page.waitForSelector('[data-testid="egress-raised-hand"]', { timeout: 10_000 });
    }
    await report.screenshot(recS.page, "07-live-livekit-egress-gallery.png");

    await new RoomServiceClient(LK_HOST, LK_KEY, LK_SEC).updateParticipant(
      meeting.livekitRoomName,
      recId,
      { metadata: JSON.stringify({ layout: "speaker" }) },
    );
    await recS.page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="egress-recorder-root"]')
          ?.getAttribute("data-scene-kind") === "speaker",
      { timeout: 10_000 },
    );
    await report.screenshot(recS.page, "08-live-livekit-egress-speaker.png");
    await apiJson(`/api/v1/meetings/${meeting.id}/end`, { method: "POST", token: host.token });

    assert(
      report.data.consoleErrors.length === 0,
      `Errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ passed: true });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

async function runMinimizedCall() {
  const report = new ReportWriter("vcs-minimized-call-pip", { passed: false, steps: {} });
  const stamp = Date.now();
  const alice = await registerApiUser({
    email: `min-alice-${stamp}@lsm.local`,
    displayName: "Алиса Смирнова",
  });
  const bob = await registerApiUser({
    email: `min-bob-${stamp}@lsm.local`,
    displayName: "Борис Иванов",
  });
  assert(
    (
      await apiJson("/api/v1/conversations/dm", {
        method: "POST",
        token: alice.token,
        body: { targetUserId: bob.user.id },
      })
    ).ok,
    "DM failed",
  );
  const meetingTitle = `Ежедневный синк ${stamp % 10000}`;
  assert(
    (
      await apiJson("/api/v1/meetings", {
        method: "POST",
        token: alice.token,
        body: { title: meetingTitle },
      })
    ).ok,
    "Create meeting failed",
  );

  const browser = await launchBrowser({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  });
  const mediaPrefs = (videoEnabled) =>
    JSON.stringify({
      audioEnabled: true,
      videoEnabled,
      audioInputDeviceId: "",
      videoInputDeviceId: "",
      audioOutputDeviceId: "",
      backgroundEffect: { mode: "none" },
    });
  try {
    const dSess = await createUserSession(browser, {
      label: "desktop",
      viewport: { width: 1280, height: 800 },
    });
    const page = dSess.page;
    await attachWebRtcProbes(page, { trackWs: true, mockPiP: true });
    await loginWithToken(page, alice.token, {
      extraStorage: { lsm_comms_media_prefs: mediaPrefs(false) },
    });

    await page.getByTestId("nav-tab-meetings").click();
    await page.getByText(meetingTitle).first().click();
    await page.getByRole("button", { name: /Войти/i }).first().click();
    await page.getByTestId("prejoin-join").click();
    await page.waitForSelector('[data-testid="rtc-status"][data-connection-phase="connected"]', {
      timeout: 20_000,
    });
    const lkBefore = await page.evaluate(() => window.__lsmLiveKitSockets.length);
    assert(lkBefore >= 1, "Expected >=1 LiveKit WS");

    await page.getByTestId("minimize-call-btn").click();
    await page.waitForSelector('[data-testid="minimized-call-header-bar"]', { timeout: 5_000 });
    assert(
      (await page.locator('[data-testid="desktop-call-floating-modal"]').count()) === 0,
      "Unexpected floating modal in audio-only",
    );

    await page.getByTestId("nav-tab-chats").click();
    await page.getByText("Борис Иванов").first().click();
    const pMsg = `Привет из свёрнутого созвона ${stamp % 1000}!`;
    const ci = page
      .locator('input[placeholder*="Написать"], textarea[placeholder*="Написать"]')
      .first();
    await ci.fill(pMsg);
    await ci.press("Enter");
    await page.getByTestId("chat-message-list").getByText(pMsg).waitFor({ timeout: 8_000 });
    await report.screenshot(page, "01-desktop-minimized-header-chat.png");

    await page.getByTestId("nav-tab-meetings").click();
    await page.getByTestId("open-schedule-meeting-modal-btn").click();
    const m2Title = `Новая встреча из созвона ${stamp % 1000}`;
    await page.getByTestId("meeting-modal-title").fill(m2Title);
    await page.getByTestId("meeting-modal-submit").click();
    await page.getByText(m2Title).first().waitFor({ timeout: 8_000 });
    assert(
      (await page.evaluate(() => window.__lsmLiveKitSockets.length)) === lkBefore,
      "LiveKit WS reconnected on minimize/chat",
    );

    await page.getByTestId("minimized-call-cam-btn").click();
    const modal = page.getByTestId("desktop-call-floating-modal");
    await modal.waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForFunction(
      () => {
        const v = document.querySelector('[data-testid="desktop-call-floating-modal"] video');
        return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
      },
      null,
      { timeout: 10_000 },
    );

    const bDrag = await modal.boundingBox();
    const hBox = await page.getByTestId("floating-call-drag-handle").boundingBox();
    await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(hBox.x + hBox.width / 2 - 280, hBox.y + hBox.height / 2 - 200, {
      steps: 8,
    });
    await page.mouse.up();
    const aDrag = await modal.boundingBox();
    assert(
      Math.abs(aDrag.x - bDrag.x) > 180 && Math.abs(aDrag.y - bDrag.y) > 120,
      "Floating modal drag delta too small",
    );

    await page.getByTestId("floating-call-resize-btn").click();
    assert((await modal.boundingBox()).width >= 440, "Expected resized floating width >= 440");
    await page.getByTestId("nav-tab-chats").click();
    await report.screenshot(page, "02-desktop-draggable-video-modal.png");

    await page.getByTestId("floating-call-dismiss-btn").click();
    assert((await modal.count()) === 0, "Expected floating modal dismissed");
    await page.getByTestId("minimized-call-show-video-btn").click();
    await modal.waitFor({ state: "visible", timeout: 5_000 });
    await page.getByTestId("floating-call-expand-btn").click();
    await page.waitForSelector('[data-testid="minimize-call-btn"]', {
      state: "visible",
      timeout: 5_000,
    });
    assert(
      (await page.locator('[data-testid="minimized-call-header-bar"]').count()) === 0,
      "Header bar must hide after expand",
    );
    await page.getByTestId("leave-meeting").click();
    await dSess.close();

    const mSess = await createUserSession(browser, {
      label: "mobile",
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const mp = mSess.page;
    await attachWebRtcProbes(mp, { trackWs: true, mockPiP: true });
    await loginWithToken(mp, alice.token, {
      extraStorage: { lsm_comms_media_prefs: mediaPrefs(true) },
    });
    await mp.getByTestId("mobile-nav-meetings").click();
    await mp.getByText(meetingTitle).first().click();
    await mp
      .getByRole("button", { name: /Войти в ВКС/i })
      .first()
      .click();
    await mp.getByTestId("prejoin-join").click();
    await mp.waitForSelector('[data-testid="rtc-status"][data-connection-phase="connected"]', {
      timeout: 20_000,
    });
    await mp.getByTestId("minimize-call-btn").click();
    await mp.waitForSelector('[data-testid="minimized-call-mobile-bar"]', { timeout: 5_000 });
    const mPip = mp.getByTestId("mobile-call-pip-window");
    await mPip.waitFor({ state: "visible", timeout: 10_000 });
    await mp.waitForFunction(
      () => {
        const v = document.querySelector('[data-testid="mobile-call-pip-window"] video');
        return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
      },
      null,
      { timeout: 10_000 },
    );

    const mb = await mPip.boundingBox();
    const mh = await mp.getByTestId("floating-call-drag-handle").boundingBox();
    await mp.mouse.move(mh.x + mh.width / 2, mh.y + mh.height / 2);
    await mp.mouse.down();
    await mp.mouse.move(mh.x + mh.width / 2 - 140, mh.y + mh.height / 2 - 220, { steps: 8 });
    await mp.mouse.up();
    const ma = await mPip.boundingBox();
    assert(
      Math.abs(ma.x - mb.x) > 80 && Math.abs(ma.y - mb.y) > 120,
      "Mobile PiP drag delta too small",
    );
    await mp.getByTestId("mobile-meeting-back-btn").click();
    await mp.getByTestId("mobile-nav-chats").click();
    await report.screenshot(mp, "03-mobile-minimized-bar-and-pip.png");
    const pipBtn = mp.getByTestId("floating-call-native-pip-btn");
    if ((await pipBtn.count()) > 0) {
      await pipBtn.click();
      await sleep(400);
      assert(
        (await mp.evaluate(() => window.__lsmPipCalls || 0)) >= 1,
        "Expected native requestPictureInPicture call",
      );
    }
    report.save({ passed: true, steps: { desktop: "ok", mobilePip: "ok" } });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

export const suite = {
  id: "vcs-media",
  description:
    "VCS video streaming presets (4K/VP9), RNNoise suppression, Egress recording studio & minimized call PiP",
  cases: {
    "video-streaming": {
      description: "4K/60fps/VP9 hot-switch, Data Saver & Desktop screen picker",
      run: runVideoStreaming,
    },
    "noise-suppression": {
      description: "RNNoise AudioWorklet DSP in meeting & direct 1-on-1 call",
      run: runNoiseSuppression,
    },
    "recording-studio": {
      description: "Egress recorder layouts + live LiveKit hidden recorder & UpdateLayout",
      run: runRecordingStudio,
    },
    "minimized-call": {
      description: "Desktop draggable floating call modal & mobile PiP",
      run: runMinimizedCall,
    },
  },
};
