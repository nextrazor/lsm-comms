import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  API_URL, ROOT, ReportWriter, WEB_URL, apiRaw, assert, decodeJwtPayload, launchBrowser,
  loginWithToken, makeTestPng, promoteAdmin, psql, registerApiUser, registerUserViaUi,
  sleep, waitFor,
} from "../lib/e2e.mjs";
import { checkOverflow, measureLayoutIssues, testTextEditStability } from "../lib/layout.mjs";
import { attachWebRtcProbes, joinViaPreJoin } from "../lib/webrtc.mjs";

async function runUxPerf() {
  const report = new ReportWriter("ux-perf-visual", { checks: {}, overflows: {} });
  const distAssets = path.join(ROOT, "apps/web/dist/assets");
  if (!fs.existsSync(distAssets)) execSync("pnpm --filter @lsm/web build", { cwd: ROOT, stdio: "inherit" });
  const indexFiles = fs.readdirSync(distAssets).filter((f) => /^index-.*\.js$/.test(f));
  assert(indexFiles.length >= 1, "No built index-*.js bundle found");
  const bundleSize = fs.statSync(path.join(distAssets, indexFiles[0])).size;
  assert(bundleSize < 900 * 1024, `Main JS bundle too large: ${bundleSize}B`);
  report.data.bundleBytes = bundleSize;

  const [alice, bob] = await Promise.all([registerApiUser({ displayName: "Алиса Perf" }), registerApiUser({ displayName: "Боб Perf" })]);
  const dmId = (await apiRaw("/api/v1/conversations/dm", { method: "POST", token: alice.token, body: { targetUserId: bob.user.id } })).data.conversation.id;
  const grpId = (await apiRaw("/api/v1/conversations/groups", { method: "POST", token: alice.token, body: { title: "Архитектура UX", memberIds: [bob.user.id] } })).data.conversation.id;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-perf-"));
  const pngPath = makeTestPng(path.join(tmpDir, "ux-sample.png"), 64, 64);
  const f = new FormData();
  f.append("file", new Blob([fs.readFileSync(pngPath)], { type: "image/png" }), "ux-sample.png");
  f.append("content", "Демо **Markdown** и `код`");
  const up = await (await fetch(`${API_URL}/api/v1/conversations/${grpId}/attachments`, { method: "POST", headers: { Authorization: `Bearer ${alice.token}` }, body: f })).json();
  const attId = up.message?.attachments?.[0]?.id;
  assert(attId, "Missing attachment id");

  const attGet = await fetch(`${API_URL}/api/v1/attachments/${attId}`, { headers: { Authorization: `Bearer ${alice.token}` } });
  const etag = attGet.headers.get("etag") || "";
  assert((attGet.headers.get("cache-control") || "").includes("immutable") && etag, "Missing immutable/ETag");
  assert((await fetch(`${API_URL}/api/v1/attachments/${attId}`, { headers: { Authorization: `Bearer ${alice.token}`, "If-None-Match": etag } })).status === 304, "Expected 304 on ETag");
  for (let i = 0; i < 8; i++) await apiRaw(`/api/v1/conversations/${grpId}/messages`, { method: "POST", token: alice.token, body: { content: `Gzip msg #${i} `.repeat(4) } });
  assert((await fetch(`${API_URL}/api/v1/conversations/${grpId}/messages?limit=50`, { headers: { Authorization: `Bearer ${alice.token}`, "Accept-Encoding": "gzip" } })).ok, "Gzip fetch failed");

  const meet = (await apiRaw("/api/v1/meetings", { method: "POST", token: alice.token, body: { title: "UX Встреча" } })).data.meeting;
  const browser = await launchBrowser();
  const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone", "camera"] });
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await deskCtx.newPage(), errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await attachWebRtcProbes(page);
    await loginWithToken(page, alice.token);
    await page.getByTestId(`conv-item-${grpId}`).click();
    await checkOverflow(page, "desktop-dark", report.data.overflows);
    await report.screenshot(page, "desktop-dark-chat.png");

    await page.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+k`);
    await page.getByTestId("command-palette").waitFor({ timeout: 5000 });
    await page.getByTestId("command-palette-input").fill("Архитектура");
    await report.screenshot(page, "desktop-command-palette.png");
    await page.keyboard.press("Escape");
    await page.getByTestId("command-palette").waitFor({ state: "detached", timeout: 5000 });

    await page.locator('[data-testid="open-compose-menu-btn"]:visible').click();
    await page.locator('[data-testid="open-new-group-btn"]:visible').click();
    await page.locator('[role="dialog"]').first().waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");

    await page.locator('[data-testid="toggle-theme-btn"]:visible').click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId(`conv-item-${dmId}`).waitFor({ timeout: 10000 });
    assert(await page.evaluate(() => document.documentElement.dataset.theme === "light"), "Expected persistent light theme");
    await report.screenshot(page, "desktop-light-chat.png");

    const mobPage = await mobCtx.newPage();
    await loginWithToken(mobPage, alice.token);
    await checkOverflow(mobPage, "mobile-chat", report.data.overflows);
    await report.screenshot(mobPage, "mobile-light-chat.png");
    await mobPage.getByTestId("mobile-profile-btn").click();
    await mobPage.locator('[data-testid="toggle-theme-btn"]:visible').click();
    await report.screenshot(mobPage, "mobile-dark-chat.png");

    await page.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await joinViaPreJoin(page, { waitConnected: true });
    const beforeMic = await page.getByTestId("toggle-mic").getAttribute("data-active");
    await page.mouse.click(400, 300);
    await page.keyboard.press("m");
    await waitFor(async () => (await page.getByTestId("toggle-mic").getAttribute("data-active")) !== beforeMic, 5000);
    const toggledMic = await page.getByTestId("toggle-mic").getAttribute("data-active");

    await page.getByTestId("toggle-plushkin-btn").click();
    await page.getByTestId("plushkin-command-input").type("mmm guard check");
    assert((await page.getByTestId("toggle-mic").getAttribute("data-active")) === toggledMic, "Typing 'm' must not toggle mic");
    await report.screenshot(page, "desktop-meeting-plushkin.png");
    await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: alice.token });
    assert(errors.length === 0, `Console errors: ${errors.join("; ")}`);
    report.save({ checks: { uxPerfVisual: "passed" } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await Promise.all([deskCtx, mobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runPlushkinUx() {
  const report = new ReportWriter("plushkin-ux", { checks: {}, issues: [] });
  const useMock = process.env.MOCK_API === "1";
  let admin = null, mockServer = null;
  if (useMock) {
    mockServer = http.createServer((_q, s) => { s.writeHead(200); s.end("ok"); });
    await new Promise((r) => mockServer.listen(0, "127.0.0.1", r));
  } else {
    const a = await registerApiUser({ displayName: "Админ UX Плюшкин" });
    promoteAdmin(a.user.id);
    admin = { ...a, ...(await apiRaw("/api/v1/auth/login", { method: "POST", body: { email: a.email, password: a.password } })).data };
  }
  const browser = await launchBrowser(), ctx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  try {
    const page = await ctx.newPage();
    if (useMock) {
      await page.route("**/api/v1/**", (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify(r.request().url().endsWith("/auth/me")
          ? { user: { id: "u-admin", displayName: "Mock Admin", email: "m@test.local", role: "admin", tags: [] } }
          : r.request().url().endsWith("/admin/ai-config")
            ? { config: { agentName: "Плюшкин", wakeWords: ["Плюшкин"], llmProvider: "local_heuristic", llmModel: "default", systemPrompt: "", jiraEnabled: false, jiraBaseUrl: "", confluenceEnabled: false, confluenceBaseUrl: "", glossary: [], clientSttDefault: "server_vad", serverSttEngine: "none", ttsEngine: "system_os" }, oauthPresets: [] }
            : { users: [], meetings: [], conversations: [], overview: { usersCount: 1, meetingsCount: 0, activeCallsCount: 0 }, auditLogs: [], webhooks: [], agents: [], pool: { workers: [] } }),
      }));
      await page.addInitScript(() => localStorage.setItem("lsm_comms_token", "mock-jwt-token"));
      await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    } else await loginWithToken(page, admin.token);

    await page.locator('[data-testid="nav-tab-admin"]:visible').click();
    await page.getByTestId("admin-tab-ai").click();
    await page.getByTestId("admin-ai-config-tab").waitFor({ timeout: 10000 });
    for (const vp of [{ name: "desktop-1440", width: 1440, height: 920 }, { name: "desktop-1280", width: 1280, height: 800 }, { name: "tablet-1024", width: 1024, height: 768 }, { name: "tablet-768", width: 768, height: 900 }, { name: "mobile-390", width: 390, height: 844 }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(120);
      const res = await measureLayoutIssues(page, '[data-testid="admin-ai-config-tab"]', { isDesktop: vp.width >= 768 });
      if (res.overflowCount > 0 || res.overlapCount > 0) report.data.issues.push({ viewport: vp.name, ...res });
      await report.screenshot(page, `admin-ai-${vp.name}.png`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const [sel, vals, lbl] of [
      ['[data-testid="admin-ai-agent-name"]', ["Плюшкин", "Плюшкин-Ассистент"], "agent-name"],
      ['[data-testid="admin-ai-wake-words"]', ["плюшкин", "плюшкин, бот"], "wake-words"],
      ['[data-testid="admin-ai-system-prompt"]', ["Кратко", "Отвечай на русском и фиксируй итоги"], "system-prompt"],
      ['[data-testid="admin-ai-jira-url"]', ["https://jira.local", "https://jira.company.local/app"], "jira-url"],
      ['[data-testid="admin-ai-confluence-url"]', ["https://conf.local", "https://wiki.company.local"], "confluence-url"],
    ]) if (await page.locator(sel).count()) await testTextEditStability(page, '[data-testid="admin-ai-config-tab"]', sel, vals, lbl);

    for (const p of ["local_heuristic", "modelproxy", "openai_compatible", "openrouter", "ollama", "vllm", "oauth_subscription"]) {
      await page.getByTestId("admin-ai-llm-provider").selectOption(p);
      await sleep(60);
    }
    if (process.env.STRICT === "1") assert(report.data.issues.length === 0, `STRICT layout issues: ${JSON.stringify(report.data.issues)}`);
    report.save({ checks: { plushkinUxAudit: "passed" } });
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    if (mockServer) mockServer.close();
    if (admin?.user?.id) try { psql(`DELETE FROM users WHERE id = '${admin.user.id}';`); } catch {}
  }
}

async function runUserProfile() {
  const report = new ReportWriter("user-profile", { checks: {} });
  const [alice, bob] = await Promise.all([registerApiUser({ displayName: "Алиса Профиль" }), registerApiUser({ displayName: "Боб Профиль" })]);
  const dmId = (await apiRaw("/api/v1/conversations/dm", { method: "POST", token: alice.token, body: { targetUserId: bob.user.id } })).data.conversation.id;
  const grpId = (await apiRaw("/api/v1/conversations/groups", { method: "POST", token: alice.token, body: { title: "Группа Профиль", memberIds: [bob.user.id] } })).data.conversation.id;
  const meet = (await apiRaw("/api/v1/meetings", { method: "POST", token: alice.token, body: { title: "Встреча Аватар" } })).data.meeting;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-prof-")), avatarPng = makeTestPng(path.join(tmpDir, "avatar-16.png"), 16, 16);
  const browser = await launchBrowser(), [aliceCtx, bobCtx] = await Promise.all([1, 2].map(() => browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ["microphone", "camera"] })));

  try {
    const [alicePage, bobPage] = await Promise.all([aliceCtx.newPage(), bobCtx.newPage()]);
    await Promise.all([attachWebRtcProbes(alicePage), attachWebRtcProbes(bobPage)]);
    await Promise.all([loginWithToken(alicePage, alice.token), loginWithToken(bobPage, bob.token)]);

    await alicePage.getByTestId("rail-profile-btn").click();
    await alicePage.locator('[data-testid="open-profile-settings-btn"]:visible').click();
    await alicePage.getByTestId("profile-display-name-input").fill("Алиса Инженер");
    await alicePage.getByTestId("profile-full-name-input").fill("Алиса Сергеевна Петрова");
    await alicePage.getByTestId("profile-job-title-input").fill("Lead Architect");
    await alicePage.getByTestId("profile-phone-input").fill("+7 999 000-11-22");
    await alicePage.getByTestId("profile-address-input").fill("Москва, Кутузовский");
    await alicePage.getByTestId("profile-bio-input").fill("Проектирую ВКС");
    await alicePage.getByTestId("profile-status-text-input").fill("На созвоне");
    await alicePage.getByTestId("profile-emoji-picker-toggle").click();
    await alicePage.locator('[data-testid="profile-emoji-grid"] button', { hasText: "🚀" }).first().click();
    await alicePage.getByTestId("profile-avatar-input").setInputFiles(avatarPng);
    await report.screenshot(alicePage, "01-profile-settings.png");
    await alicePage.getByTestId("profile-save-btn").click();
    await alicePage.getByTestId("profile-settings-saved").waitFor({ timeout: 10000 });
    await alicePage.keyboard.press("Escape");

    const meProf = await apiRaw("/api/v1/users/me/profile", { token: alice.token });
    assert(meProf.ok && meProf.data.user?.avatarUrl && meProf.data.user?.statusEmoji === "🚀", "Profile save mismatch");
    assert((await fetch(`${API_URL}${meProf.data.user.avatarUrl}`)).status === 200 && (await apiRaw(`/api/v1/users/${alice.user.id}/avatar`)).status === 401, "Signed/unsigned avatar check failed");

    await apiRaw(`/api/v1/conversations/${dmId}/messages`, { method: "POST", token: alice.token, body: { content: "Проверка профиля!" } });
    await bobPage.getByTestId(`conv-item-${dmId}`).click();
    await bobPage.getByTestId(`conv-status-emoji-${dmId}`).waitFor({ timeout: 10000 });
    await report.screenshot(bobPage, "02-corporate-chat-avatar-and-emoji.png");
    await bobPage.getByTestId("chat-header-peer-avatar-btn").click();
    assert((await bobPage.getByTestId("user-profile-job-title").textContent() || "").includes("Lead Architect"), "Job title missing");
    await report.screenshot(bobPage, "03-user-profile-modal.png");
    await bobPage.keyboard.press("Escape");
    await apiRaw("/api/v1/users/me/profile", { method: "PATCH", token: alice.token, body: { statusEmoji: "🎯" } });
    await waitFor(async () => (await bobPage.getByTestId(`conv-status-emoji-${dmId}`).textContent() || "").includes("🎯"), 10000);

    const meta = JSON.parse(decodeJwtPayload((await apiRaw(`/api/v1/meetings/${meet.id}/join`, { method: "POST", token: alice.token })).data.livekit.token).metadata || "{}");
    assert(Boolean(meta.avatarUrl) && !meta.statusEmoji && !meta.statusText, `JWT metadata leak: ${JSON.stringify(meta)}`);
    await alicePage.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await joinViaPreJoin(alicePage, { waitConnected: true });
    await report.screenshot(alicePage, "04-call-avatar-only.png");
    await alicePage.getByTestId("leave-meeting").click();
    await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: alice.token });

    await apiRaw("/api/v1/users/me/avatar", { method: "DELETE", token: alice.token });
    assert((await fetch(`${API_URL}${meProf.data.user.avatarUrl}`)).status === 404, "Deleted avatar must return 404");

    await alicePage.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await alicePage.getByTestId(`conv-item-${grpId}`).click();
    await alicePage.getByTestId("chat-header-info-btn").click();
    await alicePage.getByTestId("conv-info-edit-btn").click();
    await alicePage.getByTestId("conv-info-title-input").fill("Группа Профиль Обновлена");
    await alicePage.getByTestId("conv-info-description-input").fill("Описание группы E2E");
    await alicePage.getByTestId("conv-info-tag-input").fill("Core");
    await alicePage.getByTestId("conv-info-add-tag-btn").click();
    await alicePage.getByTestId("conv-info-avatar-input").setInputFiles(avatarPng);
    await report.screenshot(alicePage, "05-group-edit-telegram-style.png");
    await alicePage.getByTestId("conv-info-save-btn").click();
    await alicePage.getByTestId("conv-info-saved-notice").waitFor({ timeout: 10000 });
    await report.screenshot(alicePage, "06-group-info-modal.png");
    await alicePage.keyboard.press("Escape");
    await alicePage.getByTestId("open-members-btn").click();
    assert((await alicePage.getByTestId("conv-info-edit-btn").count()) === 0, "Edit button must not be inside members modal");
    await bobPage.getByText("Группа Профиль Обновлена").first().waitFor({ timeout: 10000 });
    assert((await apiRaw(`/api/v1/conversations/${grpId}/avatar`)).status === 401, "Unsigned group avatar must return 401");
    await apiRaw(`/api/v1/conversations/${grpId}/avatar`, { method: "DELETE", token: alice.token });
    report.save({ checks: { userAndGroupProfile: "passed" } });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await Promise.all([aliceCtx, bobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runContactsChat() {
  const report = new ReportWriter("ux-contacts-chat", { checks: {} });
  const browser = await launchBrowser(), [adminCtx, empCtx] = await Promise.all([1, 2].map(() => browser.newContext({ viewport: { width: 1280, height: 800 } })));
  try {
    const [adminPage, empPage] = await Promise.all([adminCtx.newPage(), empCtx.newPage()]);
    const emp = await registerUserViaUi(empPage, { displayName: "Дмитрий Сотрудник", waitSelector: '[data-testid="nav-tab-contacts"]' });
    const aReg = await registerApiUser({ displayName: "Анна Админ" }); promoteAdmin(aReg.user.id);
    const aLogin = await apiRaw("/api/v1/auth/login", { method: "POST", body: { email: aReg.email, password: aReg.password } });
    await loginWithToken(adminPage, aLogin.data.token, { waitSelector: '[data-testid="nav-tab-contacts"]' });

    await empPage.getByTestId("nav-tab-contacts").click();
    assert((await empPage.getByTestId("edit-contact-tags-btn").count()) === 0, "Employee must not see tag edit button");
    assert((await apiRaw(`/api/v1/users/${emp.user.id}/tags`, { method: "PATCH", token: emp.token, body: { tags: ["Hack"] } })).status === 403, "Non-admin tag edit expected 403");

    await adminPage.getByTestId("nav-tab-contacts").click();
    await adminPage.locator('[data-testid="contacts-panel"] div', { hasText: emp.email }).first().getByTestId("edit-contact-tags-btn").first().click();
    for (const tag of ["DevOps", "Backend"]) { await adminPage.getByTestId("contact-tag-input").fill(tag); await adminPage.keyboard.press("Enter"); }
    await adminPage.getByTestId("save-contact-tags-btn").click();
    await adminPage.getByTestId("contacts-tag-filter-DevOps").click();
    await report.screenshot(adminPage, "e2e-contacts-book.png");

    await adminPage.getByTestId("contact-dm-btn").first().click();
    const input = adminPage.locator('textarea[placeholder="Написать в чат..."]');
    await input.fill("Привет из адресной книги!"); await input.press("Enter");
    await adminPage.getByTestId("chat-media-picker-btn").click();
    await adminPage.getByTestId("picker-tab-stickers").click();
    await adminPage.locator('[data-testid^="sticker-item-"]').first().click();

    await empPage.getByTestId("nav-tab-chats").click();
    await empPage.locator('[data-testid^="conv-item-"]').first().click();
    const empIn = empPage.locator('textarea[placeholder="Написать в чат..."]');
    await empIn.fill("Ответ от сотрудника!"); await empIn.press("Enter");
    await waitFor(async () => (await adminPage.locator('[data-bubble-side="outgoing"]').count()) >= 2 && (await adminPage.locator('[data-bubble-side="incoming"]').count()) >= 1, 10000);
    await report.screenshot(adminPage, "e2e-telegram-chat.png");
    report.save({ checks: { contactsAndBubbles: "passed" } });
  } finally {
    await Promise.all([adminCtx, empCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

async function runUserFixesUi() {
  const report = new ReportWriter("user-fixes-ui", { checks: {}, overflows: {} });
  const user = await registerApiUser({ displayName: "Игорь Фикс" });
  const browser = await launchBrowser(), deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await deskCtx.newPage();
    await loginWithToken(page, user.token);
    for (const label of ["Чаты", "Контакты", "Встречи", "Календарь", "Почта"]) assert((await page.getByText(label).count()) >= 1, `Missing rail label ${label}`);
    await checkOverflow(page, "1440-compact", report.data.overflows);
    await report.screenshot(page, "01-sidebar-labeled-rail.png");
    await page.getByTestId("nav-rail-toggle-btn").click();
    await checkOverflow(page, "1440-expanded", report.data.overflows);
    await page.setViewportSize({ width: 960, height: 720 });
    await checkOverflow(page, "960-viewport", report.data.overflows);

    const mobPage = await mobCtx.newPage();
    await loginWithToken(mobPage, user.token);
    await mobPage.getByTestId("mobile-bottom-nav").waitFor({ timeout: 10000 });
    await checkOverflow(mobPage, "mobile-390", report.data.overflows);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("nav-tab-meetings").click();
    await page.getByTestId("open-schedule-meeting-modal-btn").click();
    assert((await page.getByTestId("meeting-modal-advanced-toggle").getAttribute("aria-expanded")) === "false" && (await page.getByTestId("meeting-modal-allow-external").count()) === 0, "Advanced should start collapsed");
    await report.screenshot(page, "02-meeting-modal-simple.png");
    await page.getByTestId("meeting-modal-advanced-toggle").click();
    await page.getByTestId("meeting-modal-section-security-toggle").click();
    await page.getByTestId("meeting-modal-lobby").check();
    await page.getByTestId("meeting-modal-advanced-toggle").click();
    assert(((await page.getByTestId("meeting-modal-advanced-toggle").textContent()) || "").includes("Зал ожидания"), "Summary chip missing Зал ожидания");
    await report.screenshot(page, "03-meeting-modal-summary-chip.png");
    report.save({ checks: { sidebarAndMeetingModal: "passed" } });
  } finally {
    await Promise.all([deskCtx, mobCtx, browser].map((x) => x?.close?.().catch(() => {})));
  }
}

export const suite = {
  id: "ux-profile-audit",
  description: "UX/Performance visual audit, Plushkin responsive audit, User/Group profiles, Contacts book & UI regressions",
  cases: {
    "ux-perf": { description: "Bundle size, HTTP cache/304/gzip, dark/light themes, CommandPalette, hotkeys", run: runUxPerf },
    "plushkin-ux": { description: "Multi-viewport Admin AI config & input stability layout audit", run: runPlushkinUx },
    profile: { description: "Profile settings, avatar signing/401/404, status emoji & Group info modal", run: runUserProfile },
    "contacts-chat": { description: "RBAC contact tags, DevOps filter, DM outgoing/incoming bubbles", run: runContactsChat },
    "user-fixes-ui": { description: "Labeled nav rail overflow across viewports & MeetingModal progressive disclosure", run: runUserFixesUi },
  },
};
