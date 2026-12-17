/**
 * Telegram-style chat features end-to-end: private/public groups & discover isolation, invite
 * links with approval, forum topics (unread isolation, closed topics), custom bots + @helper_bot
 * + "/" autocomplete + removal revocation, drop-in group video chat, desktop right-click menus
 * and mobile long-press / swipe-back. State is prepared through the public API; every user-facing
 * surface is then verified in Playwright against the running web client.
 */
import {
  apiJson,
  assert,
  createUserSession,
  launchBrowser,
  loginWithToken,
  ReportWriter,
  registerApiUser,
  sleep,
  waitFor,
} from "../lib/e2e.mjs";

const CHAT_INPUT = 'textarea[placeholder="Написать в чат..."]';
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function call(token, method, urlPath, body) {
  const res = await apiJson(urlPath, { method, token, body });
  return res;
}

async function expectOk(token, method, urlPath, body) {
  const res = await call(token, method, urlPath, body);
  assert(res.ok, `${method} ${urlPath} -> ${res.status} ${res.text}`);
  return res.data;
}

async function expectStatus(token, method, urlPath, status, body) {
  const res = await call(token, method, urlPath, body);
  assert(
    res.status === status,
    `${method} ${urlPath}: expected ${status}, got ${res.status} ${res.text}`,
  );
  return res.data;
}

const messagesOf = async (token, conversationId) =>
  (await expectOk(token, "GET", `/api/v1/conversations/${conversationId}/messages?limit=50`))
    .messages ?? [];

async function openConversation(page, conversationId) {
  await page.getByTestId(`conv-item-${conversationId}`).first().click();
  await page.locator(CHAT_INPUT).first().waitFor({ timeout: 15_000 });
}

async function expectSidebarCompact(page, compact) {
  const sidebar = page.getByTestId("chat-sidebar");
  await waitFor(
    async () => (await sidebar.getAttribute("data-compact")) === String(compact),
    5_000,
  );
  await waitFor(async () => {
    const box = await sidebar.boundingBox();
    return Boolean(box && (compact ? box.width <= 80 : box.width >= 280));
  }, 5_000);
}

/** Dispatches a native single-finger touch sequence inside the page (long-press / edge swipe). */
async function touchSequence(page, selector, points, holdMs = 0) {
  await page.evaluate(
    async ({ selector: sel, points: pts, holdMs: hold }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`touch target not found: ${sel}`);
      const touch = ([x, y]) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      const fire = (type, p) => {
        const live = type === "touchend" ? [] : [touch(p)];
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: live,
            targetTouches: live,
            changedTouches: [touch(p)],
          }),
        );
      };
      const tick = (ms) => new Promise((r) => setTimeout(r, ms));
      fire("touchstart", pts[0]);
      for (const p of pts.slice(1)) {
        await tick(16);
        fire("touchmove", p);
      }
      if (hold) await tick(hold);
      fire("touchend", pts[pts.length - 1]);
    },
    { selector, points, holdMs },
  );
}

