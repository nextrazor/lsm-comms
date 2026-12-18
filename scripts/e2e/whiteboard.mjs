import {
  API_URL,
  apiJson,
  assert,
  createUserSession,
  launchBrowser,
  ReportWriter,
  registerUserViaUi,
  sleep,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";
import { attachWebRtcProbes, joinViaPreJoin, waitForParticipantCount } from "../lib/webrtc.mjs";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function attachNetworkCdnGuard(page, externalRequests, label) {
  page.on("request", (req) => {
    const rawUrl = req.url();
    if (/^(?:data:|blob:|about:)/i.test(rawUrl)) return;
    try {
      const u = new URL(rawUrl);
      if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname)) {
        externalRequests.push(`[${label}] ${rawUrl}`);
      }
    } catch {
      externalRequests.push(`[${label}] ${rawUrl}`);
    }
  });
}

async function dismissHandoffIfVisible(page) {
  const stayBtn = page.getByTestId("app-handoff-stay-browser-btn");
  if (await stayBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await stayBtn.click();
  }
}

async function waitForMeetingStageOpen(page, label, timeout = 15_000) {
  await page.waitForSelector('[data-testid="meeting-whiteboard-stage"]', { timeout });
  await page.waitForSelector(
    '[data-testid="meeting-whiteboard-stage"] [data-testid="whiteboard-canvas-host"] canvas',
    { timeout },
  );
  assert(
    (await page.locator('[data-testid="meeting-whiteboard-stage"] canvas').count()) >= 1,
    `[${label}] Excalidraw canvas missing in meeting stage`,
  );
}

