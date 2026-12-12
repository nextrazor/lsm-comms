import { timingSafeEqual } from "node:crypto";
import { config } from "dotenv";
import path from "node:path";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import {
  scaleAgentPoolSchema, serverSttEngineSchema, ttsEngineSchema, webSearchProviderSchema,
  type AgentSessionRequestedWebhook, type AgentWebhookPayload,
} from "@lsm/shared/agent";
import { LSM_SIGNATURE_HEADER, verifyWebhookSignature } from "@lsm/shared/crypto";
import { getAgentSecret, getPlushkinConfig, invalidatePlushkinConfigCache } from "./config-client.js";
import { PlushkinPoolSupervisor } from "./pool-supervisor.js";
import { testServerStt, transcribeAudioChunk, transcribePreparedFileWithGigaAm, warmupServerStt, type ServerSttResult } from "./stt/transcriber.js";
import { jiraCreateIssue } from "./tools/jira.js";
import { webSearch } from "./tools/web.js";
import { synthesizeLocalSpeech, warmupLocalTts } from "./tts/synthesizer.js";

config({ path: path.resolve(import.meta.dirname, "../../../.env") });

const PORT = Number(process.env.PLUSHKIN_PORT ?? 4150);

function parseJsonBody<T extends Record<string, unknown>>(req: FastifyRequest, reply: FastifyReply, okFlag = false): T | null {
  try { return (typeof req.body === "string" && req.body ? JSON.parse(req.body) : {}) as T; }
  catch { void reply.code(400).send(okFlag ? { ok: false, error: "Invalid JSON body" } : { error: "Invalid JSON body" }); return null; }
}

function mergeDefined<T extends object>(base: T, patch: Record<string, unknown>, keys: Array<keyof T>, trimKeys: Array<keyof T> = []): T {
  const out = { ...base } as Record<string, unknown>;
  for (const k of keys) if (patch[k as string] !== undefined) out[k as string] = patch[k as string];
  for (const k of trimKeys) { const v = patch[k as string]; if (typeof v === "string" && v.trim()) out[k as string] = v.trim(); }
  return out as T;
}

function parseSignedWebhook<T>(req: FastifyRequest, reply: FastifyReply): T | null {
  const raw = typeof req.body === "string" ? req.body : "", sig = req.headers[LSM_SIGNATURE_HEADER];
  if (!verifyWebhookSignature(raw, getAgentSecret(), Array.isArray(sig) ? sig[0] : sig)) { void reply.code(401).send({ error: "Invalid HMAC signature" }); return null; }
  try { return JSON.parse(raw) as T; } catch { void reply.code(400).send({ error: "Invalid JSON body" }); return null; }
}

const sendSttReply = (reply: FastifyReply, r: ServerSttResult) =>
  r.error
    ? reply.code(502).send({ ok: false, text: null, engine: r.engineUsed, model: r.modelUsed, latencyMs: r.latencyMs, error: r.error })
    : reply.send({ ok: true, text: r.text, engine: r.engineUsed, model: r.modelUsed, latencyMs: r.latencyMs, confidence: r.confidence });

