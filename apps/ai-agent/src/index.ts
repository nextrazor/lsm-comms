import { timingSafeEqual } from "node:crypto";
import {
  type AgentSessionRequestedWebhook,
  type AgentWebhookPayload,
  runReleaseFeedSchema,
  scaleAgentPoolSchema,
  serverSttEngineSchema,
  ttsEngineSchema,
  webSearchProviderSchema,
} from "@lsm/shared/agent";
import { LSM_SIGNATURE_HEADER, verifyWebhookSignature } from "@lsm/shared/crypto";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { abortPlushkinChatRequest } from "./chat-assistant.js";
import { handlePrivateMeetingAsk } from "./chat-private.js";
import {
  getAgentSecret,
  getPlushkinConfig,
  invalidatePlushkinConfigCache,
  loadAiAgentEnv,
} from "./config-client.js";
import { disposeRtcIfLoaded } from "./livekit-publisher.js";
import { PlushkinPoolSupervisor } from "./pool-supervisor.js";
import { PlushkinReleaseChannelsScheduler } from "./release-channels/index.js";
import {
  type ServerSttResult,
  testServerStt,
  transcribeAudioChunk,
  transcribePreparedFileWithGigaAm,
  warmupServerStt,
} from "./stt/transcriber.js";
import { jiraCreateIssue } from "./tools/jira.js";
import { webSearch } from "./tools/web.js";
import { synthesizeLocalSpeech, warmupLocalTts } from "./tts/synthesizer.js";

loadAiAgentEnv(import.meta.dirname);
const PORT = Number(process.env.PLUSHKIN_PORT ?? 4150);

function parseJsonBody<T extends Record<string, unknown>>(
  req: FastifyRequest,
  reply: FastifyReply,
  okFlag = false,
): T | null {
  try {
    return (typeof req.body === "string" && req.body ? JSON.parse(req.body) : {}) as T;
  } catch {
    void reply
      .code(400)
      .send(okFlag ? { ok: false, error: "Invalid JSON body" } : { error: "Invalid JSON body" });
    return null;
  }
}

function mergeDefined<T extends object>(
  base: T,
  patch: Record<string, unknown>,
  keys: Array<keyof T>,
  trimKeys: Array<keyof T> = [],
): T {
  const out = { ...base } as Record<string, unknown>;
  for (const k of keys) if (patch[k as string] !== undefined) out[k as string] = patch[k as string];
  for (const k of trimKeys) {
    const v = patch[k as string];
    if (typeof v === "string" && v.trim()) out[k as string] = v.trim();
  }
  return out as T;
}

function parseSignedWebhook<T>(req: FastifyRequest, reply: FastifyReply): T | null {
  const raw = typeof req.body === "string" ? req.body : "";
  const sig = req.headers[LSM_SIGNATURE_HEADER];
  if (!verifyWebhookSignature(raw, getAgentSecret(), Array.isArray(sig) ? sig[0] : sig)) {
    void reply.code(401).send({ error: "Invalid HMAC signature" });
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    void reply.code(400).send({ error: "Invalid JSON body" });
    return null;
  }
}

const sendSttReply = (reply: FastifyReply, r: ServerSttResult) =>
  r.error
    ? reply.code(502).send({
        ok: false,
        text: null,
        engine: r.engineUsed,
        model: r.modelUsed,
        latencyMs: r.latencyMs,
        error: r.error,
      })
    : reply.send({
        ok: true,
        text: r.text,
        engine: r.engineUsed,
        model: r.modelUsed,
        latencyMs: r.latencyMs,
        confidence: r.confidence,
      });

const optStr = (v: unknown) => (typeof v === "string" && v ? v : undefined);