async function runTelegramFeatures() {
  const report = new ReportWriter("chat-telegram", { checks: {} });
  const checks = {};
  const stamp = Date.now();
  const [owner, alice, bob] = await Promise.all([
    registerApiUser({ displayName: "Олег Владелец" }),
    registerApiUser({ displayName: "Алиса Участник" }),
    registerApiUser({ displayName: "Борис Гость" }),
  ]);

  const createdConversationIds = [];
  const createdInviteLinks = [];
  let createdBotId = null;
  let helperBotId = null;
  let forum = null;
  let open = null;

  try {
    // 1. Private group never appears in /discover; a public one does.
    forum = (
      await expectOk(owner.token, "POST", "/api/v1/conversations/groups", {
        title: `Форум ${stamp}`,
        memberIds: [alice.user.id],
        topicsEnabled: true,
      })
    ).conversation;
    createdConversationIds.push(forum.id);
    open = (
      await expectOk(owner.token, "POST", "/api/v1/conversations/groups", {
        title: `Открытая ${stamp}`,
        memberIds: [],
        isPublic: true,
      })
    ).conversation;
    createdConversationIds.push(open.id);
    const discovered = await expectOk(
      bob.token,
      "GET",
      `/api/v1/conversations/discover?q=${encodeURIComponent(String(stamp))}`,
    );
    const discoveredIds = new Set(discovered.channels.map((c) => c.id));
    assert(discoveredIds.has(open.id), "public group must be discoverable");
    assert(!discoveredIds.has(forum.id), "private group must never leak into /discover");
    await expectStatus(bob.token, "GET", `/api/v1/conversations/${forum.id}/topics`, 403);
    checks.privateDiscoverIsolation = "passed";

    // 2. Invite link with approval: pending -> approved -> member.
    const link = (
      await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/invite-links`, {
        requiresApproval: true,
        label: "e2e",
      })
    ).link;
    createdInviteLinks.push({ conversationId: forum.id, linkId: link.id });
    const pending = await expectOk(bob.token, "POST", `/api/v1/invite-links/${link.code}/join`);
    assert(pending.status === "pending_approval", `expected pending, got ${pending.status}`);
    const requests = (
      await expectOk(owner.token, "GET", `/api/v1/conversations/${forum.id}/join-requests`)
    ).requests;
    const bobRequest = requests.find((r) => r.userId === bob.user.id);
    assert(bobRequest, "owner must see Bob's join request");
    await expectOk(
      owner.token,
      "POST",
      `/api/v1/conversations/${forum.id}/join-requests/${bobRequest.id}/resolve`,
      { decision: "approve" },
    );
    const members = (
      await expectOk(owner.token, "GET", `/api/v1/conversations/${forum.id}/members`)
    ).members;
    assert(
      members.some((m) => m.userId === bob.user.id),
      "approved requester becomes a member",
    );
    checks.inviteApproval = "passed";

    // 3. Forum topics: unread isolation per topic + closed topic enforcement.
    const releases = (
      await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/topics`, {
        title: "Релизы",
      })
    ).topic;
    const topics = (await expectOk(owner.token, "GET", `/api/v1/conversations/${forum.id}/topics`))
      .topics;
    const general = topics.find((t) => t.isGeneral);
    assert(general, "General topic exists for a forum group");
    for (const [topicId, content] of [
      [general.id, "Сообщение в общем чате"],
      [releases.id, "Релиз 1.0 готов"],
    ])
      await expectOk(alice.token, "POST", `/api/v1/conversations/${forum.id}/messages`, {
        content,
        topicId,
      });
    await expectOk(
      owner.token,
      "POST",
      `/api/v1/conversations/${forum.id}/topics/${general.id}/read`,
    );
    const afterRead = (
      await expectOk(owner.token, "GET", `/api/v1/conversations/${forum.id}/topics`)
    ).topics;
    const unread = Object.fromEntries(afterRead.map((t) => [t.id, t.unreadCount]));
    assert(
      unread[general.id] === 0 && unread[releases.id] === 1,
      `topic unread ${JSON.stringify(unread)}`,
    );
    await expectOk(
      owner.token,
      "PATCH",
      `/api/v1/conversations/${forum.id}/topics/${releases.id}`,
      {
        isClosed: true,
      },
    );
    await expectStatus(alice.token, "POST", `/api/v1/conversations/${forum.id}/messages`, 403, {
      content: "в закрытую тему",
      topicId: releases.id,
    });
    checks.forumTopicsApi = "passed";

    // 4. Bots: custom API bot, @helper_bot, removal revocation.
    const createdBot = await expectOk(owner.token, "POST", "/api/v1/bots", {
      username: `e2e_${String(stamp).slice(-8)}_bot`,
      displayName: "E2E бот",
      commands: [{ command: "/status", description: "Статус" }],
    });
    createdBotId = createdBot.bot.id;
    const botToken = createdBot.apiToken;
    await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/bots`, {
      botId: createdBot.bot.id,
    });
    const helper = (await expectOk(owner.token, "GET", "/api/v1/bots")).bots.find(
      (b) => b.username === "helper_bot",
    );
    assert(helper, "built-in helper_bot is listed");
    helperBotId = helper.id;
    await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/bots`, {
      botId: helper.id,
    });
    const botPost = await apiJson("/api/v1/bot-api/messages", {
      method: "POST",
      headers: { authorization: `Bot ${botToken}` },
      body: { conversationId: forum.id, content: "Бот на связи" },
    });
    assert(botPost.status === 201, `bot-api post: ${botPost.status} ${botPost.text}`);
    await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/messages`, {
      content: "/ping@helper_bot",
    });
    await waitFor(
      async () => (await messagesOf(owner.token, forum.id)).some((m) => /pong/.test(m.content)),
      15_000,
    );
    checks.bots = "passed";

    const browser = await launchBrowser();
    const sessions = [];
    try {
      // 5. Desktop UI: topics pane, "/" autocomplete, right-click menus, video chat banner.
      const desk = await createUserSession(browser, { label: "OWNER", viewport: DESKTOP });
      sessions.push(desk);
      const page = desk.page;
      await loginWithToken(page, owner.token, {
        waitSelector: `[data-testid="conv-item-${forum.id}"]`,
      });
      await expectSidebarCompact(page, false);
      await openConversation(page, forum.id);
      await expectSidebarCompact(page, true);
      if ((await page.getByTestId(`topic-row-${releases.id}`).count()) === 0)
        await page.getByTestId("chat-header-topics-btn").click();
      await page.getByTestId(`topic-row-${releases.id}`).waitFor({ timeout: 10_000 });
      await page.getByTestId(`topic-closed-${releases.id}`).waitFor({ timeout: 10_000 });
      const releasesUnread =
        (await page.getByTestId(`topic-unread-${releases.id}`).textContent()) ?? "";
      assert(releasesUnread.includes("1"), `Релизы unread badge: "${releasesUnread}"`);
      assert(
        (await page.getByTestId(`topic-unread-${general.id}`).count()) === 0,
        "General has no unread badge after it was read",
      );
      await report.screenshot(page, "01-forum-topics.png");
      await page.getByTestId(`topic-row-${general.id}`).click();
      await page.locator(CHAT_INPUT).first().fill("/");
      await page.getByTestId("bot-command-autocomplete").waitFor({ timeout: 10_000 });
      await page.getByTestId("bot-command-option-ping").waitFor({ timeout: 5_000 });
      await report.screenshot(page, "02-bot-autocomplete.png");
      await page.locator(CHAT_INPUT).first().fill("");
      checks.forumAndAutocompleteUi = "passed";

      await page.getByTestId(`conv-item-${forum.id}`).first().click({ button: "right" });
      await page.getByTestId(`conv-context-menu-${forum.id}`).waitFor({ timeout: 5_000 });
      await page.getByTestId(`conv-ctx-topics-${forum.id}`).waitFor();
      await page.keyboard.press("Escape");
      await page.getByTestId(`conv-context-menu-${forum.id}`).waitFor({ state: "detached" });
      await page.locator("[data-message-id]").last().click({ button: "right" });
      await page.getByTestId("msg-ctx-reactions").waitFor({ timeout: 5_000 });
      await report.screenshot(page, "03-desktop-context-menu.png");
      await page.keyboard.press("Escape");
      checks.desktopContextMenus = "passed";

      await page.getByTestId("chat-list-expand-btn").click();
      await expectSidebarCompact(page, false);
      await page.getByTestId("chat-list-collapse-btn").click();
      await expectSidebarCompact(page, true);
      await page.getByTestId("group-topics-close-btn").click();
      await page.getByTestId("group-topics-pane").waitFor({ state: "detached", timeout: 5_000 });
      await expectSidebarCompact(page, false);
      await page.getByTestId("chat-header-topics-btn").click();
      await page.getByTestId("group-topics-pane").waitFor({ timeout: 5_000 });
      await expectSidebarCompact(page, true);
      await openConversation(page, open.id);
      await expectSidebarCompact(page, false);
      await openConversation(page, forum.id);
      await expectSidebarCompact(page, true);
      checks.compactAvatarRail = "passed";

      // Drop-in video chat: banner + live count, never the incoming-call modal.
      const started = await call(
        alice.token,
        "POST",
        `/api/v1/conversations/${forum.id}/video-chat/start`,
        {
          withVideo: false,
          notifyMembers: true,
        },
      );
      assert(started.status === 201, `video-chat/start: ${started.status} ${started.text}`);
      await page.getByTestId("group-video-chat-banner").waitFor({ timeout: 10_000 });
      await sleep(3_000);
      assert(
        (await page.getByTestId("incoming-call-modal").count()) === 0,
        "drop-in video chat must not ring members",
      );
      await expectOk(bob.token, "POST", `/api/v1/conversations/${forum.id}/video-chat/join`);
      await waitFor(
        async () =>
          ((await page.getByTestId("group-video-chat-banner-count").textContent()) ?? "").includes(
            "2",
          ),
        10_000,
      );
      await report.screenshot(page, "04-video-chat-banner.png");
      await expectStatus(
        alice.token,
        "POST",
        `/api/v1/conversations/${forum.id}/video-chat/start`,
        200,
        {
          withVideo: false,
        },
      );
      await expectOk(alice.token, "POST", `/api/v1/conversations/${forum.id}/video-chat/end`);
      await page
        .getByTestId("group-video-chat-banner")
        .waitFor({ state: "detached", timeout: 10_000 });
      const ended = await expectOk(
        owner.token,
        "GET",
        `/api/v1/conversations/${forum.id}/video-chat`,
      );
      assert(ended.videoChat === null, "video chat is torn down after end");
      checks.dropInVideoChat = "passed";

      // 6. Mobile PWA: long-press opens the message menu, edge swipe returns to the list.
      const phone = await createUserSession(browser, {
        label: "ALICE-MOBILE",
        viewport: PHONE,
        isMobile: true,
        hasTouch: true,
      });
      sessions.push(phone);
      await loginWithToken(phone.page, alice.token, {
        waitSelector: `[data-testid="conv-item-${forum.id}"]`,
      });
      await openConversation(phone.page, forum.id);
      await phone.page.getByTestId("group-topics-screen").waitFor({ timeout: 5_000 });
      await phone.page.getByTestId(`topic-row-${general.id}`).click();
      const lastRow = phone.page
        .locator("[data-message-id]", { hasText: "Сообщение в общем чате" })
        .first();
      await lastRow.waitFor({ timeout: 10_000 });
      await lastRow.scrollIntoViewIfNeeded();
      await lastRow.evaluate((el) => el.setAttribute("data-e2e-press-target", "1"));
      const msgBox = await lastRow.boundingBox();
      assert(msgBox, "a message row is visible on mobile");
      const center = [msgBox.x + msgBox.width / 2, msgBox.y + msgBox.height / 2];
      await touchSequence(phone.page, '[data-e2e-press-target="1"]', [center], 700);
      await phone.page.getByTestId("msg-ctx-reactions").waitFor({ timeout: 5_000 });
      await report.screenshot(phone.page, "05-mobile-long-press.png");
      await phone.page.keyboard.press("Escape");
      await phone.page
        .getByTestId("msg-ctx-reactions")
        .waitFor({ state: "detached", timeout: 5_000 });
      const midY = PHONE.height / 2;
      const swipe = Array.from({ length: 12 }, (_, i) => [6 + i * 26, midY]);
      await phone.page.evaluate(() => {
        const list = document.querySelector('[data-testid="chat-message-list"]');
        list?.closest("section")?.setAttribute("data-e2e-swipe-target", "1");
      });
      await touchSequence(phone.page, '[data-e2e-swipe-target="1"]', swipe);
      await phone.page.getByTestId("group-topics-screen").waitFor({ timeout: 5_000 });
      await sleep(300);
      await touchSequence(phone.page, '[data-e2e-swipe-target="1"]', swipe);
      await phone.page.locator(CHAT_INPUT).first().waitFor({ state: "hidden", timeout: 5_000 });
      await phone.page.getByTestId(`conv-item-${forum.id}`).first().waitFor({ timeout: 5_000 });
      const mobileSidebar = phone.page.getByTestId("chat-sidebar");
      assert(
        (await mobileSidebar.getAttribute("data-compact")) === "false",
        "mobile chat list must never collapse into avatar rail",
      );
      const mobileSidebarBox = await mobileSidebar.boundingBox();
      assert(
        mobileSidebarBox && mobileSidebarBox.width >= 350,
        `mobile chat list width must remain full, got ${mobileSidebarBox?.width}`,
      );
      await report.screenshot(phone.page, "06-mobile-swipe-back.png");
      checks.mobileGestures = "passed";
    } finally {
      for (const s of sessions) await s.close();
      await browser.close().catch(() => {});
    }

    // 7. Member removal revokes the bot link and bans the removed human.
    await expectOk(
      owner.token,
      "DELETE",
      `/api/v1/conversations/${forum.id}/members/${createdBot.bot.userId}`,
    );
    const revoked = await apiJson("/api/v1/bot-api/messages", {
      method: "POST",
      headers: { authorization: `Bot ${botToken}` },
      body: { conversationId: forum.id, content: "после удаления" },
    });
    assert(revoked.status === 403, `removed bot must not post: ${revoked.status}`);
    const bots = (await expectOk(owner.token, "GET", `/api/v1/conversations/${forum.id}/bots`))
      .bots;
    assert(!bots.some((b) => b.botId === createdBot.bot.id), "bot link revoked on member removal");
    await expectOk(
      owner.token,
      "DELETE",
      `/api/v1/conversations/${forum.id}/members/${bob.user.id}`,
    );
    const openLink = (
      await expectOk(owner.token, "POST", `/api/v1/conversations/${forum.id}/invite-links`, {})
    ).link;
    createdInviteLinks.push({ conversationId: forum.id, linkId: openLink.id });
    await expectStatus(bob.token, "POST", `/api/v1/invite-links/${openLink.code}/join`, 403);
    checks.removalRevocation = "passed";

    report.save({ checks });
    console.log(`[chat-telegram] checks: ${JSON.stringify(checks)}`);
  } finally {
    // Best-effort cleanup of created test bot, invite links and test conversations.
    if (forum) {
      await call(owner.token, "POST", `/api/v1/conversations/${forum.id}/video-chat/end`).catch(
        () => {},
      );
      if (helperBotId) {
        await call(
          owner.token,
          "DELETE",
          `/api/v1/conversations/${forum.id}/bots/${helperBotId}`,
        ).catch(() => {});
      }
    }
    for (const { conversationId, linkId } of createdInviteLinks) {
      await call(
        owner.token,
        "DELETE",
        `/api/v1/conversations/${conversationId}/invite-links/${linkId}`,
      ).catch(() => {});
    }
    if (createdBotId) {
      await call(owner.token, "DELETE", `/api/v1/bots/${createdBotId}`).catch(() => {});
    }
    for (const convId of createdConversationIds) {
      await call(owner.token, "PATCH", `/api/v1/conversations/${convId}`, {
        isPublic: false,
      }).catch(() => {});
      await call(owner.token, "POST", `/api/v1/conversations/${convId}/messages/clean`, {
        mode: "all",
      }).catch(() => {});
      for (const uid of [alice.user.id, bob.user.id, owner.user.id]) {
        await call(owner.token, "DELETE", `/api/v1/conversations/${convId}/members/${uid}`).catch(
          () => {},
        );
      }
    }
  }
}

export const suite = {
  id: "chat-telegram",
  description:
    "Telegram-style groups: privacy/discover, invites & approval, forum topics, bots, video chat, gestures",
  cases: {
    "telegram-features": {
      description:
        "Private group isolation, invite approval, topic unread/closed, bots + autocomplete, drop-in video chat, desktop context menu, mobile long-press + swipe-back",
      run: runTelegramFeatures,
    },
  },
};