async function main() {
  const app = Fastify({ logger: true, bodyLimit: 4 * 1024 * 1024 });
  const supervisor = new PlushkinPoolSupervisor();
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.get("/health", async () => {
    const s = supervisor.getStatus();
    return { status: "ok", service: "lsm-plushkin-ai-agent", poolMode: s.poolMode, activeWorkers: s.activeWorkers, activeSessions: s.totalActiveSessions, totalCapacity: s.totalCapacity, totalMemoryRssMb: s.totalMemoryRssMb };
  });

  const warmupVoice = () => { void getPlushkinConfig().then(async (cfg) => { await warmupServerStt(cfg); await warmupLocalTts(cfg); }).catch(() => {}); };

  await app.register(async (admin) => {
    admin.addHook("preHandler", async (req, reply) => {
      const raw = req.headers["x-lsm-agent-secret"], secret = Array.isArray(raw) ? raw[0] : raw, exp = getAgentSecret();
      if (!secret || secret.length !== exp.length || !timingSafeEqual(Buffer.from(secret, "utf8"), Buffer.from(exp, "utf8"))) return reply.code(401).send({ error: "Unauthorized" });
    });

    admin.get("/pool/status", async () => ({ pool: supervisor.getStatus() }));

    admin.post("/pool/scale", async (req, reply) => {
      const body = parseJsonBody(req, reply);
      if (!body) return;
      const parsed = scaleAgentPoolSchema.safeParse(body);
      return parsed.success ? { ok: true, pool: await supervisor.handleScaleCommand(parsed.data) } : reply.code(400).send({ error: "Invalid scale payload", details: parsed.error.flatten() });
    });

    admin.post("/pool/reload-config", async () => {
      invalidatePlushkinConfigCache(); supervisor.clearManualOverride(); await supervisor.reconcilePool(true);
      return { ok: true, pool: supervisor.getStatus() };
    });

    admin.post("/tts/preview", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = mergeDefined(await getPlushkinConfig(!body.internalProxy), body, ["ttsApiUrl", "ttsApiKey", "piperModelPath"], ["ttsVoice", "ttsModel"]);
      const pe = typeof body.ttsEngine === "string" ? ttsEngineSchema.safeParse(body.ttsEngine) : null;
      if (pe?.success) cfg.ttsEngine = pe.data;
      if (typeof body.ttsSpeed === "number") cfg.ttsSpeed = body.ttsSpeed;
      const text = (typeof body.text === "string" && body.text.trim()) || "Привет! Я Плюшкин. Голос настроен, задержки снижены, готов помочь на встрече.";
      const synth = await synthesizeLocalSpeech(cfg, text, { preferredFormat: body.preferredFormat === "wav" ? "wav" : "mp3", skipUsageTracking: true });
      const voiceUsed = synth.voiceUsed ?? cfg.ttsVoice;
      return { ok: true, ttsEngine: synth.ttsEngine, voice: voiceUsed, voiceUsed, latencyMs: synth.latencyMs, text: synth.spokenText, spokenText: synth.spokenText, audioBase64: synth.audioBase64, audioMimeType: synth.audioMimeType };
    });

    admin.post("/stt/transcribe", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = { ...(await getPlushkinConfig()), ...(body.internalProxy && body.engine === "gigaam_onnx" ? { serverSttEngine: "gigaam_onnx" as const } : {}), ...(typeof body.model === "string" && body.model.trim() ? { serverSttModel: body.model.trim() } : {}) };
      if (typeof body.filePath === "string" && body.filePath) return sendSttReply(reply, await transcribePreparedFileWithGigaAm(cfg, body.filePath));
      if (typeof body.audioBase64 !== "string" || !body.audioBase64) return reply.code(400).send({ ok: false, error: "Missing audioBase64" });
      return sendSttReply(reply, await transcribeAudioChunk(cfg, {
        audioBase64: body.audioBase64, mimeType: typeof body.mimeType === "string" && body.mimeType ? body.mimeType : "audio/wav",
        language: typeof body.language === "string" && body.language ? body.language : "ru", skipUsageTracking: Boolean(body.internalProxy),
      }));
    });

    admin.post("/stt/test", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = mergeDefined(await getPlushkinConfig(true), body, ["serverSttUrl", "serverSttApiKey", "whisperCppBinPath", "whisperCppModelPath"], ["serverSttModel"]);
      const pe = typeof body.serverSttEngine === "string" ? serverSttEngineSchema.safeParse(body.serverSttEngine) : null;
      if (pe?.success) cfg.serverSttEngine = pe.data;
      const res = await testServerStt(cfg);
      return reply.code(res.ok ? 200 : 502).send(res);
    });

    admin.post("/web/test", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const cfg = mergeDefined(await getPlushkinConfig(true), body, ["webSearchBaseUrl"]);
      cfg.webSearchEnabled = true;
      const pp = typeof body.webSearchProvider === "string" ? webSearchProviderSchema.safeParse(body.webSearchProvider) : null;
      if (pp?.success) cfg.webSearchProvider = pp.data;
      if (typeof body.webSearchApiKey === "string" && body.webSearchApiKey !== "") cfg.webSearchApiKey = body.webSearchApiKey;
      const t0 = Date.now(), res = await webSearch(cfg, { query: (typeof body.query === "string" && body.query.trim()) || "LSM.Comms", maxResults: 3 });
      return reply.code(res.ok ? 200 : 502).send({ ok: res.ok, provider: res.provider, latencyMs: Date.now() - t0, resultsCount: res.results?.length ?? 0, summary: res.summary, sampleTitle: res.results?.[0]?.title ?? null, error: res.error });
    });

    admin.get("/debug/sessions", async () => ({ sessions: supervisor.getAllSessionsSnapshot(), pool: supervisor.getStatus() }));
    admin.post<{ Params: { sessionId: string } }>("/debug/sessions/:sessionId/heartbeat-now", async (req, reply) =>
      supervisor.triggerHeartbeatNow(req.params.sessionId) ? { ok: true } : reply.code(404).send({ error: "Session not found" }));

    admin.post<{ Params: { sessionId: string } }>("/sessions/:sessionId/catch-up", async (req, reply) => {
      const body = parseJsonBody(req, reply);
      if (!body) return;
      const cu = await supervisor.requestCatchUp(req.params.sessionId, {
        meetingId: typeof body.meetingId === "string" ? body.meetingId : undefined,
        requesterName: typeof body.requesterName === "string" ? body.requesterName : undefined,
        sinceMinutes: typeof body.sinceMinutes === "number" && Number.isFinite(body.sinceMinutes) ? body.sinceMinutes : undefined,
      });
      return cu ?? reply.code(404).send({ error: "Active session not found" });
    });

    admin.post("/tools/create-jira", async (req, reply) => {
      const body = parseJsonBody(req, reply, true);
      if (!body) return;
      const summary = typeof body.summary === "string" ? body.summary.trim() : "";
      if (!summary) return reply.code(400).send({ ok: false, error: "Missing summary" });
      const res = await jiraCreateIssue(await getPlushkinConfig(true), {
        summary, description: typeof body.description === "string" ? body.description : undefined,
        projectKey: typeof body.projectKey === "string" ? body.projectKey : undefined, issueType: typeof body.issueType === "string" ? body.issueType : undefined,
      });
      return res.ok ? { ok: true, key: res.key, jiraKey: res.key, url: res.url, jiraUrl: res.url, summary: res.summary } : reply.code(502).send(res);
    });
  });

  app.post("/v1/lsm-hook/sessions", async (req, reply) => {
    const p = parseSignedWebhook<AgentSessionRequestedWebhook>(req, reply);
    if (!p) return;
    if (p.event !== "agent.session.requested") return reply.code(400).send({ error: "Unexpected event" });
    const assigned = await supervisor.dispatchSessionRequested(p);
    if (p.mode === "active_voice") warmupVoice();
    app.log.info({ sessionId: assigned.sessionId, workerId: assigned.workerId, meetingId: p.meetingId, mode: p.mode }, "Plushkin pool assigned session");
    return reply.code(202).send({ accepted: true, sessionId: assigned.sessionId, workerId: assigned.workerId });
  });

  app.post("/v1/lsm-hook/events", async (req, reply) => {
    const p = parseSignedWebhook<AgentWebhookPayload>(req, reply);
    if (!p) return;
    supervisor.dispatchEvent(p);
    if (p.event === "agent.mode.changed" && p.mode === "active_voice") warmupVoice();
    return { ok: true };
  });

  await supervisor.start();
  let shuttingDown = false;
  const shutdown = () => { if (!shuttingDown) { shuttingDown = true; void Promise.allSettled([supervisor.stopAndDrain(2_500), app.close().catch(() => {})]).finally(() => process.exit(0)); } };
  process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`Plushkin AI Agent Pool Supervisor listening on http://localhost:${PORT}`);
}

main().catch((err) => { console.error("Failed to start Plushkin AI Agent:", err); process.exit(1); });