import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const API_URL = process.env.E2E_API_URL || "http://localhost:4000";
const WEB_URL = process.env.E2E_WEB_URL || "http://localhost:5173";
const CHROME_PATH =
  process.env.E2E_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_DIR = process.env.E2E_OUT_DIR || path.resolve(process.cwd(), "tmp-e2e-artifacts");

fs.mkdirSync(OUT_DIR, { recursive: true });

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

async function main() {
  const results = {
    startedAt: new Date().toISOString(),
    webUrl: WEB_URL,
    checks: {},
    consoleErrors: [],
    screenshots: [],
  };

  const suffix = Date.now();
  const reg = await apiJson("/api/v1/auth/register", {
    method: "POST",
    body: {
      displayName: "Асинхрон Тестер",
      email: `async-upload-${suffix}@lsm.local`,
      password: "Password123!",
    },
  });
  assert(reg.ok && reg.json?.token, `Register failed: ${JSON.stringify(reg)}`);
  const token = reg.json.token;

  const groupTitle = `Async Uploads ${suffix}`;
  const groupRes = await apiJson("/api/v1/conversations/groups", {
    method: "POST",
    token,
    body: {
      title: groupTitle,
      memberIds: [],
    },
  });
  assert(groupRes.ok && groupRes.json?.conversation?.id, `Create group failed: ${JSON.stringify(groupRes)}`);

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        results.consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      results.consoleErrors.push(`pageerror: ${err.message}`);
    });

    await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
    await page.evaluate((t) => {
      localStorage.setItem("lsm_comms_token", t);
    }, token);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="nav-tab-chats"]', { timeout: 15_000 });
    await page.getByTestId("nav-tab-chats").click();
    await page.getByText(groupTitle).first().click();

    const chatInput = page.getByPlaceholder("Написать в чат...");
    await chatInput.waitFor({ timeout: 10_000 });

    // Prepare test files on disk
    const makeFile = (name, sizeKb = 64) => {
      const filePath = path.join(OUT_DIR, name);
      fs.writeFileSync(filePath, Buffer.alloc(sizeKb * 1024, "A"));
      return filePath;
    };

    const fileKeep1 = makeFile(`keep-1-${suffix}.txt`, 48);
    const fileCancel = makeFile(`cancel-me-${suffix}.txt`, 48);
    const fileKeep2 = makeFile(`keep-2-${suffix}.txt`, 48);
    const fileQ1A = makeFile(`q1-a-${suffix}.txt`, 32);
    const fileQ1B = makeFile(`q1-b-${suffix}.txt`, 32);
    const fileQ2A = makeFile(`q2-a-${suffix}.txt`, 32);
    const fileQ2B = makeFile(`q2-b-${suffix}.txt`, 32);

    // Gate stage requests so we can reliably inspect in-progress UI and test cancellations
    let holdStage = true;
    const heldRoutes = [];
    const releaseAllHeldStages = async () => {
      holdStage = false;
      while (heldRoutes.length > 0) {
        const route = heldRoutes.shift();
        try {
          await route.continue();
        } catch {
          // request may have been aborted by client cancel
        }
      }
    };

    await page.route("**/api/v1/conversations/*/attachments/stage", async (route) => {
      if (holdStage) {
        heldRoutes.push(route);
        return;
      }
      await route.continue();
    });

    // 1. Attach 3 files and click Send
    const fileInput = page.getByTestId("chat-file-input");
    await fileInput.setInputFiles([fileKeep1, fileCancel, fileKeep2]);
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', { timeout: 10_000 });
    await page.getByTestId("attachment-caption-input").fill("Async multi-file test");

    const sendStartedAt = Date.now();
    await page.getByTestId("attachment-send-btn").click();

    // Modal must close immediately (non-blocking)
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', {
      state: "detached",
      timeout: 2_000,
    });
    const modalCloseMs = Date.now() - sendStartedAt;
    results.checks.modalClosesImmediately = { ok: modalCloseMs < 1500, modalCloseMs };

    // Upload bubble and queue bar must appear in chat
    await page.waitForSelector('[data-testid="upload-message-bubble"]', { timeout: 5_000 });
    await page.waitForSelector('[data-testid="upload-queue-bar"]', { timeout: 5_000 });

    const initialRowCount = await page.getByTestId("upload-file-row").count();
    assert(initialRowCount === 3, `Expected 3 file rows in upload bubble, got ${initialRowCount}`);
    const progressBarCount = await page.getByTestId("upload-file-progress").count();
    assert(progressBarCount === 3, `Expected 3 per-file progress bars, got ${progressBarCount}`);
    results.checks.uploadBubbleWithProgressBars = { ok: true, initialRowCount, progressBarCount };

    // 2. While files are still uploading, send a regular text message to prove app is NOT blocked
    const nonBlockingText = `Неблокирующий текст ${suffix}`;
    assert(await chatInput.isEnabled(), "Chat input must remain enabled during file upload");
    await chatInput.fill(nonBlockingText);
    await chatInput.press("Enter");
    await page.locator("[data-message-id]").filter({ hasText: nonBlockingText }).first().waitFor({ timeout: 5_000 });
    results.checks.nonBlockingTextWhileUploading = { ok: true };

    const shot1 = path.join(OUT_DIR, "01-async-upload-in-progress.png");
    await page.screenshot({ path: shot1 });
    results.screenshots.push(shot1);

    // 3. Cancel ONE specific file (cancel-me) while upload is in progress
    const cancelRow = page.locator(
      `[data-testid="upload-file-row"][data-upload-file-name="cancel-me-${suffix}.txt"]`,
    );
    await cancelRow.getByTestId("upload-file-cancel-btn").click();

    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="upload-file-row"]').length === 2,
      { timeout: 5_000 },
    );
    results.checks.singleFileCancelled = { ok: true };

    // Release remaining 2 files and verify only those 2 commit into ONE message
    await releaseAllHeldStages();
    await page.waitForSelector('[data-testid="upload-message-bubble"]', {
      state: "detached",
      timeout: 15_000,
    });
    await page.waitForSelector('[data-testid="upload-queue-bar"]', {
      state: "detached",
      timeout: 5_000,
    });

    await page.getByText(`keep-1-${suffix}.txt`).waitFor({ timeout: 5_000 });
    await page.getByText(`keep-2-${suffix}.txt`).waitFor({ timeout: 5_000 });
    const cancelledVisibleCount = await page.getByText(`cancel-me-${suffix}.txt`).count();
    assert(
      cancelledVisibleCount === 0,
      `Cancelled file cancel-me-${suffix}.txt should NOT appear in committed message`,
    );
    results.checks.remainingFilesCommittedCleanly = { ok: true };

    const shot2 = path.join(OUT_DIR, "02-partial-cancel-committed.png");
    await page.screenshot({ path: shot2 });
    results.screenshots.push(shot2);

    // 4. Queue TWO separate messages (4 files total) and click "Отменить всё"
    holdStage = true;

    await fileInput.setInputFiles([fileQ1A, fileQ1B]);
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', { timeout: 5_000 });
    await page.getByTestId("attachment-send-btn").click();
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', {
      state: "detached",
      timeout: 2_000,
    });

    await fileInput.setInputFiles([fileQ2A, fileQ2B]);
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', { timeout: 5_000 });
    await page.getByTestId("attachment-send-btn").click();
    await page.waitForSelector('[data-testid="attachment-composer-modal"]', {
      state: "detached",
      timeout: 2_000,
    });

    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="upload-message-bubble"]').length === 2,
      { timeout: 5_000 },
    );
    const queueBarText = await page.getByTestId("upload-queue-bar").textContent();
    assert(
      queueBarText && queueBarText.includes("2 сообщения") && queueBarText.includes("4 файла"),
      `Unexpected queue bar text: ${queueBarText}`,
    );

    const shot3 = path.join(OUT_DIR, "03-multi-message-queue.png");
    await page.screenshot({ path: shot3 });
    results.screenshots.push(shot3);

    // Click "Отменить всё"
    await page.getByTestId("upload-queue-cancel-all-btn").click();
    await page.waitForSelector('[data-testid="upload-message-bubble"]', {
      state: "detached",
      timeout: 5_000,
    });
    await page.waitForSelector('[data-testid="upload-queue-bar"]', {
      state: "detached",
      timeout: 5_000,
    });

    // Release any lingering route hooks and ensure nothing got committed
    await releaseAllHeldStages();
    await page.waitForTimeout(500);
    for (const cancelledName of [
      `q1-a-${suffix}.txt`,
      `q1-b-${suffix}.txt`,
      `q2-a-${suffix}.txt`,
      `q2-b-${suffix}.txt`,
    ]) {
      const cnt = await page.getByText(cancelledName).count();
      assert(cnt === 0, `File ${cancelledName} should NOT appear after Cancel All`);
    }
    results.checks.cancelAllQueueMessages = { ok: true, queueBarText: queueBarText.trim() };

    assert(
      results.consoleErrors.length === 0,
      `Console errors detected: ${JSON.stringify(results.consoleErrors)}`,
    );

    results.finishedAt = new Date().toISOString();
    results.status = "PASSED";
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[e2e-async-file-uploads] FAILED:", err);
  process.exit(1);
});
