import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
import { attachWebRtcProbes, joinViaPreJoin, waitForParticipantCount } from "../lib/webrtc.mjs";

const CHAT_INPUT = 'textarea[placeholder="Написать в чат..."]';
const IS_MAC = process.platform === "darwin";

async function installXssProbe(ctx) {
  await ctx.addInitScript(() => {
    window.__xssTriggered = false;
    window.__xssPayloads = [];
    const trap = (kind) => (msg) => {
      window.__xssTriggered = true;
      window.__xssPayloads.push(`${kind}:${String(msg ?? "")}`);
    };
    window.alert = trap("alert");
    window.confirm = trap("confirm");
    window.prompt = trap("prompt");
  });
}

async function runChatV2() {
  const report = new ReportWriter("chat-v2", { checks: {} });
  const browser = await launchBrowser();
  const aliceCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const bobCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await aliceCtx.grantPermissions(["clipboard-read", "clipboard-write"]);
  await Promise.all([installXssProbe(aliceCtx), installXssProbe(bobCtx)]);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-chatv2-"));

  try {
    const [alice, bob] = await Promise.all([
      registerApiUser({ displayName: "Алиса V2" }),
      registerApiUser({ displayName: "Боб V2" }),
    ]);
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
        body: { title: "Группа V2", memberIds: [bob.user.id] },
      })
    ).data.conversation.id;
    const [alicePage, bobPage] = await Promise.all([aliceCtx.newPage(), bobCtx.newPage()]);
    const xss = [];
    for (const p of [alicePage, bobPage])
      p.on("dialog", async (d) => {
        xss.push(d.message());
        await d.dismiss();
      });
    await Promise.all([loginWithToken(alicePage, alice.token), loginWithToken(bobPage, bob.token)]);
    await Promise.all([
      alicePage.locator('[data-testid="self-socket-status-dot"]:visible').waitFor(),
      bobPage.locator('[data-testid="self-socket-status-dot"]:visible').waitFor(),
    ]);

    // 1. Presence + read receipt + typing indicator
    await Promise.all([
      bobPage.getByTestId(`conv-item-${grpId}`).click(),
      alicePage.getByTestId(`conv-item-${dmId}`).click(),
    ]);
    await alicePage.getByTestId("chat-header-presence-dot").waitFor({ timeout: 10000 });
    assert(
      ((await alicePage.getByTestId("chat-header-subtitle").textContent()) || "").includes(
        "В сети",
      ),
      "Expected online status",
    );

    const anchorText = `УникальныйЯкорьV2_${Date.now()}`;
    await alicePage.locator(CHAT_INPUT).fill(anchorText);
    await alicePage.locator(CHAT_INPUT).press("Enter");
    await Promise.all([
      alicePage.getByTestId("read-receipt-single").waitFor(),
      bobPage.getByTestId(`conv-unread-badge-${dmId}`).waitFor(),
    ]);

    await bobPage.getByTestId(`conv-item-${dmId}`).click();
    await alicePage.getByTestId("read-receipt-double").waitFor({ timeout: 10000 });
    await bobPage.locator(CHAT_INPUT).type("Боб печатает сообщение...", { delay: 20 });
    await alicePage.getByTestId(`conv-typing-${dmId}`).waitFor({ timeout: 5000 });
    assert(
      ((await alicePage.getByTestId("chat-header-subtitle").textContent()) || "").includes(
        "печатает",
      ),
      "Expected typing subtitle",
    );
    await report.screenshot(alicePage, "01-presence-typing-read.png");
    await bobPage.locator(CHAT_INPUT).fill("");

    // 2. Markdown + copy code + XSS neutralization
    await alicePage
      .locator(CHAT_INPUT)
      .fill(
        "**ЖирныйТекст** `inlineCode` https://example.com/docs <script>alert(1)</script>\n```js\nconst x = 1;\n```",
      );
    await alicePage.locator(CHAT_INPUT).press("Enter");
    await alicePage.getByTestId("markdown-code-block").waitFor({ timeout: 10000 });
    assert(
      (await alicePage.locator('[data-testid="chat-message-list"] script').count()) === 0,
      "No raw <script> tags allowed",
    );
    assert(
      (await alicePage
        .locator(
          '[data-testid="chat-message-list"] a[href="https://example.com/docs"][target="_blank"]',
        )
        .count()) >= 1,
      "External link missing target=_blank",
    );
    const copyBtn = alicePage.getByTestId("copy-code-btn").first();
    await copyBtn.click();
    await copyBtn.filter({ hasText: "Скопировано" }).waitFor({ state: "visible", timeout: 5000 });
    const clip = await alicePage.evaluate(() => navigator.clipboard.readText());
    assert(clip.trim() === "const x = 1;", `Clipboard mismatch: ${JSON.stringify(clip)}`);
    const [xssFlagA, xssFlagB] = await Promise.all([
      alicePage.evaluate(() => Boolean(window.__xssTriggered)),
      bobPage.evaluate(() => Boolean(window.__xssTriggered)),
    ]);
    assert(!xssFlagA && !xssFlagB, "XSS alert/confirm/prompt probe triggered on rendered Markdown");
    await report.screenshot(alicePage, "02-markdown-xss-safe.png");

    // 3. Edit + soft delete sync
    const editMsg = `Редактируемое_${Date.now()}`;
    await alicePage.locator(CHAT_INPUT).fill(editMsg);
    await alicePage.locator(CHAT_INPUT).press("Enter");
    const editRow = alicePage
      .locator('[data-testid="chat-message-list"] [data-message-id]', { hasText: editMsg })
      .first();
    await editRow.hover();
    await editRow.getByTestId("edit-message-btn").click();
    await alicePage.locator(CHAT_INPUT).fill(`${editMsg}_FIXED`);
    await alicePage.locator(CHAT_INPUT).press("Enter");
    await bobPage.getByTestId("message-edited-badge").waitFor({ timeout: 10000 });

    const delMsg = `Удаляемое_${Date.now()}`;
    await alicePage.locator(CHAT_INPUT).fill(delMsg);
    await alicePage.locator(CHAT_INPUT).press("Enter");
    const delRow = alicePage
      .locator('[data-testid="chat-message-list"] [data-message-id]', { hasText: delMsg })
      .first();
    await delRow.hover();
    await delRow.getByTestId("delete-message-btn").click();
    await alicePage.getByTestId("confirm-delete-message-btn").click();
    await bobPage.getByTestId("deleted-message-placeholder").first().waitFor({ timeout: 10000 });
    await report.screenshot(bobPage, "03-edit-and-soft-delete.png");

    // 4. Interactive poll
    await alicePage.getByTestId("chat-poll-btn").click();
    await alicePage.getByTestId("poll-question-input").fill("Какой стек берём?");
    await alicePage.getByTestId("poll-option-input-0").fill("TypeScript");
    await alicePage.getByTestId("poll-option-input-1").fill("Python");
    await alicePage.getByTestId("poll-add-option-btn").click();
    await alicePage.getByTestId("poll-option-input-2").fill("Rust");
    await alicePage.getByTestId("poll-submit-btn").click();
    await alicePage.getByTestId("poll-card").waitFor({ timeout: 10000 });
    await alicePage.locator('[data-testid^="poll-option-"]').nth(0).click();
    await bobPage.locator('[data-testid^="poll-option-"]').nth(1).click();
    await waitFor(
      async () => ((await bobPage.getByTestId("poll-card").textContent()) || "").includes("50%"),
      10000,
    );
    await report.screenshot(alicePage, "04-interactive-poll.png");

    // 5. Attachment + forward + 105 filler global search + jump around + SharedMediaDrawer
    const noteFile = path.join(tmpDir, "spec-v2-attachment.txt");
    fs.writeFileSync(noteFile, `Spec attachment ${anchorText}\n`);
    await alicePage.getByTestId("chat-file-input").setInputFiles(noteFile);
    await alicePage.getByTestId("attachment-caption-input").fill(anchorText);
    await alicePage.getByTestId("attachment-send-btn").click();
    await alicePage.getByText("spec-v2-attachment.txt").waitFor({ timeout: 15000 });

    const fwdRow = alicePage
      .locator('[data-testid="chat-message-list"] [data-message-id]', { hasText: anchorText })
      .first();
    await fwdRow.hover();
    await fwdRow.getByTestId("forward-message-btn").click();
    await alicePage.getByTestId(`forward-target-${grpId}`).click();
    await alicePage.getByTestId("forward-submit-btn").click();
    await alicePage.getByTestId(`conv-item-${grpId}`).click();
    await alicePage.getByTestId("forwarded-from-header").waitFor({ timeout: 10000 });
    await report.screenshot(alicePage, "05-forwarded-in-group.png");

    for (let i = 1; i <= 105; i++) {
      await apiRaw(`/api/v1/conversations/${dmId}/messages`, {
        method: "POST",
        token: bob.token,
        body: { content: `Филлер сообщение #${i}` },
      });
    }
    await alicePage.locator('[data-testid="global-search-btn"]:visible').click();
    await alicePage.getByTestId("global-search-input").fill(anchorText);
    await waitFor(
      async () => (await alicePage.locator('[data-testid^="global-search-result-"]').count()) >= 2,
      10000,
    );
    await report.screenshot(alicePage, "06-global-search.png");
    await alicePage
      .locator('[data-testid^="global-search-result-"]', { hasText: "Боб V2" })
      .first()
      .click();
    await Promise.all([
      alicePage.getByTestId("chat-scroll-to-bottom-btn").waitFor(),
      alicePage.locator(".ring-2.ring-accent, .ring-2.ring-sky-400").first().waitFor(),
    ]);
    await report.screenshot(alicePage, "07-jump-around-highlight.png");

    await alicePage.getByTestId(`conv-item-${dmId}`).click();
    await alicePage.getByTestId("conv-header-more-btn").click();
    await alicePage.getByTestId("chat-shared-media-btn").click();
    const sharedDrawer = alicePage.getByTestId("shared-media-drawer");
    await sharedDrawer.waitFor({ state: "visible", timeout: 5000 });
    await sharedDrawer.getByTestId("shared-media-tab-files").click();
    await sharedDrawer
      .getByText("spec-v2-attachment.txt")
      .first()
      .waitFor({ state: "visible", timeout: 10000 });
    await sharedDrawer.getByTestId("shared-media-tab-links").click();
    await sharedDrawer
      .locator('a[href="https://example.com/docs"]')
      .first()
      .waitFor({ state: "visible", timeout: 10000 });
    const linksCls =
      (await sharedDrawer.getByTestId("shared-media-tab-links").getAttribute("class")) || "";
    assert(
      linksCls.includes("bg-accent") ||
        linksCls.includes("bg-[#3390ec]") ||
        linksCls.includes("text-white"),
      `Expected active links tab, got ${linksCls}`,
    );
    await report.screenshot(alicePage, "08-shared-media-drawer.png");

    // 6. Persistent draft + mute/unread/archive
    await alicePage.locator(CHAT_INPUT).fill("Черновик 2.0 сохранён");
    await sleep(450);
    await alicePage.reload({ waitUntil: "domcontentloaded" });
    await alicePage.getByTestId(`conv-draft-${dmId}`).waitFor({ timeout: 10000 });
    await alicePage.getByTestId(`conv-item-${dmId}`).click();
    assert(
      (await alicePage.locator(CHAT_INPUT).inputValue()).includes("Черновик 2.0"),
      "Draft did not restore",
    );
    await report.screenshot(alicePage, "09-persistent-draft-after-reload.png");
    await alicePage.locator(CHAT_INPUT).fill("");

    for (const [act, check] of [
      [`conv-mute-action-${dmId}`, `conv-muted-icon-${dmId}`],
      [`conv-unread-action-${dmId}`, `conv-marked-unread-${dmId}`],
    ]) {
      await alicePage.getByTestId(`conv-item-${dmId}`).hover();
      await alicePage.getByTestId(`conv-actions-btn-${dmId}`).click();
      await alicePage.getByTestId(act).click();
      await alicePage.getByTestId(check).waitFor({ timeout: 5000 });
    }
    await alicePage.getByTestId(`conv-item-${dmId}`).hover();
    await alicePage.getByTestId(`conv-actions-btn-${dmId}`).click();
    await alicePage.getByTestId(`conv-archive-action-${dmId}`).click();
    await alicePage.getByTestId("archive-section-toggle").click();
    await alicePage.getByTestId(`conv-item-${dmId}`).waitFor({ timeout: 5000 });
    await report.screenshot(alicePage, "10-archive-and-preferences.png");
    await alicePage.getByTestId(`conv-item-${dmId}`).hover();
    await alicePage.getByTestId(`conv-actions-btn-${dmId}`).click();
    await alicePage.getByTestId(`conv-archive-action-${dmId}`).click();
    const [xssEndA, xssEndB] = await Promise.all([
      alicePage.evaluate(() => Boolean(window.__xssTriggered)),
      bobPage.evaluate(() => Boolean(window.__xssTriggered)),
    ]);
    assert(
      xss.length === 0 && !xssEndA && !xssEndB,
      `XSS triggered: dialogs=${xss.length}, probes=${xssEndA}/${xssEndB}`,
    );
    report.save({ checks: { chatV2: "passed" } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await Promise.all([aliceCtx, bobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runModerationFormatting() {
  const report = new ReportWriter("chat-moderation-formatting", { checks: {} });
  const browser = await launchBrowser();
  const [ownerCtx, modCtx, memberCtx] = await Promise.all(
    [1, 2, 3].map(() =>
      browser.newContext({
        viewport: { width: 1280, height: 800 },
        permissions: ["microphone", "camera"],
      }),
    ),
  );

  try {
    await Promise.all([
      installXssProbe(ownerCtx),
      installXssProbe(modCtx),
      installXssProbe(memberCtx),
    ]);
    const [owner, mod, member] = await Promise.all([
      registerApiUser({ displayName: "Владелец Мод" }),
      registerApiUser({ displayName: "Модератор Пётр" }),
      registerApiUser({ displayName: "Участник Иван" }),
    ]);
    const [ownerPage, modPage, memberPage] = await Promise.all([
      ownerCtx.newPage(),
      modCtx.newPage(),
      memberCtx.newPage(),
    ]);
    const xss = [];
    for (const p of [ownerPage, modPage, memberPage]) {
      await attachWebRtcProbes(p);
      p.on("dialog", async (d) => {
        xss.push(d.message());
        await d.dismiss();
      });
    }
    await Promise.all([
      loginWithToken(ownerPage, owner.token),
      loginWithToken(modPage, mod.token),
      loginWithToken(memberPage, member.token),
    ]);

    // 1. Broadcast channel discussion + disable comments
    const chanId = (
      await apiRaw("/api/v1/conversations/channels", {
        method: "POST",
        token: owner.token,
        body: {
          title: "Канал с комментариями",
          isPublic: true,
          isBroadcast: true,
          commentsEnabled: true,
          memberIds: [member.user.id],
        },
      })
    ).data.conversation.id;
    assert(
      (
        await apiRaw(`/api/v1/conversations/${chanId}/messages`, {
          method: "POST",
          token: member.token,
          body: { content: "Blocked" },
        })
      ).status === 403,
      "Subscriber root expected 403",
    );
    await apiRaw(`/api/v1/conversations/${chanId}/messages`, {
      method: "POST",
      token: owner.token,
      body: { content: `Пост ${Date.now()}` },
    });
    await Promise.all([
      memberPage.getByTestId(`conv-item-${chanId}`).click(),
      ownerPage.getByTestId(`conv-item-${chanId}`).click(),
    ]);
    await memberPage.getByTestId("post-discussion-btn").first().click();
    const dIn = memberPage.locator('[data-testid="post-discussion-drawer"] textarea');
    await dIn.fill("Первый комментарий к посту!");
    await dIn.press("Enter");
    await ownerPage.getByText("1 комментарий").waitFor({ timeout: 10000 });
    await report.screenshot(memberPage, "01-channel-post-discussion.png");
    await memberPage.getByTestId("post-discussion-close-btn").click();
    await ownerPage.getByTestId("chat-header-info-btn").click();
    await ownerPage.getByTestId("conv-info-edit-btn").click();
    await ownerPage.getByTestId("edit-channel-comments-checkbox").uncheck();
    await ownerPage.getByTestId("conv-info-save-btn").click();
    await ownerPage.getByTestId("conv-info-saved-notice").waitFor({ timeout: 5000 });
    await ownerPage.keyboard.press("Escape");
    const rootMsgId = (
      await apiRaw(`/api/v1/conversations/${chanId}/messages`, { token: owner.token })
    ).data.messages[0].id;
    assert(
      (
        await apiRaw(`/api/v1/conversations/${chanId}/messages`, {
          method: "POST",
          token: member.token,
          body: { content: "After off", threadRootId: rootMsgId },
        })
      ).status === 403,
      "Closed comment expected 403",
    );

    // 2. Group moderation + bulk clean
    const grpId = (
      await apiRaw("/api/v1/conversations/groups", {
        method: "POST",
        token: owner.token,
        body: { title: "Группа Модерация", memberIds: [mod.user.id, member.user.id] },
      })
    ).data.conversation.id;
    for (const p of [ownerPage, modPage, memberPage])
      await p.getByTestId(`conv-item-${grpId}`).click();
    await ownerPage.getByTestId("open-members-btn").click();
    await ownerPage
      .locator('select[aria-label^="Роль для Модератор Пётр"]')
      .selectOption("moderator");
    await ownerPage.getByTestId("member-role-badge-moderator").waitFor({ timeout: 10000 });
    await ownerPage.keyboard.press("Escape");

    for (const s of ["Спам 1", "Спам 2", "Спам 3"])
      await apiRaw(`/api/v1/conversations/${grpId}/messages`, {
        method: "POST",
        token: member.token,
        body: { content: s },
      });
    assert(
      (
        await apiRaw(`/api/v1/conversations/${grpId}`, {
          method: "PATCH",
          token: mod.token,
          body: { title: "Hack" },
        })
      ).status === 403,
      "Mod PATCH settings expected 403",
    );
    assert(
      (
        await apiRaw(`/api/v1/conversations/${grpId}/members/${owner.user.id}/mute`, {
          method: "PATCH",
          token: mod.token,
          body: { durationMinutes: 15 },
        })
      ).status === 403,
      "Mod mute owner expected 403",
    );

    await modPage.getByTestId("open-members-btn").click();
    await modPage.getByTestId("member-mute-btn").first().click();
    await modPage.getByTestId("mute-option-15m").click();
    await modPage.getByTestId("member-muted-badge").waitFor({ timeout: 5000 });
    await report.screenshot(modPage, "02-group-moderation-members.png");
    assert(
      (
        await apiRaw(`/api/v1/conversations/${grpId}/messages`, {
          method: "POST",
          token: member.token,
          body: { content: "Muted" },
        })
      ).status === 403,
      "Muted post expected 403",
    );
    await modPage.getByTestId("member-mute-btn").first().click();
    await modPage.getByTestId("mute-option-unmute").click();
    await modPage.keyboard.press("Escape");
    await apiRaw(`/api/v1/conversations/${grpId}/messages`, {
      method: "POST",
      token: member.token,
      body: { content: "Спам 4" },
    });

    await modPage.getByTestId("conv-header-more-btn").click();
    await modPage.locator('[data-testid="clean-messages-btn"]:visible').click();
    await modPage.getByTestId("clean-by-user-select").selectOption(member.user.id);
    await modPage.getByTestId("clean-by-user-submit-btn").click();
    await waitFor(async () => (await memberPage.getByText("Спам 1").count()) === 0, 10000);

    // 3. Telegram 13 formatting actions + transforms + hotkeys + spoiler + date
    const composer = ownerPage.locator(CHAT_INPUT);
    await composer.fill("пример текста");
    await composer.selectText();
    await composer.click({ button: "right" });
    await ownerPage.getByTestId("formatting-context-menu").waitFor({ timeout: 5000 });
    for (const a of [
      "bold",
      "italic",
      "underline",
      "strikethrough",
      "monospace",
      "spoiler",
      "quote",
      "link",
      "date",
      "uppercase",
      "lowercase",
      "capitalize",
      "clear",
    ]) {
      assert(
        (await ownerPage.getByTestId(`format-action-${a}`).count()) === 1,
        `Missing format-action-${a}`,
      );
    }
    await report.screenshot(ownerPage, "04-formatting-context-menu.png");
    await ownerPage.getByTestId("format-action-uppercase").click();
    assert((await composer.inputValue()) === "ПРИМЕР ТЕКСТА", "Uppercase failed");

    const modKey = IS_MAC ? "Meta" : "Control";
    await composer.fill("слово");
    await composer.selectText();
    await ownerPage.keyboard.press(`${modKey}+b`);
    assert((await composer.inputValue()) === "**слово**", "Bold hotkey failed");
    await composer.selectText();
    await ownerPage.keyboard.press(`${modKey}+Shift+x`);
    assert((await composer.inputValue()).includes("~~**слово**~~"), "Strike hotkey failed");

    await composer.fill("ссылка");
    await composer.selectText();
    await ownerPage.keyboard.press(`${modKey}+u`);
    await ownerPage.getByTestId("format-link-url-input").fill("javascript:alert(1)");
    await ownerPage.getByTestId("format-link-submit-btn").click();
    await ownerPage.getByTestId("format-link-error").waitFor({ timeout: 5000 });
    await ownerPage.getByTestId("format-link-url-input").fill("https://example.com/spec");
    await ownerPage.getByTestId("format-link-submit-btn").click();
    assert(
      (await composer.inputValue()).includes("[ссылка](https://example.com/spec)"),
      "Link insert failed",
    );

    await composer.fill("Встреча ");
    await composer.click({ button: "right" });
    await ownerPage.getByTestId("format-action-date").click();
    await ownerPage.getByTestId("format-date-submit-btn").click();
    await composer.fill(`${await composer.inputValue()} и ||секретный спойлер||`);
    await composer.press("Enter");
    const spoiler = ownerPage.getByTestId("markdown-spoiler").last();
    await spoiler.waitFor({ timeout: 10000 });
    assert(
      (await spoiler.getAttribute("data-revealed")) === "false",
      "Spoiler must start concealed",
    );
    await spoiler.click();
    assert(
      (await spoiler.getAttribute("data-revealed")) === "true",
      "Spoiler must reveal on click",
    );
    await ownerPage.getByTestId("markdown-date-entity").last().click();
    await ownerPage.getByTestId("markdown-date-popover").waitFor({ timeout: 5000 });
    assert(
      (await ownerPage
        .locator('[data-testid="chat-message-list"] a[href^="javascript:"]')
        .count()) === 0,
      "javascript: link rendered",
    );
    await report.screenshot(ownerPage, "05-formatted-messages-rendered.png");

    // 4. Meeting LiveKit moderator panel
    const meet = (
      await apiRaw("/api/v1/meetings", {
        method: "POST",
        token: owner.token,
        body: { title: "Модерируемая Встреча" },
      })
    ).data.meeting;
    for (const p of [ownerPage, modPage, memberPage]) {
      await p.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
      await joinViaPreJoin(p, { waitConnected: true });
    }
    await Promise.all([waitForParticipantCount(ownerPage, 3), waitForParticipantCount(modPage, 3)]);
    await Promise.all([
      ownerPage.getByTestId("participant-count").click(),
      modPage.getByTestId("participant-count").click(),
    ]);
    await ownerPage
      .getByTestId(`meeting-participant-row-user:${mod.user.id}`)
      .getByTestId("moderate-toggle-role-btn")
      .click();
    await modPage.getByTestId("moderate-mute-all-btn").waitFor({ timeout: 10000 });
    await report.screenshot(modPage, "03-meeting-moderator-panel.png");
    assert(
      (
        await apiRaw(`/api/v1/meetings/${meet.id}/moderate`, {
          method: "POST",
          token: mod.token,
          body: { action: "kick_participant", identity: `user:${owner.user.id}` },
        })
      ).status === 403,
      "Mod kick owner expected 403",
    );
    await modPage
      .getByTestId(`meeting-participant-row-user:${member.user.id}`)
      .getByTestId("moderate-kick-btn")
      .click();
    await memberPage.getByTestId("leave-meeting").waitFor({ state: "detached", timeout: 15000 });
    await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: owner.token });
    const xssProbes = await Promise.all(
      [ownerPage, modPage, memberPage].map((p) =>
        p.evaluate(() => Boolean(window.__xssTriggered)).catch(() => false),
      ),
    );
    assert(
      xss.length === 0 && !xssProbes.some(Boolean),
      `XSS triggered: dialogs=${xss.length}, probes=${JSON.stringify(xssProbes)}`,
    );
    report.save({ checks: { moderationFormatting: "passed" } });
  } finally {
    await Promise.all(
      [ownerCtx, modCtx, memberCtx, browser].map((x) => x?.close?.().catch(() => {})),
    );
  }
}

async function runSecurityRegressions() {
  const report = new ReportWriter("chat-security-regressions", { checks: {} });
  const [alice, bob, charlie] = await Promise.all([
    registerApiUser({ displayName: "Алиса Секьюрити" }),
    registerApiUser({ displayName: "Боб МодСекьюрити" }),
    registerApiUser({ displayName: "Чарли МутСекьюрити" }),
  ]);
  const chId = (
    await apiRaw("/api/v1/conversations/channels", {
      method: "POST",
      token: alice.token,
      body: {
        title: "Публичный Канал Регресс",
        isPublic: true,
        isBroadcast: false,
        commentsEnabled: true,
        memberIds: [bob.user.id, charlie.user.id],
      },
    })
  ).data.conversation.id;
  const rootMsgId = (
    await apiRaw(`/api/v1/conversations/${chId}/messages`, {
      method: "POST",
      token: alice.token,
      body: { content: "Корневое сообщение" },
    })
  ).data.message.id;
  const poll = (
    await apiRaw(`/api/v1/conversations/${chId}/polls`, {
      method: "POST",
      token: alice.token,
      body: { question: "Тест?", options: ["Да", "Нет"], allowMultiple: false, isAnonymous: false },
    })
  ).data.message.poll;

  await apiRaw(`/api/v1/conversations/${chId}/members/${bob.user.id}`, {
    method: "PATCH",
    token: alice.token,
    body: { role: "moderator" },
  });
  await apiRaw(`/api/v1/conversations/${chId}/members/${charlie.user.id}/mute`, {
    method: "PATCH",
    token: alice.token,
    body: { durationMinutes: 60 },
  });
  assert(
    (
      await apiRaw(`/api/v1/conversations/${chId}/messages/${rootMsgId}/reactions`, {
        method: "POST",
        token: charlie.token,
        body: { emoji: "🔥" },
      })
    ).status === 403,
    "Muted react expected 403",
  );
  assert(
    (
      await apiRaw(`/api/v1/polls/${poll.id}/vote`, {
        method: "POST",
        token: charlie.token,
        body: { optionIds: [poll.options[0].id] },
      })
    ).status === 403,
    "Muted vote expected 403",
  );

  await apiRaw(`/api/v1/conversations/${chId}/members/${charlie.user.id}`, {
    method: "DELETE",
    token: charlie.token,
  });
  await apiRaw(`/api/v1/conversations/${chId}/join`, { method: "POST", token: charlie.token });
  assert(
    (
      await apiRaw(`/api/v1/conversations/${chId}/messages`, {
        method: "POST",
        token: charlie.token,
        body: { content: "Bypass" },
      })
    ).status === 403,
    "Muted rejoin must stay muted",
  );
  assert(
    (
      await apiRaw(`/api/v1/conversations/${chId}/messages/${rootMsgId}`, {
        method: "DELETE",
        token: bob.token,
      })
    ).status === 403,
    "Mod delete owner expected 403",
  );
  assert(
    (
      await apiRaw(`/api/v1/conversations/${chId}/messages/clean`, {
        method: "POST",
        token: bob.token,
        body: { mode: "all" },
      })
    ).status === 403,
    "Mod clean all expected 403",
  );

  const form = new FormData();
  form.append(
    "file",
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
      type: "image/png",
    }),
    "evil.png",
  );
  assert(
    (
      await fetch(`${API_URL}/api/v1/users/me/avatar`, {
        method: "POST",
        headers: { Authorization: `Bearer ${alice.token}` },
        body: form,
      })
    ).status === 400,
    "Spoofed SVG expected 400",
  );
  assert(
    (await apiRaw(`/api/v1/users/${alice.user.id}/avatar`)).status === 401,
    "Unsigned avatar expected 401",
  );
  report.save({ checks: { securityRegressions: "passed" } });
}

export const suite = {
  id: "chat-v2-moderation",
  description:
    "Chat 2.0 (presence/typing/markdown/polls/search/drafts), channel discussions & moderation, formatting & mute bypass regression",
  cases: {
    "chat-v2": {
      description:
        "Presence, read receipts, typing, markdown/XSS, edit/delete, polls, search/jump, shared media, drafts",
      run: runChatV2,
    },
    "moderation-formatting": {
      description: "Post discussions, group/meeting moderation, 13 Telegram formatting actions",
      run: runModerationFormatting,
    },
    "security-regressions": {
      description:
        "Muted rejoin persistence, mod privilege escalation guards, avatar SVG magic bytes",
      run: runSecurityRegressions,
    },
  },
};
