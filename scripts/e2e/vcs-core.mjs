import {
  API_URL,
  apiJson,
  assert,
  createUserSession,
  launchBrowser,
  loginWithToken,
  makeTestPng,
  promoteAdmin,
  psql,
  ReportWriter,
  registerApiUser,
  registerUserViaUi,
  signLivekitWebhook,
  sleep,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";
import { startMockPlushkinServer } from "../lib/mocks/plushkin.mjs";
import {
  attachWebRtcProbes,
  collectRtpStats,
  joinViaPreJoin,
  waitForParticipantCount,
} from "../lib/webrtc.mjs";

async function runVerify() {
  const report = new ReportWriter("vcs-verify");
  const testPng = makeTestPng(report.path("test-upload.png"), 320, 180);
  const browser = await launchBrowser();
  try {
    const hostSess = await createUserSession(browser, {
      label: "HOST",
      permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
      consoleErrors: report.data.consoleErrors,
    });
    const guestSess = await createUserSession(browser, {
      label: "GUEST",
      consoleErrors: report.data.consoleErrors,
    });
    const pageHost = hostSess.page;
    const pageGuest = guestSess.page;
    await attachWebRtcProbes(pageHost, { mockScreen: true });
    await attachWebRtcProbes(pageGuest);

    const runTag = Date.now();
    const meetingTitle = `Проверка Phase 1 (${runTag})`;
    await registerUserViaUi(pageHost, {
      displayName: "Роман (Хост)",
      email: `verify_${runTag}@company.local`,
      waitSelector: '[data-testid="nav-tab-meetings"]',
    });
    await pageHost.getByTestId("nav-tab-meetings").click();
    await pageHost.waitForSelector('[data-testid="instant-meeting-btn"]', { timeout: 8_000 });
    await pageHost.getByTestId("open-schedule-meeting-modal-btn").click();
    await pageHost.waitForSelector('[data-testid="meeting-modal"]', { timeout: 5_000 });
    await pageHost.getByTestId("meeting-modal-title").fill(meetingTitle);
    await pageHost.getByTestId("meeting-modal-advanced-toggle").click();
    await pageHost.getByTestId("meeting-modal-section-security-toggle").click();
    await pageHost.getByTestId("meeting-modal-lobby").check();
    await pageHost.getByTestId("meeting-modal-submit").click();
    await pageHost.waitForSelector(`text=${meetingTitle}`, { timeout: 8_000 });
    await pageHost
      .locator("button.cursor-pointer, div.cursor-pointer", { hasText: meetingTitle })
      .first()
      .click();

    const slug = await pageHost.evaluate(async (title) => {
      const r = await fetch("/api/v1/meetings", {
        headers: { authorization: `Bearer ${localStorage.getItem("lsm_comms_token")}` },
      });
      const d = r.ok ? await r.json() : {};
      return d.meetings?.find((m) => m.title === title)?.inviteSlug ?? null;
    }, meetingTitle);
    assert(slug, "Could not extract invite slug");
    report.data.checks.meetingCreated = { pass: true, slug, lobbyEnabled: true };

    await pageHost.getByRole("button", { name: "Войти в ВКС" }).click();
    await pageHost.waitForSelector('[data-testid="prejoin-screen"]', { timeout: 10_000 });
    assert(
      (await pageHost.locator('[data-testid="rtc-status"]').count()) === 0,
      "Host must NOT connect while in Pre-Join",
    );
    await pageHost.waitForFunction(
      () => {
        const v = document.querySelector('[data-testid="prejoin-video"]');
        return Boolean(v && v.videoWidth > 0 && v.videoHeight > 0 && !v.paused);
      },
      { timeout: 10_000 },
    );
    for (const tid of ["prejoin-mic-meter", "prejoin-camera-select", "prejoin-mic-select"])
      await pageHost.waitForSelector(`[data-testid="${tid}"]`);
    await pageHost.getByTestId("prejoin-test-speaker").click();
    await sleep(300);
    await pageHost.getByTestId("bg-mode-blur").click();
    await sleep(1500);
    await pageHost.getByTestId("bg-gallery-toggle").click();
    await pageHost.getByTestId("bg-preset-serious-modern-office").click();
    await sleep(1500);
    const preDims = await pageHost.evaluate(() => {
      const v = document.querySelector('[data-testid="prejoin-video"]');
      return v ? { w: v.videoWidth, h: v.videoHeight, paused: v.paused } : null;
    });
    assert(
      preDims && preDims.w > 0 && preDims.h > 0 && !preDims.paused,
      `Pre-Join video stopped: ${JSON.stringify(preDims)}`,
    );
    await report.screenshot(pageHost, "e2e-prejoin-studio.png");
    report.data.checks.preJoinStudio = { pass: true, privateBeforeJoin: true, videoDims: preDims };

    await pageHost.getByTestId("prejoin-join").click();
    await pageHost.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', {
      timeout: 15_000,
    });
    await pageHost.waitForSelector('[data-testid="participant-count"]:has-text("Участников: 1")', {
      timeout: 10_000,
    });
    await pageHost.waitForSelector('[data-testid="toggle-camera"]:has-text("Камера вкл")', {
      timeout: 10_000,
    });
    await pageHost.waitForSelector('[data-testid="in-call-mic-level"]', { timeout: 10_000 });
    report.data.checks.hostJoinedFromPreJoin = { pass: true };

    await pageGuest.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "networkidle" });
    await pageGuest.waitForFunction(
      () => {
        const v = document.querySelector('[data-testid="prejoin-video"]');
        return Boolean(v && v.videoWidth > 0 && v.videoHeight > 0 && !v.paused);
      },
      { timeout: 10_000 },
    );
    await joinViaPreJoin(pageGuest, { guestName: "Анна", waitConnected: false });
    await pageGuest.waitForSelector('[data-testid="guest-waiting-room"]', { timeout: 10_000 });
    assert(
      (await pageGuest.locator('[data-testid="rtc-status"]').count()) === 0,
      "Guest must NOT connect in lobby",
    );
    await pageHost.waitForSelector('[data-testid="lobby-banner"]:has-text("Анна")', {
      timeout: 10_000,
    });
    await pageHost.getByTestId("lobby-admit-btn").first().click();
    await pageGuest.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', {
      timeout: 15_000,
    });
    await Promise.all([
      waitForParticipantCount(pageHost, 2, 10_000),
      waitForParticipantCount(pageGuest, 2, 10_000),
    ]);
    await pageGuest.waitForSelector('[data-testid="toggle-camera"]:has-text("Камера вкл")', {
      timeout: 10_000,
    });
    report.data.checks.lobbyWaitingAndAdmit = { pass: true };

    await Promise.all(
      [pageHost, pageGuest].map((p) =>
        p.waitForFunction(
          () =>
            [...document.querySelectorAll("video")].filter(
              (v) => v.videoWidth > 0 && v.videoHeight > 0,
            ).length >= 2,
          { timeout: 12_000 },
        ),
      ),
    );
    await sleep(1000);
    const camH = await collectRtpStats(pageHost);
    const camG = await collectRtpStats(pageGuest);
    assert(
      camH.videos.filter((v) => v.w > 0 && v.h > 0).length >= 2 &&
        camG.videos.filter((v) => v.w > 0 && v.h > 0).length >= 2,
      "Expected >=2 active cameras",
    );
    report.data.checks.camerasBidirectional = {
      pass: true,
      hostVideos: camH.videos.length,
      guestVideos: camG.videos.length,
    };

    await pageHost.getByTestId("layout-menu-btn").click();
    await pageHost.waitForSelector('[data-testid="layout-popover"]', { timeout: 5_000 });
    await pageHost.getByTestId("view-mode-speaker").click();
    await pageHost.waitForSelector('[data-testid="speaker-stage"]', { timeout: 5_000 });
    await pageHost.getByTestId("layout-menu-btn").click();
    await pageHost.getByTestId("view-mode-grid").click();

    for (const [chev, pop, list] of [
      ["mic-settings-chevron", "mic-settings-popover", "mic-device-list"],
      ["camera-settings-chevron", "camera-settings-popover", "camera-device-list"],
    ]) {
      await pageHost.getByTestId(chev).click();
      await pageHost.waitForSelector(`[data-testid="${pop}"]`, { timeout: 5_000 });
      await pageHost.waitForSelector(`[data-testid="${list}"]`, { timeout: 5_000 });
      await pageHost.keyboard.press("Escape");
      await pageHost.waitForSelector(`[data-testid="${pop}"]`, {
        state: "detached",
        timeout: 5_000,
      });
    }
    report.data.checks.deviceChevronPopovers = { pass: true };

    await pageGuest.getByTestId("raise-hand-btn").click();
    await pageHost.waitForSelector('[data-testid="raised-hand-badge"]', { timeout: 8_000 });
    report.data.checks.viewModeAndRaiseHand = { pass: true };

    await pageHost.getByTestId("open-media-settings").click();
    await pageHost.waitForSelector('[data-testid="media-effects-modal"]', { timeout: 5_000 });
    await pageHost.getByTestId("media-modal-tab-meeting").click();
    await pageHost.waitForSelector('[data-testid="toggle-lobby-btn"]', { timeout: 5_000 });
    await pageHost.getByTestId("media-modal-tab-devices").click();
    await pageHost.getByTestId("modal-bg-mode-blur").click();
    await sleep(800);
    await pageHost.keyboard.press("Escape");
    await pageHost.waitForSelector('[data-testid="media-effects-modal"]', {
      state: "detached",
      timeout: 5_000,
    });
    report.data.checks.inCallMediaModal = { pass: true };

    await pageHost.getByTestId("toggle-screen").click();
    await pageHost.waitForSelector('[data-testid="screen-share-stage"]', { timeout: 10_000 });
    await pageGuest.waitForSelector('[data-testid="screen-share-stage"]', { timeout: 15_000 });
    await sleep(2500);

    const hostAside = pageHost.locator('[data-lk-theme="default"] aside');
    await pageHost.getByTestId("toggle-chat-btn").click();
    await pageGuest.getByTestId("toggle-chat-btn").click();
    await hostAside.getByPlaceholder("Написать в чат...").fill("Проверка чата от хоста");
    await hostAside.getByPlaceholder("Написать в чат...").press("Enter");
    await pageGuest.waitForSelector("text=Проверка чата от хоста", { timeout: 8_000 });
    await pageGuest.getByPlaceholder("Написать в чат...").fill("Вижу экран и слышу отлично!");
    await pageGuest.getByPlaceholder("Написать в чат...").press("Enter");
    await hostAside.locator("text=Вижу экран и слышу отлично!").waitFor({ timeout: 8_000 });
    report.data.checks.realtimeChat = { pass: true };

    const gCard = hostAside
      .locator("[data-message-id]", { hasText: "Вижу экран и слышу отлично!" })
      .first();
    await gCard.hover();
    await gCard.getByTestId("reply-message-btn").click();
    await hostAside
      .getByPlaceholder("Написать в чат...")
      .fill("Отлично, тестируем ответы и вложения!");
    await hostAside.getByPlaceholder("Написать в чат...").press("Enter");
    await pageGuest.waitForSelector(
      '[data-testid="reply-quote"]:has-text("Вижу экран и слышу отлично!")',
      { timeout: 8_000 },
    );
    report.data.checks.chatReplies = { pass: true };

    await hostAside.getByTestId("chat-file-input").setInputFiles(testPng);
    await pageHost.waitForSelector('[data-testid="attachment-composer-modal"]', { timeout: 5_000 });
    await pageHost.getByTestId("attachment-send-btn").click();
    for (const p of [pageHost, pageGuest]) {
      await p.waitForFunction(
        () =>
          [...document.querySelectorAll('[data-testid="chat-image-thumb"]')].some(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        { timeout: 12_000 },
      );
    }
    await pageGuest.getByTestId("chat-image-thumb").first().click();
    await pageGuest.waitForSelector('[data-testid="chat-lightbox"]', { timeout: 5_000 });
    await pageGuest.keyboard.press("Escape");
    await pageGuest.waitForSelector('[data-testid="chat-lightbox"]', {
      state: "detached",
      timeout: 5_000,
    });
    report.data.checks.chatS3ImageAndLightbox = { pass: true };

    await gCard.hover();
    await gCard.getByTestId("react-picker-btn").click();
    await gCard.getByTestId("react-emoji-👍").click();
    await pageGuest.waitForSelector('[data-testid="reaction-pill"]:has-text("👍")', {
      timeout: 8_000,
    });
    report.data.checks.chatReactions = { pass: true };

    await gCard.hover();
    await gCard.getByTestId("pin-message-btn").click();
    await pageHost.waitForSelector('[data-testid="pin-scope-dialog"]', { timeout: 5_000 });
    await pageHost.getByTestId("pin-for-all-btn").click();
    await Promise.all([
      pageHost.waitForSelector(
        '[data-lk-theme="default"] [data-testid="pinned-bar"]:has-text("Вижу экран и слышу отлично!")',
        { timeout: 8_000 },
      ),
      pageGuest.waitForSelector(
        '[data-testid="pinned-bar"]:has-text("Вижу экран и слышу отлично!")',
        { timeout: 8_000 },
      ),
    ]);
    report.data.checks.chatPinnedMessages = { pass: true };

    await pageHost.getByTestId("toggle-plushkin-btn").click();
    await pageHost.waitForSelector('[data-testid="plushkin-drawer"]', { timeout: 5_000 });
    const agentSel = pageHost.getByTestId("plushkin-agent-select");
    if ((await agentSel.count()) > 0) {
      const val = await agentSel.evaluate(
        (sel) =>
          Array.from(sel.options).find(
            (o) =>
              o.dataset.slug === "mock-assistant" ||
              o.textContent?.includes("(mock-assistant)") ||
              o.textContent?.includes("Mock"),
          )?.value ?? null,
      );
      assert(val, "mock-assistant option not found");
      await agentSel.selectOption(val);
    }
    await pageHost.getByTestId("invite-plushkin-post-btn").click();
    await pageGuest.waitForSelector("text=AI Agent Connector v1", { timeout: 10_000 });
    await pageHost.getByTestId("toggle-plushkin-btn").click();
    report.data.checks.aiAgentConnector = { pass: true };

    const finalH = await collectRtpStats(pageHost);
    const finalG = await collectRtpStats(pageGuest);
    const gScreen = finalG.videos.find((v) => v.inScreenStage);
    assert(
      gScreen && gScreen.w > 0 && gScreen.h > 0 && !gScreen.paused,
      `Guest screen share missing: ${JSON.stringify(finalG.videos)}`,
    );
    assert(
      finalH.audioOutboundBytes > 0 && finalG.audioInboundBytes > 0,
      "Audio host->guest failed",
    );
    assert(
      finalG.audioOutboundBytes > 0 && finalH.audioInboundBytes > 0,
      "Audio guest->host failed",
    );
    assert(
      finalG.audios.length > 0 && finalG.audios.every((a) => !a.paused && !a.muted),
      "Guest <audio> not playing",
    );
    report.data.stats = { host: finalH, guest: finalG };
    report.data.checks.guestSeesScreenShare = {
      pass: true,
      resolution: `${gScreen.w}x${gScreen.h}`,
    };
    report.data.checks.audioBidirectionalRTP = {
      pass: true,
      hostOut: finalH.audioOutboundBytes,
      guestIn: finalG.audioInboundBytes,
      guestOut: finalG.audioOutboundBytes,
      hostIn: finalH.audioInboundBytes,
    };
    await report.screenshot(pageHost, "e2e-host-room.png");
    await report.screenshot(pageGuest, "e2e-guest-room.png");

    await pageHost.getByTestId("leave-meeting").click();
    await pageHost.waitForSelector('[data-testid="instant-meeting-btn"]', { timeout: 10_000 });
    for (const sel of [
      "text=Вижу экран и слышу отлично!",
      '[data-testid="pinned-bar"]',
      '[data-testid="reaction-pill"]:has-text("👍")',
      "text=AI Agent Connector v1",
    ]) {
      await pageHost.waitForSelector(sel, { timeout: 8_000 });
    }
    await pageHost.waitForFunction(
      () => {
        const img = document.querySelector('[data-testid="chat-image-thumb"]');
        return Boolean(img?.complete && img.naturalWidth > 0);
      },
      { timeout: 8_000 },
    );
    await pageHost.getByTestId("dashboard-recordings-tab").click();
    await pageHost.waitForSelector('[data-testid="recordings-panel"]', { timeout: 5_000 });
    report.data.checks.persistentRichChatAndRecordingsTab = { pass: true };

    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ passed: true });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

