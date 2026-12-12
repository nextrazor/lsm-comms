import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type {
  AgentCallEndedWebhook,
  AgentRecordingReadyWebhook,
  AgentSessionRequestedWebhook,
  AgentSessionTerminatedWebhook,
} from "@lsm/shared/agent";
import { LSM_SIGNATURE_HEADER, verifyWebhookSignature } from "@lsm/shared/crypto";
import { config } from "dotenv";

config({ path: path.resolve(import.meta.dirname, "../../../.env") });

const PORT = Number(process.env.MOCK_AI_AGENT_PORT ?? 4100);
const WEBHOOK_SECRET =
  process.env.MOCK_AI_AGENT_WEBHOOK_SECRET ?? "dev_ai_webhook_secret_change_me";

interface ActiveSession {
  sessionId: string;
  meetingId: string;
  conversationId: string;
  apiBaseUrl: string;
  bearerToken: string;
  livekitRoomName: string;
  mode: string;
  createdAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, ActiveSession>();
const receivedEvents: Array<{
  receivedAt: string;
  event: string;
  payload: Record<string, unknown>;
}> = [];
let remainingSimulatedFailures = 0;

setInterval(
  () => {
    const cutoff = Date.now() - 4 * 60 * 60 * 1000;
    for (const [id, s] of sessions)
      if (s.createdAt < cutoff) {
        if (s.timer) clearTimeout(s.timer);
        sessions.delete(id);
      }
  },
  5 * 60 * 1000,
).unref?.();

async function postConnector(s: ActiveSession, subPath: string, body: Record<string, unknown>) {
  const res = await fetch(`${s.apiBaseUrl}${subPath}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${s.bearerToken}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Connector ${subPath} HTTP ${res.status}`);
}

const MAX_BODY_BYTES = 1024 * 1024;
class PayloadTooLargeError extends Error {}

const send = (res: ServerResponse, code: number, data: unknown) =>
  res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(data));
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError("Request body exceeds 1 MiB limit");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}
const checkSig = (req: IncomingMessage, raw: string, res: ServerResponse) => {
  const sig = req.headers[LSM_SIGNATURE_HEADER];
  if (verifyWebhookSignature(raw, WEBHOOK_SECRET, Array.isArray(sig) ? sig[0] : sig)) return true;
  send(res, 401, { error: "Invalid HMAC signature" });
  return false;
};

createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (req.method === "GET" && pathname === "/health") {
      return send(res, 200, {
        status: "ok",
        service: "lsm-mock-ai-agent",
        activeSessions: sessions.size,
        receivedEventsCount: receivedEvents.length,
      });
    }
    if (req.method === "GET" && pathname === "/debug/events")
      return send(res, 200, { events: receivedEvents });
    if (req.method === "POST" && pathname === "/debug/fail-next") {
      const raw = await readBody(req);
      let count = 1;
      try {
        const c = (JSON.parse(raw) as { count?: number }).count;
        if (typeof c === "number" && c >= 0 && c <= 10) count = Math.floor(c);
      } catch {}
      remainingSimulatedFailures = count;
      return send(res, 200, { ok: true, remainingSimulatedFailures });
    }
    if (req.method === "POST" && pathname === "/v1/lsm-hook/sessions") {
      const raw = await readBody(req);
      if (!checkSig(req, raw, res)) return;
      let p: AgentSessionRequestedWebhook;
      try {
        p = JSON.parse(raw) as AgentSessionRequestedWebhook;
      } catch {
        return send(res, 400, { error: "Invalid JSON body" });
      }
      if (p.event !== "agent.session.requested")
        return send(res, 400, { error: "Unexpected event" });
      const s: ActiveSession = {
        sessionId: p.sessionId,
        meetingId: p.meetingId,
        conversationId: p.conversationId,
        apiBaseUrl: p.api.baseUrl,
        bearerToken: p.api.bearerToken,
        livekitRoomName: p.livekit.roomName,
        mode: p.mode,
        createdAt: Date.now(),
      };
      sessions.set(s.sessionId, s);
      void (async () => {
        try {
          if (!sessions.has(s.sessionId)) return;
          await postConnector(s, `/sessions/${s.sessionId}/status`, { status: "joining" });
          await new Promise<void>((r) => {
            s.timer = setTimeout(r, 400);
          });
          if (!sessions.has(s.sessionId)) return;
          await postConnector(s, `/sessions/${s.sessionId}/status`, {
            status: "listening",
            detail: "Connected via AI Agent Connector v1",
          });
          if (!sessions.has(s.sessionId)) return;
          await postConnector(s, `/conversations/${s.conversationId}/messages`, {
            content: `Привет! Я подключился к комнате \`${s.livekitRoomName}\` через AI Agent Connector v1 (режим: ${s.mode}). Готов слушать аудиопотоки участников и фиксировать итоги встречи.`,
            type: "text",
          });
        } catch (err) {
          console.error("Failed to report agent status/message:", err);
        }
      })();
      return send(res, 202, { accepted: true, sessionId: s.sessionId });
    }
    if (req.method === "POST" && pathname === "/v1/lsm-hook/events") {
      const raw = await readBody(req);
      if (!checkSig(req, raw, res)) return;
      if (remainingSimulatedFailures > 0) {
        remainingSimulatedFailures--;
        return send(res, 503, { error: "Simulated transient webhook outage" });
      }
      type Ev = AgentSessionTerminatedWebhook | AgentCallEndedWebhook | AgentRecordingReadyWebhook;
      let p: Ev;
      try {
        p = JSON.parse(raw) as Ev;
      } catch {
        return send(res, 400, { error: "Invalid JSON body" });
      }
      receivedEvents.unshift({
        receivedAt: new Date().toISOString(),
        event: p.event,
        payload: p as unknown as Record<string, unknown>,
      });
      if (receivedEvents.length > 50) receivedEvents.length = 50;
      if (p.event === "agent.session.terminated") {
        const s = sessions.get(p.sessionId);
        if (s) {
          if (s.timer) clearTimeout(s.timer);
          sessions.delete(p.sessionId);
          void postConnector(s, `/conversations/${s.conversationId}/messages`, {
            content:
              "### Итоги встречи (Mock AI Summary)\n- Коннектор отработал штатно (HMAC-подпись + LiveKit token + scoped Chat API).\n- Сессия агента завершена по запросу организатора.",
            type: "ai_summary",
          }).catch((err) => console.error("Failed to post summary:", err));
        }
      } else if (p.event === "call.ended") {
        for (const [id, s] of sessions)
          if (s.meetingId === p.meetingId) {
            if (s.timer) clearTimeout(s.timer);
            sessions.delete(id);
          }
      }
      return send(res, 200, { ok: true });
    }
    send(res, 404, { error: "Not found" });
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof PayloadTooLargeError) {
        send(res, 413, { error: err.message });
      } else {
        send(res, 500, { error: err instanceof Error ? err.message : "Internal error" });
      }
    }
  }
}).listen(PORT, "0.0.0.0", () =>
  console.log(`Mock AI Agent listening on http://localhost:${PORT}`),
);
