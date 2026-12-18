import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGENT_URL,
  API_URL,
  apiRaw,
  assert,
  launchBrowser,
  loginWithToken,
  makeTestPng,
  promoteAdmin,
  psql,
  ReportWriter,
  readDotEnv,
  registerApiUser,
  signLivekitWebhook,
  WEB_URL,
  waitFor,
} from "../lib/e2e.mjs";

async function s3PutObject({
  endpoint,
  region = "us-east-1",
  bucket,
  key,
  accessKey,
  secretKey,
  body,
  contentType,
}) {
  const base = new URL(endpoint);
  const url = new URL(`${base.pathname.replace(/\/+$/, "")}/${bucket}/${key}`, base.origin);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const sha = (d) => createHash("sha256").update(d).digest("hex");
  const hmac = (k, d) => createHmac("sha256", k).update(d, "utf8").digest();
  const payloadHash = sha(body);
  const scope = `${date}/${region}/s3/aws4_request`;
  const canonical = `PUT\n${url.pathname}\n\ncontent-type:${contentType}\nhost:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n\ncontent-type;host;x-amz-content-sha256;x-amz-date\n${payloadHash}`;
  const kSig = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, date), region), "s3"), "aws4_request");
  const sig = createHmac("sha256", kSig)
    .update(`AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha(canonical)}`, "utf8")
    .digest("hex");
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "content-type": contentType,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=${sig}`,
    },
    body,
  });
  assert(res.ok, `S3 PUT failed: ${res.status}`);
}

async function runApiAudit() {
  const report = new ReportWriter("api-security-audit", { passed: [], failed: [] });
  const check = async (name, fn) => {
    try {
      await fn();
      report.data.passed.push(name);
    } catch (err) {
      report.data.failed.push({ name, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const [host, emp1, emp2] = await Promise.all([
    registerApiUser({ displayName: "Host Audit" }),
    registerApiUser({ displayName: "Emp1 Audit" }),
    registerApiUser({ displayName: "Emp2 Audit" }),
  ]);
  const meetA = (
    await apiRaw("/api/v1/meetings", {
      method: "POST",
      token: host.token,
      body: { title: "Audit Meeting A", allowExternalGuests: true },
    })
  ).data.meeting;
  const meetB = (
    await apiRaw("/api/v1/meetings", {
      method: "POST",
      token: host.token,
      body: { title: "Audit Meeting B", allowExternalGuests: true },
    })
  ).data.meeting;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsm-sec-"));
  const utf8Filename = "отчёт тест.png";
  const pngPath = makeTestPng(path.join(tmpDir, utf8Filename), 32, 32);

  try {
    const f = new FormData();
    f.append("file", new Blob([fs.readFileSync(pngPath)], { type: "image/png" }), utf8Filename);
    const uploadBJson = await (
      await fetch(`${API_URL}/api/v1/conversations/${meetB.conversationId}/attachments`, {
        method: "POST",
        headers: { Authorization: `Bearer ${host.token}` },
        body: f,
      })
    ).json();
    const attB = uploadBJson.message?.attachments?.[0] || uploadBJson.attachment;
    assert(
      attB?.id && attB.fileName === utf8Filename,
      `UTF-8 attachment upload mismatch: ${JSON.stringify(uploadBJson)}`,
    );
    const attBId = attB.id;
    const guestAToken = (
      await apiRaw(`/api/v1/meetings/slug/${meetA.inviteSlug}/join-guest`, {
        method: "POST",
        body: { displayName: "Guest A" },
      })
    ).data.chatToken;

    await check("guest_cross_meeting_isolation", async () => {
      assert(
        (
          await apiRaw(`/api/v1/conversations/${meetB.conversationId}/messages`, {
            token: guestAToken,
          })
        ).status === 403,
        "Guest read B expected 403",
      );
      assert(
        (
          await apiRaw(`/api/v1/conversations/${meetB.conversationId}/messages`, {
            method: "POST",
            token: guestAToken,
            body: { content: "hack" },
          })
        ).status === 403,
        "Guest post B expected 403",
      );
      assert(
        (await apiRaw(`/api/v1/attachments/${attBId}`, { token: guestAToken })).status === 403,
        "Guest att B expected 403",
      );
    });

    await check("lobby_waiting_token_forgery_and_reject", async () => {
      await apiRaw(`/api/v1/meetings/${meetB.id}`, {
        method: "PATCH",
        token: host.token,
        body: { lobbyEnabled: true },
      });
      const j = await apiRaw(`/api/v1/meetings/slug/${meetB.inviteSlug}/join-guest`, {
        method: "POST",
        body: { displayName: "Lobby Guest" },
      });
      assert(
        j.status === 202 &&
          (
            await apiRaw(
              `/api/v1/meetings/slug/${meetB.inviteSlug}/lobby/${j.data.requestId}/status?waitingToken=forged-token-123`,
            )
          ).status === 401,
        "Forged token expected 401",
      );
      assert(
        (
          await apiRaw(`/api/v1/meetings/${meetB.id}/lobby/${j.data.requestId}/reject`, {
            method: "POST",
            token: host.token,
          })
        ).status === 200,
        "Reject expected 200",
      );
      assert(
        (
          await apiRaw(
            `/api/v1/meetings/slug/${meetB.inviteSlug}/lobby/${j.data.requestId}/status?waitingToken=${encodeURIComponent(j.data.waitingToken)}`,
          )
        ).data.status === "rejected",
        "Expected rejected",
      );
      assert(
        !(
          await apiRaw(`/api/v1/meetings/${meetB.id}/lobby`, { token: host.token })
        ).data.requests.some((r) => r.id === j.data.requestId),
        "Rejected request still pending",
      );
    });

    await check("range_206_416_and_guest_recording_block", async () => {
      const r206 = await fetch(`${API_URL}/api/v1/attachments/${attBId}`, {
        headers: { Authorization: `Bearer ${host.token}`, Range: "bytes=0-15" },
      });
      const contentDisp = r206.headers.get("content-disposition") || "";
      assert(
        r206.status === 206 &&
          (await r206.arrayBuffer()).byteLength === 16 &&
          contentDisp.includes(`filename*=UTF-8''${encodeURIComponent(utf8Filename)}`),
        `Range 206 or RFC 5987 filename failed: status=${r206.status}, cd='${contentDisp}'`,
      );
      assert(
        (
          await fetch(`${API_URL}/api/v1/attachments/${attBId}`, {
            headers: { Authorization: `Bearer ${host.token}`, Range: "bytes=999999-" },
          })
        ).status === 416,
        "Invalid range expected 416",
      );
      assert(
        [401, 403, 404].includes(
          (
            await apiRaw("/api/v1/recordings/00000000-0000-0000-0000-000000000001/stream", {
              token: guestAToken,
            })
          ).status,
        ),
        "Guest stream unexpected 200",
      );
    });

    await check("guest_restrictions_and_host_mute_all", async () => {
      const hm = (
        await apiRaw(`/api/v1/conversations/${meetA.conversationId}/messages`, {
          method: "POST",
          token: host.token,
          body: { content: "Host msg" },
        })
      ).data.message;
      assert(
        (
          await apiRaw(
            `/api/v1/conversations/${meetA.conversationId}/messages/${hm.id}/reactions`,
            { method: "POST", token: guestAToken, body: { emoji: "👍" } },
          )
        ).status === 403,
        "Guest react expected 403",
      );
      assert(
        (
          await apiRaw(`/api/v1/conversations/${meetA.conversationId}/messages/${hm.id}/pin`, {
            method: "POST",
            token: guestAToken,
            body: { pinned: true },
          })
        ).status === 403,
        "guest_restrictions.pin_403: Guest pin expected 403",
      );
      assert(
        (
          await apiRaw(`/api/v1/meetings/${meetA.id}/moderate`, {
            method: "POST",
            token: host.token,
            body: { action: "mute_all" },
          })
        ).status === 200,
        "Host mute_all failed",
      );
    });

    await check("self_hosted_prejoin_assets_and_webp_backgrounds", async () => {
      for (const p of [
        "/mediapipe/selfie_segmenter.tflite",
        "/mediapipe/blaze_face_short_range.tflite",
        "/mediapipe/wasm/vision_wasm_internal.wasm",
        "/backgrounds/serious-modern-office.webp",
        "/backgrounds/meme-this-is-fine.webp",
      ]) {
        const res = await fetch(`${WEB_URL}${p}`);
        assert(
          res.ok && (await res.arrayBuffer()).byteLength > 0,
          `Asset ${p} failed: ${res.status}`,
        );
      }
    });

    await check("svg_xss_sanitized_download_headers", async () => {
      const sf = new FormData();
      sf.append(
        "file",
        new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
          type: "image/svg+xml",
        }),
        "xss.svg",
      );
      const svgAtt = (
        await (
          await fetch(`${API_URL}/api/v1/conversations/${meetA.conversationId}/attachments`, {
            method: "POST",
            headers: { Authorization: `Bearer ${host.token}` },
            body: sf,
          })
        ).json()
      ).message.attachments[0];
      assert(svgAtt.kind === "file", `SVG must downgrade to file, got ${svgAtt.kind}`);
      const dl = await fetch(`${API_URL}/api/v1/attachments/${svgAtt.id}`, {
        headers: { Authorization: `Bearer ${host.token}` },
      });
      assert(
        (dl.headers.get("content-disposition") || "").includes("attachment") &&
          dl.headers.get("x-content-type-options") === "nosniff" &&
          (dl.headers.get("content-security-policy") || "").includes("sandbox") &&
          (dl.headers.get("cache-control") || "").includes("no-store"),
        `Unsafe SVG headers: cd='${dl.headers.get("content-disposition")}', cc='${dl.headers.get("cache-control")}'`,
      );
    });

    await check("cross_employee_idor_and_tag_rbac", async () => {
      assert(
        (
          await apiRaw(`/api/v1/meetings/${meetA.id}`, {
            method: "PATCH",
            token: emp2.token,
            body: { title: "Hack" },
          })
        ).status === 403,
        "Emp2 PATCH expected 403",
      );
      assert(
        (
          await apiRaw(`/api/v1/meetings/${meetA.id}/moderate`, {
            method: "POST",
            token: emp2.token,
            body: { action: "mute_all" },
          })
        ).status === 403,
        "Emp2 moderate expected 403",
      );
      assert(
        (await apiRaw("/api/v1/meetings/not-a-uuid", { token: host.token })).status === 404,
        "Bad UUID expected 404",
      );
      assert(
        (
          await apiRaw(`/api/v1/users/${emp1.user.id}/tags`, {
            method: "PATCH",
            token: emp2.token,
            body: { tags: ["Admin"] },
          })
        ).status === 403,
        "Non-admin tags expected 403",
      );
    });

    report.save();
    assert(
      report.data.failed.length === 0,
      `API audit failures: ${JSON.stringify(report.data.failed)}`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await Promise.all(
      [meetA, meetB].map((m) =>
        apiRaw(`/api/v1/meetings/${m.id}/end`, { method: "POST", token: host.token }).catch(
          () => {},
        ),
      ),
    );
  }
}

async function runAdminWebhooks() {
  const report = new ReportWriter("admin-webhooks", { checks: {} });
  const dotenv = readDotEnv();
  const s3Endpoint = process.env.S3_ENDPOINT || dotenv.S3_ENDPOINT || "http://localhost:8333";
  const s3Bucket = process.env.S3_BUCKET || dotenv.S3_BUCKET || "lsm-comms";
  const s3AccessKey = process.env.S3_ACCESS_KEY || dotenv.S3_ACCESS_KEY || "lsms3access";
  const s3SecretKey =
    process.env.S3_SECRET_KEY || dotenv.S3_SECRET_KEY || "lsms3secret_dev_change_me";

  const aReg = await registerApiUser({ displayName: "Админ Панель" });
  promoteAdmin(aReg.user.id);
  const adminToken = (
    await apiRaw("/api/v1/auth/login", {
      method: "POST",
      body: { email: aReg.email, password: aReg.password },
    })
  ).data.token;
  const emp = await registerApiUser({ displayName: "Юзер Блок" });

  assert(
    (await apiRaw("/api/v1/admin/overview", { token: emp.token })).status === 403,
    "Employee admin overview expected 403",
  );
  assert(
    (
      await apiRaw(`/api/v1/admin/users/${aReg.user.id}`, {
        method: "PATCH",
        token: adminToken,
        body: { isBlocked: true },
      })
    ).status === 400,
    "Self-block expected 400",
  );
  await apiRaw(`/api/v1/admin/users/${emp.user.id}`, {
    method: "PATCH",
    token: adminToken,
    body: { role: "admin" },
  });
  const empAdminTok = (
    await apiRaw("/api/v1/auth/login", {
      method: "POST",
      body: { email: emp.email, password: emp.password },
    })
  ).data.token;
  assert(
    (await apiRaw("/api/v1/admin/overview", { token: empAdminTok })).status === 200,
    "Promoted overview expected 200",
  );
  await apiRaw(`/api/v1/admin/users/${emp.user.id}`, {
    method: "PATCH",
    token: adminToken,
    body: { role: "employee" },
  });

  await apiRaw(`/api/v1/admin/users/${emp.user.id}`, {
    method: "PATCH",
    token: adminToken,
    body: { isBlocked: true, blockedReason: "Нарушение E2E" },
  });
  assert(
    (await apiRaw("/api/v1/auth/me", { token: emp.token })).status === 401,
    "Blocked JWT expected 401",
  );
  const blkLogin = await apiRaw("/api/v1/auth/login", {
    method: "POST",
    body: { email: emp.email, password: emp.password },
  });
  assert(
    blkLogin.status === 403 && blkLogin.text.includes("Нарушение E2E"),
    "Blocked login expected 403 + reason",
  );
  await apiRaw(`/api/v1/admin/users/${emp.user.id}`, {
    method: "PATCH",
    token: adminToken,
    body: { isBlocked: false },
  });
  assert(
    (
      await apiRaw("/api/v1/auth/login", {
        method: "POST",
        body: { email: emp.email, password: emp.password },
      })
    ).status === 200,
    "Unblocked login failed",
  );

  const origSettings = (await apiRaw("/api/v1/admin/settings", { token: adminToken })).data
    .settings;
  const meet = (
    await apiRaw("/api/v1/meetings", {
      method: "POST",
      token: adminToken,
      body: { title: "Quota & Webhook Meeting" },
    })
  ).data.meeting;
  try {
    await apiRaw("/api/v1/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { maxAttachmentMb: 1, allowAudioVideoRecording: false },
    });
    const bigForm = new FormData();
    bigForm.append(
      "file",
      new Blob([Buffer.alloc(1.5 * 1024 * 1024, 0x41)], { type: "text/plain" }),
      "too-big.txt",
    );
    assert(
      (
        await fetch(`${API_URL}/api/v1/conversations/${meet.conversationId}/attachments`, {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: bigForm,
        })
      ).status === 413,
      "Quota >1MB expected 413",
    );
    assert(
      (
        await apiRaw(`/api/v1/meetings/${meet.id}/recording/start`, {
          method: "POST",
          token: adminToken,
          body: { mode: "audio_video" },
        })
      ).status === 403,
      "Disabled recording expected 403",
    );

    const agentsRes = await apiRaw("/api/v1/agents", { token: adminToken });
    const mockAgent =
      agentsRes.data?.agents?.find((a) => a.slug === "mock-assistant") ||
      agentsRes.data?.agents?.[0];
    assert(mockAgent?.id, "Mock AI agent not registered");
    assert(
      (
        await apiRaw(`/api/v1/meetings/${meet.id}/agents/${mockAgent.id}/invite`, {
          method: "POST",
          token: adminToken,
          body: { mode: "passive_notetaker" },
        })
      ).ok,
      "Invite mock-assistant failed",
    );
    await fetch(`${AGENT_URL}/debug/fail-next`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ count: 1, status: 503 }),
    });
    await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: adminToken });
    await waitFor(
      async () =>
        (await (await fetch(`${AGENT_URL}/debug/events`)).json()).events.some(
          (e) => (e.event || e.type) === "call.ended" && e.payload?.meetingId === meet.id,
        ),
      15000,
    );

    const recBytes = Buffer.from("LSM-E2E-RECORDING-PAYLOAD");
    const objKey = `recordings/${meet.id}/e2e-${Date.now()}.mp4`;
    const egId = `eg-admin-${Date.now()}`;
    await s3PutObject({
      endpoint: s3Endpoint,
      bucket: s3Bucket,
      key: objKey,
      accessKey: s3AccessKey,
      secretKey: s3SecretKey,
      body: recBytes,
      contentType: "video/mp4",
    });
    const recId = psql(
      `INSERT INTO recordings (call_session_id, egress_id, mode, status, s3_key, started_by_id) VALUES ('${meet.id}', '${egId}', 'audio_only', 'active', '${objKey}', '${aReg.user.id}') RETURNING id;`,
    );

    const whBody = JSON.stringify({
      event: "egress_ended",
      egressInfo: { egressId: egId, status: 3 },
    });
    assert(
      (
        await fetch(`${API_URL}/api/v1/webhooks/livekit`, {
          method: "POST",
          headers: {
            "content-type": "application/webhook+json",
            authorization: signLivekitWebhook(whBody),
          },
          body: whBody,
        })
      ).ok,
      "egress_ended webhook failed",
    );
    const recReadyEv = await waitFor(
      async () =>
        (await (await fetch(`${AGENT_URL}/debug/events`)).json()).events.find(
          (e) => (e.event || e.type) === "recording.ready" && e.payload?.recordingId === recId,
        ),
      10000,
    );
    assert(recReadyEv?.payload?.downloadUrl, "recording.ready event/downloadUrl missing");
    assert(
      Buffer.from(await (await fetch(recReadyEv.payload.downloadUrl)).arrayBuffer()).equals(
        recBytes,
      ),
      "Signed recording bytes mismatch",
    );
    assert(
      (
        await fetch(
          `${API_URL}/api/v1/connector/recordings/${recId}/download?token=invalid.jwt.token`,
        )
      ).status === 401,
      "Tampered URL expected 401",
    );

    const browser = await launchBrowser();
    const [adminCtx, empCtx] = await Promise.all(
      [1, 2].map(() => browser.newContext({ viewport: { width: 1280, height: 860 } })),
    );
    try {
      const [aPage, ePage] = await Promise.all([adminCtx.newPage(), empCtx.newPage()]);
      await Promise.all([loginWithToken(aPage, adminToken), loginWithToken(ePage, emp.token)]);
      assert(
        (await ePage.getByTestId("nav-tab-admin").count()) === 0,
        "Employee must not see admin tab",
      );
      await aPage.getByTestId("nav-tab-admin").click();
      assert(
        (await aPage.getByTestId("chat-sidebar").count()) === 0,
        "Admin view must hide redundant left sidebar",
      );
      await aPage.getByTestId("admin-users-info-btn").click();
      await aPage.getByTestId("admin-users-info-popover").waitFor({ timeout: 5000 });
      assert(
        await aPage.getByTestId("admin-users-info-popover").getByText("HTTP/Socket.IO").isVisible(),
        "Admin users info popover must show security rules",
      );
      await aPage.keyboard.press("Escape");
      for (const [tab, waitTxt, shot] of [
        ["admin-tab-users", null, "01-admin-users.png"],
        ["admin-tab-quotas", null, "02-admin-quotas.png"],
        ["admin-tab-audit", "admin.user_blocked", "03-admin-audit.png"],
        ["admin-tab-webhooks", "recording.ready", "04-admin-webhooks.png"],
      ]) {
        await aPage.getByTestId(tab).click();
        if (waitTxt) await aPage.getByText(waitTxt).first().waitFor({ timeout: 10000 });
        await report.screenshot(aPage, shot);
      }
      report.save({ checks: { adminWebhooks: "passed" } });
    } finally {
      await Promise.all([adminCtx, empCtx, browser].map((x) => x?.close?.().catch(() => {})));
    }
  } finally {
    await apiRaw("/api/v1/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: {
        maxAttachmentMb: origSettings.maxAttachmentMb,
        allowAudioVideoRecording: origSettings.allowAudioVideoRecording,
      },
    }).catch(() => {});
    await apiRaw(`/api/v1/meetings/${meet.id}/end`, { method: "POST", token: adminToken }).catch(
      () => {},
    );
  }
}

export const suite = {
  id: "admin-security",
  description:
    "API Security Audit (IDOR, Lobby forgery, Range, SVG XSS, WebP backgrounds) & Admin Panel + Webhooks + S3 signed streams",
  cases: {
    "api-audit": {
      description: "Tenant isolation, lobby tokens, byte-range, WebP assets, SVG sandbox, IDOR",
      run: runApiAudit,
    },
    "admin-webhooks": {
      description: "Admin RBAC, block/unblock, quotas, 503 webhook retry, S3 signed recording",
      run: runAdminWebhooks,
    },
  },
};