async function runInCallInvite() {
  const report = new ReportWriter("vcs-in-call-invite");
  const browser = await launchBrowser();
  const ts = Date.now();
  try {
    const [sA, sB, sC] = await Promise.all(
      ["Alice", "Bob", "Charlie"].map((label) =>
        createUserSession(browser, {
          label,
          viewport: { width: 1360, height: 860 },
          consoleErrors: report.data.consoleErrors,
        }),
      ),
    );
    await Promise.all([sA.page, sB.page, sC.page].map((p) => attachWebRtcProbes(p)));
    const [alice, bob, charlie] = await Promise.all([
      registerUserViaUi(sA.page, {
        displayName: `Алиса Созвон ${ts}`,
        email: `alice-incall-${ts}@company.local`,
      }),
      registerUserViaUi(sB.page, {
        displayName: `Боб Приглашённый ${ts}`,
        email: `bob-incall-${ts}@company.local`,
      }),
      registerUserViaUi(sC.page, {
        displayName: `Чарли Третий ${ts}`,
        email: `charlie-incall-${ts}@company.local`,
      }),
    ]);

    const meetingTitle = `Планерка ${ts}`;
    const cRes = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: alice.token,
      body: { title: meetingTitle },
    });
    assert(cRes.ok, `Create meeting failed: ${cRes.status}`);
    const meeting = cRes.data.meeting;

    await sA.page.getByTestId("nav-tab-meetings").click();
    await sA.page.getByText(meetingTitle).first().click();
    await sA.page.getByRole("button", { name: /Войти/i }).first().click();
    await joinViaPreJoin(sA.page);
    await sA.page.waitForSelector('[data-testid="invite-to-call-btn"]', { timeout: 15_000 });

    await sA.page.getByTestId("invite-to-call-btn").click();
    await sA.page.waitForSelector('[data-testid="call-invite-modal"]', { timeout: 5_000 });
    await sA.page.getByTestId("call-invite-search").fill(`Боб Приглашённый ${ts}`);
    await sA.page.getByTestId(`call-invite-user-${bob.user.id}`).click();
    await sA.page.waitForSelector(`[data-testid="ringing-invite-row-${bob.user.id}"]`, {
      timeout: 8_000,
    });
    await report.screenshot(sA.page, "e2e-in-call-invite-modal.png");

    await sB.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    const modalText = await sB.page.getByTestId("incoming-call-modal").textContent();
    assert(
      modalText?.includes("Приглашение в созвон") && modalText?.includes(meetingTitle),
      `Bad modal text: ${modalText}`,
    );
    await report.screenshot(sB.page, "e2e-in-call-incoming-modal.png");

    const active = await apiJson("/api/v1/calls/active", { token: bob.token });
    assert(
      active.data.incomingCalls?.find((c) => c.callId === meeting.id)?.callKind === "meeting",
      "GET /calls/active missing meeting invite",
    );

    await sB.page.getByTestId("accept-call-btn").click();
    await Promise.all([waitForParticipantCount(sA.page, 2), waitForParticipantCount(sB.page, 2)]);
    await sA.page.getByTestId("close-call-invite-modal").click();
    await sleep(2500);

    const stA = await collectRtpStats(sA.page);
    const stB = await collectRtpStats(sB.page);
    assert(
      stA.audioOutboundBytes > 0 &&
        stB.audioInboundBytes > 0 &&
        stB.audioOutboundBytes > 0 &&
        stA.audioInboundBytes > 0,
      "Bidirectional audio failed",
    );
    await report.screenshot(sA.page, "e2e-in-call-joined.png");

    await sB.page.getByTestId("leave-meeting").click();
    await sB.page.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });
    await waitForParticipantCount(sA.page, 1, 10_000);
    assert(
      await sA.page.getByTestId("invite-to-call-btn").isVisible(),
      "Alice should stay in meeting",
    );

    await sA.page.getByTestId("invite-to-call-btn").click();
    await sA.page.getByTestId("call-invite-search").fill(`Чарли Третий ${ts}`);
    await sA.page.getByTestId(`call-invite-user-${charlie.user.id}`).click();
    await sC.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await sC.page.getByTestId("decline-call-btn").click();
    await sC.page.waitForSelector('[data-testid="incoming-call-modal"]', {
      state: "detached",
      timeout: 8_000,
    });
    await sA.page.waitForSelector("text=Отклонил(а) вызов", { timeout: 8_000 });

    await sA.page.getByTestId(`call-invite-user-${charlie.user.id}`).click();
    await sC.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await sA.page.getByTestId(`cancel-invite-${charlie.user.id}`).click();
    await sC.page.waitForSelector('[data-testid="incoming-call-modal"]', {
      state: "detached",
      timeout: 8_000,
    });
    await sA.page.getByTestId("close-call-invite-modal").click();
    await sA.page.getByTestId("leave-meeting").click();
    await sA.page.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 10_000 });

    const dmRes = await apiJson("/api/v1/conversations/dm", {
      method: "POST",
      token: alice.token,
      body: { targetUserId: bob.user.id },
    });
    assert(dmRes.ok, "DM failed");
    await sA.page.getByTestId("nav-tab-chats").click();
    await sA.page.getByText(`Боб Приглашённый ${ts}`).first().click();
    await sA.page.getByTestId("direct-call-btn").click();
    await sB.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await sB.page.getByTestId("accept-call-btn").click();
    await Promise.all([waitForParticipantCount(sA.page, 2), waitForParticipantCount(sB.page, 2)]);

    await sA.page.getByTestId("invite-to-call-btn").click();
    await sA.page.getByTestId("call-invite-search").fill(`Чарли Третий ${ts}`);
    await sA.page.getByTestId(`call-invite-user-${charlie.user.id}`).click();
    await sC.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await sC.page.getByTestId("accept-call-btn").click();
    await Promise.all([
      waitForParticipantCount(sA.page, 3),
      waitForParticipantCount(sB.page, 3),
      waitForParticipantCount(sC.page, 3),
    ]);
    await sA.page.getByTestId("close-call-invite-modal").click();
    await report.screenshot(sA.page, "e2e-in-call-three-way-direct.png");

    await sC.page.getByTestId("leave-meeting").click();
    await waitForParticipantCount(sA.page, 2, 10_000);
    await sA.page.getByTestId("leave-meeting").click();

    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ ok: true, checks: { allPassed: true } });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

