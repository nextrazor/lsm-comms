import {
  API_URL,
  apiRaw,
  assert,
  launchBrowser,
  loginWithToken,
  psql,
  ReportWriter,
  registerApiUser,
  registerUserViaUi,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";
import { createRichMailFixture, startMockEwsServer } from "../lib/mocks/ews.mjs";

function nextWeekday(daysAhead = 1) {
  const d = new Date(Date.now() + daysAhead * 86400_000);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shiftLocalYmd(ymd, deltaDays) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

async function withEws(shared, fn) {
  const ews = shared || (await startMockEwsServer());
  try {
    return await fn(ews);
  } finally {
    if (!shared) await ews.close().catch(() => {});
  }
}

async function connectEws(token, ewsUrl, email, syncMailEnabled = false) {
  const res = await apiRaw("/api/v1/exchange/account", {
    method: "PUT",
    token,
    body: {
      ewsUrl,
      email,
      username: email,
      password: "ews-password",
      authType: "basic",
      allowSelfSigned: false,
      syncCalendarEnabled: true,
      syncMailEnabled,
    },
  });
  assert(res.ok, `Connect Exchange failed: ${res.status} ${res.text}`);
}

async function runCalendar() {
  const report = new ReportWriter("calendar-meetings", { checks: {} });
  const browser = await launchBrowser();
  const [orgCtx, invCtx, sergeyCtx, anonCtx] = await Promise.all(
    [1, 2, 3, 4].map(() => browser.newContext({ viewport: { width: 1280, height: 860 } })),
  );

  try {
    const [orgPage, invPage, sergeyPage, anonPage] = await Promise.all([
      orgCtx.newPage(),
      invCtx.newPage(),
      sergeyCtx.newPage(),
      anonCtx.newPage(),
    ]);
    const org = await registerUserViaUi(orgPage, {
      displayName: "Орг Календарь",
      waitSelector: '[data-testid="nav-tab-calendar"]',
    });
    const inv = await registerUserViaUi(invPage, {
      displayName: "Иван Участник",
      waitSelector: '[data-testid="nav-tab-calendar"]',
    });
    const sergey = await registerUserViaUi(sergeyPage, {
      displayName: "Сергей Сторонний",
      waitSelector: '[data-testid="nav-tab-calendar"]',
    });

    await orgPage.getByTestId("nav-tab-calendar").click();
    await orgPage.getByTestId("calendar-create-meeting-btn").click();
    await orgPage.getByTestId("meeting-modal-title").fill("Еженедельный План E2E");
    await orgPage.getByTestId("meeting-modal-duration-presets-btn").click();
    await orgPage.getByTestId("meeting-modal-duration-option-45").click();
    await orgPage.getByTestId("meeting-modal-participants-search").fill(inv.user.email);
    await orgPage.getByTestId(`meeting-modal-participant-${inv.user.id}`).click();
    await orgPage.getByTestId("meeting-modal-advanced-toggle").click();
    await orgPage.getByTestId("meeting-modal-section-recurrence-toggle").click();
    await orgPage.getByTestId("meeting-modal-recurrence-freq").selectOption("weekly");
    await orgPage.getByTestId("meeting-modal-recurrence-end").selectOption("count");
    await orgPage.getByTestId("meeting-modal-recurrence-count").fill("6");
    for (const d of [1, 3, 5]) {
      const btn = orgPage.getByTestId(`meeting-modal-weekday-${d}`);
      if ((await btn.count()) && (await btn.getAttribute("aria-pressed")) !== "true")
        await btn.click();
    }
    await orgPage.getByTestId("meeting-modal-section-security-toggle").click();
    await orgPage.getByTestId("meeting-modal-allow-external").uncheck();
    await orgPage.getByTestId("meeting-modal-section-recording-toggle").click();
    await orgPage.getByTestId("meeting-modal-recording-access").selectOption("selected_users");
    await orgPage.getByTestId("meeting-modal-transcript-access").selectOption("participants");
    await report.screenshot(orgPage, "01-meeting-modal.png");
    await orgPage.getByTestId("meeting-modal-submit").click();
    await orgPage.getByTestId("meeting-modal").waitFor({ state: "detached", timeout: 10000 });

    const meeting = (await apiRaw("/api/v1/meetings", { token: org.token })).data.meetings.find(
      (m) => m.title === "Еженедельный План E2E",
    );
    assert(
      meeting && !meeting.allowExternalGuests && meeting.transcriptAccess === "participants",
      "Meeting ACL fields mismatch",
    );
    const calRes = await apiRaw(
      `/api/v1/calendar/events?from=${encodeURIComponent(new Date(Date.now() - 86400_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 35 * 86400_000).toISOString())}&scope=mine`,
      { token: org.token },
    );
    const occs = calRes.data.events.filter((e) => e.meetingId === meeting.id);
    assert(occs.length >= 4 && occs.length <= 6, `Expected 4..6 occurrences, got ${occs.length}`);

    for (const [view, grid, shot] of [
      ["month", "calendar-month-grid", "02-calendar-month.png"],
      ["week", "calendar-week-grid", "03-calendar-week.png"],
      ["agenda", "calendar-agenda-list", "04-calendar-agenda.png"],
    ]) {
      await orgPage.getByTestId(`calendar-view-${view}`).click();
      await orgPage.getByTestId(grid).waitFor({ timeout: 5000 });
      await report.screenshot(orgPage, shot);
    }

    await invPage.getByTestId("nav-tab-calendar").click();
    await invPage.getByTestId("calendar-view-agenda").click();
    await invPage.getByTestId("calendar-scope-mine").click();
    await invPage.getByText("Еженедельный План E2E").first().click();
    await invPage.getByTestId("calendar-rsvp-accepted").click();

    assert(
      !(await apiRaw("/api/v1/meetings", { token: sergey.token })).data.meetings.some(
        (m) => m.id === meeting.id,
      ),
      "Uninvited Sergey saw meeting",
    );
    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}`, { token: sergey.token })).status === 403 &&
        (await apiRaw(`/api/v1/meetings/${meeting.id}/ics`, { token: sergey.token })).status ===
          403,
      "Sergey ACL expected 403",
    );
    assert(
      (
        await apiRaw(`/api/v1/meetings/slug/${meeting.inviteSlug}/join-guest`, {
          method: "POST",
          body: { displayName: "Гость Снаружи" },
        })
      ).status === 403,
      "Disabled guest expected 403",
    );
    await anonPage.goto(`${WEB_URL}/m/${meeting.inviteSlug}`, { waitUntil: "domcontentloaded" });
    await anonPage.getByTestId("guest-external-disabled-screen").waitFor({ timeout: 10000 });
    await report.screenshot(anonPage, "05-guest-external-blocked.png");

    psql(
      `INSERT INTO messages (conversation_id, sender_name, sender_role, type, content) VALUES ('${meeting.conversationId}', 'ИИ-Секретарь', 'ai_agent', 'ai_summary', 'Секретная расшифровка: бюджет Q1 утвержден.');`,
    );
    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}/recordings`, { token: org.token })).status ===
        200,
      "Org recording expected 200",
    );
    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}/recordings`, { token: sergey.token }))
        .status === 403 &&
        (await apiRaw(`/api/v1/meetings/${meeting.id}/transcripts`, { token: sergey.token }))
          .status === 403,
      "Sergey recording/transcript expected 403",
    );
    assert(
      (
        await apiRaw(`/api/v1/conversations/${meeting.conversationId}/messages`, {
          token: sergey.token,
        })
      ).status === 403,
      "Sergey chat expected 403",
    );

    await sergeyPage.getByTestId("nav-tab-calendar").click();
    assert(
      (await sergeyPage.getByTestId("calendar-scope-all").count()) === 0 &&
        (await sergeyPage.getByText("Еженедельный План E2E").count()) === 0,
      "Sergey calendar leak",
    );
    await report.screenshot(sergeyPage, "06-uninvited-calendar-isolated.png");

    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}/join`, { method: "POST", token: sergey.token }))
        .ok,
      "Sergey /join failed",
    );
    assert(
      (
        await apiRaw(`/api/v1/meetings/${meeting.id}`, {
          method: "PATCH",
          token: inv.token,
          body: { title: "Hack" },
        })
      ).status === 403,
      "Non-org PATCH expected 403",
    );
    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}`, { method: "DELETE", token: inv.token }))
        .status === 403,
      "Non-org DELETE expected 403",
    );

    await apiRaw(`/api/v1/meetings/${meeting.id}`, {
      method: "PATCH",
      token: org.token,
      body: { recordingAccess: "organizer_only", allowExternalGuests: true, lobbyEnabled: true },
    });
    assert(
      (await apiRaw(`/api/v1/meetings/${meeting.id}/recordings`, { token: inv.token })).status ===
        403,
      "Inv recording expected 403 after organizer_only",
    );
    assert(
      (
        await apiRaw(`/api/v1/meetings/slug/${meeting.inviteSlug}/join-guest`, {
          method: "POST",
          body: { displayName: "Гость Лобби" },
        })
      ).status === 202,
      "Lobby guest expected 202",
    );

    await orgPage.getByTestId("calendar-view-agenda").click();
    await orgPage.getByText("Еженедельный План E2E").first().click();
    await orgPage.getByTestId("calendar-detail-delete-btn").click();
    await orgPage.getByTestId("calendar-detail-confirm-delete-btn").click();
    await waitFor(
      async () =>
        (await apiRaw(`/api/v1/meetings/${meeting.id}`, { token: org.token })).status === 404,
      10000,
    );
    report.save({ checks: { calendarAclRsvp: "passed" } });
  } finally {
    await Promise.all(
      [orgCtx, invCtx, sergeyCtx, anonCtx, browser].map((x) => x?.close?.().catch(() => {})),
    );
  }
}

async function runExchange(shared) {
  return withEws(shared, async (ews) => {
    ews.reset({});
    const report = new ReportWriter("exchange-outlook", { checks: {} });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    try {
      const page = await ctx.newPage();
      const user = await registerUserViaUi(page, {
        displayName: "Иван Exchange",
        waitSelector: '[data-testid="nav-tab-calendar"]',
      });
      await page.getByTestId("nav-tab-calendar").click();
      await page.getByTestId("calendar-exchange-settings-btn").click();
      await page.getByTestId("exchange-tab-ics").click();
      const webcalUrl = await page.getByTestId("calendar-feed-webcal-input").inputValue();
      const httpsUrl = await page.getByTestId("calendar-feed-https-input").inputValue();
      assert(webcalUrl.startsWith("webcal://"), `Expected webcal://, got ${webcalUrl}`);
      await report.screenshot(page, "01-ics-feed-tab.png");
      const ics1 = await (await fetch(httpsUrl)).text();
      assert(
        ics1.includes("BEGIN:VCALENDAR") && ics1.includes("X-WR-CALNAME:"),
        "Invalid ICS feed",
      );
      await page.getByTestId("calendar-feed-rotate-btn").click();
      await waitFor(
        async () => (await page.getByTestId("calendar-feed-https-input").inputValue()) !== httpsUrl,
        5000,
      );
      const httpsUrl2 = await page.getByTestId("calendar-feed-https-input").inputValue();
      assert(
        (await fetch(httpsUrl)).status === 404 && (await fetch(httpsUrl2)).status === 200,
        "ICS rotation failed",
      );

      await page.getByTestId("exchange-tab-ews").click();
      await page.getByTestId("exchange-ews-url").fill(ews.url);
      await page.getByTestId("exchange-email").fill("ivan.exchange@company.local");
      await page.getByTestId("exchange-username").fill("COMPANY\\ivan");
      await page.getByTestId("exchange-password").fill("ExchangePass123!");
      await page.getByTestId("exchange-auth-type").selectOption("ntlm");
      await page.getByTestId("exchange-test-btn").click();
      await page.getByText("Календарь Exchange").waitFor({ timeout: 10000 });
      await report.screenshot(page, "02-exchange-connect-modal.png");
      await page.getByTestId("exchange-save-btn").click();
      await page.getByText("Exchange подключён и синхронизирован").waitFor({ timeout: 10000 });
      await page.keyboard.press("Escape");
      await page
        .getByTestId("exchange-settings-modal")
        .waitFor({ state: "detached", timeout: 10000 });

      assert(
        !(await apiRaw("/api/v1/exchange/account", { token: user.token })).text.includes(
          "ExchangePass123!",
        ),
        "Password leaked",
      );
      const encRow = psql(
        `SELECT encrypted_password FROM exchange_accounts WHERE user_id = '${user.user.id}' LIMIT 1;`,
      );
      assert(encRow.includes("iv") && encRow.includes("tag"), "Expected AES-GCM JSON in DB");
      assert(ews.state.ntlmHandshakesCompleted > 0, "Expected NTLM handshake");

      await page.getByTestId("calendar-view-month").click();
      await page.locator('[data-testid^="calendar-external-event-"]').first().click();
      await page.getByTestId("calendar-external-event-detail").waitFor({ timeout: 5000 });

      await page.getByTestId("calendar-create-meeting-btn").click();
      await page.getByTestId("meeting-modal-title").fill("Синхронизируемый План E2E");
      await page.getByTestId("meeting-modal-sync-exchange").check();
      await page.getByTestId("meeting-modal-advanced-toggle").click();
      await page.getByTestId("meeting-modal-section-recurrence-toggle").click();
      await page.getByTestId("meeting-modal-recurrence-freq").selectOption("weekly");
      await page.getByTestId("meeting-modal-recurrence-end").selectOption("count");
      await page.getByTestId("meeting-modal-recurrence-count").fill("4");
      await page.getByTestId("meeting-modal-submit").click();
      await page.getByTestId("meeting-modal").waitFor({ state: "detached", timeout: 10000 });

      await page.getByTestId("calendar-view-agenda").click();
      await page.getByText("Синхронизируемый План E2E").first().click();
      await page.getByTestId("calendar-detail-exchange-synced-badge").waitFor({ timeout: 10000 });
      await report.screenshot(page, "03-calendar-with-outlook-and-lsm.png");
      assert(
        ews.state.ops.some(
          (o) => o.op === "CreateCalendarItem" && o.body.includes("<t:Recurrence>"),
        ),
        "Expected CreateCalendarItem Recurrence",
      );

      const syncedMeet = (
        await apiRaw("/api/v1/meetings", { token: user.token })
      ).data.meetings.find((m) => m.title === "Синхронизируемый План E2E");
      const sIcs = await (
        await fetch(`${API_URL}/api/v1/meetings/${syncedMeet.id}/ics`, {
          headers: { Authorization: `Bearer ${user.token}` },
        })
      ).text();
      assert(sIcs.includes("BEGIN:VEVENT") && sIcs.includes("RRULE:"), "Single ICS invalid");
      const sync2 = await apiRaw("/api/v1/exchange/sync-calendar", {
        method: "POST",
        token: user.token,
        body: {},
      });
      assert(
        sync2.ok && sync2.data.importedCount === 2 && sync2.data.skippedDuplicates >= 1,
        `Dedupe mismatch: ${sync2.text}`,
      );
      await apiRaw(`/api/v1/meetings/${syncedMeet.id}`, {
        method: "PATCH",
        token: user.token,
        body: { title: "Обновлённый План E2E" },
      });
      assert(
        ews.state.ops.some((o) => o.op === "UpdateCalendarItem"),
        "Expected UpdateCalendarItem",
      );
      await apiRaw(`/api/v1/meetings/${syncedMeet.id}`, { method: "DELETE", token: user.token });
      assert(
        ews.state.ops.some((o) => o.op === "DeleteCalendarItem"),
        "Expected DeleteCalendarItem",
      );

      await page.getByTestId("nav-tab-mail").click();
      await page.getByText("Обсуждение бюджета 2027").first().click();
      await page.getByTestId("mail-reader").waitFor({ timeout: 10000 });
      await report.screenshot(page, "04-mail-inbox-reader.png");
      assert(
        ews.state.ops.some((o) => o.op === "MarkMailRead"),
        "Expected MarkMailRead",
      );
      await page.getByTestId("mail-schedule-meeting-btn").click();
      assert(
        (await page.getByTestId("meeting-modal-title").inputValue()).includes(
          "Обсуждение бюджета 2027",
        ),
        "Meeting title should prefill",
      );
      await page.keyboard.press("Escape");

      await page.getByTestId("mail-compose-btn").click();
      await page
        .locator('[data-testid="mail-compose-form"] input')
        .first()
        .fill("director@company.local");
      await page.locator('[data-testid="mail-compose-form"] input').first().press("Enter");
      await page.getByTestId("mail-compose-subject").fill("Итоги Q4 E2E");
      await page.getByTestId("mail-compose-body").fill("Тестовое письмо из E2E.");
      await page.getByTestId("mail-compose-send-btn").click();
      await page.getByTestId("mail-folder-sentitems").click();
      await page.getByText("Итоги Q4 E2E").first().waitFor({ timeout: 10000 });
      await report.screenshot(page, "05-mail-sent.png");
      report.save({ checks: { exchange: "passed" } });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