async function runWhiteboard() {
  const report = new ReportWriter("whiteboard", { passed: false, checks: {} });
  assert((await fetch(`${API_URL}/health`)).ok, "API health check failed");
  const browser = await launchBrowser();
  const ignore = [
    /User-Initiated Abort/,
    /publisher data channel/,
    /Permissions policy violation: unload is not allowed in this document/,
    /Can't call %s on a component that is not yet mounted.*_App/,
  ];
  const externalRequests = [];

  try {
    const [orgS, peerS, guestS] = await Promise.all([
      createUserSession(browser, {
        label: "ORG",
        permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
      createUserSession(browser, {
        label: "PEER",
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
      createUserSession(browser, {
        label: "GUEST",
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
    ]);

    attachNetworkCdnGuard(orgS.page, externalRequests, "ORG");
    attachNetworkCdnGuard(peerS.page, externalRequests, "PEER");
    attachNetworkCdnGuard(guestS.page, externalRequests, "GUEST");
    await Promise.all([orgS.page, peerS.page, guestS.page].map((p) => attachWebRtcProbes(p)));

    const runTag = Date.now();
    const [org, peer] = await Promise.all([
      registerUserViaUi(orgS.page, {
        displayName: "Артём Доска",
        email: `wb_org_${runTag}@company.local`,
        waitSelector: '[data-testid="nav-tab-whiteboards"]',
      }),
      registerUserViaUi(peerS.page, {
        displayName: "Марина Коллега",
        email: `wb_peer_${runTag}@company.local`,
        waitSelector: '[data-testid="nav-tab-whiteboards"]',
      }),
    ]);

    // 1. Standalone «Доски» create + template + sticky note + Postgres persistence after reload
    await orgS.page.getByTestId("nav-tab-whiteboards").click();
    await orgS.page.waitForSelector('[data-testid="whiteboards-panel"]', { timeout: 10_000 });
    await orgS.page.getByTestId("wb-create-btn").click();
    await orgS.page.getByTestId("wb-create-title-input").fill(`E2E Архитектура ${runTag}`);
    await orgS.page.getByTestId("wb-create-tpl-kanban").click();
    const createWbRespP = orgS.page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/whiteboards",
      { timeout: 15_000 },
    );
    await orgS.page.getByTestId("wb-create-submit-btn").click();
    const createdWb = (await (await createWbRespP).json()).whiteboard;
    assert(createdWb?.id && createdWb.slug, "Standalone whiteboard creation failed");

    await orgS.page.waitForSelector('[data-testid="whiteboard-editor-view"]', { timeout: 10_000 });
    await orgS.page.waitForSelector('[data-testid="whiteboard-canvas-host"] canvas', {
      timeout: 15_000,
    });
    const baseCount = createdWb.elementCount;
    assert(baseCount >= 6, `Expected kanban template elements >= 6, got ${baseCount}`);

    await orgS.page.getByTestId("wb-sticky-btn").click();
    await orgS.page.locator('[data-testid^="wb-sticky-color-"]').first().click();

    const persistedAfterSticky = await waitFor(async () => {
      const r = await apiJson(`/api/v1/whiteboards/${createdWb.id}`, { token: org.token });
      return r.ok && (r.data.whiteboard?.elements?.length ?? 0) > baseCount
        ? r.data.whiteboard
        : null;
    }, 10_000);
    assert(persistedAfterSticky, "Sticky note did not sync to server");

    // Create DM before reload so WhiteboardsPanel conversation list includes it
    const dmRes = await apiJson("/api/v1/conversations/dm", {
      method: "POST",
      token: org.token,
      body: { targetUserId: peer.user.id },
    });
    assert(dmRes.ok && dmRes.data.conversation?.id, `DM creation failed: ${dmRes.text}`);
    const dmId = dmRes.data.conversation.id;

    // Wait past server debounce (1.5s) and reload via direct /b/:slug URL to verify DB persistence
    await sleep(2_200);
    await orgS.page.goto(`${WEB_URL}/b/${createdWb.slug}`, { waitUntil: "networkidle" });
    await dismissHandoffIfVisible(orgS.page);
    await orgS.page.waitForSelector('[data-testid="whiteboard-editor-view"]', { timeout: 15_000 });
    await orgS.page.waitForSelector('[data-testid="whiteboard-canvas-host"] canvas', {
      timeout: 15_000,
    });
    report.data.checks.standaloneCreateAndPersistence = {
      pass: true,
      boardId: createdWb.id,
      slug: createdWb.slug,
      elementsCount: persistedAfterSticky.elements.length,
    };

    // 2. Share /b/:slug into DM chat -> PEER clicks link in chat and opens the shared board
    await orgS.page.getByTestId("wb-share-chat-btn").click();
    await orgS.page.waitForSelector('[data-testid="wb-share-modal"]', { timeout: 8_000 });
    await orgS.page.getByTestId(`wb-share-conv-${dmId}`).click();
    const shareResP = orgS.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/whiteboards/${createdWb.id}/share-to-chat`,
      { timeout: 10_000 },
    );
    await orgS.page.getByTestId("wb-share-submit-btn").click();
    assert((await shareResP).ok(), "Share-to-chat API failed");

    await peerS.page.getByTestId("nav-tab-chats").click();
    const dmRow = peerS.page.locator(`[data-testid="conv-item-${dmId}"]`);
    if ((await dmRow.count()) > 0) await dmRow.first().click();
    else await peerS.page.locator("text=Артём Доска").first().click();

    const sharedLink = peerS.page.locator(`a[href*="/b/${createdWb.slug}"]`).first();
    await sharedLink.waitFor({ state: "visible", timeout: 10_000 });
    await sharedLink.click();
    await peerS.page.waitForSelector('[data-testid="whiteboard-editor-view"]', { timeout: 15_000 });
    await peerS.page.waitForSelector('[data-testid="whiteboard-canvas-host"] canvas', {
      timeout: 15_000,
    });
    report.data.checks.shareToChatAndDeepLinkOpen = { pass: true, dmId, slug: createdWb.slug };

    // 3. Create meeting from standalone board -> verify pre-attached board & prejoin screen
    const createMtgFromWbP = orgS.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/whiteboards/${createdWb.id}/create-meeting`,
      { timeout: 10_000 },
    );
    await orgS.page.getByTestId("wb-start-meeting-btn").click();
    const boardMeeting = (await (await createMtgFromWbP).json()).meeting;
    assert(boardMeeting?.id, "create-meeting from whiteboard failed");
    await orgS.page.waitForSelector('[data-testid="prejoin-screen"]', { timeout: 10_000 });
    const preAttached = await apiJson(`/api/v1/meetings/${boardMeeting.id}/whiteboards`, {
      token: org.token,
    });
    assert(
      preAttached.ok && preAttached.data.whiteboards?.some((w) => w.id === createdWb.id),
      "Standalone board was not pre-attached to newly created meeting",
    );
    const backBtn = orgS.page.getByRole("button", { name: "Назад" });
    if (await backBtn.isVisible().catch(() => false)) await backBtn.click();
    report.data.checks.createMeetingFromBoard = { pass: true, meetingId: boardMeeting.id };

    // 4. In-meeting real-time collaboration: Organizer + External Guest
    const mtgRes = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: org.token,
      body: {
        title: `WB Meeting ${runTag}`,
        allowExternalGuests: true,
        lobbyEnabled: false,
      },
    });
    assert(mtgRes.ok && mtgRes.data.meeting?.id, `Meeting create failed: ${mtgRes.text}`);
    const meeting = mtgRes.data.meeting;

    await orgS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await dismissHandoffIfVisible(orgS.page);
    await joinViaPreJoin(orgS.page, { cameraOff: true });
    await Promise.all([
      (async () => {
        await peerS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, {
          waitUntil: "domcontentloaded",
        });
        await dismissHandoffIfVisible(peerS.page);
        await joinViaPreJoin(peerS.page, { cameraOff: true });
      })(),
      (async () => {
        await guestS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, {
          waitUntil: "domcontentloaded",
        });
        await dismissHandoffIfVisible(guestS.page);
        await joinViaPreJoin(guestS.page, { guestName: "Гость Доска", cameraOff: true });
      })(),
    ]);
    await Promise.all(
      [orgS.page, peerS.page, guestS.page].map((p) => waitForParticipantCount(p, 3)),
    );

    await orgS.page.getByTestId("toggle-whiteboard-btn").click();
    await Promise.all([
      waitForMeetingStageOpen(orgS.page, "ORG"),
      waitForMeetingStageOpen(guestS.page, "GUEST"),
    ]);

    const mainBoardsRes = await apiJson(`/api/v1/meetings/${meeting.id}/whiteboards`, {
      token: org.token,
    });
    assert(mainBoardsRes.ok && mainBoardsRes.data.whiteboards?.length === 1, "Main board missing");
    const mainBoardId = mainBoardsRes.data.whiteboards[0].id;

    // Insert Retro template on ORG -> verifies sync on server & GUEST live Socket.IO session
    await orgS.page.getByTestId("wb-templates-btn").click();
    await orgS.page.getByTestId("wb-tpl-retro").click();
    const guestSyncedBoard = await waitFor(async () => {
      const r = await apiJson(`/api/v1/whiteboards/${mainBoardId}?meetingId=${meeting.id}`, {
        token: org.token,
      });
      return r.ok && (r.data.whiteboard?.elements?.length ?? 0) >= 6 ? r.data.whiteboard : null;
    }, 10_000);
    assert(guestSyncedBoard, "In-meeting template delta did not sync");

    // Lock moderation (moderators_only) -> GUEST sees readonly badge & cannot edit via API
    await orgS.page.getByTestId("wb-lock-toggle-btn").click();
    await guestS.page.waitForSelector('[data-testid="wb-readonly-badge"]', { timeout: 10_000 });
    const guestToken = await guestS.page.evaluate(
      () =>
        JSON.parse(sessionStorage.getItem("lsm_comms_active_call_recovery_v1") || "{}")
          .guestChatToken,
    );
    assert(guestToken, "Missing guestChatToken in sessionStorage");
    const blockedUpload = await apiJson(`/api/v1/whiteboards/${mainBoardId}/files`, {
      method: "POST",
      token: guestToken,
      body: { id: "blocked-img", mimeType: "image/png", dataUrl: TINY_PNG_DATA_URL },
    });
    assert(
      blockedUpload.status === 403,
      `Expected 403 for locked guest, got ${blockedUpload.status}`,
    );

    // Follow-me toggle -> GUEST sees wb-follow-banner
    await orgS.page.getByTestId("wb-follow-toggle-btn").click();
    await guestS.page.waitForSelector('[data-testid="wb-follow-banner"]', { timeout: 10_000 });
    await orgS.page.getByTestId("wb-follow-toggle-btn").click();

    // Multiple tabs -> create 2nd tab, verify 2 tabs, then delete 2nd tab
    await orgS.page.getByTestId("wb-new-tab-btn").click();
    await waitFor(
      async () => (await orgS.page.locator('[data-testid^="wb-tab-delete-"]').count()) >= 2,
      10_000,
    );
    const tabsRes = await apiJson(`/api/v1/meetings/${meeting.id}/whiteboards`, {
      token: org.token,
    });
    assert(tabsRes.data.whiteboards?.length === 2, "Expected 2 meeting whiteboard tabs");
    const secondTabId = tabsRes.data.whiteboards.find((b) => b.id !== mainBoardId).id;
    await orgS.page.getByTestId(`wb-tab-delete-${secondTabId}`).click();
    await orgS.page.waitForSelector('[data-testid="wb-confirm-dialog"]', { timeout: 5_000 });
    await orgS.page.getByTestId("wb-confirm-submit").click();
    await waitFor(async () => {
      const r = await apiJson(`/api/v1/meetings/${meeting.id}/whiteboards`, { token: org.token });
      return r.ok && r.data.whiteboards?.length === 1;
    }, 10_000);
    await orgS.page.waitForSelector('[data-testid="call-toast-action"]', { timeout: 5_000 });

    // SeaweedFS S3 image upload + fetch verification + PNG snapshot to meeting chat
    const s3Up = await apiJson(`/api/v1/whiteboards/${mainBoardId}/files`, {
      method: "POST",
      token: org.token,
      body: { id: "e2e-png-1", mimeType: "image/png", dataUrl: TINY_PNG_DATA_URL },
    });
    assert(s3Up.status === 201 && s3Up.data.file?.id === "e2e-png-1", "S3 image upload failed");
    const s3Get = await fetch(`${API_URL}/api/v1/whiteboards/${mainBoardId}/files/e2e-png-1`, {
      headers: { authorization: `Bearer ${guestToken}` },
    });
    assert(
      s3Get.ok && s3Get.headers.get("content-type")?.includes("image/png"),
      "S3 file fetch failed",
    );

    await orgS.page.getByTestId("wb-export-menu-btn").click();
    const snapRespP = orgS.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/whiteboards/${mainBoardId}/snapshot-to-chat`,
      { timeout: 15_000 },
    );
    await orgS.page.getByTestId("wb-snapshot-chat-btn").click();
    assert((await snapRespP).ok(), "Snapshot-to-chat upload failed");

    const chatMsgs = await apiJson(`/api/v1/conversations/${meeting.conversationId}/messages`, {
      token: org.token,
    });
    assert(
      chatMsgs.ok && chatMsgs.data.messages?.some((m) => (m.attachments?.length ?? 0) > 0),
      "Snapshot attachment message missing in meeting conversation",
    );

    report.data.checks.inMeetingCollabLockFollowTabsAndS3 = {
      pass: true,
      mainBoardId,
      elementCount: guestSyncedBoard.elements.length,
    };

    // 5. Breakout Room strict isolation
    const enableBo = await apiJson(`/api/v1/meetings/${meeting.id}/breakouts/enabled`, {
      method: "PATCH",
      token: org.token,
      body: { enabled: true },
    });
    assert(enableBo.ok, "Failed to enable breakouts");
    const createBo = await apiJson(`/api/v1/meetings/${meeting.id}/breakouts`, {
      method: "POST",
      token: org.token,
      body: { roomCount: 1, assignmentMode: "manual" },
    });
    assert(
      createBo.ok && createBo.data.session?.rooms?.[0]?.id,
      "Failed to create breakout session",
    );
    const breakoutRoomId = createBo.data.session.rooms[0].id;
    const openBo = await apiJson(`/api/v1/meetings/${meeting.id}/breakouts/open`, {
      method: "POST",
      token: org.token,
    });
    assert(openBo.ok, "Failed to open breakout room");

    const boWbRes = await apiJson(`/api/v1/meetings/${meeting.id}/whiteboards`, {
      method: "POST",
      token: org.token,
      body: { title: "Зал 1 Секрет", breakoutRoomId, openOnStage: false },
    });
    assert(boWbRes.ok && boWbRes.data.whiteboard?.id, "Failed to create breakout whiteboard");
    const breakoutBoardId = boWbRes.data.whiteboard.id;

    // Guest in Main Room MUST NOT see the breakout board
    const guestMainList = await apiJson(`/api/v1/meetings/${meeting.id}/whiteboards`, {
      token: guestToken,
    });
    assert(
      guestMainList.ok && !guestMainList.data.whiteboards?.some((b) => b.id === breakoutBoardId),
      "Breakout board leaked into main-room board list!",
    );
    const guestFetchBo = await apiJson(
      `/api/v1/whiteboards/${breakoutBoardId}?meetingId=${meeting.id}`,
      { token: guestToken },
    );
    assert(
      guestFetchBo.status === 403,
      `Breakout board must return 403 for main-room guest, got ${guestFetchBo.status}`,
    );
    report.data.checks.breakoutRoomIsolation = { pass: true, breakoutRoomId, breakoutBoardId };

    // 6. End meeting -> verify MeetingDetailsPane + /m/:slug artifacts show main board & hide breakout
    await sleep(2_000);
    const endRes = await apiJson(`/api/v1/meetings/${meeting.id}/end`, {
      method: "POST",
      token: org.token,
    });
    assert(endRes.ok, `End meeting failed: ${endRes.text}`);

    await orgS.page.goto(WEB_URL, { waitUntil: "networkidle" });
    await orgS.page.getByTestId("nav-tab-meetings").click();
    await orgS.page.locator("aside button", { hasText: meeting.title }).first().click();
    await orgS.page.getByTestId("dashboard-whiteboards-tab").click();
    await orgS.page.waitForSelector('[data-testid="artifacts-whiteboards-tab"]', {
      timeout: 10_000,
    });
    await orgS.page.waitForSelector(`[data-testid="artifacts-wb-tab-${mainBoardId}"]`, {
      timeout: 10_000,
    });
    assert(
      (await orgS.page.getByTestId(`artifacts-wb-tab-${breakoutBoardId}`).count()) === 0,
      "Breakout board leaked into MeetingDetailsPane artifacts",
    );

    await guestS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "networkidle" });
    await dismissHandoffIfVisible(guestS.page);
    await guestS.page.waitForSelector('[data-testid="meeting-link-artifacts-page"]', {
      timeout: 15_000,
    });
    await guestS.page.getByTestId("artifacts-tab-whiteboards").click();
    await guestS.page.waitForSelector(`[data-testid="artifacts-wb-tab-${mainBoardId}"]`, {
      timeout: 10_000,
    });
    assert(
      (await guestS.page.getByTestId(`artifacts-wb-tab-${breakoutBoardId}`).count()) === 0,
      "Breakout board leaked into /m/:slug public artifacts",
    );
    report.data.checks.postMeetingArtifacts = { pass: true };

    // 7. Egress Studio demo modes (?demo=whiteboard-smart & ?demo=whiteboard-speaker)
    for (const demoMode of ["whiteboard-smart", "whiteboard-speaker"]) {
      await peerS.page.goto(`${WEB_URL}/egress-recorder?demo=${demoMode}`, {
        waitUntil: "networkidle",
      });
      await peerS.page.waitForSelector('[data-testid="egress-whiteboard-layout"]', {
        timeout: 15_000,
      });
      await peerS.page.waitForSelector('[data-testid="egress-whiteboard-stage"] canvas', {
        timeout: 15_000,
      });
      await peerS.page.waitForSelector('[data-testid="egress-whiteboard-sidebar"]', {
        timeout: 10_000,
      });
      await peerS.page.waitForSelector('[data-testid="egress-whiteboard-pill"]', {
        timeout: 10_000,
      });
    }
    report.data.checks.egressWhiteboardLayouts = { pass: true };

    // 8. Folders, delete confirmation, Undo button in toast, and 30-day Trash with permanent delete now
    await orgS.page.goto(WEB_URL, { waitUntil: "networkidle" });
    await orgS.page.getByTestId("nav-tab-whiteboards").click();
    await orgS.page.waitForSelector('[data-testid="whiteboards-panel"]', { timeout: 10_000 });

    // Create a folder
    await orgS.page.getByTestId("wb-folder-create-btn").click();
    await orgS.page.waitForSelector('[data-testid="wb-folder-modal"]', { timeout: 5_000 });
    await orgS.page.getByTestId("wb-folder-name-input").fill(`E2E Папка ${runTag}`);
    await orgS.page.getByTestId("wb-folder-color-emerald").click();
    const createFolderP = orgS.page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/whiteboard-folders",
      { timeout: 10_000 },
    );
    await orgS.page.getByTestId("wb-folder-submit-btn").click();
    const createdFolder = (await (await createFolderP).json()).folder;
    assert(createdFolder?.id, "Whiteboard folder creation failed");

    // Move createdWb into the new folder and filter by it
    await orgS.page.getByTestId(`wb-move-folder-btn-${createdWb.id}`).click();
    await orgS.page.getByTestId(`wb-move-folder-opt-${createdWb.id}-${createdFolder.id}`).click();
    await orgS.page.waitForSelector(`[data-testid="wb-card-folder-${createdWb.id}"]`, {
      timeout: 8_000,
    });
    await orgS.page.getByTestId(`wb-nav-folder-${createdFolder.id}`).click();
    await orgS.page.waitForSelector(`[data-testid="wb-card-${createdWb.id}"]`, { timeout: 8_000 });

    // Request delete -> cancel in confirmation dialog -> board remains intact
    await orgS.page.getByTestId(`wb-delete-${createdWb.id}`).click();
    await orgS.page.waitForSelector('[data-testid="wb-confirm-dialog"]', { timeout: 5_000 });
    await orgS.page.getByTestId("wb-confirm-cancel").click();
    assert(
      (await orgS.page.getByTestId(`wb-card-${createdWb.id}`).count()) === 1,
      "Board should stay after cancelling deletion",
    );

    // Confirm delete -> board moves to Trash -> click "Отменить" in toast -> restored!
    await orgS.page.getByTestId(`wb-delete-${createdWb.id}`).click();
    await orgS.page.getByTestId("wb-confirm-submit").click();
    await waitFor(
      async () => (await orgS.page.getByTestId(`wb-card-${createdWb.id}`).count()) === 0,
      8_000,
    );
    const undoBtn = orgS.page.getByTestId("workspace-toast-action").last();
    await undoBtn.waitFor({ state: "visible", timeout: 6_000 });
    await undoBtn.click();
    await orgS.page.waitForSelector(`[data-testid="wb-card-${createdWb.id}"]`, { timeout: 8_000 });

    // Delete again -> open Trash -> verify 30-day countdown -> permanent delete now
    await orgS.page.getByTestId(`wb-delete-${createdWb.id}`).click();
    await orgS.page.getByTestId("wb-confirm-submit").click();
    await orgS.page.getByTestId("wb-nav-trash").click();
    await orgS.page.waitForSelector(`[data-testid="wb-trash-card-${createdWb.id}"]`, {
      timeout: 8_000,
    });
    const countdownText = await orgS.page
      .getByTestId(`wb-trash-countdown-${createdWb.id}`)
      .textContent();
    assert(countdownText?.includes("30"), `Expected 30-day trash countdown, got: ${countdownText}`);

    await orgS.page.getByTestId(`wb-delete-permanent-${createdWb.id}`).click();
    await orgS.page.waitForSelector('[data-testid="wb-confirm-dialog"]', { timeout: 5_000 });
    await orgS.page.getByTestId("wb-confirm-submit").click();
    await waitFor(
      async () => (await orgS.page.getByTestId(`wb-trash-card-${createdWb.id}`).count()) === 0,
      8_000,
    );
    const afterPurge = await apiJson(`/api/v1/whiteboards/${createdWb.id}`, { token: org.token });
    assert(
      afterPurge.status === 404,
      `Expected 404 after permanent delete, got ${afterPurge.status}`,
    );

    // Clean up folder
    await orgS.page.getByTestId(`wb-folder-delete-${createdFolder.id}`).click();
    await orgS.page.getByTestId("wb-confirm-submit").click();
    await waitFor(
      async () => (await orgS.page.getByTestId(`wb-nav-folder-${createdFolder.id}`).count()) === 0,
      8_000,
    );
    report.data.checks.foldersConfirmUndoAndTrash = { pass: true, folderId: createdFolder.id };

    assert(
      externalRequests.length === 0,
      `External CDN requests detected: ${externalRequests.join(" | ")}`,
    );
    assert(
      report.data.consoleErrors.length === 0,
      `Console errors detected: ${report.data.consoleErrors.join(" | ")}`,
    );

    report.save({ passed: true, externalRequestsCount: 0 }, "whiteboard-report.json");
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close().catch(() => {});
  }
}

export const suite = {
  id: "whiteboard",
  description:
    "Collaborative Miro/Excalidraw whiteboard: standalone, realtime, S3, breakouts, artifacts, egress",
  cases: {
    whiteboard: {
      description: "Full whiteboard E2E verification with 0 external CDN fetches",
      run: runWhiteboard,
    },
  },
};