async function runCallInvitesPresence() {
  const report = new ReportWriter("vcs-call-invites-presence");
  const mockAgent = await startMockPlushkinServer();
  const ignore = [/ResizeObserver/, /User-Initiated Abort/, /publisher data channel/];
  const browser = await launchBrowser();
  const ts = Date.now();
  let tempAgentId = null;
  let adminToken = null;

  const isUnoccluded = (page, sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(top && (top === el || el.contains(top)));
    }, sel);

  try {
    const [sA, sB, sC] = await Promise.all(
      ["Alice", "Bob", "Charlie"].map((label) =>
        createUserSession(browser, {
          label,
          consoleErrors: report.data.consoleErrors,
          ignoreConsolePatterns: ignore,
        }),
      ),
    );
    const [alice, bob, charlie] = await Promise.all([
      registerApiUser({ displayName: `Алиса Фикс ${ts}`, email: `alice-fix-${ts}@company.local` }),
      registerApiUser({ displayName: `Боб Фикс ${ts}`, email: `bob-fix-${ts}@company.local` }),
      registerApiUser({
        displayName: `Чарли Фикс ${ts}`,
        email: `charlie-fix-${ts}@company.local`,
      }),
    ]);
    await Promise.all([
      loginWithToken(sA.page, alice.token, {
        waitSelector: '[data-testid="nav-tab-chats"]',
        extraStorage: { lsm_comms_user: alice.user },
      }),
      loginWithToken(sB.page, bob.token, {
        waitSelector: '[data-testid="nav-tab-chats"]',
        extraStorage: { lsm_comms_user: bob.user },
      }),
      loginWithToken(sC.page, charlie.token, {
        waitSelector: '[data-testid="nav-tab-chats"]',
        extraStorage: { lsm_comms_user: charlie.user },
      }),
    ]);

    const svc = await registerApiUser({
      displayName: `Admin Svc ${ts}`,
      email: `admin-svc-${ts}@company.local`,
    });
    promoteAdmin(svc.user.id);
    const svcLogin = await apiJson("/api/v1/auth/login", {
      method: "POST",
      body: { email: svc.email, password: svc.password },
    });
    assert(svcLogin.ok, "Service admin login failed");
    adminToken = svcLogin.data.token;

    const agentRes = await apiJson("/api/v1/agents", {
      method: "POST",
      token: adminToken,
      body: {
        slug: `plushkin-e2e-${ts}`,
        displayName: `Плюшкин E2E ${ts}`,
        webhookUrl: mockAgent.webhookUrl,
        webhookSecret: "e2e_test_secret_1234567890",
        capabilities: [
          "voice_listen",
          "voice_speak",
          "chat_read",
          "chat_write",
          "recording_read",
          "room_control",
        ],
        defaultMode: "active_voice",
      },
    });
    assert(agentRes.status === 201 && agentRes.data?.agent?.id, "Register test agent failed");
    tempAgentId = agentRes.data.agent.id;

    // CHECK 3: 1-1 Call Plushkin + Both in_call presence + LiveKit webhook presence + External guest
    const dmRes = await apiJson("/api/v1/conversations/dm", {
      method: "POST",
      token: alice.token,
      body: { targetUserId: bob.user.id },
    });
    assert(dmRes.ok, "Create DM failed");
    await sA.page.getByTestId("nav-tab-chats").click();
    await sA.page.getByText(bob.user.displayName).first().click();
    const callRespP = sA.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${dmRes.data.conversation.id}/call`,
      { timeout: 10_000 },
    );
    await sA.page.getByTestId("direct-call-btn").click();
    const directCallId = (await (await callRespP).json())?.call?.callId;
    assert(directCallId, "Missing directCallId");

    await sB.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    await sB.page.getByTestId("accept-call-btn").click();
    await Promise.all([waitForParticipantCount(sA.page, 2), waitForParticipantCount(sB.page, 2)]);

    const bothInCall = await waitFor(async () => {
      const p =
        (await apiJson("/api/v1/users/presence", { token: charlie.token })).data?.presences || [];
      return (
        p.find((x) => x.userId === alice.user.id)?.status === "in_call" &&
        p.find((x) => x.userId === bob.user.id)?.status === "in_call"
      );
    }, 10_000);
    assert(bothInCall, "Both Alice & Bob must show in_call");

    await sC.page.getByTestId("nav-tab-contacts").click();
    assert(
      (await sC.page
        .getByTestId(`contact-presence-${alice.user.id}`)
        .getAttribute("data-presence")) === "in_call",
      "Alice presence UI mismatch",
    );
    assert(
      (await sC.page
        .getByTestId(`contact-presence-${bob.user.id}`)
        .getAttribute("data-presence")) === "in_call",
      "Bob presence UI mismatch",
    );

    await sB.page.getByTestId("toggle-plushkin-btn").click();
    await sB.page.getByTestId("plushkin-agent-select").selectOption(tempAgentId);
    const invP = sB.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && /\/agents\/.+\/invite$/.test(new URL(r.url()).pathname),
      { timeout: 10_000 },
    );
    await sB.page.getByTestId("invite-plushkin-active-btn").click();
    assert((await invP).ok(), "Bob inviting Plushkin failed");
    await sB.page.waitForSelector('[data-testid="disconnect-plushkin-btn"]', { timeout: 10_000 });
    await report.screenshot(sB.page, "04-plushkin-in-1on1-call.png");

    await sA.page.getByTestId("toggle-plushkin-btn").click();
    await sA.page.getByTestId("switch-mode-post-btn").click();
    await waitFor(
      () =>
        mockAgent.state.webhookEvents.some(
          (e) =>
            e.body?.event === "agent.session.requested" ||
            e.body?.event === "agent.mode_changed" ||
            e.body?.event === "agent.invited",
        ),
      8_000,
    );

    const lkRoom = psql(`SELECT livekit_room_name FROM call_sessions WHERE id='${directCallId}';`);
    assert(lkRoom, "Missing livekit_room_name");
    const eve = await registerApiUser({
      displayName: `Ева LiveKit ${ts}`,
      email: `eve-lk-${ts}@company.local`,
    });
    const sendLkHook = (event) => {
      const body = JSON.stringify({
        event,
        room: { name: lkRoom },
        participant: { identity: `user:${eve.user.id}` },
      });
      return fetch(`${API_URL}/api/v1/webhooks/livekit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/webhook+json",
          Authorization: signLivekitWebhook(body),
        },
        body,
      });
    };
    assert((await sendLkHook("participant_joined")).ok, "LiveKit join webhook failed");
    assert(
      (await apiJson("/api/v1/users/presence", { token: alice.token })).data.presences.find(
        (p) => p.userId === eve.user.id,
      )?.status === "in_call",
      "Eve must be in_call",
    );
    await sendLkHook("participant_left");
    assert(
      (await apiJson("/api/v1/users/presence", { token: alice.token })).data.presences.find(
        (p) => p.userId === eve.user.id,
      )?.status === "offline",
      "Eve must return offline",
    );

    await apiJson(`/api/v1/calls/${directCallId}/end`, { method: "POST", token: alice.token });
    await sA.page
      .getByTestId("leave-meeting")
      .click({ timeout: 1500 })
      .catch(() => {});
    await sB.page
      .getByTestId("leave-meeting")
      .click({ timeout: 1500 })
      .catch(() => {});
    assert(
      psql(
        `SELECT count(*) FROM ai_agent_sessions WHERE call_session_id='${directCallId}' AND status != 'disconnected';`,
      ) === "0",
      "Active agent sessions remained after end",
    );

    const extInv = await apiJson("/api/v1/conversations/external-invites", {
      method: "POST",
      token: alice.token,
      body: { label: `Внешний тест ${ts}` },
    });
    const extAcc = await apiJson(
      `/api/v1/conversations/external-invites/${extInv.data.invite.token}/accept`,
      {
        method: "POST",
        body: {
          displayName: `Гость Внешний ${ts}`,
          email: `guest-ext-${ts}@external.example`,
          password: "TestPassword123!",
        },
      },
    );
    assert(extAcc.ok, "External accept failed");
    const guestSess = await createUserSession(browser, {
      label: "EXT_GUEST",
      viewport: { width: 1280, height: 800 },
    });
    await loginWithToken(guestSess.page, extAcc.data.token, {
      waitSelector: '[data-testid="nav-tab-chats"]',
      extraStorage: { lsm_comms_user: extAcc.data.user },
    });
    assert(
      await waitFor(
        async () =>
          (await apiJson("/api/v1/users/presence", { token: alice.token })).data.presences.find(
            (p) => p.userId === extAcc.data.user.id,
          )?.status === "online",
        8_000,
      ),
      "External guest must appear online",
    );
    await sA.page.getByTestId("nav-tab-chats").click();
    await sA.page.getByText(extAcc.data.user.displayName).first().click();
    await sA.page.getByTestId("direct-call-btn").click();
    await guestSess.page.waitForSelector('[data-testid="incoming-call-modal"]', {
      timeout: 10_000,
    });
    await guestSess.page.getByTestId("accept-call-btn").click();
    await Promise.all([
      waitForParticipantCount(sA.page, 2),
      waitForParticipantCount(guestSess.page, 2),
    ]);
    assert(
      await waitFor(async () => {
        const l = (await apiJson("/api/v1/users/presence", { token: alice.token })).data.presences;
        return (
          l.find((p) => p.userId === alice.user.id)?.status === "in_call" &&
          l.find((p) => p.userId === extAcc.data.user.id)?.status === "in_call"
        );
      }, 10_000),
      "Alice and external guest must both show in_call",
    );
    await sA.page.getByTestId("leave-meeting").click();
    await guestSess.page
      .getByTestId("leave-meeting")
      .click({ timeout: 1500 })
      .catch(() => {});
    await guestSess.close();
    report.data.checks.oneToOnePresenceAndExternalGuest = { pass: true };

    // CHECK 4: Ringing on PATCH /meetings/:id, PreJoin occlusion, Call-Waiting, Toast, Group add member, Notification Center
    const meetA = (
      await apiJson("/api/v1/meetings", {
        method: "POST",
        token: alice.token,
        body: { title: `Встреча А Дозвон ${ts}` },
      })
    ).data.meeting;
    const meetB = (
      await apiJson("/api/v1/meetings", {
        method: "POST",
        token: bob.token,
        body: { title: `Встреча Б PreJoin ${ts}` },
      })
    ).data.meeting;
    await sA.page.getByTestId("nav-tab-meetings").click();
    await sA.page.getByText(meetA.title).first().click();
    await sA.page.getByRole("button", { name: /Войти/i }).first().click();
    await joinViaPreJoin(sA.page, { waitConnected: false });
    await sA.page.waitForSelector('[data-testid="invite-to-call-btn"]', { timeout: 15_000 });

    await sB.page.getByTestId("nav-tab-meetings").click();
    await sB.page.getByText(meetB.title).first().click();
    await sB.page.getByRole("button", { name: /Войти/i }).first().click();
    await sB.page.waitForSelector('[data-testid="prejoin-join"]', { timeout: 10_000 });

    assert(
      (
        await apiJson(`/api/v1/meetings/${meetA.id}`, {
          method: "PATCH",
          token: alice.token,
          body: { participantIds: [bob.user.id] },
        })
      ).ok,
      "PATCH add Bob failed",
    );
    await sB.page.waitForSelector('[data-testid="incoming-call-modal"]', { timeout: 10_000 });
    assert(
      await isUnoccluded(sB.page, '[data-testid="accept-call-btn"]'),
      "Incoming modal occluded on PreJoin",
    );
    await sB.page.getByTestId("decline-call-btn").click();
    await sB.page.getByTestId("prejoin-join").click();
    await sB.page.waitForSelector('[data-testid="participant-count"]', { timeout: 15_000 });

    assert(
      (
        await apiJson(`/api/v1/calls/${meetA.id}/invite`, {
          method: "POST",
          token: alice.token,
          body: { userIds: [bob.user.id] },
        })
      ).ok,
      "In-call invite failed",
    );
    await sB.page.waitForSelector('[data-testid="incoming-call-waiting-banner"]', {
      timeout: 10_000,
    });
    assert(
      await isUnoccluded(sB.page, '[data-testid="accept-call-btn"]'),
      "Call-Waiting modal occluded above MeetingRoom",
    );
    await sleep(350);
    await report.screenshot(sB.page, "05-call-waiting-above-meeting.png");

    await sB.page.getByTestId("accept-call-btn").click();
    await Promise.all([waitForParticipantCount(sA.page, 2), waitForParticipantCount(sB.page, 2)]);

    const dmCB = (
      await apiJson("/api/v1/conversations/dm", {
        method: "POST",
        token: charlie.token,
        body: { targetUserId: bob.user.id },
      })
    ).data.conversation.id;
    await apiJson(`/api/v1/conversations/${dmCB}/messages`, {
      method: "POST",
      token: charlie.token,
      body: { content: "Важное сообщение поверх звонка!" },
    });
    await sB.page.waitForSelector('[data-testid="message-notification-toast"]', {
      timeout: 10_000,
    });
    assert(
      await isUnoccluded(sB.page, '[data-testid="message-notification-toast"]'),
      "Toast occluded above MeetingRoom",
    );
    await sleep(350);
    await report.screenshot(sB.page, "06-toast-above-fullscreen-meeting.png");

    await sA.page.getByTestId("leave-meeting").click();
    await sB.page.getByTestId("leave-meeting").click();
    const grpId = (
      await apiJson("/api/v1/conversations/groups", {
        method: "POST",
        token: alice.token,
        body: { title: `Группа Созвон ${ts}`, memberIds: [bob.user.id] },
      })
    ).data.conversation.id;
    await sA.page.getByTestId("nav-tab-chats").click();
    await sA.page.getByText(`Группа Созвон ${ts}`).first().click();
    const gCallP = sA.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${grpId}/video-chat/start`,
      { timeout: 10_000 },
    );
    await sA.page.getByTestId("direct-call-btn").click();
    const gStartJson = await (await gCallP).json();
    assert(gStartJson?.videoChat?.withVideo === false, "Group audio call must start audio-only");
    await sleep(400);
    assert(
      (await sB.page.locator('[data-testid="incoming-call-modal"]').count()) === 0,
      "Drop-in group audio chat must not ring existing members",
    );
    await sB.page.getByTestId("nav-tab-chats").click();
    await sB.page.getByText(`Группа Созвон ${ts}`).first().click();
    await sB.page.getByTestId("group-video-chat-join-btn").click();
    await waitForParticipantCount(sA.page, 2);

    assert(
      (
        await apiJson(`/api/v1/conversations/${grpId}/members`, {
          method: "POST",
          token: alice.token,
          body: { userIds: [charlie.user.id] },
        })
      ).ok,
      "Add group member failed",
    );
    await sleep(400);
    assert(
      (await sC.page.locator('[data-testid="incoming-call-modal"]').count()) === 0,
      "Newly added group member must not be rung by an active drop-in group video chat",
    );
    await apiJson(`/api/v1/conversations/${grpId}/video-chat/end`, {
      method: "POST",
      token: alice.token,
    });

    await sC.page.locator('[data-testid="nav-notifications-btn"]:visible').first().click();
    await sC.page.waitForSelector('[data-testid="notification-center-popover"]', {
      timeout: 8_000,
    });
    const notifTxt = await sC.page.getByTestId("notification-center-popover").textContent();
    assert(
      notifTxt && /(Пропущенный|Вас добавили|Группа)/.test(notifTxt),
      `Missing notifications: ${notifTxt}`,
    );
    await report.screenshot(sC.page, "07-notification-center.png");
    await sC.page
      .getByTestId("notifications-mark-all-read-btn")
      .click()
      .catch(() => {});

    report.data.checks.inCallInviteAndNotifications = { pass: true };
    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ ok: true });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    if (tempAgentId && adminToken)
      await apiJson(`/api/v1/admin/agents/${tempAgentId}`, {
        method: "DELETE",
        token: adminToken,
      }).catch(() => {});
    await mockAgent.close().catch(() => {});
    await browser.close();
  }
}

async function runClownMask() {
  const report = new ReportWriter("vcs-clown-mask");
  const browser = await launchBrowser();
  const runTag = Date.now();
  try {
    const adminSess = await createUserSession(browser, {
      label: "ADMIN",
      consoleErrors: report.data.consoleErrors,
    });
    const admin = await registerUserViaUi(adminSess.page, {
      displayName: "Роман (Админ)",
      email: `clown_admin_${runTag}@company.local`,
    });
    promoteAdmin(admin.email);
    await adminSess.page.reload({ waitUntil: "networkidle" });

    const meetingTitle = `Ретро UX (${runTag})`;
    await adminSess.page.getByTestId("nav-tab-meetings").click();
    await adminSess.page.getByTestId("open-schedule-meeting-modal-btn").click();
    await adminSess.page.getByTestId("meeting-modal-title").fill(meetingTitle);
    await adminSess.page.getByTestId("meeting-modal-submit").click();
    await adminSess.page.waitForSelector(`text=${meetingTitle}`, { timeout: 8_000 });
    await adminSess.page
      .locator("button.cursor-pointer, div.cursor-pointer", { hasText: meetingTitle })
      .first()
      .click();
    const slug = await adminSess.page.evaluate(async (title) => {
      const r = await fetch("/api/v1/meetings", {
        headers: { authorization: `Bearer ${localStorage.getItem("lsm_comms_token")}` },
      });
      const d = r.ok ? await r.json() : {};
      return d.meetings?.find((m) => m.title === title)?.inviteSlug ?? null;
    }, meetingTitle);
    assert(slug, "Could not extract slug");

    await adminSess.page.getByRole("button", { name: "Войти в ВКС" }).click();
    await joinViaPreJoin(adminSess.page);
    await waitForParticipantCount(adminSess.page, 1);

    const guestPages = [];
    const guestSessions = [];
    for (let i = 1; i <= 4; i += 1) {
      const gs = await createUserSession(browser, {
        label: `GUEST_${i}`,
        viewport: { width: 1280, height: 720 },
        consoleErrors: report.data.consoleErrors,
      });
      guestSessions.push(gs);
      await gs.page.goto(`${WEB_URL}/m/${slug}`, { waitUntil: "networkidle" });
      await joinViaPreJoin(gs.page, { guestName: `Участник ${i}` });
      guestPages.push(gs.page);
    }

    await waitForParticipantCount(adminSess.page, 5, 25_000);
    await adminSess.page.waitForSelector('[data-testid="call-toast-stack"]', { timeout: 8_000 });

    await guestPages[0].getByTestId("call-reactions-btn").click();
    await guestPages[0].getByTestId("call-react-🔥").click();
    await adminSess.page.waitForSelector('[data-testid="floating-reaction"]:has-text("🔥")', {
      timeout: 8_000,
    });

    for (const gp of guestPages) {
      await gp.getByTestId("call-reactions-btn").click();
      await gp.getByTestId("call-react-🤡").click();
      await sleep(300);
    }

    const maskSel = `[data-testid="clown-mask-overlay"][data-target-identity="user:${admin.user.id}"]`;
    await adminSess.page.waitForSelector(maskSel, { timeout: 15_000 });
    await adminSess.page.waitForSelector('[data-testid="clown-mask-badge"]', { timeout: 10_000 });
    await adminSess.page.waitForSelector('[data-testid="call-toast"]:has-text("🤡")', {
      timeout: 10_000,
    });
    await sleep(600);

    const px = await adminSess.page.evaluate((s) => {
      const c = document.querySelector(s);
      if (!(c instanceof HTMLCanvasElement) || !c.width || !c.height) return { ok: false };
      const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let nonTrans = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 10) nonTrans += 1;
      return { ok: nonTrans > 500, nonTrans };
    }, maskSel);
    assert(px.ok, `Expected clown mask canvas pixels > 500, got ${JSON.stringify(px)}`);

    await guestPages[1].getByTestId("call-reactions-btn").click();
    await guestPages[1].getByTestId("call-react-🎉").click();
    await adminSess.page.waitForSelector('[data-testid="floating-reaction"]:has-text("🎉")', {
      timeout: 5_000,
    });
    await report.screenshot(adminSess.page, "e2e-call-clown-easter-egg.png");

    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join("; ")}`,
    );
    report.save({ passed: true, checks: { clownMaskEasterEgg5Peers: { pass: true, ...px } } });
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close();
  }
}

export const suite = {
  id: "vcs-core",
  description:
    "Core VCS meeting flow, lobby, screen share, in-call invites, presence & 5+ clown mask",
  cases: {
    verify: {
      description: "Phase 1 full VCS + lobby + PreJoin + screen share + rich chat + mock AI",
      run: runVerify,
    },
    "in-call-invite": {
      description: "In-call invite, decline/cancel & 1-on-1 expanded to 3-way",
      run: runInCallInvite,
    },
    "call-invites-presence": {
      description: "1-1 Plushkin, LiveKit presence, Call-Waiting & Notification Center",
      run: runCallInvitesPresence,
    },
    "clown-mask": {
      description: "5-peer floating reactions & 🤡 clown mask Easter egg",
      run: runClownMask,
    },
  },
};