async function runReschedule(shared) {
  return withEws(shared, async (ews) => {
    ews.reset({ emptyCalendar: true, emptyMail: true });
    const report = new ReportWriter("reschedule-antispam", { checks: {} });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    try {
      const [org, col1, col2] = await Promise.all([
        registerApiUser({ displayName: "Орг Перенос" }),
        registerApiUser({ displayName: "Коллега 1" }),
        registerApiUser({ displayName: "Коллега 2" }),
      ]);
      await connectEws(org.token, ews.url, org.email);
      const tomorrow = new Date(Date.now() + 86400_000);
      tomorrow.setHours(10, 0, 0, 0);
      const m = (
        await apiRaw("/api/v1/meetings", {
          method: "POST",
          token: org.token,
          body: {
            title: "Ежедневный синк",
            scheduledAt: tomorrow.toISOString(),
            durationMinutes: 30,
            participantIds: [col1.user.id],
            syncToExchange: true,
            recurrence: { frequency: "daily", interval: 1, endType: "count", count: 3 },
          },
        })
      ).data.meeting;
      const msgBefore = (
        await apiRaw(`/api/v1/conversations/${m.conversationId}/messages`, { token: org.token })
      ).data.messages.length;

      const ops0 = ews.state.ops.length;
      const pAcl = await apiRaw(`/api/v1/meetings/${m.id}`, {
        method: "PATCH",
        token: org.token,
        body: { recordingAccess: "organizer_only", allowExternalGuests: false, lobbyEnabled: true },
      });
      assert(
        pAcl.ok && pAcl.data.exchangeSync?.sendMode === "SKIP" && ews.state.ops.length === ops0,
        "Internal policy edit must skip EWS",
      );
      const pPart = await apiRaw(`/api/v1/meetings/${m.id}`, {
        method: "PATCH",
        token: org.token,
        body: { participantIds: [col1.user.id, col2.user.id], notifyMode: "auto" },
      });
      assert(
        pPart.ok &&
          ews.state.ops.some(
            (o) => o.op === "UpdateCalendarItem" && o.body.includes("SendToChangedAndSaveCopy"),
          ),
        "Expected SendToChangedAndSaveCopy",
      );
      assert(
        (await apiRaw(`/api/v1/conversations/${m.conversationId}/messages`, { token: org.token }))
          .data.messages.length === msgBefore,
        "No chat spam expected",
      );

      const page = await ctx.newPage();
      await loginWithToken(page, org.token);
      await page.getByTestId("nav-tab-calendar").click();
      await page.getByTestId("calendar-view-agenda").click();
      await waitFor(
        async () =>
          (await page.getByTestId("calendar-agenda-list").getByText("Ежедневный синк").count()) ===
          3,
        10000,
      );
      await page.getByTestId("calendar-agenda-list").getByText("Ежедневный синк").nth(1).click();
      await report.screenshot(page, "01-recurring-series-before.png");

      await page.getByTestId("calendar-detail-reschedule-btn").click();
      await page.getByTestId("calendar-reschedule-modal").waitFor({ timeout: 5000 });
      await report.screenshot(page, "02-reschedule-modal-single.png");
      await page.getByTestId("reschedule-scope-single").click();
      await page.getByTestId("reschedule-date").fill(nextWeekday(4));
      await page.getByTestId("reschedule-time").fill("16:30");
      await page.getByTestId("reschedule-duration-presets-btn").click();
      await page.getByTestId("reschedule-duration-option-90").click();
      await page.getByTestId("reschedule-title").fill("Ежедневный синк (перенесён на вечер)");
      await page.getByTestId("reschedule-submit-btn").click();
      await page
        .getByTestId("calendar-reschedule-modal")
        .waitFor({ state: "detached", timeout: 10000 });

      await page.getByText("Ежедневный синк (перенесён на вечер)").first().click();
      await page.getByTestId("calendar-event-modified-badge").waitFor({ timeout: 10000 });
      await report.screenshot(page, "03-single-occurrence-moved.png");
      assert(
        ews.state.ops.some(
          (o) =>
            o.op === "UpdateCalendarOccurrence" &&
            o.body.includes('InstanceIndex="2"') &&
            o.body.includes("SendToAllAndSaveCopy"),
        ),
        "Expected InstanceIndex=2 update",
      );
      const ics1 = await (
        await fetch(`${API_URL}/api/v1/meetings/${m.id}/ics`, {
          headers: { Authorization: `Bearer ${org.token}` },
        })
      ).text();
      assert(
        ics1.includes("RRULE:") && ics1.includes("RECURRENCE-ID"),
        "ICS missing RRULE/RECURRENCE-ID",
      );

      await page.getByTestId("calendar-detail-reschedule-btn").click();
      await page.getByTestId("reschedule-scope-single").click();
      await page.getByTestId("reschedule-time").fill("17:00");
      await page.getByTestId("reschedule-notify-mode").selectOption("none");
      await page.getByTestId("reschedule-submit-btn").click();
      assert(
        ews.state.ops.some(
          (o) => o.op === "UpdateCalendarOccurrence" && o.body.includes("SendToNone"),
        ),
        "Expected SendToNone",
      );

      await page
        .getByTestId("calendar-agenda-list")
        .getByText("Ежедневный синк", { exact: true })
        .last()
        .click();
      await page.getByTestId("calendar-detail-delete-btn").click();
      await page.getByTestId("calendar-delete-silent-checkbox").check();
      await report.screenshot(page, "04-delete-single-vs-series.png");
      await page.getByTestId("calendar-delete-single-occurrence-btn").click();
      await waitFor(
        async () =>
          (await page.getByTestId("calendar-agenda-list").getByText("Ежедневный синк").count()) ===
          2,
        10000,
      );
      await report.screenshot(page, "05-after-single-cancel.png");
      assert(
        ews.state.ops.some(
          (o) => o.op === "DeleteCalendarOccurrence" && o.body.includes("SendToNone"),
        ),
        "Expected DeleteCalendarOccurrence SendToNone",
      );
      const ics2 = await (
        await fetch(`${API_URL}/api/v1/meetings/${m.id}/ics`, {
          headers: { Authorization: `Bearer ${org.token}` },
        })
      ).text();
      assert(ics2.includes("EXDATE") && ics2.includes("RECURRENCE-ID"), "ICS missing EXDATE");

      await apiRaw(`/api/v1/meetings/${m.id}`, {
        method: "PATCH",
        token: org.token,
        body: { title: "Тихая серия", notifyMode: "none" },
      });
      await apiRaw(`/api/v1/meetings/${m.id}?notify=none`, { method: "DELETE", token: org.token });
      assert(
        ews.state.ops.some((o) => o.op === "DeleteCalendarItem" && o.body.includes("SendToNone")),
        "Expected DeleteCalendarItem SendToNone",
      );
      report.save({ checks: { rescheduleAntispam: "passed" } });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

async function runScheduling(shared) {
  return withEws(shared, async (ews) => {
    const targetDate = nextWeekday(2);
    const [alice, bob, carol] = await Promise.all([
      registerApiUser({ displayName: "Алиса Расписание" }),
      registerApiUser({ displayName: "Боб Расписание" }),
      registerApiUser({ displayName: "Кэрол Расписание" }),
    ]);
    ews.reset({
      availability: {
        targetDate,
        aliceEmail: alice.email,
        bobEmail: bob.email,
        carolEmail: carol.email,
      },
    });
    const report = new ReportWriter("scheduling-assistant", { checks: {} });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    try {
      await connectEws(alice.token, ews.url, alice.email);
      const dayStart = new Date(`${targetDate}T00:00:00`);
      const dayEnd = new Date(dayStart.getTime() + 86400_000);
      const proposed11 = new Date(`${targetDate}T11:00:00`);
      const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow";
      await apiRaw("/api/v1/meetings", {
        method: "POST",
        token: bob.token,
        body: {
          title: "Секретный звонок Боба",
          scheduledAt: new Date(`${targetDate}T15:00:00`).toISOString(),
          durationMinutes: 60,
          timezone: browserTz,
        },
      });
      await apiRaw("/api/v1/meetings", {
        method: "POST",
        token: bob.token,
        body: {
          title: "Ночной слот Боба",
          scheduledAt: new Date(`${shiftLocalYmd(targetDate, 1)}T00:30:00`).toISOString(),
          durationMinutes: 60,
          timezone: browserTz,
        },
      });
      const avail = await apiRaw("/api/v1/calendar/availability", {
        method: "POST",
        token: alice.token,
        body: {
          from: dayStart.toISOString(),
          to: dayEnd.toISOString(),
          userIds: [bob.user.id, carol.user.id],
          emails: ["d.sokolov@company.local", "room-402@company.local", "ghost@external.org"],
          includeOrganizer: true,
          durationMinutes: 60,
          slotStepMinutes: 30,
          timezone: browserTz,
          proposedStartAt: proposed11.toISOString(),
          forceRefresh: true,
        },
      });
      assert(
        avail.ok &&
          avail.data.ewsUsed &&
          avail.data.proposedSummary?.conflictCount === 2 &&
          !avail.text.includes("Секретный звонок Боба"),
        `Availability mismatch: ${avail.text}`,
      );
      assert(
        avail.data.attendees.some(
          (a) =>
            a.email === "ghost@external.org" &&
            a.selectedSlotStatus === "no_data" &&
            Boolean(a.ewsError),
        ),
        `Expected no_data for ghost: ${avail.text}`,
      );
      const suggestedFreeSlot = avail.data.suggestedSlots?.find(
        (s) => s.allFree && s.withinWorkingHours,
      );
      assert(
        Boolean(suggestedFreeSlot) && suggestedFreeSlot.startAt !== proposed11.toISOString(),
        `Expected suggested free slot avoiding busy 11:00, got ${JSON.stringify(avail.data.suggestedSlots)}`,
      );
      assert(
        (
          await apiRaw(`/api/v1/exchange/contacts?q=${encodeURIComponent("Соколов")}`, {
            token: alice.token,
          })
        ).data.contacts.some(
          (c) => c.email === "d.sokolov@company.local" && c.source === "exchange_gal",
        ),
        "Expected exchange_gal",
      );
      assert(
        (await apiRaw("/api/v1/exchange/contacts", { token: alice.token })).data.contacts.some(
          (c) => c.email === "elena@partner.org" && c.source === "exchange_contacts",
        ),
        "Expected exchange_contacts",
      );

      const page = await ctx.newPage();
      await loginWithToken(page, alice.token);
      await page.getByTestId("nav-tab-calendar").click();
      await page.getByTestId("calendar-create-meeting-btn").click();
      await page.getByTestId("meeting-modal-title").fill("Координация E2E");
      await page.getByTestId("meeting-modal-date").fill(targetDate);
      await page.getByTestId("meeting-modal-time").fill("11:00");
      const participantSearch = page.getByTestId("meeting-modal-participants-search");
      await participantSearch.fill("Боб");
      await page.getByTestId(`meeting-modal-participant-${bob.user.id}`).click();
      await participantSearch.fill("Кэрол");
      await page.getByTestId(`meeting-modal-participant-${carol.user.id}`).click();
      await participantSearch.fill("");
      await page.getByTestId("meeting-modal-exchange-contact-input").fill("Соколов");
      await page
        .getByTestId("exchange-contact-option-d.sokolov@company.local")
        .waitFor({ timeout: 8000 });
      await page.getByTestId("exchange-contact-option-d.sokolov@company.local").click();
      await page.getByTestId("availability-status-strip").waitFor({ timeout: 10000 });
      assert(
        (await page.getByTestId("meeting-modal-advanced-toggle").getAttribute("aria-expanded")) ===
          "false",
        "Advanced settings section must be collapsed by default",
      );
      await page.getByTestId("meeting-modal-duration-presets-btn").click();
      await page.getByTestId("meeting-modal-duration-option-5").waitFor({ timeout: 3000 });
      await page.getByTestId("meeting-modal-duration-option-1440").waitFor({ timeout: 3000 });
      await page.getByTestId("meeting-modal-duration-option-720").click();
      await page.getByTestId("meeting-modal-time").fill("14:00");
      assert(
        (await page.getByTestId("meeting-modal-end-time").inputValue()) === "02:00",
        "End time should reflect 14:00 + 12h = 02:00",
      );
      await page.getByTestId("meeting-modal").getByText("+1 д.").waitFor({ timeout: 3000 });
      await page.getByTestId("meeting-modal-end-time").fill("15:00");
      await page.getByTestId("meeting-modal-end-time").press("Enter");
      assert(
        (await page
          .getByTestId("meeting-modal-duration-presets-btn")
          .getAttribute("data-duration-minutes")) === "60",
        "Editing end time back to 15:00 should recompute 60m duration",
      );
      await page.getByTestId("meeting-modal-time").fill("22:00");
      await page.getByTestId("meeting-modal-duration-presets-btn").click();
      await page.getByTestId("meeting-modal-duration-option-240").click();
      await report.screenshot(page, "01-meeting-modal-conflict-strip.png");

      await page.getByTestId("open-scheduling-assistant-btn").click();
      await page.getByTestId("sa-next-day-marker").waitFor({ timeout: 5000 });
      assert(
        await page.getByTestId("sa-toggle-fullday").isDisabled(),
        "sa-toggle-fullday should be disabled while overnight selection forces expanded timeline",
      );
      await waitFor(
        async () =>
          ((await page.getByTestId("sa-selected-summary").textContent()) || "").includes(
            "Конфликт",
          ) && (await page.locator('[data-testid="sa-busy-block"]').count()) > 0,
        10000,
      );
      await page.getByTestId("meeting-modal-tab-details").click();
      await page.getByTestId("meeting-modal-time").fill("11:00");
      await page.getByTestId("meeting-modal-duration-presets-btn").click();
      await page.getByTestId("meeting-modal-duration-option-60").click();
      await page.getByTestId("open-scheduling-assistant-btn").click();
      assert(
        !(await page.getByTestId("sa-toggle-fullday").isDisabled()),
        "sa-toggle-fullday should be enabled inside 08:00–20:00",
      );
      assert(
        ((await page.getByTestId("sa-toggle-fullday").textContent()) || "").includes("08–20"),
        "Default workday toggle should show 08–20",
      );
      await page.getByTestId("sa-toggle-fullday").click();
      assert(
        ((await page.getByTestId("sa-toggle-fullday").textContent()) || "").includes("00–24"),
        "Single click should toggle 08–20 to 00–24",
      );
      await page.getByTestId("sa-toggle-fullday").click();
      assert(
        ((await page.getByTestId("sa-toggle-fullday").textContent()) || "").includes("08–20"),
        "Second click should toggle back to 08–20",
      );
      await page.getByTestId("sa-external-email-input").fill("Переговорн");
      await page
        .getByTestId("exchange-contact-option-room-402@company.local")
        .waitFor({ timeout: 8000 });
      await page.getByTestId("exchange-contact-option-room-402@company.local").click();
      await waitFor(
        async () =>
          ((await page.getByTestId("sa-selected-summary").textContent()) || "").includes(
            "Конфликт у 2 из 5",
          ),
        10000,
      );
      const tabBadgeText = (
        (await page.getByTestId("meeting-modal-assistant-tab-badge").textContent()) || ""
      ).trim();
      assert(
        tabBadgeText.includes("Занято:") && !tabBadgeText.includes("Свободно"),
        `Assistant tab badge must show conflict instead of free, got "${tabBadgeText}"`,
      );
      await report.screenshot(page, "02-scheduling-assistant-conflict-grid.png");
      await page.getByTestId("sa-find-free-btn").click();
      await waitFor(
        async () =>
          ((await page.getByTestId("sa-selected-summary").textContent()) || "").includes("Все 5"),
        10000,
      );
      const pickedTime = await page.getByTestId("sa-time-input").inputValue();
      assert(
        pickedTime && pickedTime !== "11:00",
        `Auto-pick should avoid busy 11:00 slot, got ${pickedTime}`,
      );
      await report.screenshot(page, "03-scheduling-assistant-free-slot-picked.png");

      await page.getByTestId("meeting-modal-tab-details").click();
      await page.getByTestId("meeting-modal-sync-exchange").check();
      await page.getByTestId("meeting-modal-submit").click();
      await page.getByTestId("meeting-modal").waitFor({ state: "detached", timeout: 10000 });
      assert(
        ews.state.ops.some(
          (o) => o.op === "CreateCalendarItem" && o.body.includes("d.sokolov@company.local"),
        ),
        "CreateCalendarItem missing GAL email d.sokolov@company.local",
      );

      await page.getByTestId("calendar-view-assistant").click();
      await page.getByTestId("scheduling-assistant").waitFor({ timeout: 10000 });
      await report.screenshot(page, "04-calendar-standalone-assistant.png");
      await page.getByTestId("sa-time-input").fill("16:00");
      await page.getByTestId("sa-create-meeting-btn").click();
      assert(
        (await page.getByTestId("meeting-modal-time").inputValue()) === "16:00",
        "Standalone assistant should prefill 16:00",
      );
      await page.keyboard.press("Escape");

      await page.getByTestId("calendar-view-agenda").click();
      await page.getByText("Координация E2E").first().click();
      await page.getByTestId("calendar-detail-reschedule-btn").click();
      await page.getByTestId("reschedule-date").fill(targetDate);
      await page.getByTestId("reschedule-time").fill("12:00");
      await page.getByTestId("availability-status-strip").waitFor({ timeout: 10000 });
      await report.screenshot(page, "05-reschedule-conflict-helper.png");
      await page.locator('[data-testid^="quick-free-slot-"]').first().click();
      await page.keyboard.press("Escape");
      const discardReschedule = page.getByTestId("modal-close-confirm-discard");
      if ((await discardReschedule.count()) > 0) await discardReschedule.click();

      // Create an overnight 22:00 240m meeting via UI and verify Week View splits it across midnight
      await page.getByTestId("calendar-create-meeting-btn").click();
      await page.getByTestId("meeting-modal-title").fill("Ночной релиз E2E");
      await page.getByTestId("meeting-modal-date").fill(targetDate);
      await page.getByTestId("meeting-modal-time").fill("22:00");
      await page.getByTestId("meeting-modal-duration-presets-btn").click();
      await page.getByTestId("meeting-modal-duration-option-240").click();
      const syncCheckbox = page.getByTestId("meeting-modal-sync-exchange");
      if ((await syncCheckbox.count()) > 0 && (await syncCheckbox.isChecked())) {
        await syncCheckbox.uncheck();
      }
      await page.getByTestId("meeting-modal-submit").click();
      await page.getByTestId("meeting-modal").waitFor({ state: "detached", timeout: 10000 });
      await page.getByTestId("calendar-view-week").click();
      const overnightStart = page
        .locator('[data-testid^="calendar-week-event-"]:not([data-testid*="-cont-"])')
        .filter({ hasText: "Ночной релиз E2E" })
        .first();
      if ((await overnightStart.count()) === 0) {
        await page.getByTestId("calendar-next-btn").click();
      }
      await overnightStart.waitFor({ timeout: 10000 });
      const overnightBox = await overnightStart.boundingBox();
      assert(
        overnightBox && overnightBox.height <= 115,
        `Overnight start block height should clamp before midnight (<=115px), got ${overnightBox?.height}`,
      );
      const overnightCont = page
        .locator('[data-testid^="calendar-week-event-"][data-testid*="-cont-"]')
        .filter({ hasText: "↳ 00:00" })
        .first();
      await overnightCont.waitFor({ timeout: 10000 });
      report.save({ checks: { schedulingAssistant: "passed" } });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

async function runMailClient(shared) {
  return withEws(shared, async (ews) => {
    const [main, colleague] = await Promise.all([
      registerApiUser({ displayName: "Иван Почта" }),
      registerApiUser({ displayName: "Олег Контакт" }),
    ]);
    ews.reset({ emptyCalendar: true, mailItems: createRichMailFixture(main.email) });
    const report = new ReportWriter("mail-client", { checks: {} });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    try {
      await connectEws(main.token, ews.url, main.email, true);
      const page = await ctx.newPage();
      await loginWithToken(page, main.token);
      await page.getByTestId("nav-tab-mail").click();
      await page.getByTestId("mail-panel").waitFor({ timeout: 10000 });
      for (const f of ["inbox", "sentitems", "drafts", "archive", "junkemail", "deleteditems"])
        assert((await page.getByTestId(`mail-folder-${f}`).count()) >= 1, `Missing folder ${f}`);

      await page.getByTestId("mail-create-folder-btn").click();
      await page.getByTestId("mail-new-folder-input").fill("Проекты 2027");
      await page.getByTestId("mail-new-folder-submit").click();
      await page.getByText("Проекты 2027").waitFor({ timeout: 10000 });

      await page.getByText("Обсуждение бюджета 2027").first().click();
      await waitFor(
        async () =>
          ((await page.getByTestId("mail-reader-thread-badge").textContent()) || "").includes("3"),
        10000,
      );
      const htmlIframe = page.locator('iframe[data-testid^="email-html-iframe-"]').last();
      await htmlIframe.waitFor({ state: "visible", timeout: 5000 });
      const frame = await (await htmlIframe.elementHandle())?.contentFrame();
      assert(frame, "HTML email iframe contentFrame is null");
      assert((await frame.locator("script").count()) === 0, "XSS <script> tag was not sanitized!");
      const xssMain = await page.evaluate(() => Boolean(window.__XSS_EXECUTED));
      const xssFrame = await frame.evaluate(() => Boolean(window.__XSS_EXECUTED));
      assert(!xssMain && !xssFrame, "HTML mail XSS <script> executed!");
      await page.getByTestId("email-blocked-images-banner").waitFor({ timeout: 5000 });
      await page.getByTestId("email-load-images-btn").click();
      await page.getByTestId("email-attachments-bar").waitFor({ timeout: 5000 });
      await page.getByTestId("mail-recipients-toggle-btn").click();
      await page.getByTestId("mail-recipients-details").waitFor({ timeout: 5000 });
      await report.screenshot(page, "01-mail-thread-html-recipients.png");

      await page.getByTestId("mail-settings-btn").click();
      await page.getByTestId("mail-setting-default-reply").selectOption("reply_all");
      await page.getByTestId("mail-setting-signature-enabled").check();
      await page.getByTestId("mail-setting-signature-text").fill("С уважением,\nИван Почта");
      await report.screenshot(page, "02-mail-settings-modal.png");
      await page.getByTestId("mail-settings-save-btn").click();

      await page.getByTestId("mail-reply-all-btn").click();
      await page.getByTestId("recipient-chip-cfo@company.local").waitFor({ timeout: 5000 });
      await page.getByTestId("mail-compose-to-contacts-btn").click();
      await page.getByTestId(`contact-picker-row-${colleague.email}`).click();
      await report.screenshot(page, "03-contact-picker-modal.png");
      await page.getByTestId("contact-picker-confirm-btn").click();
      await report.screenshot(page, "04-compose-reply-all-contacts.png");
      await page.getByTestId("mail-compose-send-btn").click();
      await page.getByTestId("mail-compose-form").waitFor({ state: "detached", timeout: 10000 });
      assert(
        ews.state.ops.some((o) => o.op === "SendMail" && o.body.includes(colleague.email)),
        "SendMail missing colleague email",
      );

      const customOpt = await page
        .locator('[data-testid="mail-move-folder-select"] option', { hasText: "Проекты 2027" })
        .getAttribute("value");
      await page.getByTestId("mail-move-folder-select").selectOption(customOpt);
      await page.getByTestId(`mail-folder-${customOpt}`).click();
      await page.getByText("Обсуждение бюджета 2027").first().waitFor({ timeout: 10000 });
      report.save({ checks: { mailClient: "passed" } });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

export const suite = {
  id: "calendar-exchange",
  description:
    "Calendar recurring meetings & ACL, Exchange EWS/NTLM & ICS feed, single-occurrence reschedule & anti-spam, Scheduling Assistant & GAL, Rich Mail client",
  async setup() {
    return { sharedEws: await startMockEwsServer() };
  },
  async teardown(ctx) {
    if (ctx?.sharedEws) await ctx.sharedEws.close().catch(() => {});
  },
  cases: {
    calendar: {
      description: "Recurring calendar views, RSVP, guest/uninvited ACL & recording isolation",
      run: runCalendar,
    },
    exchange: {
      description: "ICS feed rotation, Exchange NTLM sync, bidirectional CRUD & basic mail",
      run: (ctx) => runExchange(ctx?.sharedEws),
    },
    reschedule: {
      description: "Anti-spam delta notify, single-occurrence move & silent cancel EXDATE",
      run: (ctx) => runReschedule(ctx?.sharedEws),
    },
    scheduling: {
      description: "Free/busy EWS availability, GAL lookup & Scheduling Assistant",
      run: (ctx) => runScheduling(ctx?.sharedEws),
    },
    mail: {
      description: "Rich HTML mail client, folders, reply-all, signature, contact picker & move",
      run: (ctx) => runMailClient(ctx?.sharedEws),
    },
  },
};