async function main() {
  const app = Fastify({ logger: true, bodyLimit: 20 * 1024 * 1024, requestTimeout: 0 });
  const supervisor = new PlushkinPoolSupervisor();
  const releaseChannels = new PlushkinReleaseChannelsScheduler();
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) =>
    done(null, body),
  );
  app.addContentTypeParser(
    [
      "application/octet-stream",
      "audio/wav",
      "audio/x-wav",
      "audio/mpeg",
      "audio/mp3",
      "audio/ogg",
      "audio/webm",
      "audio/mp4",
      "audio/m4a",
      "audio/x-m4a",
      "audio/aac",
    ],
    { parseAs: "buffer" },
    (_req, body, done) => done(null, body),
  );

  app.get("/health", async () => {
    const s = supervisor.getStatus();
    return {
      status: "ok",
      service: "lsm-plushkin-ai-agent",
      poolMode: s.poolMode,
      activeWorkers: s.activeWorkers,
      activeSessions: s.totalActiveSessions,
      totalCapacity: s.totalCapacity,
      totalMemoryRssMb: s.totalMemoryRssMb,
    };
  });

  const warmupVoice = () => {
    void getPlushkinConfig()
      .then(async (cfg) => {
        await warmupServerStt(cfg);
        await warmupLocalTts(cfg);
      })
      .catch(() => {});
  };

  await app.register((admin, _opts, done) => {
    admin.addHook("preHandler", async (req, reply) => {
      const raw = req.headers["x-lsm-agent-secret"];
      const secret = Array.isArray(raw) ? raw[0] : raw;
      const exp = getAgentSecret();
      if (
        !secret ||
        secret.length !== exp.length ||
        !timingSafeEqual(Buffer.from(secret, "utf8"), Buffer.from(exp, "utf8"))
      )
        return reply.code(401).send({ error: "Unauthorized" });
    });

    admin.get("/pool/status", async () => ({ pool: supervisor.getStatus() }));

    admin.post("/pool/scale", async (req, reply) => {
      const body = parseJsonBody(req, reply);
      if (!body) return;
      const parsed = scaleAgentPoolSchema.safeParse(body);
      return parsed.success
        ? { ok: true, pool: await supervisor.handleScaleCommand(parsed.data) }
        : reply.code(400).send({ error: "Invalid scale payload", details: parsed.error.flatten() });
    });

    admin.post("/pool/reload-config", async () => {
      invalidatePlushkinConfigCache();
      supervisor.clearManualOverride();
      await supervisor.reconcilePool(true);
      return { ok: true, pool: supervisor.getStatus() };
    });

    const runTtsReq = async (
      body: Record<string, unknown>,
      forceRefresh: boolean,
      fallbackText: string,
    ) => {
      const cfg = mergeDefined(
        await getPlushkinConfig(forceRefresh),
        body,
        ["ttsApiUrl", "ttsApiKey", "piperModelPath"],
        ["ttsVoice", "ttsModel"],
      );
      const pe =
        typeof body.ttsEngine === "string" ? ttsEngineSchema.safeParse(body.ttsEngine) : null;
      if (pe?.success) cfg.ttsEngine = pe.data;
      if (typeof body.ttsSpeed === "number") cfg.ttsSpeed = body.ttsSpeed;
      const text = (typeof body.text === "string" && body.text.trim()) || fallbackText;
      const synth = await synthesizeLocalSpeech(cfg, text, {
        preferredFormat: body.preferredFormat === "wav" ? "wav" : "mp3",
        skipUsageTracking: true,
      });
      const voiceUsed = synth.voiceUsed ?? cfg.ttsVoice;
      const buf =
        synth.audioBuffer ?? (synth.audioBase64 ? Buffer.from(synth.audioBase64, "base64") : null);
      const json = {
        ok: true,
        ttsEngine: synth.ttsEngine,
        voice: voiceUsed,
        voiceUsed,
        latencyMs: synth.latencyMs,
        text: synth.spokenText,
        spokenText: synth.spokenText,
        audioBase64: synth.audioBase64 ?? buf?.toString("base64") ?? null,
        audioMimeType: synth.audioMimeType,
      };
      return { synth, voiceUsed, buf, json };
    };

    admin.post("/tts/preview", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      return body
        ? (
            await runTtsReq(
              body,
              !body.internalProxy,
              "Привет! Я Плюшкин. Голос настроен, задержки снижены, готов помочь на встрече.",
            )
          ).json
        : undefined;
    });

    admin.post("/internal/tts", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const { synth, voiceUsed, buf, json } = await runTtsReq(body, false, "");
      if (buf && String(req.headers.accept || "").includes("application/octet-stream")) {
        return reply
          .header("content-type", synth.audioMimeType || "application/octet-stream")
          .header("x-tts-engine", synth.ttsEngine)
          .header("x-tts-voice", encodeURIComponent(voiceUsed || ""))
          .header("x-tts-spoken-text", encodeURIComponent(synth.spokenText))
          .header("x-tts-latency-ms", String(synth.latencyMs))
          .send(buf);
      }
      return json;
    });

    const sttCfg = async (eng?: string, model?: string) => ({
      ...(await getPlushkinConfig()),
      ...(eng === "gigaam_onnx" ? { serverSttEngine: "gigaam_onnx" as const } : {}),
      ...(model?.trim() ? { serverSttModel: model.trim() } : {}),
    });
    const handleSttJson = async (req: FastifyRequest, reply: FastifyReply, isInternal: boolean) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = await sttCfg(
        isInternal || body.internalProxy ? optStr(body.engine) : undefined,
        optStr(body.model),
      );
      const fp = optStr(body.filePath);
      if (fp) return sendSttReply(reply, await transcribePreparedFileWithGigaAm(cfg, fp));
      const audioBase64 = optStr(body.audioBase64);
      if (!audioBase64)
        return reply
          .code(400)
          .send({ ok: false, error: isInternal ? "Missing audio payload" : "Missing audioBase64" });
      return sendSttReply(
        reply,
        await transcribeAudioChunk(cfg, {
          audioBase64,
          mimeType: optStr(body.mimeType) || "audio/wav",
          language: optStr(body.language) || "ru",
          skipUsageTracking: isInternal || Boolean(body.internalProxy),
        }),
      );
    };

    const readHdr = (req: FastifyRequest, k: string) => {
      const v = req.headers[k];
      return (Array.isArray(v) ? v[0] : v) || "";
    };
    const handleSttBinary = async (
      req: FastifyRequest,
      reply: FastifyReply,
      isInternal: boolean,
    ) => {
      const opHdr = readHdr(req, "x-stt-operation");
      const convId = readHdr(req, "x-stt-conversation-id") || undefined;
      return sendSttReply(
        reply,
        await transcribeAudioChunk(
          await sttCfg(
            isInternal ? readHdr(req, "x-stt-engine") : undefined,
            readHdr(req, "x-stt-model"),
          ),
          {
            audioBuf: req.body as Buffer,
            mimeType: readHdr(req, "x-stt-mime") || "audio/wav",
            language: readHdr(req, "x-stt-language") || "ru",
            skipUsageTracking: isInternal,
            usageContext: {
              operation: opHdr === "stt_postprocess" ? "stt_postprocess" : "stt_realtime",
              conversationId: convId,
            },
          },
        ),
      );
    };

    admin.post("/internal/stt", async (req, reply) =>
      Buffer.isBuffer(req.body)
        ? handleSttBinary(req, reply, true)
        : handleSttJson(req, reply, true),
    );

    admin.post("/stt/transcribe", (req, reply) =>
      Buffer.isBuffer(req.body)
        ? handleSttBinary(req, reply, false)
        : handleSttJson(req, reply, false),
    );

    admin.post("/stt/test", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = mergeDefined(
        await getPlushkinConfig(true),
        body,
        ["serverSttUrl", "serverSttApiKey", "whisperCppBinPath", "whisperCppModelPath"],
        ["serverSttModel"],
      );
      const pe =
        typeof body.serverSttEngine === "string"
          ? serverSttEngineSchema.safeParse(body.serverSttEngine)
          : null;
      if (pe?.success) cfg.serverSttEngine = pe.data;
      const res = await testServerStt(cfg);
      return reply.code(res.ok ? 200 : 502).send(res);
    });

    admin.post("/web/test", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = mergeDefined(await getPlushkinConfig(true), body, ["webSearchBaseUrl"]);
      cfg.webSearchEnabled = true;
      const pp =
        typeof body.webSearchProvider === "string"
          ? webSearchProviderSchema.safeParse(body.webSearchProvider)
          : null;
      if (pp?.success) cfg.webSearchProvider = pp.data;
      if (typeof body.webSearchApiKey === "string" && body.webSearchApiKey !== "")
        cfg.webSearchApiKey = body.webSearchApiKey;
      const t0 = Date.now();
      const res = await webSearch(cfg, {
        query: (typeof body.query === "string" && body.query.trim()) || "LSM.Comms",
        maxResults: 3,
      });
      return reply.code(res.ok ? 200 : 502).send({
        ok: res.ok,
        provider: res.provider,
        latencyMs: Date.now() - t0,
        resultsCount: res.results?.length ?? 0,
        summary: res.summary,
        sampleTitle: res.results?.[0]?.title ?? null,
        error: res.error,
      });
    });

    admin.get("/debug/sessions", async () => ({
      sessions: supervisor.getAllSessionsSnapshot(),
      pool: supervisor.getStatus(),
    }));
    admin.post<{ Params: { sessionId: string } }>(
      "/debug/sessions/:sessionId/heartbeat-now",
      async (req, reply) =>
        supervisor.triggerHeartbeatNow(req.params.sessionId)
          ? { ok: true }
          : reply.code(404).send({ error: "Session not found" }),
    );

    admin.post<{ Params: { sessionId: string } }>(
      "/sessions/:sessionId/catch-up",
      async (req, reply) => {
        const body = parseJsonBody(req, reply);
        if (!body) return;
        const cu = await supervisor.requestCatchUp(req.params.sessionId, {
          meetingId: optStr(body.meetingId),
          requesterName: optStr(body.requesterName),
          sinceMinutes:
            typeof body.sinceMinutes === "number" && Number.isFinite(body.sinceMinutes)
              ? body.sinceMinutes
              : undefined,
        });
        return cu ?? reply.code(404).send({ error: "Active session not found" });
      },
    );

    admin.post("/tools/create-jira", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const summary = typeof body.summary === "string" ? body.summary.trim() : "";
      if (!summary) return reply.code(400).send({ ok: false, error: "Missing summary" });
      const res = await jiraCreateIssue(await getPlushkinConfig(true), {
        summary,
        description: optStr(body.description),
        projectKey: optStr(body.projectKey),
        issueType: optStr(body.issueType),
      });
      return res.ok
        ? {
            ok: true,
            key: res.key,
            jiraKey: res.key,
            url: res.url,
            jiraUrl: res.url,
            summary: res.summary,
          }
        : reply.code(502).send(res);
    });

    admin.post("/release-channels/run", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const feedId = typeof body.feedId === "string" ? body.feedId.trim() : "";
      if (!feedId) return reply.code(400).send({ ok: false, error: "Missing feedId" });
      const parsed = runReleaseFeedSchema.safeParse(body);
      if (!parsed.success) {
        return reply.code(400).send({ ok: false, error: "Invalid run payload" });
      }
      const res = await releaseChannels.runFeedById(feedId, parsed.data);
      return reply.code(res.ok ? 200 : 502).send(res);
    });

    admin.post("/release-channels/check-now", async (req, reply) => {
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<
        string,
        unknown
      >;
      const slug = typeof body.slug === "string" ? body.slug.trim() : undefined;
      void releaseChannels
        .tickDueFeeds({ ignorePollIntervalForDeployed: true, forceDueSlug: slug || undefined })
        .catch(() => {});
      return reply.code(202).send({ ok: true, scheduled: true, slug: slug ?? null });
    });
    done();
  });

  app.post("/v1/lsm-hook/sessions", async (req, reply) => {
    const p = parseSignedWebhook<AgentSessionRequestedWebhook>(req, reply);
    if (!p) return;
    if (p.event !== "agent.session.requested")
      return reply.code(400).send({ error: "Unexpected event" });
    const assigned = await supervisor.dispatchSessionRequested(p);
    if (p.mode === "active_voice") warmupVoice();
    app.log.info(
      {
        sessionId: assigned.sessionId,
        workerId: assigned.workerId,
        meetingId: p.meetingId,
        mode: p.mode,
      },
      "Plushkin pool assigned session",
    );
    return reply
      .code(202)
      .send({ accepted: true, sessionId: assigned.sessionId, workerId: assigned.workerId });
  });

  app.post("/v1/lsm-hook/events", async (req, reply) => {
    const p = parseSignedWebhook<AgentWebhookPayload>(req, reply);
    if (!p) return;
    supervisor.dispatchEvent(p);
    if (p.event === "agent.mode.changed" && p.mode === "active_voice") warmupVoice();
    return { ok: true };
  });

  app.post("/v1/lsm-hook/chat/stop", async (req, reply) => {
    const p = parseSignedWebhook<{ requestId?: string }>(req, reply);
    if (!p) return;
    const stopped = typeof p.requestId === "string" ? abortPlushkinChatRequest(p.requestId) : false;
    return { ok: true, stopped };
  });

  app.post("/v1/lsm-hook/chat/private-ask", async (req, reply) => {
    const p = parseSignedWebhook<Parameters<typeof handlePrivateMeetingAsk>[0]>(req, reply);
    if (!p) return;
    const res = await handlePrivateMeetingAsk(p);
    return { ok: true, ...res };
  });

  await supervisor.start();
  releaseChannels.start();
  let shuttingDown = false;
  const shutdown = () => {
    if (!shuttingDown) {
      shuttingDown = true;
      releaseChannels.stop();
      void Promise.allSettled([supervisor.stopAndDrain(2_500), app.close().catch(() => {})])
        .then(() => disposeRtcIfLoaded())
        .finally(() => process.exit(0));
    }
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`Plushkin AI Agent Pool Supervisor listening on http://localhost:${PORT}`);
}

main().catch((err) => {
  console.error("Failed to start Plushkin AI Agent:", err);
  process.exit(1);
});
