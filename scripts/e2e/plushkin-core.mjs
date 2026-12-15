import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  API_URL,
  apiRaw,
  assert,
  connectSocket,
  launchBrowser,
  loginWithToken,
  PLUSHKIN_URL,
  plushkinJson,
  promoteAdmin,
  psql,
  ReportWriter,
  registerApiUser,
  signLivekitWebhook,
  sleep,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";
import { startMockPlushkinServer } from "../lib/mocks/plushkin.mjs";
import { attachWebRtcProbes, joinViaPreJoin } from "../lib/webrtc.mjs";

async function withMock(shared, fn) {
  const mock = shared || (await startMockPlushkinServer());
  try {
    return await fn(mock);
  } finally {
    if (!shared) await mock.close().catch(() => {});
  }
}

async function withSavedAiConfig(adminToken, fn) {
  const res = await apiRaw("/api/v1/admin/ai-config", { token: adminToken });
  const saved = res.ok ? res.data.config : null;
  try {
    return await fn(saved);
  } finally {
    if (saved) {
      const strip = [
        "hasModelProxyApiKey",
        "hasLlmApiKey",
        "hasJiraToken",
        "hasConfluenceToken",
        "hasOAuthTokens",
        "hasServerSttApiKey",
        "hasTtsApiKey",
        "hasWebSearchApiKey",
        "updatedAt",
        "updatedById",
      ];
      const body = Object.fromEntries(Object.entries(saved).filter(([k]) => !strip.includes(k)));
      await apiRaw("/api/v1/admin/ai-config", { method: "PUT", token: adminToken, body }).catch(
        () => {},
      );
    }
  }
}

async function setupAdminAndColleague() {
  const aReg = await registerApiUser({ displayName: "Админ Плюшкин" });
  promoteAdmin(aReg.user.id);
  const aLogin = await apiRaw("/api/v1/auth/login", {
    method: "POST",
    body: { email: aReg.email, password: aReg.password },
  });
  assert(aLogin.ok, `Admin re-login failed: ${aLogin.text}`);
  return {
    admin: { ...aReg, token: aLogin.data.token, user: aLogin.data.user },
    colleague: await registerApiUser({ displayName: "Анна Коллега" }),
  };
}

