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
} from "../lib/e2e.mjs";
import {
  attachWebRtcProbes,
  joinViaPreJoin,
  waitForParticipantCount,
  waitForWebRtcMediaFlow,
} from "../lib/webrtc.mjs";

async function waitForSwitchSettled(page, { expectRoom = null, timeout = 25_000 } = {}) {
  await page.waitForSelector('[data-testid="breakout-switching-overlay"]', {
    state: "detached",
    timeout,
  });
  await page.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', { timeout });
  if (expectRoom === null) {
    await page.waitForSelector('[data-testid="breakout-active-banner"]', {
      state: "detached",
      timeout,
    });
  } else {
    await page.waitForSelector('[data-testid="breakout-active-banner"]', { timeout });
    await page.waitForFunction(
      (name) =>
        Boolean(
          document
            .querySelector('[data-testid="breakout-active-banner"]')
            ?.textContent?.includes(name),
        ),
      expectRoom,
      { timeout },
    );
  }
}

async function openBreakoutPanel(page) {
  if ((await page.getByTestId("breakout-rooms-panel").count()) === 0) {
    await page.getByTestId("toggle-breakouts-btn").click();
    await page.waitForSelector('[data-testid="breakout-rooms-panel"]', { timeout: 8_000 });
  }
}

async function runBreakouts() {
  const report = new ReportWriter("vcs-breakouts", { passed: false, stats: {} });
  assert((await fetch(`${API_URL}/health`)).ok, "API health check failed");
  const browser = await launchBrowser();
  const ignore = [/User-Initiated Abort/, /publisher data channel/];

  try {
    const [orgS, modS, memS, guestS] = await Promise.all([
      createUserSession(browser, {
        label: "ORGANIZER",
        permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
      createUserSession(browser, {
        label: "MODERATOR",
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
      createUserSession(browser, {
        label: "MEMBER",
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
      createUserSession(browser, {
        label: "GUEST",
        consoleErrors: report.data.consoleErrors,
        ignoreConsolePatterns: ignore,
      }),
    ]);
    await Promise.all(
      [orgS.page, modS.page, memS.page, guestS.page].map((p) => attachWebRtcProbes(p)),
    );

    const runTag = Date.now();
    const [organizer, moderator, member] = await Promise.all([
      registerUserViaUi(orgS.page, {
        displayName: "Олег Организатор",
        email: `bo_org_${runTag}@company.local`,
        waitSelector: '[data-testid="nav-tab-meetings"]',
      }),
      registerUserViaUi(modS.page, {
        displayName: "Мария Модератор",
        email: `bo_mod_${runTag}@company.local`,
        waitSelector: '[data-testid="nav-tab-meetings"]',
      }),
      registerUserViaUi(memS.page, {
        displayName: "Денис Участник",
        email: `bo_mem_${runTag}@company.local`,
        waitSelector: '[data-testid="nav-tab-meetings"]',
      }),
    ]);
    for (const s of [orgS, modS, memS]) {
      await s.page.waitForSelector(
        '[data-testid="self-socket-status-dot"][title="Соединение активно"]',
        { timeout: 15_000 },
      );
    }
    const orgId = `user:${organizer.user.id}`;
    const modId = `user:${moderator.user.id}`;
    const memId = `user:${member.user.id}`;
    const guestName = "Анна Гость";

    // Stage 1: Progressive disclosure & 4 participants join
    await orgS.page.getByTestId("nav-tab-meetings").click();
    await orgS.page.getByTestId("open-schedule-meeting-modal-btn").click();
    await orgS.page.getByTestId("meeting-modal-title").fill(`Breakout E2E (${runTag})`);
    const advToggle = orgS.page.getByTestId("meeting-modal-advanced-toggle");
    assert(
      (await advToggle.getAttribute("aria-expanded")) === "false",
      "Advanced must be collapsed",
    );
    await advToggle.click();
    const specToggle = orgS.page.getByTestId("meeting-modal-special-settings-toggle");
    assert(
      (await specToggle.getAttribute("aria-expanded")) === "false" &&
        (await orgS.page.getByTestId("meeting-modal-breakout-enabled").count()) === 0,
      "Special settings must be collapsed",
    );
    await specToggle.click();
    assert(
      !(await orgS.page.getByTestId("meeting-modal-breakout-enabled").isChecked()),
      "Breakout must default false",
    );
    await specToggle.click();
    await orgS.page.getByTestId("meeting-modal-section-security-toggle").click();
    assert(
      await orgS.page.getByTestId("meeting-modal-allow-external").isChecked(),
      "allowExternalGuests default true",
    );
    assert(
      !(await orgS.page.getByTestId("meeting-modal-lobby").isChecked()),
      "lobbyEnabled default false",
    );

    const createP = orgS.page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/meetings",
      { timeout: 15_000 },
    );
    await orgS.page.getByTestId("meeting-modal-submit").click();
    const meeting = (await (await createP).json()).meeting;
    assert(meeting?.id && meeting.breakoutRoomsEnabled === false, "Bad meeting DTO");

    await orgS.page.getByTestId(`join-meeting-${meeting.id}`).click();
    await joinViaPreJoin(orgS.page);
    await Promise.all([
      (async () => {
        await modS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, {
          waitUntil: "domcontentloaded",
        });
        await joinViaPreJoin(modS.page);
      })(),
      (async () => {
        await memS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, {
          waitUntil: "domcontentloaded",
        });
        await joinViaPreJoin(memS.page);
      })(),
      (async () => {
        await guestS.page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, {
          waitUntil: "domcontentloaded",
        });
        await joinViaPreJoin(guestS.page, { guestName });
      })(),
    ]);
    await Promise.all(
      [orgS.page, modS.page, memS.page, guestS.page].map((p) => waitForParticipantCount(p, 4)),
    );
    await Promise.all([
      waitForWebRtcMediaFlow(orgS.page, "ORG(main)"),
      waitForWebRtcMediaFlow(modS.page, "MOD(main)"),
      waitForWebRtcMediaFlow(memS.page, "MEM(main)"),
      waitForWebRtcMediaFlow(guestS.page, "GUEST(main)"),
    ]);
    for (const pg of [orgS.page, modS.page, memS.page, guestS.page]) {
      assert(
        (await pg.getByTestId("toggle-breakouts-btn").count()) === 0,
        "Breakouts button must be hidden when disabled",
      );
    }

    await orgS.page.getByTestId("open-media-settings").click();
    const meetingTab = orgS.page.getByTestId("media-modal-tab-meeting");
    assert(
      (await meetingTab.getAttribute("aria-selected")) === "false" &&
        (await orgS.page.getByTestId("toggle-breakout-rooms-btn").count()) === 0,
      "Media modal meeting controls must be isolated in the meeting tab",
    );
    report.data.checks.stage1ProgressiveDisclosure = { pass: true, meetingId: meeting.id };

    // Stage 2: Enable breakouts + assign moderator
    await meetingTab.click();
    await orgS.page.getByTestId("toggle-breakout-rooms-btn").click();
    await orgS.page.waitForSelector(
      '[data-testid="toggle-breakout-rooms-btn"][aria-checked="true"]',
      { timeout: 8_000 },
    );
    await orgS.page.waitForSelector('[data-testid="media-modal-open-breakouts-btn"]', {
      timeout: 5_000,
    });
    await orgS.page.keyboard.press("Escape");

    await orgS.page.getByTestId("participant-count").click();
    const modRow = orgS.page.getByTestId(`meeting-participant-row-${modId}`);
    await modRow.getByTestId("moderate-toggle-role-btn").click();
    await modRow
      .getByTestId("meeting-participant-moderator-badge")
      .waitFor({ state: "visible", timeout: 10_000 });
    await Promise.all(
      [orgS.page, modS.page].map((p) =>
        p.waitForSelector('[data-testid="toggle-breakouts-btn"]', { timeout: 10_000 }),
      ),
    );
    assert(
      (await memS.page.getByTestId("toggle-breakouts-btn").count()) === 0 &&
        (await guestS.page.getByTestId("toggle-breakouts-btn").count()) === 0,
      "Member/Guest must not see breakouts btn",
    );
    await sleep(350);
    await report.screenshot(orgS.page, "breakouts-01-setup-moderator.png");
    report.data.checks.stage2EnableBreakoutsAndAssignModerator = { pass: true };

    // Stage 3: Create & Auto-Assign Rooms (10s countdown)
    await orgS.page.getByTestId("toggle-breakouts-btn").click();
    assert(
      (await orgS.page.getByTestId("breakout-room-count-value").textContent())?.trim() === "2",
      "Default room count must be 2",
    );
    await orgS.page.getByTestId("breakout-mode-automatic").click();
    await orgS.page.getByTestId("breakout-options-toggle").click();
    await orgS.page.getByTestId("breakout-opt-countdown").selectOption("10");
    assert(
      !(await orgS.page.getByTestId("breakout-opt-self-select").isChecked()) &&
        (await orgS.page.getByTestId("breakout-opt-auto-move").isChecked()),
      "Unexpected breakout option defaults",
    );
    await orgS.page.getByTestId("breakout-create-btn").click();
    await orgS.page.waitForSelector('[data-testid="breakout-open-all-btn"]', { timeout: 10_000 });

    const draft = (
      await apiJson(`/api/v1/meetings/${meeting.id}/breakouts`, { token: organizer.token })
    ).data.session;
    assert(
      draft?.status === "draft" && draft.rooms?.length === 2 && draft.countdownSeconds === 10,
      "Invalid draft breakout session",
    );
    const gDto = draft.participants.find((p) => p.isExternal);
    const mDto = draft.participants.find((p) => p.identity === memId);
    const oDto = draft.participants.find((p) => p.identity === orgId);
    const mdDto = draft.participants.find((p) => p.identity === modId);
    assert(
      gDto?.assignedRoomId &&
        mDto?.assignedRoomId &&
        gDto.assignedRoomId !== mDto.assignedRoomId &&
        !oDto?.assignedRoomId &&
        !mdDto?.assignedRoomId,
      "Invalid auto-assign",
    );
    const roomAIdx = draft.rooms.findIndex((r) => r.id === mDto.assignedRoomId);
    const roomBIdx = draft.rooms.findIndex((r) => r.id === gDto.assignedRoomId);
    const roomA = { index: roomAIdx, ...draft.rooms[roomAIdx] };
    const roomB = { index: roomBIdx, ...draft.rooms[roomBIdx] };
    await sleep(350);
    await report.screenshot(orgS.page, "breakouts-02-draft-assigned.png");
    report.data.checks.stage3CreateAndAutoAssign = { pass: true, roomA, roomB };

    // Stage 4: Open All Rooms + Isolation + Security checks
    await orgS.page.getByTestId("breakout-open-all-btn").click();
    await Promise.all([
      waitForSwitchSettled(memS.page, { expectRoom: roomA.name }),
      waitForSwitchSettled(guestS.page, { expectRoom: roomB.name }),
    ]);
    await Promise.all([
      waitForParticipantCount(orgS.page, 2),
      waitForParticipantCount(modS.page, 2),
      waitForParticipantCount(memS.page, 1),
      waitForParticipantCount(guestS.page, 1),
    ]);

    const guestToken = await guestS.page.evaluate(
      () =>
        JSON.parse(sessionStorage.getItem("lsm_comms_active_call_recovery_v1") || "{}")
          .guestChatToken,
    );
    assert(guestToken, "Guest chatToken missing");
    assert(
      (await apiJson(`/api/v1/meetings/${meeting.id}/breakouts`, { token: guestToken })).status ===
        200,
      "Guest GET breakouts failed",
    );
    assert(
      (await apiJson(`/api/v1/meetings/${meeting.id}/breakouts`)).status === 401,
      "Expected 401 without token",
    );
    for (const [tok, pathSuffix, body] of [
      [member.token, "broadcast", { message: "No" }],
      [guestToken, "broadcast", { message: "No" }],
      [member.token, "close", {}],
      [guestToken, "close", {}],
      [member.token, "join", { roomId: roomB.id }],
      [guestToken, "join", { roomId: roomA.id }],
    ]) {
      assert(
        (
          await apiJson(`/api/v1/meetings/${meeting.id}/breakouts/${pathSuffix}`, {
            method: "POST",
            token: tok,
            body,
          })
        ).status === 403,
        `Expected 403 on ${pathSuffix}`,
      );
    }
    await sleep(350);
    await report.screenshot(orgS.page, "breakouts-03-opened-isolated.png");
    report.data.checks.stage4OpenIsolationAndSecurity = { pass: true };

    // Stage 5: Organizer & Moderator Hop + Real WebRTC
    await openBreakoutPanel(modS.page);
    await modS.page.getByTestId(`breakout-join-room-${roomA.index}`).click();
    await waitForSwitchSettled(modS.page, { expectRoom: roomA.name });
    await Promise.all([
      waitForParticipantCount(modS.page, 2),
      waitForParticipantCount(memS.page, 2),
      waitForParticipantCount(orgS.page, 1),
      waitForParticipantCount(guestS.page, 1),
    ]);
    await Promise.all([
      waitForWebRtcMediaFlow(modS.page, "MOD(roomA)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(memS.page, "MEM(roomA)", { verifyDelta: true }),
    ]);

    await openBreakoutPanel(modS.page);
    await modS.page.getByTestId(`breakout-join-room-${roomB.index}`).click();
    await waitForSwitchSettled(modS.page, { expectRoom: roomB.name });
    await Promise.all([
      waitForParticipantCount(modS.page, 2),
      waitForParticipantCount(guestS.page, 2),
      waitForParticipantCount(memS.page, 1),
    ]);
    await Promise.all([
      waitForWebRtcMediaFlow(modS.page, "MOD(roomB)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(guestS.page, "GUEST(roomB)", { verifyDelta: true }),
    ]);
    await sleep(350);
    await report.screenshot(modS.page, "breakouts-04-moderator-hop.png");

    await openBreakoutPanel(orgS.page);
    await orgS.page.getByTestId(`breakout-join-room-${roomA.index}`).click();
    await waitForSwitchSettled(orgS.page, { expectRoom: roomA.name });
    await waitForWebRtcMediaFlow(orgS.page, "ORG(roomA)", { verifyDelta: true });
    await orgS.page.getByTestId("breakout-banner-return-main-btn").click();
    await waitForSwitchSettled(orgS.page, { expectRoom: null });
    await openBreakoutPanel(modS.page);
    await modS.page.getByTestId("breakout-join-main-btn").click();
    await waitForSwitchSettled(modS.page, { expectRoom: null });
    await Promise.all([
      waitForParticipantCount(orgS.page, 2),
      waitForParticipantCount(modS.page, 2),
    ]);
    report.data.checks.stage5HoppingAndWebRtc = { pass: true };

    // Stage 6: Broadcast + Ask Help + Live Move + Isolated Room Chat
    await openBreakoutPanel(orgS.page);
    await orgS.page.getByTestId("breakout-broadcast-input").fill("Осталась 1 минута!");
    await orgS.page.getByTestId("breakout-broadcast-send-btn").click();
    await Promise.all(
      [memS.page, guestS.page].map((p) =>
        p.waitForSelector(
          '[data-testid="breakout-broadcast-banner"]:has-text("Осталась 1 минута!")',
          { timeout: 10_000 },
        ),
      ),
    );

    await guestS.page.getByTestId("breakout-banner-ask-help-btn").click();
    await Promise.all(
      [modS.page, orgS.page].map((p) =>
        p.waitForSelector('[data-testid="breakout-help-toast"]', { timeout: 10_000 }),
      ),
    );
    await modS.page
      .locator('[data-testid="breakout-help-toast"] [data-testid^="breakout-help-toast-join-"]')
      .first()
      .click();
    await waitForSwitchSettled(modS.page, { expectRoom: roomB.name });
    await Promise.all(
      [modS.page, orgS.page].map((p) =>
        p.waitForSelector('[data-testid="breakout-help-toast"]', {
          state: "detached",
          timeout: 10_000,
        }),
      ),
    );
    await openBreakoutPanel(modS.page);
    await modS.page.getByTestId("breakout-join-main-btn").click();
    await waitForSwitchSettled(modS.page, { expectRoom: null });

    await openBreakoutPanel(orgS.page);
    await orgS.page.getByTestId(`breakout-move-select-${gDto.identity}`).selectOption(roomA.id);
    await waitForSwitchSettled(guestS.page, { expectRoom: roomA.name });
    await Promise.all([
      waitForParticipantCount(memS.page, 2),
      waitForParticipantCount(guestS.page, 2),
    ]);
    await Promise.all([
      waitForWebRtcMediaFlow(memS.page, "MEM(A+G)"),
      waitForWebRtcMediaFlow(guestS.page, "GUEST(A+M)"),
    ]);

    await memS.page.getByTestId("toggle-chat-btn").click();
    await guestS.page.getByTestId("toggle-chat-btn").click();
    await memS.page.getByTestId("breakout-room-chat-input").fill("Привет в нашем зале!");
    await memS.page.getByTestId("breakout-room-chat-send-btn").click();
    await Promise.all(
      [memS.page, guestS.page].map((p) =>
        p.waitForSelector(
          '[data-testid="breakout-room-chat-message"]:has-text("Привет в нашем зале!")',
          { timeout: 10_000 },
        ),
      ),
    );

    await orgS.page.getByTestId("toggle-chat-btn").click();
    await sleep(800);
    assert(
      (await orgS.page.getByTestId("breakout-room-chat-message").count()) === 0 &&
        !(await orgS.page.evaluate(() =>
          (document.body.textContent ?? "").includes("Привет в нашем зале!"),
        )),
      "Room chat leaked to organizer",
    );
    await memS.page.getByTestId("breakout-chat-tab-main").click();
    assert(
      !(await memS.page.evaluate(() =>
        (document.body.textContent ?? "").includes("Привет в нашем зале!"),
      )),
      "Room chat leaked to Member main tab",
    );
    await memS.page.getByTestId("breakout-chat-tab-room").click();
    await sleep(350);
    await report.screenshot(guestS.page, "breakouts-05-help-and-room-chat.png");
    await openBreakoutPanel(orgS.page);
    report.data.checks.stage6BroadcastHelpMoveAndRoomChat = { pass: true };

    // Stage 7: Close All + 10s Countdown + Return Everyone + Media Preserved
    await orgS.page.getByTestId("breakout-close-all-btn").click();
    await Promise.all(
      [memS.page, guestS.page].map((p) =>
        p.waitForSelector('[data-testid="breakout-closing-banner"]', { timeout: 10_000 }),
      ),
    );
    await Promise.all([waitForSwitchSettled(memS.page), waitForSwitchSettled(guestS.page)]);
    await Promise.all(
      [orgS.page, modS.page, memS.page, guestS.page].map((p) =>
        waitForParticipantCount(p, 4, 20_000),
      ),
    );
    const finals = await Promise.all([
      waitForWebRtcMediaFlow(orgS.page, "ORG(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(modS.page, "MOD(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(memS.page, "MEM(final)", { verifyDelta: true }),
      waitForWebRtcMediaFlow(guestS.page, "GUEST(final)", { verifyDelta: true }),
    ]);
    for (const [pg, st] of [
      [orgS.page, finals[0]],
      [modS.page, finals[1]],
      [memS.page, finals[2]],
      [guestS.page, finals[3]],
    ]) {
      assert(
        (await pg.getByTestId("toggle-mic").getAttribute("data-active")) === "true" &&
          (await pg.getByTestId("toggle-camera").getAttribute("data-active")) === "true",
        "Mic/cam must remain active after return",
      );
      assert(
        st.hasConnectedPc && st.bytesSent > 0 && st.bytesReceived > 0,
        "Missing final WebRTC flow",
      );
    }
    await sleep(350);
    await report.screenshot(orgS.page, "breakouts-06-returned-main.png");
    assert(
      report.data.consoleErrors.length === 0,
      `Console errors: ${report.data.consoleErrors.join(" | ")}`,
    );
    report.save(
      {
        passed: true,
        checks: {
          ...report.data.checks,
          stage7CloseCountdownReturnAndMediaPreserved: { pass: true },
        },
      },
      "breakouts-report.json",
    );
    console.log(JSON.stringify(report.data, null, 2));
  } finally {
    await browser.close().catch(() => {});
  }
}

export const suite = {
  id: "vcs-breakouts",
  description:
    "Breakout rooms: progressive disclosure, isolation, hopping, help, live move, chat & countdown return",
  cases: {
    breakouts: {
      description: "Full 7-stage breakout rooms verification with 4 peers",
      run: runBreakouts,
    },
  },
};
