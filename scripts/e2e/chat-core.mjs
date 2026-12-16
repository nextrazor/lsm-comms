import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  apiRaw,
  assert,
  launchBrowser,
  loginWithToken,
  makeTestPng,
  ReportWriter,
  registerApiUser,
  registerUserViaUi,
  sleep,
  waitFor,
} from "../lib/e2e.mjs";
import {
  attachWebRtcProbes,
  waitForParticipantCount,
  waitForWebRtcMediaFlow,
} from "../lib/webrtc.mjs";

const CHAT_INPUT = 'textarea[placeholder="Написать в чат..."]';

async function sendText(page, text) {
  const input = page.locator(CHAT_INPUT);
  await input.fill(text);
  await input.press("Enter");
}

async function runMessenger() {
  const report = new ReportWriter("chat-messenger", { checks: {} });
  const browser = await launchBrowser();
  const [aliceCtx, bobCtx, elenaCtx] = await Promise.all([
    browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone", "camera"],
    }),
    browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["microphone", "camera"],
    }),
    browser.newContext({ viewport: { width: 1280, height: 800 } }),
  ]);

  try {
    const [alicePage, bobPage, elenaPage] = await Promise.all([
      aliceCtx.newPage(),
      bobCtx.newPage(),
      elenaCtx.newPage(),
    ]);
    await Promise.all([attachWebRtcProbes(alicePage), attachWebRtcProbes(bobPage)]);
    await registerUserViaUi(alicePage, {
      displayName: "Алиса Чат",
      waitSelector: '[data-testid="open-compose-menu-btn"]',
    });
    const bob = await registerUserViaUi(bobPage, {
      displayName: "Борис Чат",
      waitSelector: '[data-testid="open-compose-menu-btn"]',
    });

    // 1. DM + text + sticker + GIF + search
    await alicePage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await alicePage.locator('[data-testid="open-new-dm-btn"]:visible').click();
    await alicePage.getByTestId(`dm-user-${bob.user.id}`).click();
    await alicePage.locator(CHAT_INPUT).waitFor({ timeout: 10000 });
    const marker = `Привет от Алисы ${Date.now()}`;
    await sendText(alicePage, marker);
    for (const tab of ["picker-tab-stickers", "picker-tab-gifs"]) {
      await alicePage.getByTestId("chat-media-picker-btn").click();
      await alicePage.getByTestId(tab).click();
      await alicePage
        .locator(`[data-testid^="${tab.includes("sticker") ? "sticker" : "gif"}-item-"]`)
        .first()
        .click();
    }
    await bobPage.locator('[data-testid^="conv-item-"]').first().click();
    await Promise.all([
      bobPage.getByTestId("chat-message-list").getByText(marker).waitFor(),
      bobPage.getByTestId("chat-sticker-img").waitFor(),
      bobPage.getByTestId("chat-gif-img").waitFor(),
    ]);
    await report.screenshot(bobPage, "e2e-messenger-chat.png");
    await bobPage.getByTestId("chat-search-toggle").click();
    await bobPage.getByTestId("chat-search-input").fill("Алисы");
    await bobPage.getByTestId("chat-search-toggle").click();

    // 2. External invite isolation
    await alicePage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await alicePage.locator('[data-testid="open-external-invite-btn"]:visible').click();
    await alicePage.getByTestId("create-external-invite-btn").click();
    const inviteUrl = await alicePage.getByTestId("external-invite-url").inputValue();
    assert(inviteUrl.includes("/chat-invite/"), `Unexpected invite URL: ${inviteUrl}`);
    await alicePage.keyboard.press("Escape");

    await elenaPage.goto(inviteUrl, { waitUntil: "domcontentloaded" });
    await elenaPage.getByTestId("invite-display-name").fill("Елена Внешняя");
    await elenaPage.getByTestId("invite-email").fill(`elena_${Date.now()}@partner.test`);
    await elenaPage.getByTestId("invite-password").fill("Password123!");
    await elenaPage.getByTestId("invite-confirm-password").fill("Password123!");
    await elenaPage.getByTestId("invite-accept-submit").click();
    await elenaPage.locator(CHAT_INPUT).waitFor({ timeout: 15000 });
    assert(
      (await elenaPage.getByTestId("open-new-channel-btn").count()) === 0 &&
        (await elenaPage.getByTestId("nav-tab-meetings").count()) === 0,
      "External user UI leak",
    );
    const elenaToken = await elenaPage.evaluate(() => localStorage.getItem("lsm_comms_token"));
    assert(
      (await apiRaw("/api/v1/users", { token: elenaToken })).status === 403,
      "External /api/v1/users expected 403",
    );
    await sendText(elenaPage, "Привет от внешнего гостя Елены!");
    await alicePage
      .getByText("Привет от внешнего гостя Елены!")
      .first()
      .waitFor({ timeout: 10000 });

    // 3. Group @mention + Broadcast channel + Direct call
    await alicePage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await alicePage.locator('[data-testid="open-new-group-btn"]:visible').click();
    await alicePage.getByTestId("conv-title-input").fill("Команда E2E");
    await alicePage
      .locator("label", { hasText: bob.user.email })
      .locator('input[type="checkbox"]')
      .check();
    await alicePage.getByTestId("conv-create-submit").click();
    await alicePage.getByTestId("open-members-btn").waitFor({ timeout: 10000 });
    await alicePage.locator(CHAT_INPUT).fill("@");
    await alicePage.locator('[data-testid^="mention-option-Борис"]').first().click();
    await alicePage.locator(CHAT_INPUT).press("Enter");

    await alicePage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await alicePage.locator('[data-testid="open-new-channel-btn"]:visible').click();
    assert(
      (await alicePage.getByTestId("channel-broadcast-checkbox").isChecked()) &&
        (await alicePage.getByTestId("channel-public-checkbox").isChecked()),
      "Broadcast/public defaults mismatch",
    );
    const chanTitle = `Новости E2E ${Date.now() % 10000}`;
    await alicePage.getByTestId("conv-title-input").fill(chanTitle);
    await alicePage.getByTestId("conv-create-submit").click();
    await alicePage
      .getByTestId("chat-header-info-btn")
      .getByText(chanTitle)
      .waitFor({ timeout: 10000 });
    const chanPost = `Анонс в канале ${Date.now()}`;
    await sendText(alicePage, chanPost);

    await bobPage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await bobPage.locator('[data-testid="open-discover-channels-btn"]:visible').click();
    await bobPage.getByPlaceholder(/Поиск (?:групп и )?каналов/i).fill(chanTitle);
    await bobPage.getByTestId("join-channel-btn").first().click();
    await bobPage.getByTestId("chat-readonly-notice").waitFor({ timeout: 10000 });
    const bobConvs = (await apiRaw("/api/v1/conversations", { token: bob.token })).data
      .conversations;
    const joinedChan = bobConvs.find((c) => c.title === chanTitle);
    assert(
      (
        await apiRaw(`/api/v1/conversations/${joinedChan.id}/messages`, {
          method: "POST",
          token: bob.token,
          body: { content: "Blocked" },
        })
      ).status === 403,
      "Broadcast post expected 403",
    );

    await bobPage
      .getByTestId("chat-message-list")
      .locator("div", { hasText: chanPost })
      .first()
      .hover();
    await bobPage.getByTestId("react-picker-btn").first().click();
    await bobPage.getByTestId("react-emoji-🔥").click();
    await alicePage
      .locator('[data-testid="reaction-pill"]', { hasText: "🔥" })
      .waitFor({ timeout: 10000 });
    await report.screenshot(bobPage, "e2e-broadcast-channel.png");

    const dmConv = bobConvs.find((c) => c.type === "dm");
    await alicePage.getByTestId(`conv-item-${dmConv.id}`).click();
    await alicePage.getByTestId("direct-call-btn").click();
    await bobPage.getByTestId("incoming-call-modal").waitFor({ timeout: 15000 });
    await report.screenshot(bobPage, "e2e-incoming-call.png");
    await bobPage.getByTestId("incoming-call-accept-btn").click();
    await Promise.all([waitForParticipantCount(alicePage, 2), waitForParticipantCount(bobPage, 2)]);
    await sleep(2200);
    await Promise.all([
      waitForWebRtcMediaFlow(alicePage, "alice-dm", { requireInbound: true }),
      waitForWebRtcMediaFlow(bobPage, "bob-dm", { requireInbound: true }),
    ]);
    await alicePage.getByTestId("leave-meeting").click();
    await alicePage.getByTestId("chat-call-log").first().waitFor({ timeout: 10000 });
    report.save({ checks: { messenger: "passed" } });
  } finally {
    await Promise.all(
      [aliceCtx, bobCtx, elenaCtx, browser].map((x) => x?.close?.().catch(() => {})),
    );
  }
}