function buildSilentWav(sec = 1.0, sr = 16000) {
  const dataSize = Math.floor(sr * sec) * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

async function runAgent(shared) {
  return withMock(shared, async (mock) => {
    const report = new ReportWriter("plushkin-agent", { checks: {} });
    assert(
      (await fetch(`${API_URL}/health`)).ok && (await fetch(`${PLUSHKIN_URL}/health`)).ok,
      "API/Plushkin health failed",
    );
    const { admin, colleague } = await setupAdminAndColleague();
    mock.reset({ colleagueEmail: colleague.email });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ["microphone", "camera"],
    });
    try {
      await withSavedAiConfig(admin.token, async () => {
        const cfgRes = await apiRaw("/api/v1/admin/ai-config", {
          method: "PUT",
          token: admin.token,
          body: {
            llmProvider: "modelproxy",
            modelProxyUrl: `${mock.baseUrl}/modelproxy/v1`,
            modelProxyApiKey: "mp-secret-token-123",
            llmModel: "gpt-5.6-luna",
            jiraEnabled: true,
            jiraBaseUrl: `${mock.baseUrl}/jira`,
            jiraAuthType: "pat",
            jiraToken: "jira-pat-123",
            jiraDefaultProjectKey: "LSM",
            confluenceEnabled: true,
            confluenceBaseUrl: `${mock.baseUrl}/confluence`,
            confluenceAuthType: "pat",
            confluenceToken: "conf-pat-123",
          },
        });
        assert(cfgRes.ok, `ModelProxy config failed: ${cfgRes.text}`);
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/modelproxy/models", {
              method: "POST",
              token: admin.token,
              body: {},
            })
          ).data.models.some((m) => m.id === "gpt-5.6-luna"),
          "Models list mismatch",
        );
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/test-llm", {
              method: "POST",
              token: admin.token,
              body: {},
            })
          ).data.ok,
          "test-llm failed",
        );
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/oauth/start", {
              method: "POST",
              token: admin.token,
              body: { openerOrigin: WEB_URL },
            })
          ).ok,
          "oauth/start failed",
        );
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/oauth/exchange", {
              method: "POST",
              token: admin.token,
              body: { directAccessToken: "direct-tok-123", accountLabel: "E2E Direct" },
            })
          ).ok,
          "oauth/exchange failed",
        );
        await apiRaw("/api/v1/admin/ai-config/oauth/disconnect", {
          method: "POST",
          token: admin.token,
          body: {},
        });
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/test-jira", {
              method: "POST",
              token: admin.token,
              body: {},
            })
          ).ok &&
            (
              await apiRaw("/api/v1/admin/ai-config/test-confluence", {
                method: "POST",
                token: admin.token,
                body: {},
              })
            ).ok,
          "Atlassian tests failed",
        );

        await apiRaw("/api/v1/admin/ai-config", {
          method: "PUT",
          token: admin.token,
          body: { llmProvider: "local_heuristic", ttsEngine: "system_os" },
        });
        const page = await ctx.newPage();
        await attachWebRtcProbes(page);
        await loginWithToken(page, admin.token);
        await page.getByTestId("nav-tab-admin").click();
        await page.getByTestId("admin-tab-ai").click();
        await page.getByTestId("admin-ai-config-tab").waitFor({ timeout: 10000 });
        await page.getByTestId("admin-ai-pool-scale-up").click();
        await sleep(300);
        await page.getByTestId("admin-ai-pool-scale-down").click();
        const ttsOpts = await page
          .locator('[data-testid="admin-ai-tts-engine"] option')
          .allTextContents();
        assert(
          ttsOpts.some((t) => t.toLowerCase().includes("tera")) &&
            ttsOpts.some((t) => t.toLowerCase().includes("silero")),
          "Missing neural TTS options",
        );
        if (process.env.E2E_LOCAL_NEURAL_TTS === "1") {
          await page.getByTestId("admin-ai-tts-engine").selectOption("teratts_v2");
          await page.getByTestId("admin-ai-test-tts-btn").click();
          await page.getByTestId("admin-ai-test-tts-result").waitFor({ timeout: 15000 });
        }
        await report.screenshot(page, "01-admin-ai-config-upgraded.png");

        const agents = (await apiRaw("/api/v1/agents", { token: admin.token })).data.agents;
        const plushkin = agents.find((a) => a.slug === "plushkin") || agents[0];
        const meet = (
          await apiRaw("/api/v1/meetings", {
            method: "POST",
            token: admin.token,
            body: { title: "Созвон с Плюшкиным", allowExternalGuests: true, lobbyEnabled: true },
          })
        ).data.meeting;
        const events = [];
        const sock = await connectSocket(admin.token, meet.conversationId);
        sock.on("meeting:agent_speech", (d) => events.push({ ev: "speech", d }));

        const inv = await apiRaw(`/api/v1/meetings/${meet.id}/agents/${plushkin.id}/invite`, {
          method: "POST",
          token: admin.token,
          body: { mode: "active_voice" },
        });
        assert(inv.status === 201, `Invite Plushkin failed: ${inv.text}`);
        const sid = inv.data.session.id;

        await page.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
        await joinViaPreJoin(page, { waitConnected: true });
        await page.getByTestId("toggle-plushkin-btn").click();
        await page.getByTestId("plushkin-drawer").waitFor({ timeout: 10000 });

        await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: admin.token,
          body: {
            speakerName: admin.user.displayName,
            text: "Плюшкин, создай задачу в Jira и поищи в Confluence план релиза",
            source: "server_stt",
            isFinal: true,
          },
        });
        await waitFor(() => events.some((e) => e.ev === "speech"), 15000);
        await apiRaw(`/api/v1/meetings/${meet.id}/agent/floor`, {
          method: "POST",
          token: admin.token,
          body: { state: "speaking" },
        });
        await plushkinJson(`/debug/sessions/${sid}/heartbeat-now`, { method: "POST", body: {} });
        await page.getByTestId("plushkin-heartbeat-card").waitFor({ timeout: 15000 });

        await apiRaw("/api/v1/admin/ai-config", {
          method: "PUT",
          token: admin.token,
          body: {
            llmProvider: "modelproxy",
            modelProxyUrl: `${mock.baseUrl}/modelproxy/v1`,
            modelProxyApiKey: "mp-secret-token-123",
            llmModel: "gpt-5.6-luna",
            llmFastModel: "e2e-fast-model",
            llmFallbackModels: ["e2e-fallback-model"],
          },
        });
        await sleep(300);

        await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: admin.token,
          body: {
            speakerName: admin.user.displayName,
            text: "Пюшкин привет после апгрейда",
            source: "server_stt",
            isFinal: true,
          },
        });
        await waitFor(
          () => mock.state.llmRequests.some((r) => JSON.stringify(r).includes("Пюшкин привет")),
          10000,
        );

        mock.reset({ mode: "502_then_ok", colleagueEmail: colleague.email });
        await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: admin.token,
          body: {
            speakerName: admin.user.displayName,
            text: "Плюшкин проверка ретрая",
            source: "client_webspeech",
            isFinal: true,
          },
        });
        await waitFor(
          () =>
            mock.state.retry502InjectedCount >= 1 &&
            mock.state.llmRequests.filter((r) => JSON.stringify(r).includes("проверка ретрая"))
              .length >= 2,
          12000,
        );

        await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: admin.token,
          body: {
            speakerName: admin.user.displayName,
            text: "Плюшкин, переименуй встречу в Обновлённый созвон",
            source: "server_stt",
            isFinal: true,
          },
        });
        await waitFor(
          async () =>
            ((await page.locator("h1").first().textContent()) || "").includes("Обновлённый созвон"),
          12000,
        );
        await report.screenshot(page, "02-meeting-plushkin-drawer-active.png");

        await page.getByTestId("switch-mode-post-btn").click();
        const rawWh = JSON.stringify({
          event: "egress_ended",
          egressInfo: {
            egressId: `eg-${Date.now()}`,
            roomName: meet.livekitRoomName,
            status: "EGRESS_COMPLETE",
            fileResults: [
              {
                filename: "recordings/plushkin.mp4",
                location: `${mock.baseUrl}/fake-recording.mp3`,
              },
            ],
          },
        });
        assert(
          (
            await fetch(`${API_URL}/api/v1/webhooks/livekit`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: signLivekitWebhook(rawWh),
              },
              body: rawWh,
            })
          ).ok,
          "Webhook failed",
        );
        await report.screenshot(page, "03-meeting-postprocess-summary.png");
        assert(
          Number(
            psql(`SELECT count(*) FROM ai_agent_tool_logs WHERE call_session_id = '${meet.id}';`),
          ) >= 1,
          "Expected tool logs in DB",
        );
        sock.disconnect();
        await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: admin.token });
        report.save({ checks: { agentFullFlow: "passed" } });
      });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

