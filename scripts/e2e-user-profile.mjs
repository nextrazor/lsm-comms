import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const API_URL = process.env.E2E_API_URL || "http://localhost:4000";
const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:5173";
const CHROME_PATH =
  process.env.E2E_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = process.env.E2E_OUT_DIR || path.resolve(process.cwd(), "tmp-e2e-profile");

fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal valid 16x16 solid blue PNG (base64)
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAIElEQVR42mNk+M9QzwAEjDAGNgWjBgw3AwYGBgYGRgYAD0AB/2v3h8QAAAAASUVORK5CYII=";
const SAMPLE_PNG_PATH = path.join(OUT_DIR, "test-avatar.png");
fs.writeFileSync(SAMPLE_PNG_PATH, Buffer.from(SAMPLE_PNG_BASE64, "base64"));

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

function decodeJwtPayload(jwt) {
  const parts = jwt.split(".");
  assert(parts.length === 3, "Invalid JWT structure");
  const payloadStr = Buffer.from(parts[1], "base64url").toString("utf8");
  return JSON.parse(payloadStr);
}

async function registerUser(prefix) {
  const email = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@lsm.local`;
  const password = "TestPassword123!";
  const displayName = prefix === "alice" ? "Алиса Тест" : "Боб Тест";
  const res = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: { email, password, displayName },
  });
  assert(res.ok, `Register ${prefix} failed: ${res.status} ${JSON.stringify(res.json)}`);
  return { email, password, token: res.json.token, user: res.json.user };
}

async function loginPage(page, token) {
  await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  await page.evaluate((t) => {
    localStorage.setItem("lsm_comms_token", t);
  }, token);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="rail-profile-btn"]', { timeout: 15000 });
}

async function main() {
  console.log("[e2e-profile] Starting E2E verification for User Profile, Avatar & Status Emoji...");

  const alice = await registerUser("alice");
  const bob = await registerUser("bob");
  console.log(`[e2e-profile] Registered Alice (${alice.user.id}) and Bob (${bob.user.id})`);

  // Create DM between Alice & Bob
  const dmRes = await apiJson("/api/v1/conversations/dm", {
    method: "POST",
    token: alice.token,
    body: { targetUserId: bob.user.id },
  });
  assert(dmRes.ok, `Create DM failed: ${dmRes.status}`);
  const convId = dmRes.json.conversation.id;

  const browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--disable-gpu",
      "--no-sandbox",
    ],
  });

  const report = {
    startedAt: new Date().toISOString(),
    checks: {},
    screenshots: [],
  };

  try {
    const aliceCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const bobCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const alicePage = await aliceCtx.newPage();
    const bobPage = await bobCtx.newPage();

    // 1. Alice opens Profile Settings modal and fills all fields + uploads avatar
    await loginPage(alicePage, alice.token);
    await alicePage.click('[data-testid="rail-profile-btn"]');
    await alicePage.click('[data-testid="open-profile-settings-btn"]');
    await alicePage.waitForSelector('[data-testid="profile-settings-modal"]', { timeout: 10000 });

    await alicePage.fill('[data-testid="profile-display-name-input"]', "Алиса Смирнова");
    await alicePage.fill('[data-testid="profile-full-name-input"]', "Смирнова Алиса Сергеевна");
    await alicePage.fill('[data-testid="profile-job-title-input"]', "Руководитель разработки");
    await alicePage.fill('[data-testid="profile-phone-input"]', "+7 (999) 555-01-42");
    await alicePage.fill(
      '[data-testid="profile-address-input"]',
      "Москва, ул. Тверская 12, оф. 405",
    );
    await alicePage.fill(
      '[data-testid="profile-bio-input"]',
      "Отвечаю за платформу корпоративных коммуникаций LSM.Comms",
    );
    await alicePage.fill('[data-testid="profile-status-text-input"]', "Готовлю релиз");
    await alicePage.click('[data-testid="profile-emoji-picker-toggle"]');
    await alicePage.click('[data-testid="profile-emoji-option-🚀"]');

    // Upload avatar PNG
    await alicePage.setInputFiles('[data-testid="profile-avatar-input"]', SAMPLE_PNG_PATH);
    await alicePage.waitForSelector('[data-testid="profile-avatar-delete-btn"]', { timeout: 10000 });

    // Save profile
    await alicePage.click('[data-testid="profile-save-btn"]');
    await alicePage.waitForSelector('[data-testid="profile-settings-saved"]', { timeout: 10000 });

    const shot1 = path.join(OUT_DIR, "01-profile-settings.png");
    await alicePage.screenshot({ path: shot1 });
    report.screenshots.push(shot1);

    // Verify API state & avatar HTTP endpoint
    const meRes = await apiJson("/api/v1/users/me/profile", { token: alice.token });
    assert(meRes.ok, `GET /me/profile failed: ${meRes.status}`);
    const u = meRes.json.user;
    assert(u.displayName === "Алиса Смирнова", `Unexpected displayName: ${u.displayName}`);
    assert(u.fullName === "Смирнова Алиса Сергеевна", `Unexpected fullName: ${u.fullName}`);
    assert(u.jobTitle === "Руководитель разработки", `Unexpected jobTitle: ${u.jobTitle}`);
    assert(u.phone === "+7 (999) 555-01-42", `Unexpected phone: ${u.phone}`);
    assert(
      u.address === "Москва, ул. Тверская 12, оф. 405",
      `Unexpected address: ${u.address}`,
    );
    assert(
      u.bio === "Отвечаю за платформу корпоративных коммуникаций LSM.Comms",
      `Unexpected bio: ${u.bio}`,
    );
    assert(u.statusText === "Готовлю релиз", `Unexpected statusText: ${u.statusText}`);
    assert(u.statusEmoji === "🚀", `Unexpected statusEmoji: ${u.statusEmoji}`);
    assert(
      typeof u.avatarUrl === "string" && u.avatarUrl.startsWith(`/api/v1/users/${alice.user.id}/avatar`),
      `Unexpected avatarUrl: ${u.avatarUrl}`,
    );

    const avatarResp = await fetch(`${API_URL}${u.avatarUrl}`);
    assert(avatarResp.status === 200, `Avatar GET returned ${avatarResp.status}`);
    assert(
      (avatarResp.headers.get("content-type") || "").includes("image/png"),
      `Unexpected avatar content-type: ${avatarResp.headers.get("content-type")}`,
    );
    report.checks.profileSaveAndAvatarUpload = "PASS";
    console.log("[e2e-profile] PASS: Profile fields saved & PNG avatar uploaded/served");

    // 2. Alice sends a message in DM; Bob opens chat and checks avatar + emoji visualization
    const msgRes = await apiJson(`/api/v1/conversations/${convId}/messages`, {
      method: "POST",
      token: alice.token,
      body: { content: "Привет! Проверь мой новый профиль, аватар и статус-эмодзи." },
    });
    assert(msgRes.ok, `Send message failed: ${msgRes.status}`);
    assert(
      msgRes.json.message.senderAvatarUrl === u.avatarUrl,
      `Message DTO missing senderAvatarUrl`,
    );
    assert(
      msgRes.json.message.senderStatusEmoji === "🚀",
      `Message DTO missing senderStatusEmoji`,
    );

    await loginPage(bobPage, bob.token);
    await bobPage.waitForSelector(`[data-testid="conv-item-${convId}"]`, { timeout: 15000 });

    // Check conversation list shows avatar <img> AND emoji 🚀
    const convAvatarImg = await bobPage
      .locator(`[data-testid="conv-avatar-${convId}"] img`)
      .getAttribute("src");
    assert(convAvatarImg && convAvatarImg.includes(`/api/v1/users/${alice.user.id}/avatar`), "DM list missing avatar img");
    const convEmoji = await bobPage
      .locator(`[data-testid="conv-status-emoji-${convId}"]`)
      .textContent();
    assert(convEmoji?.trim() === "🚀", `DM list missing emoji 🚀 (got ${convEmoji})`);

    // Open DM conversation
    await bobPage.click(`[data-testid="conv-item-${convId}"]`);
    await bobPage.waitForSelector('[data-testid="chat-header-peer-avatar"] img', { timeout: 10000 });
    const headerEmoji = await bobPage
      .locator('[data-testid="chat-header-status-emoji"]')
      .textContent();
    assert(headerEmoji?.trim() === "🚀", `Chat header missing emoji 🚀`);

    // Check incoming message shows avatar <img> AND emoji 🚀
    await bobPage.waitForSelector('[data-testid="message-sender-avatar"] img', { timeout: 10000 });
    const msgEmoji = await bobPage
      .locator('[data-testid="message-sender-status-emoji"]')
      .first()
      .textContent();
    assert(msgEmoji?.trim() === "🚀", `Message row missing emoji 🚀`);

    const shot2 = path.join(OUT_DIR, "02-corporate-chat-avatar-and-emoji.png");
    await bobPage.screenshot({ path: shot2 });
    report.screenshots.push(shot2);
    report.checks.chatAvatarAndEmojiVisualization = "PASS";
    console.log("[e2e-profile] PASS: Corporate chat renders avatar + status emoji in list, header & messages");

    // 3. Bob opens Alice's UserProfileModal and verifies all profile info fields
    await bobPage.click('[data-testid="chat-header-peer-name-btn"]');
    await bobPage.waitForSelector('[data-testid="user-profile-modal"]', { timeout: 10000 });
    const modalText = await bobPage.locator('[data-testid="user-profile-modal"]').textContent();
    assert(modalText?.includes("Смирнова Алиса Сергеевна"), "Profile modal missing ФИО");
    assert(modalText?.includes("Руководитель разработки"), "Profile modal missing jobTitle");
    assert(modalText?.includes("+7 (999) 555-01-42"), "Profile modal missing phone");
    assert(modalText?.includes("Москва, ул. Тверская 12, оф. 405"), "Profile modal missing address");
    assert(modalText?.includes("Отвечаю за платформу"), "Profile modal missing bio");
    assert(modalText?.includes("Готовлю релиз"), "Profile modal missing statusText");
    assert(modalText?.includes("🚀"), "Profile modal missing statusEmoji");

    const shot3 = path.join(OUT_DIR, "03-user-profile-modal.png");
    await bobPage.screenshot({ path: shot3 });
    report.screenshots.push(shot3);
    report.checks.userProfileInfoModal = "PASS";
    console.log("[e2e-profile] PASS: UserProfileModal displays all profile fields");

    // Close modal
    await bobPage.keyboard.press("Escape");

    // 4. Realtime propagation: Alice updates emoji to 🎯 via API -> Bob's chat updates live
    const patchRes = await apiJson("/api/v1/users/me/profile", {
      method: "PATCH",
      token: alice.token,
      body: { statusEmoji: "🎯", statusText: "В фокусе" },
    });
    assert(patchRes.ok, `PATCH profile failed: ${patchRes.status}`);
    await bobPage.waitForFunction(
      () =>
        document.querySelector('[data-testid="chat-header-status-emoji"]')?.textContent?.trim() ===
        "🎯",
      { timeout: 10000 },
    );
    report.checks.realtimeProfileSync = "PASS";
    console.log("[e2e-profile] PASS: Realtime user:profile_updated propagated to Bob's chat");

    // 5. Call check: LiveKit token metadata has avatarUrl ONLY (no statusEmoji), and MeetingRoom shows ONLY avatar
    const createMtg = await apiJson("/api/v1/meetings", {
      method: "POST",
      token: alice.token,
      body: { title: "Проверка аватара в созвоне", participantIds: [bob.user.id] },
    });
    assert(createMtg.ok, `Create meeting failed: ${createMtg.status}`);
    const meetingId = createMtg.json.meeting.id;
    const inviteSlug = createMtg.json.meeting.inviteSlug;

    const joinRes = await apiJson(`/api/v1/meetings/${meetingId}/join`, {
      method: "POST",
      token: alice.token,
      body: {},
    });
    assert(joinRes.ok, `Join meeting failed: ${joinRes.status}`);
    const lkPayload = decodeJwtPayload(joinRes.json.livekit.token);
    const lkMeta = JSON.parse(lkPayload.metadata || "{}");
    assert(
      lkMeta.avatarUrl === u.avatarUrl,
      `LiveKit metadata missing avatarUrl (got ${JSON.stringify(lkMeta)})`,
    );
    assert(
      !("statusEmoji" in lkMeta) && !("statusText" in lkMeta),
      `LiveKit metadata MUST NOT contain statusEmoji/statusText (got ${JSON.stringify(lkMeta)})`,
    );
    report.checks.livekitTokenAvatarOnly = "PASS";
    console.log("[e2e-profile] PASS: LiveKit JWT metadata has avatarUrl ONLY (no statusEmoji)");

    // Open meeting in Alice's browser with camera off and verify participant tile shows <img> avatar and NO emoji
    await alicePage.goto(`${WEB_URL}/m/${inviteSlug}`, { waitUntil: "networkidle" });
    // Pre-join screen: click join button if present
    const joinBtn = alicePage.locator('button:has-text("Подключиться"), button:has-text("Войти")').first();
    if (await joinBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      // Turn off camera on pre-join if enabled so avatar tile is visible
      const camOffBtn = alicePage.locator('button[aria-label*="камер" i], button[title*="камер" i]').first();
      if (await camOffBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await camOffBtn.click().catch(() => {});
      }
      await joinBtn.click();
    }
    await alicePage.waitForSelector('[data-testid="participant-tile"]', { timeout: 20000 });
    // Ensure camera is off inside room so avatar is displayed
    const inRoomTileImgCount = await alicePage
      .locator('[data-testid="participant-tile"] img')
      .count();
    if (inRoomTileImgCount === 0) {
      await alicePage.keyboard.press("v");
      await alicePage.waitForSelector('[data-testid="participant-tile"] img', { timeout: 10000 });
    }
    const callTileImgSrc = await alicePage
      .locator('[data-testid="participant-tile"] img')
      .first()
      .getAttribute("src");
    assert(
      callTileImgSrc && callTileImgSrc.includes(`/api/v1/users/${alice.user.id}/avatar`),
      `Call tile missing avatar img (got ${callTileImgSrc})`,
    );
    const callTileText = await alicePage
      .locator('[data-testid="participant-tile"]')
      .first()
      .textContent();
    assert(
      !callTileText?.includes("🎯") && !callTileText?.includes("🚀"),
      `Call participant tile MUST NOT render status emoji (got ${callTileText})`,
    );

    const shot4 = path.join(OUT_DIR, "04-call-avatar-only.png");
    await alicePage.screenshot({ path: shot4 });
    report.screenshots.push(shot4);
    report.checks.callTileAvatarOnlyNoEmoji = "PASS";
    console.log("[e2e-profile] PASS: Call participant tile renders avatar ONLY (no status emoji)");

    // 6. Avatar deletion check (signed URL returns 404 after delete; unsigned unauthenticated request returns 401)
    const unsignedUserResp = await fetch(`${API_URL}/api/v1/users/${alice.user.id}/avatar`);
    assert(
      unsignedUserResp.status === 401,
      `Expected 401 for unsigned unauthenticated user avatar GET, got ${unsignedUserResp.status}`,
    );
    const delRes = await apiJson("/api/v1/users/me/avatar", {
      method: "DELETE",
      token: alice.token,
    });
    assert(delRes.ok, `DELETE /me/avatar failed: ${delRes.status}`);
    assert(delRes.json.user.avatarUrl === null, "avatarUrl should be null after delete");
    const afterDelResp = await fetch(`${API_URL}${u.avatarUrl}`);
    assert(afterDelResp.status === 404, `Expected 404 after avatar delete, got ${afterDelResp.status}`);
    report.checks.avatarDeletion = "PASS";
    console.log("[e2e-profile] PASS: Avatar deletion cleans up DB & S3 (404)");

    // 7. Telegram-style Group & Channel Info: title, description, tags, avatar via chat header (NOT members icon)
    const grpRes = await apiJson("/api/v1/conversations/groups", {
      method: "POST",
      token: alice.token,
      body: {
        title: "Команда Платформы",
        description: "Исходное описание",
        tags: ["Backend"],
        memberIds: [bob.user.id],
      },
    });
    assert(grpRes.ok, `Create group failed: ${grpRes.status} ${JSON.stringify(grpRes.json)}`);
    const groupId = grpRes.json.conversation.id;
    assert(
      Array.isArray(grpRes.json.conversation.tags) && grpRes.json.conversation.tags.includes("Backend"),
      `Group missing initial tag Backend`,
    );

    // End the meeting and clear active call recovery so Alice returns cleanly to workspace
    await apiJson(`/api/v1/meetings/${meetingId}/end`, {
      method: "POST",
      token: alice.token,
      body: {},
    }).catch(() => {});
    await alicePage.evaluate(() => {
      sessionStorage.clear();
    });

    // Return Alice to main workspace and select the new group
    await alicePage.goto(WEB_URL, { waitUntil: "networkidle" });
    await alicePage.waitForSelector(`[data-testid="conv-item-${groupId}"]`, { timeout: 15000 });
    await alicePage.click(`[data-testid="conv-item-${groupId}"]`);

    // Click the group header (Telegram-style, NOT the members icon)
    await alicePage.waitForSelector('[data-testid="chat-header-info-btn"]', { timeout: 10000 });
    await alicePage.click('[data-testid="chat-header-info-btn"]');
    await alicePage.waitForSelector('[data-testid="conversation-info-modal"]', { timeout: 10000 });

    // Enter edit mode, upload avatar, change title, description, and add tags
    await alicePage.click('[data-testid="conv-info-edit-btn"]');
    await alicePage.setInputFiles('[data-testid="conv-info-avatar-input"]', SAMPLE_PNG_PATH);
    await alicePage.waitForSelector('[data-testid="conv-info-avatar-delete-btn"]', { timeout: 10000 });

    await alicePage.fill('[data-testid="conv-info-title-input"]', "Платформа LSM");
    await alicePage.fill(
      '[data-testid="conv-info-description-input"]',
      "Обсуждение архитектуры, ВКС и релизов",
    );
    await alicePage.fill('[data-testid="conv-info-tag-input"]', "DevOps");
    await alicePage.click('[data-testid="conv-info-add-tag-btn"]');
    await alicePage.fill('[data-testid="conv-info-tag-input"]', "Важное");
    await alicePage.click('[data-testid="conv-info-add-tag-btn"]');

    const shot5 = path.join(OUT_DIR, "05-group-edit-telegram-style.png");
    await alicePage.screenshot({ path: shot5 });
    report.screenshots.push(shot5);

    await alicePage.click('[data-testid="conv-info-save-btn"]');
    await alicePage.waitForSelector('[data-testid="conv-info-view-title"]', { timeout: 10000 });

    const viewModalText = await alicePage.locator('[data-testid="conversation-info-modal"]').textContent();
    assert(viewModalText?.includes("Платформа LSM"), "Group info modal missing updated title");
    assert(
      viewModalText?.includes("Обсуждение архитектуры, ВКС и релизов"),
      "Group info modal missing updated description",
    );
    assert(viewModalText?.includes("#Backend"), "Group info modal missing #Backend tag");
    assert(viewModalText?.includes("#DevOps"), "Group info modal missing #DevOps tag");
    assert(viewModalText?.includes("#Важное"), "Group info modal missing #Важное tag");

    const groupAvatarSrc = await alicePage
      .locator('[data-testid="conv-info-view-avatar"]')
      .getAttribute("src");
    assert(
      groupAvatarSrc && groupAvatarSrc.includes(`/api/v1/conversations/${groupId}/avatar`),
      `Group info modal missing avatar img (got ${groupAvatarSrc})`,
    );
    const groupAvatarHttp = await fetch(`${API_URL}${groupAvatarSrc}`);
    assert(groupAvatarHttp.status === 200, `Group avatar GET returned ${groupAvatarHttp.status}`);

    const shot6 = path.join(OUT_DIR, "06-group-info-modal.png");
    await alicePage.screenshot({ path: shot6 });
    report.screenshots.push(shot6);

    // Jump to Members modal and verify settings editor is NOT inside Members icon
    await alicePage.click('[data-testid="conv-info-open-members-btn"]');
    await alicePage.waitForSelector('[data-testid="members-modal"]', { timeout: 10000 });
    const oldEditInMembers = await alicePage.locator('[data-testid="toggle-edit-conv-btn"]').count();
    assert(oldEditInMembers === 0, "Edit settings must NOT be inside Members modal");
    await alicePage.keyboard.press("Escape");

    // Verify header and sidebar show group's uploaded avatar
    const headerConvAvatar = await alicePage
      .locator('[data-testid="chat-header-conv-avatar"]')
      .getAttribute("src");
    assert(
      headerConvAvatar && headerConvAvatar.includes(`/api/v1/conversations/${groupId}/avatar`),
      "Chat header missing group avatar img",
    );

    // Verify Bob receives updated group title & avatar in real time
    await bobPage.waitForSelector(`[data-testid="conv-item-${groupId}"]`, { timeout: 15000 });
    const bobGroupText = await bobPage.locator(`[data-testid="conv-item-${groupId}"]`).textContent();
    assert(bobGroupText?.includes("Платформа LSM"), "Bob did not receive updated group title");

    // Delete group avatar and verify signed URL returns 404 (and unsigned unauthenticated returns 401)
    const unsignedGrpResp = await fetch(`${API_URL}/api/v1/conversations/${groupId}/avatar`);
    assert(
      unsignedGrpResp.status === 401,
      `Expected 401 for unsigned unauthenticated group avatar GET, got ${unsignedGrpResp.status}`,
    );
    const delGrpAv = await apiJson(`/api/v1/conversations/${groupId}/avatar`, {
      method: "DELETE",
      token: alice.token,
    });
    assert(delGrpAv.ok && delGrpAv.json.conversation.avatarUrl === null, "Delete group avatar failed");
    const afterDelGrpResp = await fetch(`${API_URL}${groupAvatarSrc}`);
    assert(afterDelGrpResp.status === 404, `Expected 404 after group avatar delete, got ${afterDelGrpResp.status}`);

    report.checks.groupChannelInfoTagsAvatar = "PASS";
    console.log("[e2e-profile] PASS: Telegram-style Group/Channel info, tags & avatar verified");

    report.finishedAt = new Date().toISOString();
    report.status = "PASSED";
    fs.writeFileSync(path.join(OUT_DIR, "report.json"), JSON.stringify(report, null, 2));
    console.log("[e2e-profile] ALL CHECKS PASSED!");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[e2e-profile] FAILED:", err);
  process.exit(1);
});