async function runPinsAttachments() {
  const report = new ReportWriter("chat-pins-attachments", { checks: {} });
  const browser = await launchBrowser();
  const [aliceCtx, bobCtx] = await Promise.all([
    browser.newContext({ viewport: { width: 1280, height: 800 } }),
    browser.newContext({ viewport: { width: 1280, height: 800 } }),
  ]);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-pins-att-"));

  try {
    const [alice, bob] = await Promise.all([
      registerApiUser({ displayName: "Алиса Пинс" }),
      registerApiUser({ displayName: "Боб Пинс" }),
    ]);
    const dmId = (
      await apiRaw("/api/v1/conversations/dm", {
        method: "POST",
        token: alice.token,
        body: { targetUserId: bob.user.id },
      })
    ).data.conversation.id;
    for (let i = 1; i <= 25; i++) {
      await apiRaw(`/api/v1/conversations/${dmId}/messages`, {
        method: "POST",
        token: alice.token,
        body: {
          content: `Сидированное сообщение #${String(i).padStart(2, "0")} для скролла и закрепов`,
        },
      });
    }
    const [alicePage, bobPage] = await Promise.all([aliceCtx.newPage(), bobCtx.newPage()]);
    await Promise.all([loginWithToken(alicePage, alice.token), loginWithToken(bobPage, bob.token)]);

    await bobPage.getByTestId(`conv-item-${dmId}`).click();
    await bobPage
      .getByTestId("chat-message-list")
      .getByText("#25 для скролла")
      .waitFor({ timeout: 10000 });
    await sleep(300);
    const si = await bobPage.getByTestId("chat-message-list").evaluate((el) => ({
      sh: el.scrollHeight,
      ch: el.clientHeight,
      dist: el.scrollHeight - el.scrollTop - el.clientHeight,
    }));
    assert(si.sh > si.ch + 200 && si.dist <= 16, `Auto-scroll mismatch: ${JSON.stringify(si)}`);
    await bobPage.getByTestId("chat-message-list").evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await bobPage.getByTestId("chat-scroll-to-bottom-btn").click();
    await waitFor(
      () =>
        bobPage
          .getByTestId("chat-message-list")
          .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 16),
      5000,
    );

    await alicePage.getByTestId(`conv-item-${dmId}`).click();
    const pinMsg = async (marker, btn) => {
      const box = alicePage
        .locator('[data-testid="chat-message-list"] [data-message-id]', { hasText: marker })
        .first();
      await box.hover();
      await box.getByTestId("pin-message-btn").click();
      await alicePage.getByTestId(btn).click();
    };
    await pinMsg("#25", "pin-for-all-btn");
    await pinMsg("#24", "pin-for-self-btn");
    await waitFor(
      async () =>
        ((await bobPage.getByTestId("pinned-list-btn").textContent()) || "").includes("1"),
      10000,
    );
    await pinMsg("#23", "pin-for-all-btn");
    await waitFor(
      async () =>
        ((await alicePage.getByTestId("pinned-list-btn").textContent()) || "").includes("3"),
      10000,
    );

    await alicePage.getByTestId("pinned-list-btn").click();
    await alicePage.getByTestId("pinned-filter-global").click();
    assert(
      (await alicePage.getByTestId("pinned-drawer-item").count()) === 2,
      "Expected 2 global pins",
    );
    await alicePage.getByTestId("pinned-filter-self").click();
    assert(
      (await alicePage.getByTestId("pinned-drawer-item").count()) === 1,
      "Expected 1 personal pin",
    );
    await report.screenshot(alicePage, "chat-ux-pins-drawer.png");
    await alicePage.keyboard.press("Escape");

    const bigPng = makeTestPng(path.join(tmpDir, "big-2400x1600.png"), 2400, 1600);
    const noteTxt = path.join(tmpDir, "spec-note.txt");
    fs.writeFileSync(noteTxt, "Multi-file batch note E2E\n");

    await alicePage.getByTestId("chat-file-input").setInputFiles(bigPng);
    await alicePage.getByTestId("photo-quality-fast").click();
    await alicePage.getByTestId("attachment-caption-input").fill("Быстрое сжатие 1600px");
    await report.screenshot(alicePage, "chat-ux-attachment-composer.png");
    await alicePage.getByTestId("attachment-send-btn").click();
    await alicePage.getByTestId("chat-image-thumb").first().waitFor({ timeout: 15000 });
    await waitFor(
      () =>
        alicePage
          .getByTestId("chat-image-thumb")
          .last()
          .evaluate((i) => i.complete && i.naturalWidth > 0),
      10000,
    );
    const fastW = await alicePage
      .getByTestId("chat-image-thumb")
      .last()
      .evaluate((i) => i.naturalWidth);
    assert(fastW > 0 && fastW <= 1600, `Fast mode width expected <=1600, got ${fastW}`);

    await alicePage.getByTestId("chat-file-input").setInputFiles(bigPng);
    await alicePage.getByTestId("photo-quality-full").click();
    await alicePage.getByTestId("attachment-caption-input").fill("Полный оригинал 2400px");
    await alicePage.getByTestId("attachment-send-btn").click();
    await waitFor(
      async () => (await alicePage.getByTestId("chat-image-thumb").count()) >= 2,
      15000,
    );
    await waitFor(
      () =>
        alicePage
          .getByTestId("chat-image-thumb")
          .last()
          .evaluate((i) => i.complete && i.naturalWidth > 0),
      10000,
    );
    assert(
      (await alicePage
        .getByTestId("chat-image-thumb")
        .last()
        .evaluate((i) => i.naturalWidth)) === 2400,
      "Full mode expected 2400px",
    );

    await alicePage.getByTestId("chat-file-input").setInputFiles([bigPng, noteTxt]);
    await alicePage.getByTestId("attachment-caption-input").fill("Пакет фото+текст");
    await alicePage.getByTestId("attachment-send-btn").click();
    await alicePage.getByText("spec-note.txt").waitFor({ timeout: 15000 });
    await report.screenshot(alicePage, "chat-ux-final-feed.png");
    report.save({ checks: { pinsAttachments: "passed" } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await Promise.all([aliceCtx, bobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runFolders() {
  const report = new ReportWriter("chat-folders", { checks: {} });
  const browser = await launchBrowser();
  const [aliceCtx, alice2Ctx, bobCtx] = await Promise.all(
    [1, 2, 3].map(() => browser.newContext({ viewport: { width: 1280, height: 800 } })),
  );

  try {
    const [alicePage, alice2Page, bobPage] = await Promise.all([
      aliceCtx.newPage(),
      alice2Ctx.newPage(),
      bobCtx.newPage(),
    ]);
    const alice = await registerUserViaUi(alicePage, {
      displayName: "Алиса Папки",
      waitSelector: '[data-testid="open-new-folder-btn"]',
    });
    const bob = await registerUserViaUi(bobPage, {
      displayName: "Боб Папки",
      waitSelector: '[data-testid="open-new-folder-btn"]',
    });
    await loginWithToken(alice2Page, alice.token, {
      waitSelector: '[data-testid="open-new-folder-btn"]',
    });

    assert(
      (await alicePage.getByTestId("nav-tab-channels").count()) === 0,
      "Channels tab must not exist in rail",
    );
    await alicePage.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await Promise.all([
      alicePage.locator('[data-testid="open-new-channel-btn"]:visible').waitFor(),
      alicePage.locator('[data-testid="open-discover-channels-btn"]:visible').waitFor(),
    ]);
    await alicePage.keyboard.press("Escape");

    const dmId = (
      await apiRaw("/api/v1/conversations/dm", {
        method: "POST",
        token: alice.token,
        body: { targetUserId: bob.user.id },
      })
    ).data.conversation.id;
    const grpId = (
      await apiRaw("/api/v1/conversations/groups", {
        method: "POST",
        token: alice.token,
        body: { title: "Рабочая Группа", memberIds: [bob.user.id] },
      })
    ).data.conversation.id;
    const ch1Id = (
      await apiRaw("/api/v1/conversations/channels", {
        method: "POST",
        token: alice.token,
        body: { title: "Канал Альфа", isPublic: true, isBroadcast: true },
      })
    ).data.conversation.id;
    await alicePage.reload({ waitUntil: "domcontentloaded" });
    await alicePage.getByTestId("open-new-folder-btn").waitFor({ timeout: 10000 });

    await alicePage.getByTestId("open-new-folder-btn").click();
    await alicePage.getByTestId("folder-name-input").fill("Проекты");
    await alicePage.getByTestId("folder-icon-briefcase").click();
    await alicePage.getByTestId(`folder-conv-option-${grpId}`).click();
    await alicePage.getByTestId(`folder-conv-option-${ch1Id}`).click();
    await report.screenshot(alicePage, "folders-modal.png");
    await alicePage.getByTestId("save-folder-btn").click();

    await waitFor(
      async () =>
        (await alicePage.locator('[data-testid^="folder-tab-"]').count()) >= 2 &&
        (await alice2Page.locator('[data-testid^="folder-tab-"]').count()) >= 2,
      10000,
    );
    const projFolder = (
      await apiRaw("/api/v1/chat-folders", { token: alice.token })
    ).data.folders.find((f) => f.name === "Проекты");
    await alicePage.getByTestId(`folder-tab-${projFolder.id}`).click();
    assert(
      (await alicePage.locator('[data-testid^="conv-item-"]').count()) === 2,
      "Expected 2 convs in Projects folder",
    );

    await alicePage.getByTestId("open-new-folder-btn").click();
    await alicePage.getByTestId("folder-name-input").fill("Каналы");
    await alicePage.getByTestId("folder-type-channel").click();
    await alicePage.getByTestId("save-folder-btn").click();
    await apiRaw("/api/v1/conversations/channels", {
      method: "POST",
      token: alice.token,
      body: { title: "Канал Бета", isPublic: true, isBroadcast: true },
    });

    await alicePage.getByTestId("folder-tab-all").click();
    await alicePage.getByTestId(`conv-item-${dmId}`).click();
    await alicePage.getByTestId("conv-header-more-btn").click();
    await alicePage.getByTestId("conv-header-folders-btn").click();
    await alicePage.getByTestId(`assign-folder-item-${projFolder.id}`).click();
    await alicePage.getByTestId("save-assign-folders-btn").click();
    await alicePage.getByTestId(`folder-tab-${projFolder.id}`).click();
    await waitFor(
      async () => (await alicePage.locator('[data-testid^="conv-item-"]').count()) === 3,
      5000,
    );
    await report.screenshot(alicePage, "folders-unified-sidebar.png");

    await alicePage.getByTestId(`folder-edit-${projFolder.id}`).click();
    await alicePage.getByTestId("folder-name-input").fill("Важные");
    await alicePage.getByTestId("save-folder-btn").click();
    await alicePage.reload({ waitUntil: "domcontentloaded" });
    await alicePage.getByText("Важные").waitFor({ timeout: 10000 });
    assert(
      (
        await apiRaw(`/api/v1/chat-folders/${projFolder.id}`, {
          method: "PATCH",
          token: bob.token,
          body: { name: "Hacked" },
        })
      ).status === 404,
      "Folder IDOR PATCH expected 404",
    );
    assert(
      (
        await apiRaw(`/api/v1/chat-folders/${projFolder.id}`, {
          method: "DELETE",
          token: bob.token,
        })
      ).status === 404,
      "Folder IDOR DELETE expected 404",
    );

    await alicePage.getByTestId(`folder-edit-${projFolder.id}`).click();
    await alicePage.getByTestId("delete-folder-btn").click();
    await alicePage.getByTestId("confirm-delete-folder-btn").click();
    await alicePage.getByTestId("folder-tab-all").click();
    assert(
      (await alicePage.locator('[data-testid^="conv-item-"]').count()) >= 4,
      "Conversations must remain after folder delete",
    );

    for (const cid of [grpId, ch1Id, dmId]) {
      await alicePage.getByTestId(`conv-item-${cid}`).click();
      await alicePage.getByTestId("conv-header-more-btn").click();
      await alicePage.getByTestId("conv-header-pin-btn").click();
      await sleep(120);
    }
    await alicePage.getByTestId("toggle-pin-reorder-btn").click();
    const moveUp = alicePage
      .locator(
        `[data-testid="conv-item-${dmId}"] button[aria-label*="Выше"], [data-testid="conv-item-${dmId}"] button[title*="Вверх"]`,
      )
      .first();
    if (await moveUp.count()) {
      await moveUp.click();
      await sleep(120);
      await moveUp.click();
    }
    await alicePage.getByTestId("toggle-pin-reorder-btn").click();

    for (const body of ["Непрочитанное #1", "Непрочитанное #2"]) {
      await apiRaw(`/api/v1/conversations/${grpId}/messages`, {
        method: "POST",
        token: bob.token,
        body: { content: body },
      });
    }
    await alicePage.getByTestId(`conv-unread-badge-${grpId}`).waitFor({ timeout: 10000 });
    assert(
      Number(await alicePage.getByTestId(`conv-unread-badge-${grpId}`).textContent()) >= 2,
      "Expected >=2 group unread",
    );
    await report.screenshot(alicePage, "folders-pins-unread.png");
    await alicePage.getByTestId(`conv-item-${grpId}`).click();
    await alicePage
      .getByTestId(`conv-unread-badge-${grpId}`)
      .waitFor({ state: "detached", timeout: 10000 });
    await alicePage.reload({ waitUntil: "domcontentloaded" });
    await sleep(400);
    assert(
      (await alicePage.getByTestId(`conv-unread-badge-${grpId}`).count()) === 0,
      "Unread badge must remain cleared",
    );
    report.save({ checks: { foldersPinsUnread: "passed" } });
  } finally {
    await Promise.all(
      [aliceCtx, alice2Ctx, bobCtx, browser].map((x) => x?.close?.().catch(() => {})),
    );
  }
}

async function runVoiceScheduled() {
  const report = new ReportWriter("chat-voice-scheduled", { checks: {} });
  const browser = await launchBrowser();
  const [aliceCtx, bobCtx] = await Promise.all(
    [1, 2].map(() =>
      browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["microphone"] }),
    ),
  );

  try {
    const [alice, bob] = await Promise.all([
      registerApiUser({ displayName: "Алиса Голос" }),
      registerApiUser({ displayName: "Боб Голос" }),
    ]);
    const dmId = (
      await apiRaw("/api/v1/conversations/dm", {
        method: "POST",
        token: alice.token,
        body: { targetUserId: bob.user.id },
      })
    ).data.conversation.id;
    const [alicePage, bobPage] = await Promise.all([aliceCtx.newPage(), bobCtx.newPage()]);
    await Promise.all([loginWithToken(alicePage, alice.token), loginWithToken(bobPage, bob.token)]);
    await Promise.all([
      alicePage.getByTestId(`conv-item-${dmId}`).click(),
      bobPage.getByTestId(`conv-item-${dmId}`).click(),
    ]);

    await alicePage.getByTestId("voice-record-btn").click();
    await sleep(450);
    await alicePage.getByTestId("voice-cancel-btn").click();
    assert(
      (await bobPage.getByTestId("voice-message-player").count()) === 0,
      "Cancelled voice must not send",
    );

    await alicePage.getByTestId("voice-record-btn").click();
    await sleep(1400);
    await alicePage.getByTestId("voice-recording-bar").waitFor({ timeout: 5000 });
    await report.screenshot(alicePage, "voice-recording-bar.png");
    await alicePage.getByTestId("voice-send-btn").click();
    await bobPage.getByTestId("voice-message-player").waitFor({ timeout: 15000 });
    await bobPage.getByTestId("voice-speed-btn").click();
    assert(
      ((await bobPage.getByTestId("voice-speed-btn").textContent()) || "").includes("1.5"),
      "Expected 1.5x speed",
    );
    await bobPage.getByTestId("voice-play-btn").click();

    for (const txt of ["Отложенное #1", "Отложенное #2"]) {
      await alicePage.locator(CHAT_INPUT).fill(txt);
      await alicePage.getByTestId("schedule-open-btn").click();
      if (txt.endsWith("#1")) await report.screenshot(alicePage, "schedule-message-modal.png");
      await alicePage.getByTestId("schedule-confirm-btn").click();
      await alicePage
        .getByTestId("schedule-message-modal")
        .waitFor({ state: "detached", timeout: 10000 });
    }
    await waitFor(
      async () =>
        ((await alicePage.getByTestId("scheduled-messages-btn").textContent()) || "").includes("2"),
      5000,
    );
    assert(
      (await bobPage.getByText("Отложенное #1").count()) === 0,
      "Scheduled message hidden until delivery",
    );

    await alicePage.getByTestId("scheduled-messages-btn").click();
    await alicePage.getByTestId("scheduled-messages-drawer").waitFor({ timeout: 5000 });
    await report.screenshot(alicePage, "scheduled-drawer.png");
    await alicePage
      .locator('[data-testid="scheduled-drawer-item"]', { hasText: "Отложенное #2" })
      .getByTestId("scheduled-send-now-btn")
      .click();
    await bobPage
      .getByTestId("chat-message-list")
      .getByText("Отложенное #2")
      .waitFor({ timeout: 10000 });
    await alicePage
      .locator('[data-testid="scheduled-drawer-item"]', { hasText: "Отложенное #1" })
      .getByTestId("scheduled-delete-btn")
      .click();
    await alicePage.keyboard.press("Escape");

    const autoRes = await apiRaw(`/api/v1/conversations/${dmId}/scheduled-messages`, {
      method: "POST",
      token: alice.token,
      body: {
        content: "Автодоставка E2E",
        scheduledFor: new Date(Date.now() + 3500).toISOString(),
      },
    });
    assert(autoRes.status === 201, `Schedule API failed: ${autoRes.text}`);
    await bobPage
      .getByTestId("chat-message-list")
      .getByText("Автодоставка E2E")
      .waitFor({ timeout: 15000 });
    await alicePage
      .getByTestId("scheduled-messages-btn")
      .waitFor({ state: "detached", timeout: 10000 });
    await report.screenshot(bobPage, "voice-and-scheduled-feed.png");
    report.save({ checks: { voiceScheduled: "passed" } });
  } finally {
    await Promise.all([aliceCtx, bobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runAsyncUploads() {
  const report = new ReportWriter("chat-async-uploads", { checks: {} });
  const browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-async-up-"));

  try {
    const user = await registerApiUser({ displayName: "Алиса Очередь" });
    const grpId = (
      await apiRaw("/api/v1/conversations/groups", {
        method: "POST",
        token: user.token,
        body: { title: "Async Upload Group", memberIds: [] },
      })
    ).data.conversation.id;
    const mkTxt = (n) => {
      const p = path.join(tmpDir, n);
      fs.writeFileSync(p, `Async E2E ${n}\n`);
      return p;
    };
    const [k1, cm, k2, b1, b2, b3, b4] = [
      "keep-1.txt",
      "cancel-me.txt",
      "keep-2.txt",
      "b1-1.txt",
      "b1-2.txt",
      "b2-1.txt",
      "b2-2.txt",
    ].map(mkTxt);

    const page = await ctx.newPage();
    let holdUploads = true;
    const held = [];
    await page.route("**/api/v1/conversations/*/attachments/stage", async (r) =>
      holdUploads ? held.push(r) : r.continue(),
    );
    const releaseAll = async () => {
      holdUploads = false;
      while (held.length) await held.shift().continue();
    };

    await loginWithToken(page, user.token);
    await page.getByTestId(`conv-item-${grpId}`).click();
    await page.getByTestId("chat-file-input").setInputFiles([k1, cm, k2]);
    await page.getByTestId("attachment-send-btn").click();
    await page
      .getByTestId("attachment-composer-modal")
      .waitFor({ state: "detached", timeout: 2000 });
    await page.getByTestId("upload-message-bubble").waitFor({ timeout: 5000 });
    assert((await page.getByTestId("upload-file-row").count()) === 3, "Expected 3 file rows");
    await page.getByTestId("upload-queue-bar").waitFor({ timeout: 5000 });

    await sendText(page, "Неблокирующее сообщение во время загрузки");
    await page
      .getByTestId("chat-message-list")
      .getByText("Неблокирующее сообщение во время загрузки")
      .waitFor({ timeout: 5000 });
    await report.screenshot(page, "01-async-upload-in-progress.png");

    await page
      .locator('[data-testid="upload-file-row"]', { hasText: "cancel-me.txt" })
      .getByTestId("upload-file-cancel-btn")
      .click();
    await waitFor(async () => (await page.getByTestId("upload-file-row").count()) === 2, 5000);
    await releaseAll();
    await page.getByTestId("upload-message-bubble").waitFor({ state: "detached", timeout: 15000 });
    await Promise.all([
      page.getByText("keep-1.txt").waitFor(),
      page.getByText("keep-2.txt").waitFor(),
    ]);
    assert((await page.getByText("cancel-me.txt").count()) === 0, "Cancelled file must not appear");
    await report.screenshot(page, "02-partial-cancel-committed.png");

    holdUploads = true;
    for (const batch of [
      [b1, b2],
      [b3, b4],
    ]) {
      await page.getByTestId("chat-file-input").setInputFiles(batch);
      await page.getByTestId("attachment-send-btn").click();
    }
    await waitFor(async () => {
      const t = (await page.getByTestId("upload-queue-bar").textContent()) || "";
      return t.includes("2 сообщения") && t.includes("4 файла");
    }, 5000);
    await report.screenshot(page, "03-multi-message-queue.png");
    await page.getByTestId("upload-queue-cancel-all-btn").click();
    await releaseAll();
    await page.getByTestId("upload-queue-bar").waitFor({ state: "detached", timeout: 5000 });
    for (const f of ["b1-1.txt", "b1-2.txt", "b2-1.txt", "b2-2.txt"])
      assert((await page.getByText(f).count()) === 0, `${f} must not appear`);
    report.save({ checks: { asyncUploads: "passed" } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

export const suite = {
  id: "chat-core",
  description:
    "Messenger (DM/Group/Channel/Calls), pins & attachments, folders & unread, voice & scheduled, async uploads",
  cases: {
    messenger: {
      description:
        "DM, sticker/GIF, external invite, group @mentions, broadcast channel, direct call",
      run: runMessenger,
    },
    "pins-attachments": {
      description:
        "Auto-scroll, dual-mode global/personal pins, photo fast/full & multi-file batch",
      run: runPinsAttachments,
    },
    folders: {
      description: "Chat folders CRUD, auto-type, live sync, IDOR, pinned reorder, unread badges",
      run: runFolders,
    },
    "voice-scheduled": {
      description: "Voice recording + playback speed, scheduled messages UI/API & auto-delivery",
      run: runVoiceScheduled,
    },
    "async-uploads": {
      description: "Non-blocking staged upload queue, per-file cancel & cancel-all",
      run: runAsyncUploads,
    },
  },
};
