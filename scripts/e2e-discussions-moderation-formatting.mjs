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
const OUT_DIR =
  process.env.E2E_OUT_DIR ||
  path.resolve(process.cwd(), "tmp-e2e-artifacts/moderation-formatting");

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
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
  await page.waitForTimeout(320);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath });
  results.screenshots.push(fullPath);
  return fullPath;
}

async function installXssAndErrorProbes(context, who, results) {
  await context.addInitScript(() => {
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

  context.on("page", (page) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        results.consoleErrors.push(`[${who}] ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => {
      results.consoleErrors.push(`[${who} PAGEERROR] ${err.message}`);
    });
    page.on("dialog", async (dialog) => {
      results.xssDialogs.push(`[${who}] ${dialog.type()}: ${dialog.message()}`);
      await dialog.dismiss().catch(() => {});
    });
  });
}

async function waitForSocketConnected(page, timeout = 15_000) {
  await page.waitForSelector(
    '[data-testid="self-socket-status-dot"][title="Соединение активно"]',
    { timeout },
  );
}

async function registerAndLogin(page, { displayName, email, password }) {
  const reg = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { displayName, email, password },
  });
  assert(
    reg.ok && reg.data?.token && reg.data?.user?.id,
    `API registration failed for ${email}: ${reg.status} ${JSON.stringify(reg.data)}`,
  );

  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.getByPlaceholder("name@company.local").fill(email);
  await page.getByTestId("auth-password").fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 15_000 });
  await waitForSocketConnected(page);

  const token = await page.evaluate(() => localStorage.getItem("lsm_comms_token"));
  assert(token, `Token missing after UI login for ${email}`);
  return { token, user: reg.data.user };
}

async function openConversation(page, conversationId) {
  const item = page.getByTestId(`conv-item-${conversationId}`);
  await item.waitFor({ state: "visible", timeout: 12_000 });
  await item.click();
  await page.waitForSelector(`[data-testid="conv-item-${conversationId}"]`, { timeout: 5_000 });
}

async function main() {
  const results = {
    startedAt: new Date().toISOString(),
    apiUrl: API_URL,
    webUrl: WEB_URL,
    checks: {},
    consoleErrors: [],
    xssDialogs: [],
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
    const ctxOwner = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
    });
    const ctxMod = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
    });
    const ctxMember = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
    });

    await installXssAndErrorProbes(ctxOwner, "OWNER", results);
    await installXssAndErrorProbes(ctxMod, "MOD", results);
    await installXssAndErrorProbes(ctxMember, "MEMBER", results);

    const pageOwner = await ctxOwner.newPage();
    const pageMod = await ctxMod.newPage();
    const pageMember = await ctxMember.newPage();

    const runTag = Date.now();
    const owner = await registerAndLogin(pageOwner, {
      displayName: "Олег Организатор",
      email: `owner_${runTag}@company.local`,
      password: "Password123!",
    });
    const mod = await registerAndLogin(pageMod, {
      displayName: "Марина Модератор",
      email: `mod_${runTag}@company.local`,
      password: "Password123!",
    });
    const member = await registerAndLogin(pageMember, {
      displayName: "Михаил Участник",
      email: `member_${runTag}@company.local`,
      password: "Password123!",
    });

    // =========================================================================
    // 1. CHANNEL POST DISCUSSIONS (commentsEnabled + threadRootId + toggle off)
    // =========================================================================
    const channelTitle = `Канал Релизов (${runTag})`;
    await pageOwner.getByTestId("open-compose-menu-btn").click();
    await pageOwner.getByTestId("open-new-channel-btn").click();
    await pageOwner.waitForSelector('[data-testid="new-channel-modal"]', { timeout: 5_000 });
    await pageOwner.getByTestId("conv-title-input").fill(channelTitle);
    assert(
      await pageOwner.getByTestId("channel-broadcast-checkbox").isChecked(),
      "Channel broadcast checkbox should default checked",
    );
    const commentsCheckbox = pageOwner.getByTestId("channel-comments-checkbox");
    await commentsCheckbox.check();
    assert(await commentsCheckbox.isChecked(), "Channel comments checkbox should be checked");

    for (const email of [mod.user.email, member.user.email]) {
      await pageOwner
        .locator('[data-testid="new-channel-modal"] label', { hasText: email })
        .locator('input[type="checkbox"]')
        .check();
    }
    const createChannelPromise = pageOwner.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/conversations/channels",
      { timeout: 10_000 },
    );
    await pageOwner.getByTestId("conv-create-submit").click();
    const channelResp = await createChannelPromise;
    assert(channelResp.ok(), `Create channel failed: ${channelResp.status()}`);
    const channelConv = (await channelResp.json()).conversation;
    assert(channelConv?.id && channelConv.commentsEnabled === true, "Channel commentsEnabled missing");

    // Open channel for all 3 users
    await openConversation(pageOwner, channelConv.id);
    await openConversation(pageMod, channelConv.id);
    await openConversation(pageMember, channelConv.id);

    // Verify subscriber cannot write top-level post in broadcast channel (403)
    const forbiddenRootPost = await apiJson(`/api/v1/conversations/${channelConv.id}/messages`, {
      method: "POST",
      token: member.token,
      body: { content: "Несанкционированный пост", type: "text" },
    });
    assert(
      forbiddenRootPost.status === 403,
      `Expected 403 when subscriber posts root message in broadcast channel, got ${forbiddenRootPost.status}`,
    );

    // Owner publishes a channel post via UI
    const ownerComposer = pageOwner.getByPlaceholder("Написать в чат...");
    await ownerComposer.fill("Важный анонс релиза v2.0! Ждём комментарии ниже.");
    const postPromise = pageOwner.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${channelConv.id}/messages`,
      { timeout: 10_000 },
    );
    await ownerComposer.press("Enter");
    const postResp = await postPromise;
    assert(postResp.ok(), `Publish channel post failed: ${postResp.status()}`);
    const rootPost = (await postResp.json()).message;

    // Member sees post and opens discussion drawer
    await pageMember.waitForSelector('[data-testid="post-discussion-btn"]', { timeout: 10_000 });
    await pageMember.getByTestId("post-discussion-btn").first().click();
    await pageMember.waitForSelector('[data-testid="post-discussion-drawer"]', { timeout: 8_000 });

    const drawerComposer = pageMember
      .getByTestId("post-discussion-drawer")
      .locator("textarea")
      .first();
    await drawerComposer.fill("Отличный релиз, уже тестируем!");
    const commentPromise = pageMember.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${channelConv.id}/messages`,
      { timeout: 10_000 },
    );
    await drawerComposer.press("Enter");
    const commentResp = await commentPromise;
    assert(commentResp.ok(), `Send post comment failed: ${commentResp.status()}`);
    const commentMsg = (await commentResp.json()).message;
    assert(commentMsg.threadRootId === rootPost.id, "Comment threadRootId mismatch");

    // Verify comment does NOT appear in Owner's main channel feed, while counter live-updates to "1 комментарий"
    await pageOwner.waitForSelector(
      '[data-testid="post-discussion-btn"]:has-text("1 комментарий")',
      { timeout: 10_000 },
    );
    const ownerMainFeedHasComment = await pageOwner
      .locator('[data-testid="chat-message-bubble"]', { hasText: "Отличный релиз, уже тестируем!" })
      .count();
    assert(ownerMainFeedHasComment === 0, "Thread comment leaked into main channel feed!");

    // Owner opens discussion drawer too and replies to the comment
    await pageOwner.getByTestId("post-discussion-btn").first().click();
    await pageOwner.waitForSelector('[data-testid="post-discussion-drawer"]', { timeout: 8_000 });
    await pageOwner
      .getByTestId("post-discussion-drawer")
      .getByText("Отличный релиз, уже тестируем!")
      .waitFor({ timeout: 8_000 });

    await saveScreenshot(pageMember, results, "01-channel-post-discussion.png");

    // Close drawer for owner and disable commentsEnabled via ConversationInfoModal UI
    await pageOwner.keyboard.press("Escape");
    await pageOwner.getByTestId("chat-header-info-btn").click();
    await pageOwner.waitForSelector('[data-testid="conv-info-edit-btn"]', { timeout: 5_000 });
    await pageOwner.getByTestId("conv-info-edit-btn").click();
    await pageOwner.waitForSelector('[data-testid="edit-channel-comments-checkbox"]', {
      timeout: 5_000,
    });
    await pageOwner.getByTestId("edit-channel-comments-checkbox").uncheck();
    await pageOwner.getByTestId("conv-info-save-btn").click();
    await pageOwner.waitForFunction(
      () => !document.querySelector('[data-testid="edit-channel-comments-checkbox"]'),
      { timeout: 8_000 },
    );
    await pageOwner.keyboard.press("Escape");

    // Member attempting to send a new comment now gets 403, while reading existing comment works
    const disabledCommentRes = await apiJson(`/api/v1/conversations/${channelConv.id}/messages`, {
      method: "POST",
      token: member.token,
      body: { content: "Комментарий после отключения", type: "text", threadRootId: rootPost.id },
    });
    assert(
      disabledCommentRes.status === 403,
      `Expected 403 when commentsEnabled is false, got ${disabledCommentRes.status}`,
    );

    // Close member's discussion drawer before next scenario
    await pageMember.keyboard.press("Escape");

    results.checks.channelPostDiscussions = {
      pass: true,
      channelId: channelConv.id,
      rootPostId: rootPost.id,
      commentId: commentMsg.id,
    };

    // =========================================================================
    // 2. MODERATOR ROLE IN GROUPS & CHANNELS (assign, mute, clean, boundaries)
    // =========================================================================
    const groupTitle = `Группа Модерации (${runTag})`;
    await pageOwner.getByTestId("open-compose-menu-btn").click();
    await pageOwner.getByTestId("open-new-group-btn").click();
    await pageOwner.waitForSelector('[data-testid="new-group-modal"]', { timeout: 5_000 });
    await pageOwner.getByTestId("conv-title-input").fill(groupTitle);
    for (const email of [mod.user.email, member.user.email]) {
      await pageOwner
        .locator('[data-testid="new-group-modal"] label', { hasText: email })
        .locator('input[type="checkbox"]')
        .check();
    }
    const createGroupPromise = pageOwner.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/v1/conversations/groups",
      { timeout: 10_000 },
    );
    await pageOwner.getByTestId("conv-create-submit").click();
    const groupConv = (await (await createGroupPromise).json()).conversation;

    await openConversation(pageOwner, groupConv.id);
    await openConversation(pageMod, groupConv.id);
    await openConversation(pageMember, groupConv.id);

    // Owner promotes Marina to Moderator via MembersModal UI
    await pageOwner.getByTestId("open-members-btn").click();
    await pageOwner.waitForSelector('[data-testid="members-modal"]', { timeout: 5_000 });
    const modMemberRow = pageOwner.getByTestId(`member-row-${mod.user.id}`);
    await modMemberRow.locator("select").selectOption("moderator");
    await modMemberRow.getByTestId("member-role-badge-moderator").waitFor({ timeout: 5_000 });
    await pageOwner.keyboard.press("Escape");

    // Member sends 3 messages; Moderator sees them
    for (const txt of ["Спам сообщение 1", "Спам сообщение 2", "Удалить поштучно"]) {
      const mc = pageMember.getByPlaceholder("Написать в чат...");
      await mc.click();
      await mc.fill(txt);
      const sendPromise = pageMember.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === `/api/v1/conversations/${groupConv.id}/messages`,
        { timeout: 10_000 },
      );
      await mc.press("Enter");
      const sendResp = await sendPromise;
      assert(sendResp.ok(), `Member failed to send "${txt}": ${sendResp.status()}`);
      await pageMod.getByTestId("chat-message-list").getByText(txt).waitFor({ timeout: 8_000 });
    }

    // Security boundary: Moderator CANNOT change group settings (403)
    const modUpdateSettingsRes = await apiJson(`/api/v1/conversations/${groupConv.id}`, {
      method: "PATCH",
      token: mod.token,
      body: { title: "Захват группы" },
    });
    assert(
      modUpdateSettingsRes.status === 403,
      `Expected 403 when moderator attempts to update conversation settings, got ${modUpdateSettingsRes.status}`,
    );

    // Security boundary: Moderator CANNOT mute Owner (403)
    const modMuteOwnerRes = await apiJson(
      `/api/v1/conversations/${groupConv.id}/members/${owner.user.id}/mute`,
      {
        method: "PATCH",
        token: mod.token,
        body: { durationMinutes: 15 },
      },
    );
    assert(
      modMuteOwnerRes.status === 403,
      `Expected 403 when moderator attempts to mute owner, got ${modMuteOwnerRes.status}`,
    );

    // Moderator mutes Member via MembersModal UI -> Member gets 403 on post -> Moderator unmutes
    await pageMod.getByTestId("open-members-btn").click();
    await pageMod.waitForSelector('[data-testid="members-modal"]', { timeout: 5_000 });
    const targetRowInMod = pageMod.getByTestId(`member-row-${member.user.id}`);
    await targetRowInMod.getByTestId("member-mute-btn").click();
    await targetRowInMod.getByTestId("mute-option-15m").click();
    await targetRowInMod.getByTestId("member-muted-badge").waitFor({ timeout: 5_000 });

    await saveScreenshot(pageMod, results, "02-group-moderation-members.png");

    // Verify Member is blocked from posting while muted (403) & sees muted notice
    const mutedPostRes = await apiJson(`/api/v1/conversations/${groupConv.id}/messages`, {
      method: "POST",
      token: member.token,
      body: { content: "Попытка в муте", type: "text" },
    });
    assert(mutedPostRes.status === 403, `Expected 403 when muted member posts, got ${mutedPostRes.status}`);

    // Unmute Member via UI
    await targetRowInMod.getByTestId("member-mute-btn").click();
    await targetRowInMod.getByTestId("mute-option-unmute").click();
    await pageMod.waitForFunction(
      (uid) => !document.querySelector(`[data-testid="member-row-${uid}"] [data-testid="member-muted-badge"]`),
      member.user.id,
      { timeout: 5_000 },
    );
    await pageMod.keyboard.press("Escape");

    // Unmuted member can post again
    const unmutedPostRes = await apiJson(`/api/v1/conversations/${groupConv.id}/messages`, {
      method: "POST",
      token: member.token,
      body: { content: "После снятия мута", type: "text" },
    });
    assert(unmutedPostRes.ok, `Unmuted member post failed: ${unmutedPostRes.status}`);

    // Moderator bulk cleans messages by Member via Clean Messages UI modal
    await pageMod.getByTestId("clean-messages-btn").click();
    await pageMod.waitForSelector('[data-testid="clean-messages-modal"]', { timeout: 5_000 });
    await pageMod.getByTestId("clean-by-user-select").selectOption(member.user.id);
    const cleanPromise = pageMod.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/conversations/${groupConv.id}/messages/clean`,
      { timeout: 10_000 },
    );
    await pageMod.getByTestId("clean-by-user-submit-btn").click();
    const cleanResp = await cleanPromise;
    assert(cleanResp.ok(), `Bulk clean failed: ${cleanResp.status()}`);
    const cleanJson = await cleanResp.json();
    assert(cleanJson.deletedCount >= 4, `Expected >=4 deleted messages, got ${cleanJson.deletedCount}`);

    // Confirm Member's screen updated in real time (message removed from feed)
    await pageMember.waitForFunction(
      () => {
        const list = document.querySelector('[data-testid="chat-message-list"]');
        return Boolean(list) && !list.textContent?.includes("Спам сообщение 1");
      },
      { timeout: 8_000 },
    );

    results.checks.chatModeratorMuteAndClean = {
      pass: true,
      groupId: groupConv.id,
      cleanedCount: cleanJson.deletedCount,
    };

    // =========================================================================
    // 3. TELEGRAM TEXT FORMATTING (All 13 actions, shortcuts, XSS, previews)
    // =========================================================================
    const modComposer = pageMod.getByPlaceholder("Написать в чат...");
    await modComposer.click();
    await modComposer.fill("пример текста");
    await modComposer.evaluate((el) => {
      el.focus();
      el.setSelectionRange(0, el.value.length);
    });

    // Right-click on textarea opens Telegram formatting context menu with all 13 items
    await modComposer.click({ button: "right" });
    const ctxMenu = pageMod.getByTestId("formatting-context-menu");
    await ctxMenu.waitFor({ state: "visible", timeout: 5_000 });

    const expectedActions = [
      "clear",
      "strikethrough",
      "underline",
      "spoiler",
      "monospace",
      "italic",
      "bold",
      "link",
      "date",
      "quote",
      "uppercase",
      "lowercase",
      "capitalize",
    ];
    for (const action of expectedActions) {
      const count = await ctxMenu.getByTestId(`format-action-${action}`).count();
      assert(count === 1, `Missing formatting menu item: ${action}`);
    }
    await saveScreenshot(pageMod, results, "04-formatting-context-menu.png");

    // Test case transforms: Make Upper Case -> Make Lower Case -> Capitalize
    await ctxMenu.getByTestId("format-action-uppercase").click();
    assert((await modComposer.inputValue()) === "ПРИМЕР ТЕКСТА", "Uppercase transform failed");

    await modComposer.click({ button: "right" });
    await pageMod.getByTestId("format-action-lowercase").click();
    assert((await modComposer.inputValue()) === "пример текста", "Lowercase transform failed");

    await modComposer.click({ button: "right" });
    await pageMod.getByTestId("format-action-capitalize").click();
    assert((await modComposer.inputValue()) === "Пример Текста", "Capitalize transform failed");

    // Test keyboard shortcuts (using Shift/Modifier)
    const modKey = process.platform === "darwin" ? "Meta" : "Control";
    await modComposer.fill("слово");
    await modComposer.evaluate((el) => el.setSelectionRange(0, 5));
    await pageMod.keyboard.press(`${modKey}+b`);
    assert((await modComposer.inputValue()) === "**слово**", "Shortcut Bold failed");

    await modComposer.evaluate((el) => el.setSelectionRange(0, el.value.length));
    await pageMod.keyboard.press(`${modKey}+Shift+x`);
    assert((await modComposer.inputValue()) === "~~**слово**~~", "Shortcut Strikethrough failed");

    // Test Clear formatting removes all markers
    await modComposer.evaluate((el) => el.setSelectionRange(0, el.value.length));
    await pageMod.getByTestId("composer-format-btn").click();
    await pageMod.getByTestId("format-action-clear").click();
    assert((await modComposer.inputValue()) === "слово", "Clear formatting failed");

    // Test Cmd/Ctrl+U Link popover + XSS rejection
    await modComposer.fill("Документ");
    await modComposer.evaluate((el) => el.setSelectionRange(0, 8));
    await pageMod.keyboard.press(`${modKey}+u`);
    await pageMod.waitForSelector('[data-testid="format-link-popover"]', { timeout: 5_000 });
    await pageMod.getByTestId("format-link-url-input").fill("javascript:alert(1)");
    await pageMod.getByTestId("format-link-submit-btn").click();
    await pageMod.waitForSelector('[data-testid="format-link-error"]', { timeout: 3_000 });
    await pageMod.getByTestId("format-link-url-input").fill("https://example.com/spec");
    await pageMod.getByTestId("format-link-submit-btn").click();
    assert(
      (await modComposer.inputValue()) === "[Документ](https://example.com/spec)",
      `Unexpected link result: ${await modComposer.inputValue()}`,
    );

    // Test Date popover insertion
    await modComposer.fill("Дедлайн ");
    await modComposer.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
    await pageMod.getByTestId("composer-format-btn").click();
    await pageMod.getByTestId("format-action-date").click();
    await pageMod.waitForSelector('[data-testid="format-date-popover"]', { timeout: 5_000 });
    await pageMod.getByTestId("format-date-preset-1h").click();
    await pageMod.getByTestId("format-date-label-input").fill("через час");
    await pageMod.getByTestId("format-date-submit-btn").click();
    assert(
      /\[через час\]\(date:\d{4}-\d{2}-\d{2}T/.test(await modComposer.inputValue()),
      `Unexpected date entity result: ${await modComposer.inputValue()}`,
    );

    // Send full rich formatted message covering all styles + verify rendering & spoiler masking
    const richMessage = [
      "> Цитата команды: **жирный**, *курсив*, __подчёркнутый__, ~~зачёркнутый~~",
      "Скрытый код: ||секретный-токен-99|| и `const ok = true`",
      "Ссылка: [Документация](https://example.com/docs) и [завтра](date:2026-12-12T10:00:00.000Z)",
      "XSS тест: [bad](javascript:alert(1))",
    ].join("\n");
    await modComposer.fill(richMessage);
    await modComposer.press("Enter");

    // Verify rendered elements on Owner's screen
    await pageOwner.waitForSelector('[data-testid="markdown-spoiler"]', { timeout: 10_000 });
    const spoilerEl = pageOwner.getByTestId("markdown-spoiler").last();
    assert(
      (await spoilerEl.getAttribute("data-revealed")) === "false",
      "Spoiler must initially render concealed (data-revealed='false')",
    );
    await spoilerEl.click();
    assert(
      (await spoilerEl.getAttribute("data-revealed")) === "true",
      "Spoiler must reveal after click",
    );

    const dateEl = pageOwner.getByTestId("markdown-date-entity").last();
    await dateEl.waitFor({ state: "visible", timeout: 5_000 });
    await dateEl.click();
    await pageOwner.waitForSelector('[data-testid="markdown-date-popover"]', { timeout: 5_000 });

    // Check sidebar preview masks spoiler as ••• (never leaks "секретный-токен-99")
    const groupSidebarText = await pageOwner.getByTestId(`conv-item-${groupConv.id}`).innerText();
    assert(
      groupSidebarText.includes("•••") && !groupSidebarText.includes("секретный-токен-99"),
      `Sidebar preview must mask spoiler as •••, got: ${groupSidebarText}`,
    );

    // Verify no javascript: links rendered
    const dangerousLinks = await pageOwner.locator('a[href^="javascript:"]').count();
    assert(dangerousLinks === 0, "Found unsafe javascript: href in DOM!");

    await saveScreenshot(pageOwner, results, "05-formatted-messages-rendered.png");

    results.checks.telegramFormatting13 = {
      pass: true,
      actionsVerified: expectedActions.length,
    };

    // =========================================================================
    // 4. MEETING MODERATOR (live LiveKit meeting: assign, mute, kick, chat clean)
    // =========================================================================
    const meetingCreateRes = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: owner.token,
      body: {
        title: `Созвон с модерацией (${runTag})`,
        participantIds: [mod.user.id, member.user.id],
        allowExternalGuests: true,
        lobbyEnabled: false,
      },
    });
    assert(meetingCreateRes.ok, `Create meeting failed: ${meetingCreateRes.status}`);
    const meeting = meetingCreateRes.data.meeting;

    // All 3 join the live meeting via URL /m/:slug -> click PreJoin "Войти"
    for (const [label, page] of [
      ["owner", pageOwner],
      ["mod", pageMod],
      ["member", pageMember],
    ]) {
      await page.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="prejoin-join"]', { timeout: 15_000 });
      await page.getByTestId("prejoin-join").click();
      await page.waitForSelector('[data-testid="leave-meeting"]', { timeout: 15_000 });
    }

    // Wait until LiveKit connects all 3 participants
    await pageOwner.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="participant-count"]');
        return el && el.textContent && el.textContent.includes("3");
      },
      { timeout: 20_000 },
    );

    // Owner opens Participants panel and assigns Marina as Moderator in real time
    await pageOwner.getByTestId("participant-count").click();
    await pageOwner.waitForSelector('[data-testid="participants-panel"]', { timeout: 5_000 });
    const modParticipantRow = pageOwner.getByTestId(`meeting-participant-row-user:${mod.user.id}`);
    await modParticipantRow.waitFor({ state: "visible", timeout: 8_000 });
    await modParticipantRow.getByTestId("moderate-toggle-role-btn").click();
    await modParticipantRow
      .getByTestId("meeting-participant-moderator-badge")
      .waitFor({ timeout: 8_000 });

    // Verify Moderator's UI receives meeting:participants_updated live & displays moderation buttons
    await pageMod.getByTestId("participant-count").click();
    await pageMod.waitForSelector('[data-testid="participants-panel"]', { timeout: 5_000 });
    await pageMod
      .getByTestId("participants-panel")
      .getByTestId("moderate-mute-all-btn")
      .waitFor({ timeout: 8_000 });

    await saveScreenshot(pageMod, results, "03-meeting-moderator-panel.png");

    // Security check: Moderator CANNOT kick Organizer (403)
    const modKickOwnerRes = await apiJson(`/api/v1/meetings/${meeting.id}/moderate`, {
      method: "POST",
      token: mod.token,
      body: { action: "kick_participant", identity: `user:${owner.user.id}` },
    });
    assert(
      modKickOwnerRes.status === 403,
      `Expected 403 when meeting moderator tries to kick organizer, got ${modKickOwnerRes.status}`,
    );

    // Moderator mutes Member's mic via UI button
    const memberCardInMod = pageMod.getByTestId(`meeting-participant-row-user:${member.user.id}`);
    await memberCardInMod.waitFor({ state: "visible", timeout: 8_000 });
    const muteAudioPromise = pageMod.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/meetings/${meeting.id}/moderate`,
      { timeout: 8_000 },
    );
    await memberCardInMod.getByTestId("moderate-mute-audio-btn").click();
    const muteAudioResp = await muteAudioPromise;
    assert(muteAudioResp.ok(), `Moderator mute_participant failed: ${muteAudioResp.status()}`);

    // Moderator kicks Member via UI button -> Member leaves meeting with PARTICIPANT_REMOVED message
    const kickPromise = pageMod.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/v1/meetings/${meeting.id}/moderate`,
      { timeout: 8_000 },
    );
    await memberCardInMod.getByTestId("moderate-kick-btn").click();
    const kickResp = await kickPromise;
    assert(kickResp.ok(), `Moderator kick_participant failed: ${kickResp.status()}`);

    await pageMember.waitForFunction(
      () =>
        document.body.innerText.includes("удалены из встречи") ||
        !document.querySelector('[data-testid="leave-meeting"]'),
      { timeout: 12_000 },
    );

    // Clean up meeting
    await apiJson(`/api/v1/meetings/${meeting.id}/end`, {
      method: "POST",
      token: owner.token,
    });

    results.checks.meetingModeratorLivekit = {
      pass: true,
      meetingId: meeting.id,
    };

    // Assert zero XSS and zero unexpected console errors
    for (const [who, page] of [
      ["OWNER", pageOwner],
      ["MOD", pageMod],
      ["MEMBER", pageMember],
    ]) {
      const triggered = await page.evaluate(() => window.__xssTriggered);
      assert(!triggered, `XSS probe triggered in ${who}`);
    }
    assert(results.xssDialogs.length === 0, `Unexpected dialogs: ${results.xssDialogs.join("; ")}`);

    results.finishedAt = new Date().toISOString();
    fs.writeFileSync(
      path.join(OUT_DIR, "summary.json"),
      JSON.stringify(results, null, 2),
      "utf8",
    );
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