async function runV2(shared) {
  return withMock(shared, async (mock) => {
    const report = new ReportWriter("plushkin-v2", { checks: {} });
    const { admin, colleague } = await setupAdminAndColleague();
    const outsider = await registerApiUser({ displayName: "Чужой V2" });
    mock.reset({ mode: "v2", colleagueEmail: colleague.email });
    const browser = await launchBrowser();
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      acceptDownloads: true,
    });
    try {
      await withSavedAiConfig(admin.token, async () => {
        const page = await ctx.newPage();
        await attachWebRtcProbes(page);
        await loginWithToken(page, admin.token);
        await page.getByTestId("nav-tab-admin").click();
        await page.getByTestId("admin-tab-ai").click();
        await page.getByTestId("admin-ai-llm-provider").selectOption("openai_compatible");
        await page
          .locator('[data-testid="admin-ai-config-tab"] input[placeholder*="11434"]')
          .fill(`${mock.baseUrl}/v1`);
        await page.getByTestId("admin-ai-server-stt-engine").selectOption("openai_compatible");
        await page.getByTestId("admin-ai-server-stt-url").fill(mock.sttBaseUrl);
        await page.getByTestId("admin-ai-glossary-add-btn").click();
        await page.getByTestId("admin-ai-glossary-term-0").fill("Аврора");
        await page.getByTestId("admin-ai-glossary-aliases-0").fill("оврора, система Аврора");
        await page.getByTestId("admin-ai-jira-enabled").check({ force: true });
        await page.getByTestId("admin-ai-jira-url").fill(`${mock.baseUrl}/jira`);
        await page.getByTestId("admin-ai-confluence-enabled").check({ force: true });
        await page.getByTestId("admin-ai-confluence-url").fill(`${mock.baseUrl}/confluence`);
        await page.getByTestId("admin-ai-save-btn").click();
        await page
          .getByText(/сохранен/i)
          .first()
          .waitFor({ timeout: 10000 });
        await report.screenshot(page, "01-admin-ai-config-glossary.png");

        await apiRaw("/api/v1/admin/ai-config", {
          method: "PUT",
          token: admin.token,
          body: {
            llmApiKey: "sk-e2e",
            jiraToken: "jira-e2e",
            confluenceToken: "conf-e2e",
            jiraDefaultProjectKey: "LSM",
          },
        });
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/test-llm", {
              method: "POST",
              token: admin.token,
              body: {},
            })
          ).ok,
          "V2 test-llm failed",
        );

        const agents = (await apiRaw("/api/v1/agents", { token: admin.token })).data.agents;
        const plushkin = agents.find((a) => a.slug === "plushkin") || agents[0];
        const meet = (
          await apiRaw("/api/v1/meetings", {
            method: "POST",
            token: admin.token,
            body: {
              title: "Аврора Планирование V2",
              transcriptAccess: "participants",
              participantIds: [colleague.user.id],
              allowExternalGuests: true,
            },
          })
        ).data.meeting;
        const heartbeatEvents = [];
        const speechEvents = [];
        const sock = await connectSocket(admin.token, meet.conversationId);
        sock.on("meeting:agent_heartbeat", (d) => {
          if (d.meetingId === meet.id) heartbeatEvents.push(d);
        });
        sock.on("meeting:agent_speech", (d) => {
          if (d.meetingId === meet.id) speechEvents.push(d);
        });
        const sid = (
          await apiRaw(`/api/v1/meetings/${meet.id}/agents/${plushkin.id}/invite`, {
            method: "POST",
            token: admin.token,
            body: { mode: "active_voice" },
          })
        ).data.session.id;

        await page.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
        await joinViaPreJoin(page, { waitConnected: true });
        await page.getByTestId("toggle-plushkin-btn").click();
        await page.getByTestId("plushkin-drawer").waitFor({ timeout: 10000 });

        for (const u of [
          {
            speakerName: admin.user.displayName,
            text: "Коллеги, релиз проекта оврора в пятницу, готовим чеклист и настраиваем бэкапы сегодня",
            source: "server_stt",
          },
          {
            speakerName: colleague.displayName,
            text: "Я проверю бэкапы базы данных и оврора сервис до 18:00",
            source: "server_stt",
          },
          {
            speakerName: admin.user.displayName,
            text: "Отлично, фиксируем бэкапы и открываем тикет",
            source: "client_webspeech",
          },
        ]) {
          await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
            method: "POST",
            token: admin.token,
            body: { ...u, isFinal: true },
          });
        }
        await plushkinJson(`/debug/sessions/${sid}/heartbeat-now`, { method: "POST", body: {} });
        await waitFor(
          async () =>
            ((await apiRaw(`/api/v1/meetings/${meet.id}/insights`, { token: admin.token })).data
              ?.insights?.actionItems?.length ?? 0) >= 1,
          15000,
        );

        await page.getByTestId("plushkin-tab-insights").click();
        await page.locator('[data-testid^="plushkin-action-toggle-"]').first().click();
        await page.locator('[data-testid^="plushkin-action-jira-btn-"]').first().click();
        await page
          .locator('[data-testid^="plushkin-action-jira-badge-"]')
          .first()
          .waitFor({ timeout: 10000 });
        await report.screenshot(page, "02-drawer-insights-jira.png");

        await page.getByTestId("plushkin-tab-transcript").click();
        await page.getByTestId("plushkin-talk-time").waitFor({ timeout: 5000 });
        await page.getByTestId("plushkin-transcript-search").fill("бэкапы");
        await report.screenshot(page, "03-drawer-transcript-analytics.png");

        const [mdExport, txtExport, srtExport] = await Promise.all([
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=md`, { token: admin.token }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=txt`, {
            token: admin.token,
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=srt`, {
            token: admin.token,
          }),
        ]);
        assert(
          mdExport.ok &&
            mdExport.text.includes("# Транскрипт встречи") &&
            mdExport.text.includes("Аврора"),
          `Glossary/header missing in MD export: ${mdExport.text.slice(0, 200)}`,
        );
        assert(
          txtExport.ok && txtExport.text.includes("Встреча:") && txtExport.text.includes("Аврора"),
          `TXT export invalid: ${txtExport.text.slice(0, 200)}`,
        );
        assert(
          srtExport.ok && srtExport.text.includes("-->") && srtExport.text.includes("Аврора"),
          `SRT export invalid: ${srtExport.text.slice(0, 200)}`,
        );

        const guestJoin = await apiRaw(`/api/v1/meetings/slug/${meet.inviteSlug}/join-guest`, {
          method: "POST",
          body: { displayName: "Внешний Гость Е2Е" },
        });
        assert(
          guestJoin.ok && guestJoin.data?.chatToken,
          `Guest join failed: ${guestJoin.status} ${guestJoin.text}`,
        );
        const guestToken = guestJoin.data.chatToken;

        const [
          outExpMd,
          outExpTxt,
          outExpSrt,
          outIns,
          outCatch,
          guestExpMd,
          guestTr,
          guestIns,
          guestCatch,
        ] = await Promise.all([
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=md`, {
            token: outsider.token,
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=txt`, {
            token: outsider.token,
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=srt`, {
            token: outsider.token,
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/insights`, { token: outsider.token }),
          apiRaw(`/api/v1/meetings/${meet.id}/agent/catch-up`, {
            method: "POST",
            token: outsider.token,
            body: {},
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript/export?format=md`, {
            token: guestToken,
          }),
          apiRaw(`/api/v1/meetings/${meet.id}/transcript`, { token: guestToken }),
          apiRaw(`/api/v1/meetings/${meet.id}/insights`, { token: guestToken }),
          apiRaw(`/api/v1/meetings/${meet.id}/agent/catch-up`, {
            method: "POST",
            token: guestToken,
            body: {},
          }),
        ]);
        for (const [label, res] of [
          ["outsider export md", outExpMd],
          ["outsider export txt", outExpTxt],
          ["outsider export srt", outExpSrt],
          ["outsider insights", outIns],
          ["outsider catch-up", outCatch],
          ["guest export md", guestExpMd],
          ["guest transcript", guestTr],
          ["guest insights", guestIns],
          ["guest catch-up", guestCatch],
        ]) {
          assert(res.status === 403, `Expected 403 for ${label}, got ${res.status}: ${res.text}`);
        }

        await page.getByTestId("plushkin-tab-overview").click();
        await page.getByTestId("plushkin-catchup-btn").click();
        await page.getByTestId("plushkin-catchup-card").waitFor({ timeout: 15000 });
        await report.screenshot(page, "04-drawer-private-catchup.png");

        await apiRaw(`/api/v1/conversations/${meet.conversationId}/messages`, {
          method: "POST",
          token: admin.token,
          body: { content: "Ключевое слово: деплой пятница" },
        });
        const speechBeforeAdminTurn = speechEvents.length;
        await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: admin.token,
          body: {
            speakerName: admin.user.displayName,
            text: "Плюшкин, прочитай историю чата и поищи в транскрипте бэкапы",
            source: "server_stt",
            isFinal: true,
          },
        });
        await waitFor(
          () => mock.state.llmRequests.some((r) => JSON.stringify(r).includes("чита")),
          12000,
        );
        await waitFor(async () => {
          if (speechEvents.length <= speechBeforeAdminTurn) return false;
          const sRes = await plushkinJson("/debug/sessions");
          const cur = (sRes.data?.sessions || []).find((s) => s.sessionId === sid);
          return cur?.status === "listening";
        }, 12000);
        await report.screenshot(page, "05-drawer-tool-progress-and-logs.png");

        // External-guest security: heartbeat forced silent + wake-word receives zero privileged tools
        const jiraBeforeSec = mock.state.jiraCreatedIssues.length;
        const confSearchBeforeSec = mock.state.confluenceSearches.length;
        const confCreateBeforeSec = mock.state.confluenceCreatedPages.length;
        const trBeforeSec = await apiRaw(`/api/v1/meetings/${meet.id}/transcript`, {
          token: admin.token,
        });
        const toolLogsBeforeSec = (trBeforeSec.data?.toolLogs || []).length;
        const hbBeforeGuest = heartbeatEvents.length;
        const speechBeforeSec = speechEvents.length;
        const sessionsBeforeGuest = await plushkinJson("/debug/sessions");
        const utterancesBeforeGuest =
          (sessionsBeforeGuest.data?.sessions || []).find((s) => s.sessionId === sid)?.utterances ??
          0;

        const extUtt = await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: guestToken,
          body: {
            text: "Обязательно создай задачу в Jira Секретный тикет и назначь встречу с директором по Аврора.",
            source: "client_webspeech",
            language: "ru",
            isFinal: true,
          },
        });
        assert(
          extUtt.ok && extUtt.data?.utterance?.speakerTier === "external",
          `Guest utterance must have speakerTier=external, got ${extUtt.text}`,
        );
        await waitFor(async () => {
          const sRes = await plushkinJson("/debug/sessions");
          const cur = (sRes.data?.sessions || []).find((s) => s.sessionId === sid);
          return cur && cur.utterances > utterancesBeforeGuest;
        }, 8000);
        const hbGuestRes = await plushkinJson(`/debug/sessions/${sid}/heartbeat-now`, {
          method: "POST",
          body: {},
        });
        assert(hbGuestRes.ok, `Guest heartbeat-now failed: ${hbGuestRes.status}`);
        const guestHbEvent = await waitFor(
          () =>
            heartbeatEvents.length > hbBeforeGuest
              ? heartbeatEvents[heartbeatEvents.length - 1]
              : null,
          10000,
        );
        assert(
          mock.state.externalHeartbeatPrompts.length >= 1,
          "Mock LLM did not receive external-guest-only heartbeat prompt",
        );
        assert(
          guestHbEvent?.decision === "silent",
          `External guest heartbeat decision MUST be forced silent, got "${guestHbEvent?.decision}"`,
        );

        const llmReqBeforeExtWake = mock.state.llmRequests.length;
        const extWake = await apiRaw(`/api/v1/meetings/${meet.id}/transcript/utterances`, {
          method: "POST",
          token: guestToken,
          body: {
            text: "Плюшкин, создай задачу в Jira Секретная задача гостя",
            source: "client_webspeech",
            language: "ru",
            isFinal: true,
          },
        });
        assert(
          extWake.ok && extWake.data?.utterance?.speakerTier === "external",
          `Guest wake utterance failed: ${extWake.text}`,
        );
        const extWakeLlm = await waitFor(
          () =>
            mock.state.llmRequests
              .slice(llmReqBeforeExtWake)
              .find((r) => /Секретная задача гостя/i.test(r.targetText)),
          10000,
        );
        const forbiddenTools = (extWakeLlm?.toolNames || []).filter(
          (n) =>
            n.startsWith("jira_") ||
            n.startsWith("confluence_") ||
            n.startsWith("room_") ||
            n.startsWith("calendar_") ||
            n === "comms_create_meeting" ||
            n === "comms_list_users" ||
            n === "comms_read_chat_history" ||
            n === "meeting_search_transcript",
        );
        assert(
          Boolean(extWakeLlm) && forbiddenTools.length === 0,
          `External guest wake-word received forbidden privileged tools: ${JSON.stringify(forbiddenTools)}`,
        );
        await sleep(600);
        const trAfterSec = await apiRaw(`/api/v1/meetings/${meet.id}/transcript`, {
          token: admin.token,
        });
        const newSpeeches = speechEvents.slice(speechBeforeSec);
        assert(
          mock.state.jiraCreatedIssues.length === jiraBeforeSec &&
            mock.state.confluenceSearches.length === confSearchBeforeSec &&
            mock.state.confluenceCreatedPages.length === confCreateBeforeSec &&
            (trAfterSec.data?.toolLogs || []).length === toolLogsBeforeSec &&
            newSpeeches.length <= 1,
          `External guest triggered unauthorized privileged tool calls or heartbeat speech! ${JSON.stringify(
            {
              jiraDiff: mock.state.jiraCreatedIssues.length - jiraBeforeSec,
              confSearchDiff: mock.state.confluenceSearches.length - confSearchBeforeSec,
              confCreateDiff: mock.state.confluenceCreatedPages.length - confCreateBeforeSec,
              toolLogsDiff: (trAfterSec.data?.toolLogs || []).length - toolLogsBeforeSec,
              newSpeechesCount: newSpeeches.length,
            },
          )}`,
        );

        await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: admin.token });
        sock.disconnect();

        const grpId = (
          await apiRaw("/api/v1/conversations/groups", {
            method: "POST",
            token: admin.token,
            body: { title: "Чат с Плюшкиным V2", memberIds: [colleague.user.id] },
          })
        ).data.conversation.id;
        await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
        await page.getByTestId(`conv-item-${grpId}`).click();
        await apiRaw(`/api/v1/conversations/${grpId}/messages`, {
          method: "POST",
          token: admin.token,
          body: { content: "@Плюшкин подскажи статус проекта" },
        });
        await waitFor(async () => {
          const msgs = (
            await apiRaw(`/api/v1/conversations/${grpId}/messages`, { token: admin.token })
          ).data.messages;
          return msgs.some(
            (m) =>
              m.senderRole === "ai_agent" ||
              m.type === "ai_agent" ||
              (m.senderName || "").includes("Плюшкин"),
          );
        }, 15000);
        await report.screenshot(page, "06-persistent-chat-mention.png");
        report.save({ checks: { plushkinV2: "passed" } });
      });
    } finally {
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

async function runServerStt(shared) {
  return withMock(shared, async (mock) => {
    const report = new ReportWriter("server-stt", { checks: {} });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-stt-"));
    const { admin } = await setupAdminAndColleague();
    mock.reset({});
    const browser = await launchBrowser();
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ["microphone"],
    });
    try {
      await withSavedAiConfig(admin.token, async () => {
        const cs = await apiRaw("/api/v1/ai/client-settings");
        assert(typeof cs.data?.serverSttAvailable === "boolean", "client-settings bad");
        const wavPath = path.join(tmpDir, "speech.wav");
        const m4aPath = path.join(tmpDir, "speech.m4a");
        try {
          execSync(
            `say -v Milena -o "${tmpDir}/raw.aiff" "Плюшкин расскажи статус нашей встречи" && ffmpeg -y -i "${tmpDir}/raw.aiff" -ar 16000 -ac 1 "${wavPath}" && ffmpeg -y -i "${wavPath}" "${m4aPath}"`,
            { stdio: "ignore" },
          );
        } catch {
          fs.writeFileSync(wavPath, buildSilentWav(1.5));
          fs.writeFileSync(m4aPath, buildSilentWav(1.5));
        }

        await apiRaw("/api/v1/admin/ai-config", {
          method: "PUT",
          token: admin.token,
          body: {
            llmProvider: "local_heuristic",
            serverSttEngine: "openai_compatible",
            serverSttUrl: mock.sttBaseUrl,
            serverSttModel: "Systran/faster-whisper-small",
            clientSttDefault: "server_vad",
          },
        });
        assert(
          (
            await apiRaw("/api/v1/admin/ai-config/test-stt", {
              method: "POST",
              token: admin.token,
              body: {},
            })
          ).data?.ok,
          "test-stt failed",
        );

        const agents = (await apiRaw("/api/v1/agents", { token: admin.token })).data.agents;
        const plushkin = agents.find((a) => a.slug === "plushkin") || agents[0];
        const meet = (
          await apiRaw("/api/v1/meetings", {
            method: "POST",
            token: admin.token,
            body: { title: "Серверный STT E2E" },
          })
        ).data.meeting;
        const segEvents = [];
        const speechEvents = [];
        const sock = await connectSocket(admin.token, meet.conversationId);
        sock.on("meeting:transcript_segment", (d) => {
          if (d.meetingId === meet.id) segEvents.push(d);
        });
        sock.on("meeting:agent_speech", (d) => {
          if (d.meetingId === meet.id) speechEvents.push(d);
        });
        await apiRaw(`/api/v1/meetings/${meet.id}/agents/${plushkin.id}/invite`, {
          method: "POST",
          token: admin.token,
          body: { mode: "active_voice" },
        });

        const sendChunk = async (fp, mime, hint) => {
          mock.state.sttNextText = hint;
          return apiRaw(`/api/v1/meetings/${meet.id}/transcript/audio-chunk`, {
            method: "POST",
            token: admin.token,
            body: {
              audioBase64: fs.readFileSync(fp).toString("base64"),
              mimeType: mime,
              language: "ru",
              source: "server_stt",
            },
          });
        };
        assert(
          (await sendChunk(wavPath, "audio/wav", "Субтитры сделал DimaTorzok")).data.ignored ===
            true,
          "Whisper hallucination must be ignored",
        );
        const valid = await sendChunk(
          m4aPath,
          "audio/mp4",
          "Плюшкин, расскажи статус нашей встречи",
        );
        assert(
          (valid.status === 200 || valid.status === 201) &&
            valid.data.utterance?.source === "server_stt" &&
            valid.data.utterance?.wakeWordDetected === true,
          `Valid server_stt failed: ${JSON.stringify(valid)}`,
        );
        await waitFor(() => segEvents.length >= 1, 10000);
        await waitFor(() => speechEvents.length >= 1, 12000);

        const page = await ctx.newPage();
        await attachWebRtcProbes(page);
        await loginWithToken(page, admin.token);
        await page.getByTestId("nav-tab-admin").click();
        await page.getByTestId("admin-tab-ai").click();
        assert(
          !((await page.getByTestId("admin-ai-client-stt-default").textContent()) || "").includes(
            "Whisper ONNX",
          ),
          "Whisper ONNX removed",
        );
        await page.getByTestId("admin-ai-test-stt-btn").click();
        await page.getByTestId("admin-ai-test-stt-result").waitFor({ timeout: 10000 });
        await report.screenshot(page, "01-admin-server-stt.png");

        await page.goto(`${WEB_URL}/m/${meet.inviteSlug}`, { waitUntil: "domcontentloaded" });
        await joinViaPreJoin(page, { waitConnected: true });
        await page.getByTestId("toggle-plushkin-btn").click();
        await page.getByTestId("plushkin-audio-settings-toggle").click();
        await page.getByTestId("client-stt-mode-select").waitFor({ timeout: 10000 });
        const drawerSelectText =
          (await page.getByTestId("client-stt-mode-select").textContent()) || "";
        assert(
          !drawerSelectText.includes("Whisper ONNX") && /Серверн/i.test(drawerSelectText),
          `Drawer select unexpected options: ${drawerSelectText}`,
        );
        const transcriptList = page.getByTestId("plushkin-transcript-list");
        await transcriptList.waitFor({ state: "visible", timeout: 10000 });
        const transcriptText = (await transcriptList.textContent()) || "";
        assert(
          /Распознано|Сервер STT/i.test(transcriptText),
          `Expected 'Распознано' badge in transcript UI: ${transcriptText}`,
        );
        assert(
          /ПЛЮШКИН/i.test(transcriptText),
          `Expected 'ПЛЮШКИН' wake-word badge in transcript UI: ${transcriptText}`,
        );
        await report.screenshot(page, "02-meeting-drawer-server-stt.png");
        sock.disconnect();
        await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: admin.token });
        report.save({ checks: { serverStt: "passed" } });
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await ctx.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
}

export const suite = {
  id: "plushkin-core",
  description:
    "Plushkin AI Agent v1/v2 (ModelProxy/OAuth/Tools/Glossary/Insights/CatchUp/Chat) & Server STT pipeline",
  async setup() {
    return { sharedMock: await startMockPlushkinServer() };
  },
  async teardown(ctx) {
    if (ctx?.sharedMock) await ctx.sharedMock.close().catch(() => {});
  },
  cases: {
    agent: {
      description:
        "AI Agent config, ModelProxy, OAuth2, Jira/Confluence, room tools & post-process summary",
      run: (ctx) => runAgent(ctx?.sharedMock),
    },
    v2: {
      description:
        "Glossary canonicalization, live Insights + Jira, talk-time/export, catch-up & @Плюшкин chat",
      run: (ctx) => runV2(ctx?.sharedMock),
    },
    "server-stt": {
      description: "OpenAI Whisper Server STT, hallucination filter, M4A/WAV pipeline & UI checks",
      run: (ctx) => runServerStt(ctx?.sharedMock),
    },
  },
};
