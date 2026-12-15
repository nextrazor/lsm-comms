import { randomBytes } from "node:crypto";
import {
  API_URL,
  apiRaw,
  assert,
  launchBrowser,
  loginWithToken,
  ReportWriter,
  registerApiUser,
  sleep,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";
import { checkOverflow } from "../lib/layout.mjs";
import {
  attachWebRtcProbes,
  collectRtpStats,
  joinViaPreJoin,
  waitForParticipantCount,
  waitForWebRtcMediaFlow,
} from "../lib/webrtc.mjs";

const MOBILE_VP = { width: 390, height: 844 };

async function runCallResilience() {
  const report = new ReportWriter("mobile-call-resilience", { checks: {} });
  const browser = await launchBrowser();
  const aliceCtx = await browser.newContext({
    viewport: MOBILE_VP,
    isMobile: true,
    hasTouch: true,
    permissions: ["microphone", "camera"],
  });
  const bobCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    permissions: ["microphone", "camera"],
  });
  const fallbackCtx = await browser.newContext({
    viewport: MOBILE_VP,
    isMobile: true,
    hasTouch: true,
    permissions: ["microphone", "camera"],
  });

  try {
    const [alice, bob, carol] = await Promise.all([
      registerApiUser({ displayName: "Алиса Мобильная" }),
      registerApiUser({ displayName: "Боб Десктоп" }),
      registerApiUser({ displayName: "Кэрол Чужая" }),
    ]);
    const dmRes = await apiRaw("/api/v1/conversations/dm", {
      method: "POST",
      token: alice.token,
      body: { targetUserId: bob.user.id },
    });
    assert(dmRes.ok, `Create DM failed: ${dmRes.text}`);
    const dmId = dmRes.data.conversation.id;

    // 1. Direct call /rejoin API contract
    const c1 = await apiRaw(`/api/v1/conversations/${dmId}/call`, {
      method: "POST",
      token: alice.token,
      body: { withVideo: false },
    });
    assert(c1.status === 201, `Start call failed: ${c1.text}`);
    const c1Id = c1.data.call.callId;
    const bobRejoin = await apiRaw(`/api/v1/calls/${c1Id}/rejoin`, {
      method: "POST",
      token: bob.token,
    });
    assert(
      bobRejoin.status === 200 && bobRejoin.data.status === "ringing",
      `Bob rejoin bad: ${bobRejoin.text}`,
    );
    assert(
      (await apiRaw(`/api/v1/calls/${c1Id}/rejoin`, { method: "POST", token: carol.token }))
        .status === 403,
      "Carol rejoin expected 403",
    );
    assert(
      (await apiRaw(`/api/v1/calls/${c1Id}/end`, { method: "POST", token: alice.token })).ok,
      "End call 1 failed",
    );
    assert(
      (await apiRaw(`/api/v1/calls/${c1Id}/rejoin`, { method: "POST", token: bob.token }))
        .status === 409,
      "Ended rejoin expected 409",
    );
    report.data.checks.directCallRejoinApi = "passed";

    // 2. Guest lobby admission + /rejoin-guest API contract
    const lobbyMeeting = (
      await apiRaw("/api/v1/meetings", {
        method: "POST",
        token: alice.token,
        body: {
          title: "Mobile Rejoin Guest Meeting",
          lobbyEnabled: true,
          allowExternalGuests: true,
        },
      })
    ).data.meeting;
    const gReq = await apiRaw(`/api/v1/meetings/slug/${lobbyMeeting.inviteSlug}/join-guest`, {
      method: "POST",
      body: { displayName: "Гость Мобильный" },
    });
    assert(gReq.status === 202, `Guest join expected 202, got ${gReq.status}`);
    const { requestId, waitingToken } = gReq.data;
    const lobbyList = await apiRaw(`/api/v1/meetings/${lobbyMeeting.id}/lobby`, {
      token: alice.token,
    });
    assert(
      lobbyList.ok && lobbyList.data.requests.some((r) => r.id === requestId),
      "Lobby request missing",
    );
    assert(
      (
        await apiRaw(`/api/v1/meetings/${lobbyMeeting.id}/lobby/${requestId}/admit`, {
          method: "POST",
          token: alice.token,
        })
      ).ok,
      "Admit failed",
    );

    const statusRes = await apiRaw(
      `/api/v1/meetings/slug/${lobbyMeeting.inviteSlug}/lobby/${requestId}/status?waitingToken=${encodeURIComponent(waitingToken)}`,
    );
    assert(
      statusRes.ok && statusRes.data.status === "admitted",
      `Guest status expected admitted: ${statusRes.text}`,
    );
    const guestSession = statusRes.data.session;
    const guestRejoin = await apiRaw(`/api/v1/meetings/${lobbyMeeting.id}/rejoin-guest`, {
      method: "POST",
      token: guestSession.chatToken,
    });
    assert(
      guestRejoin.status === 200 && guestRejoin.data.participant.id === guestSession.participant.id,
      `Guest rejoin mismatch: ${guestRejoin.text}`,
    );
    await apiRaw(`/api/v1/meetings/${lobbyMeeting.id}/end`, { method: "POST", token: alice.token });
    assert(
      (
        await apiRaw(`/api/v1/meetings/${lobbyMeeting.id}/rejoin-guest`, {
          method: "POST",
          token: guestSession.chatToken,
        })
      ).status === 409,
      "Ended guest rejoin expected 409",
    );
    report.data.checks.guestRejoinApi = "passed";

    // 3. Mobile call session + stale device fallback + wake lock + 4s WS/RTP stability
    const [alicePage, bobPage] = await Promise.all([aliceCtx.newPage(), bobCtx.newPage()]);
    const aliceErrors = [];
    const bobErrors = [];
    alicePage.on("console", (m) => m.type() === "error" && aliceErrors.push(m.text()));
    bobPage.on("console", (m) => m.type() === "error" && bobErrors.push(m.text()));
    alicePage.on("pageerror", (e) => aliceErrors.push(e.message));
    bobPage.on("pageerror", (e) => bobErrors.push(e.message));

    await attachWebRtcProbes(alicePage, {
      trackWs: true,
      trackAudioTracks: true,
      rejectDeviceId: "stale-airpods-999",
      wakeLock: true,
    });
    await attachWebRtcProbes(bobPage);
    await alicePage.addInitScript(() =>
      localStorage.setItem(
        "lsm_comms_media_prefs",
        JSON.stringify({ audioInputDeviceId: "stale-airpods-999" }),
      ),
    );
    await Promise.all([loginWithToken(alicePage, alice.token), loginWithToken(bobPage, bob.token)]);

    await alicePage.getByTestId(`conv-item-${dmId}`).click();
    await alicePage.getByTestId("direct-call-btn").click();
    await bobPage.getByTestId("incoming-call-modal").waitFor({ timeout: 15000 });
    await bobPage.getByTestId("incoming-call-accept-btn").click();
    await Promise.all([
      alicePage.getByTestId("leave-meeting").waitFor({ timeout: 20000 }),
      bobPage.getByTestId("leave-meeting").waitFor({ timeout: 20000 }),
    ]);
    await Promise.all([waitForParticipantCount(alicePage, 2), waitForParticipantCount(bobPage, 2)]);

    assert(
      (await alicePage.getByTestId("toggle-mic").getAttribute("data-active")) === "true",
      "Alice mic expected active after stale device fallback",
    );
    const savedPrefs = await alicePage.evaluate(() =>
      JSON.parse(localStorage.getItem("lsm_comms_media_prefs") || "{}"),
    );
    assert(
      !savedPrefs.audioInputDeviceId,
      `Stale device ID should clear: ${JSON.stringify(savedPrefs)}`,
    );

    await alicePage
      .locator('[data-testid="wake-lock-status"][data-wake-lock-active="true"]')
      .waitFor({ timeout: 10000 });
    assert(
      (await alicePage.getByTestId("wake-lock-status").getAttribute("data-wake-lock-mode")) ===
        "native",
      "Expected native wake lock",
    );
    await alicePage.evaluate(() => window.__lsmSetVisibility("hidden"));
    await sleep(250);
    await alicePage.evaluate(() => window.__lsmSetVisibility("visible"));
    await waitFor(
      () =>
        alicePage.evaluate(
          () =>
            (window.__lsmWakeLockLog?.requests ?? 0) >= 2 &&
            window.__lsmWakeLockLog?.activeSentinels === 1,
        ),
      10000,
    );

    const wsBefore = await alicePage.evaluate(() => (window.__lsmLiveKitSockets || []).length);
    await waitForWebRtcMediaFlow(alicePage, "alice-mobile-call", {
      requireInbound: true,
      timeoutMs: 20000,
    });
    await sleep(4000);
    assert(
      (await alicePage.evaluate(() => (window.__lsmLiveKitSockets || []).length)) === wsBefore,
      "Expected 0 extra WS reconnects during 4s stability",
    );

    for (const tid of ["toggle-mic", "toggle-camera", "leave-meeting", "more-menu-btn"]) {
      const box = await alicePage.getByTestId(tid).boundingBox();
      assert(
        box && box.x >= 0 && box.x + box.width <= 390.5,
        `Button ${tid} clipped on 390px: ${JSON.stringify(box)}`,
      );
    }
    await report.screenshot(alicePage, "01-mobile-call-connected.png");
    report.data.checks.stabilityAndWakeLock = "passed";

    // 4. Audio track loss recovery + manual mute + restart-mic
    const prevTracks = await alicePage.evaluate(() => {
      const tracks = window.__lsmAudioTracks || [];
      for (const t of tracks) {
        t.stop();
        t.dispatchEvent(new Event("ended"));
      }
      return tracks.length;
    });
    await waitFor(
      () =>
        alicePage.evaluate(
          (n) => (window.__lsmAudioTracks || []).slice(n).some((t) => t.readyState === "live"),
          prevTracks,
        ),
      12000,
    );
    await alicePage.getByTestId("toggle-mic").click();
    await waitFor(
      async () =>
        (await alicePage.getByTestId("toggle-mic").getAttribute("data-active")) === "false",
      5000,
    );
    await alicePage.getByTestId("toggle-mic").click();
    await waitFor(
      async () =>
        (await alicePage.getByTestId("toggle-mic").getAttribute("data-active")) === "true",
      5000,
    );
    await alicePage.getByTestId("mic-settings-chevron").click();
    await alicePage.getByTestId("restart-mic-btn").click();
    await sleep(500);
    report.data.checks.micRecovery = "passed";

    // 5. Offline -> reconnect-banner -> online recovery + Jetsam reload recovery
    const cdp = await aliceCtx.newCDPSession(alicePage);
    await cdp.send("Network.enable");
    const setOffline = async (offline) => {
      await cdp.send("Network.emulateNetworkConditions", {
        offline,
        latency: 0,
        downloadThroughput: offline ? 0 : -1,
        uploadThroughput: offline ? 0 : -1,
      });
      await alicePage.evaluate((off) => {
        if (off)
          for (const s of window.__lsmLiveKitSockets || [])
            try {
              s.ws.close(1006, "net drop");
            } catch {}
        window.dispatchEvent(new Event(off ? "offline" : "online"));
      }, offline);
    };
    await setOffline(true);
    await alicePage.getByTestId("reconnect-banner").waitFor({ timeout: 15000 });
    await report.screenshot(alicePage, "02-mobile-call-reconnecting.png");
    const preDrop = await collectRtpStats(alicePage);
    await setOffline(false);
    await alicePage.getByTestId("reconnect-banner").waitFor({ state: "detached", timeout: 25000 });
    await waitForParticipantCount(alicePage, 2, 20000);
    await waitFor(
      async () =>
        (await collectRtpStats(alicePage)).audioOutboundBytes > preDrop.audioOutboundBytes,
      15000,
    );
    await report.screenshot(alicePage, "03-mobile-call-reconnected.png");
    report.data.checks.networkRecovery = "passed";

    let rejoinSeen = false;
    let activeCallId = null;
    alicePage.on("request", (req) => {
      const m = req.url().match(/\/api\/v1\/calls\/([^/]+)\/rejoin$/);
      if (m) {
        rejoinSeen = true;
        activeCallId = m[1];
      }
    });
    await alicePage.reload({ waitUntil: "domcontentloaded" });
    await alicePage.getByTestId("leave-meeting").waitFor({ timeout: 25000 });
    await waitForParticipantCount(alicePage, 2, 20000);
    assert(rejoinSeen && activeCallId, "Expected /calls/:callId/rejoin after mobile reload");
    await alicePage
      .locator('[data-testid="wake-lock-status"][data-wake-lock-active="true"]')
      .waitFor({ timeout: 10000 });
    await waitForWebRtcMediaFlow(alicePage, "alice-post-reload", {
      requireInbound: true,
      timeoutMs: 20000,
    });
    report.data.checks.jetsamReloadRecovery = "passed";

    // 6. Offline while Bob ends call -> online auto-exits + video-fallback wake lock
    await setOffline(true);
    await apiRaw(`/api/v1/calls/${activeCallId}/end`, { method: "POST", token: bob.token });
    await sleep(500);
    await setOffline(false);
    await alicePage.getByTestId("leave-meeting").waitFor({ state: "detached", timeout: 25000 });

    const fbMeeting = (
      await apiRaw("/api/v1/meetings", {
        method: "POST",
        token: alice.token,
        body: { title: "WakeLock Video Fallback Meeting" },
      })
    ).data.meeting;
    const fbPage = await fallbackCtx.newPage();
    await attachWebRtcProbes(fbPage, { wakeLock: true, failWakeLock: true });
    await loginWithToken(fbPage, alice.token);
    await fbPage.goto(`${WEB_URL}/m/${fbMeeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await joinViaPreJoin(fbPage, { waitConnected: true });
    await fbPage.mouse.click(100, 100);
    await fbPage
      .locator('[data-testid="wake-lock-status"][data-wake-lock-mode="video-fallback"]')
      .waitFor({ timeout: 10000 });
    assert(
      await fbPage.evaluate(() =>
        Boolean(
          document.querySelector('[data-testid="wake-lock-video-fallback"]')?.paused === false,
        ),
      ),
      "Video fallback must play",
    );
    await fbPage.getByTestId("leave-meeting").click();
    await fbPage
      .getByTestId("wake-lock-video-fallback")
      .waitFor({ state: "detached", timeout: 10000 });
    await apiRaw(`/api/v1/meetings/${fbMeeting.id}/end`, { method: "POST", token: alice.token });
    report.save({ consoleErrors: { alice: aliceErrors.length, bob: bobErrors.length } });
  } finally {
    await Promise.all(
      [aliceCtx, bobCtx, fallbackCtx, browser].map((x) => x?.close?.().catch(() => {})),
    );
  }
}

async function runPwaPush() {
  const report = new ReportWriter("mobile-pwa-push", { checks: {} });
  const browser = await launchBrowser();
  const mobileCtx = await browser.newContext({
    viewport: MOBILE_VP,
    isMobile: true,
    hasTouch: true,
  });

  try {
    const vapid = await apiRaw("/api/v1/push/vapid-public-key");
    assert(
      vapid.ok && vapid.data?.enabled === true && vapid.data?.publicKey?.length > 40,
      `VAPID failed: ${vapid.text}`,
    );
    const manifest = await (await fetch(`${WEB_URL}/manifest.webmanifest`)).json();
    assert(
      manifest.display === "standalone" && manifest.icons?.length >= 2,
      `Bad manifest: ${JSON.stringify(manifest)}`,
    );
    for (const p of ["/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]) {
      const r = await fetch(`${WEB_URL}${p}`);
      assert(r.ok && (r.headers.get("content-type") || "").includes("image/png"), `Bad icon ${p}`);
    }
    const swText = await (await fetch(`${WEB_URL}/sw.js`)).text();
    for (const k of ["incoming_call", "call_ended", "notificationclick", "pushsubscriptionchange"])
      assert(swText.includes(k), `/sw.js missing ${k}`);

    const [alice, bob] = await Promise.all([
      registerApiUser({ displayName: "Алиса PWA" }),
      registerApiUser({ displayName: "Боб PWA" }),
    ]);
    const p256dh = Buffer.concat([Buffer.from([0x04]), randomBytes(64)]).toString("base64url");
    const subRes = await apiRaw("/api/v1/push/subscriptions", {
      method: "POST",
      token: alice.token,
      body: {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${Date.now()}`,
        keys: { p256dh, auth: randomBytes(16).toString("base64url") },
        deviceLabel: "iPhone Safari PWA",
      },
    });
    assert(
      subRes.status === 201 && subRes.data?.subscription?.id,
      `Subscribe failed: ${subRes.text}`,
    );
    const subId = subRes.data.subscription.id;
    assert(
      (await apiRaw("/api/v1/push/subscriptions", { token: alice.token })).data.subscriptions
        .length === 1,
      "Expected 1 subscription",
    );
    const patchRes = await apiRaw(`/api/v1/push/subscriptions/${subId}`, {
      method: "PATCH",
      token: alice.token,
      body: { privacyHideContent: true, notifyMail: false },
    });
    assert(
      patchRes.ok &&
        patchRes.data.subscription.privacyHideContent === true &&
        patchRes.data.subscription.notifyMail === false,
      "Patch subscription failed",
    );
    const devReg = await apiRaw("/api/v1/devices/token", {
      method: "POST",
      token: alice.token,
      body: {
        platform: "android_realtime",
        token: `android-e2e-${Date.now()}`,
        deviceLabel: "Android E2E",
        appVersion: "0.2.2",
        notifyMail: true,
      },
    });
    assert(
      devReg.status === 201 && devReg.data?.device?.id,
      `Device register failed: ${devReg.text}`,
    );
    const devId = devReg.data.device.id;
    assert(
      (await apiRaw("/api/v1/devices", { token: alice.token })).data?.devices?.some(
        (d) => d.id === devId,
      ),
      "Registered device missing from GET /api/v1/devices",
    );
    const devPatch = await apiRaw(`/api/v1/devices/${devId}`, {
      method: "PATCH",
      token: alice.token,
      body: { notifyMail: false, privacyHideContent: true },
    });
    assert(
      devPatch.ok &&
        devPatch.data?.device?.notifyMail === false &&
        devPatch.data?.device?.privacyHideContent === true,
      "Patch device prefs failed",
    );
    assert(
      (await apiRaw("/api/v1/push/test", { method: "POST", token: alice.token, body: {} })).data
        .result?.attempted >= 1,
      "Test push failed",
    );
    await apiRaw("/api/v1/devices/token", {
      method: "DELETE",
      token: alice.token,
      body: { id: devId },
    });

    const dmId = (
      await apiRaw("/api/v1/conversations/dm", {
        method: "POST",
        token: bob.token,
        body: { targetUserId: alice.user.id },
      })
    ).data.conversation.id;
    await apiRaw(`/api/v1/conversations/${dmId}/messages`, {
      method: "POST",
      token: bob.token,
      body: { content: "Привет PWA!" },
    });
    const callStart = await apiRaw(`/api/v1/conversations/${dmId}/call`, {
      method: "POST",
      token: bob.token,
      body: { withVideo: false },
    });
    await sleep(250);
    await apiRaw(`/api/v1/calls/${callStart.data.call.callId}/end`, {
      method: "POST",
      token: bob.token,
    });

    const page = await mobileCtx.newPage();
    await loginWithToken(page, alice.token);
    await page.getByTestId("mobile-bottom-nav").waitFor({ timeout: 15000 });
    await waitFor(
      () => page.evaluate(async () => Boolean((await navigator.serviceWorker?.ready)?.active)),
      15000,
    );
    await checkOverflow(page, "mobile-chat-list", report.data);
    await report.screenshot(page, "01-mobile-chat-list.png");

    await page.locator('[data-testid="nav-notifications-btn"]:visible').click();
    await page.getByTestId("open-push-settings-btn").click();
    await page.getByTestId("notification-settings-modal").waitFor({ timeout: 10000 });
    await page.getByTestId(`push-device-${subId}`).waitFor({ timeout: 10000 });
    await report.screenshot(page, "02-mobile-push-modal.png");
    await page.getByTestId("notification-settings-modal").locator('[aria-label="Закрыть"]').click();

    await page.getByTestId(`conv-item-${dmId}`).click();
    await page.getByTestId("mobile-chat-back-btn").waitFor({ timeout: 10000 });
    assert(
      (await page.getByTestId("mobile-bottom-nav").count()) === 0,
      "Bottom nav should hide inside mobile chat",
    );
    await checkOverflow(page, "mobile-chat-open", report.data);
    await report.screenshot(page, "03-mobile-chat-open.png");

    await page.getByTestId("mobile-chat-back-btn").click();
    await page.getByTestId("mobile-nav-contacts").click();
    await page.getByTestId("contacts-panel").waitFor({ timeout: 5000 });
    await page.getByTestId("mobile-nav-meetings").click();
    await page.getByTestId("open-schedule-meeting-modal-btn").waitFor({ timeout: 5000 });
    await page.goto(`${WEB_URL}/?openChat=${dmId}`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("mobile-chat-back-btn").waitFor({ timeout: 15000 });

    assert(
      (
        await apiRaw("/api/v1/push/subscriptions", {
          method: "DELETE",
          token: alice.token,
          body: { id: subId },
        })
      ).ok,
      "Delete sub failed",
    );
    assert(
      (await apiRaw("/api/v1/push/subscriptions", { token: alice.token })).data.subscriptions
        .length === 0,
      "Sub not deleted",
    );
    report.save({ apiUrl: API_URL, checks: { pwaPush: "passed" } });
  } finally {
    await mobileCtx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

export const suite = {
  id: "mobile-pwa",
  description:
    "Mobile WebRTC call resilience (rejoin, wake lock, network/audio recovery) & PWA Push UI",
  cases: {
    "call-resilience": {
      description: "Mobile call stability, network/audio recovery, wake lock, /rejoin",
      run: runCallResilience,
    },
    "pwa-push": {
      description: "PWA manifest, SW, VAPID Web Push API, mobile viewport & deep links",
      run: runPwaPush,
    },
  },
};
