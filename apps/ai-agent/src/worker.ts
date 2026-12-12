import { config } from "dotenv";
import path from "node:path";
import type { AgentFloorUpdateWebhook, AgentSessionRequestedWebhook, AgentWebhookPayload, AgentWorkerMeetingDTO, MeetingCatchUpResponseDTO } from "@lsm/shared/agent";
import { getPlushkinConfig, invalidatePlushkinConfigCache } from "./config-client.js";
import { setBoundedMapEntry } from "./lib/http-client.js";
import { SessionPriorityQueue } from "./priority-queue.js";
import {
  generateSessionCatchUp, getActiveSessionsSnapshot, handleCallEnded, handleChatMention,
  handleFloorUpdated, handleModeChanged, handleSessionRequested, handleSessionTerminated,
  handleTranscriptBatch, handleTranscriptUtterance, shutdownAllSessions, triggerManualHeartbeatForSession,
} from "./session-manager.js";
import { processRecordingReadyWebhook } from "./stt/postprocess.js";

config({ path: path.resolve(import.meta.dirname, "../../../.env") });

const WORKER_ID = process.env.PLUSHKIN_WORKER_ID || `worker-${process.pid}`;
let totalHandledSessions = 0, startingSessions = 0, activePostProcessJobs = 0, isDraining = false, shuttingDown = false;
const queue = new SessionPriorityQueue(), pendingFloors = new Map<string, AgentFloorUpdateWebhook>(), meetingToSession = new Map<string, string>();

export type SupervisorToWorkerMsg =
  | { type: "session_requested"; reqId: string; payload: AgentSessionRequestedWebhook }
  | { type: "webhook_event"; payload: AgentWebhookPayload; knownSessionId?: string | null }
  | { type: "heartbeat_now"; sessionId: string }
  | { type: "catch_up"; reqId: string; sessionId: string; meetingId?: string; requesterName?: string; sinceMinutes?: number }
  | { type: "reload_config" } | { type: "drain" } | { type: "shutdown" };

export type WorkerToSupervisorMsg =
  | { type: "ready"; workerId: string; pid: number }
  | { type: "session_ack"; reqId: string; ok: boolean; error?: string }
  | { type: "catch_up_res"; reqId: string; ok: boolean; data?: MeetingCatchUpResponseDTO; error?: string }
  | { type: "stats"; workerId: string; pid: number; draining: boolean; activeSessions: number; activePostProcessJobs: number; memoryRssMb: number; uptimeSec: number; totalHandledSessions: number; meetings: AgentWorkerMeetingDTO[] };

const send = (msg: WorkerToSupervisorMsg) => { if (typeof process.send === "function") process.send(msg); };

async function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(statsTimer);
  setTimeout(() => process.exit(0), 4_000).unref?.();
  await shutdownAllSessions().catch(() => {});
  process.exit(0);
}

function reportStats() {
  const meetings: AgentWorkerMeetingDTO[] = getActiveSessionsSnapshot().map((s) => ({
    sessionId: s.sessionId, meetingId: s.meetingId, mode: s.mode, status: s.status, utterances: s.utterances, heartbeatTick: s.heartbeatTick, toolCallsCount: s.toolCallsCount,
  }));
  send({
    type: "stats", workerId: WORKER_ID, pid: process.pid, draining: isDraining, activeSessions: meetings.length + startingSessions,
    activePostProcessJobs, memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)), uptimeSec: Math.round(process.uptime()), totalHandledSessions, meetings,
  });
  if (isDraining && !meetings.length && !startingSessions && !activePostProcessJobs) void gracefulShutdown();
}

const statsTimer = setInterval(reportStats, 2_000);
statsTimer.unref?.();

function enqueueFloorUpdate(p: AgentFloorUpdateWebhook) {
  const prev = pendingFloors.get(p.sessionId);
  pendingFloors.set(p.sessionId, prev ? { ...p, bargeIn: prev.bargeIn || p.bargeIn, bargeInBy: p.bargeIn ? p.bargeInBy : prev.bargeInBy, force: Boolean(prev.force || p.force) } : p);
  return queue.enqueue(p.sessionId, 0, async () => {
    const latest = pendingFloors.get(p.sessionId);
    pendingFloors.delete(p.sessionId);
    if (latest) await handleFloorUpdated(latest);
  }, { coalesceKey: "floor" });
}

async function dispatchWebhook(p: AgentWebhookPayload, knownSessionId?: string | null) {
  switch (p.event) {
    case "transcript.utterance": {
      const direct = p.priority === "direct" || Boolean(p.utterance?.wakeWordDetected);
      return queue.enqueue(p.sessionId, direct ? 1 : 2, () => handleTranscriptUtterance(p), direct ? undefined : { maxPendingForPriority: 30 });
    }
    case "transcript.utterance_batch": return queue.enqueue(p.sessionId, 2, () => handleTranscriptBatch(p), { maxPendingForPriority: 15 });
    case "room.floor_updated": return enqueueFloorUpdate(p);
    case "agent.mode.changed": return queue.enqueue(p.sessionId, 0, () => handleModeChanged(p));
    case "agent.session.terminated":
      pendingFloors.delete(p.sessionId);
      await queue.enqueue(p.sessionId, 0, () => handleSessionTerminated(p));
      return reportStats();
    case "call.ended": {
      const sid = meetingToSession.get(p.meetingId);
      meetingToSession.delete(p.meetingId);
      if (sid) { pendingFloors.delete(sid); await queue.enqueue(sid, 0, () => handleCallEnded(p)); }
      else { await queue.waitIdleAll(); await handleCallEnded(p); }
      return reportStats();
    }
    case "recording.ready":
      activePostProcessJobs++; reportStats();
      void processRecordingReadyWebhook(p, knownSessionId).catch((err) => console.error(`[${WORKER_ID}] recording.ready failed:`, err)).finally(() => { activePostProcessJobs = Math.max(0, activePostProcessJobs - 1); reportStats(); });
      return;
    case "chat.mention":
      void handleChatMention(p).catch((err) => console.error(`[${WORKER_ID}] chat.mention failed:`, err));
  }
}

process.on("message", (msg: SupervisorToWorkerMsg) => {
  if (!msg || typeof msg !== "object") return;
  void (async () => {
    switch (msg.type) {
      case "session_requested":
        totalHandledSessions++; startingSessions++;
        setBoundedMapEntry(meetingToSession, msg.payload.meetingId, msg.payload.sessionId);
        try {
          await queue.enqueue(msg.payload.sessionId, 0, async () => { await handleSessionRequested(msg.payload); });
          send({ type: "session_ack", reqId: msg.reqId, ok: true }); reportStats();
        } catch (err) {
          send({ type: "session_ack", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : "Worker dispatch error" });
        } finally { startingSessions = Math.max(0, startingSessions - 1); }
        break;
      case "webhook_event": await dispatchWebhook(msg.payload, msg.knownSessionId); break;
      case "heartbeat_now": await queue.enqueue(msg.sessionId, 2, async () => { triggerManualHeartbeatForSession(msg.sessionId); }); break;
      case "catch_up":
        void generateSessionCatchUp(msg.sessionId, { requesterName: msg.requesterName, sinceMinutes: msg.sinceMinutes })
          .then((data) => send(data ? { type: "catch_up_res", reqId: msg.reqId, ok: true, data } : { type: "catch_up_res", reqId: msg.reqId, ok: false, error: "Session not found" }))
          .catch((err) => send({ type: "catch_up_res", reqId: msg.reqId, ok: false, error: err instanceof Error ? err.message : "Catch-up generation failed" }));
        break;
      case "reload_config": invalidatePlushkinConfigCache(); void getPlushkinConfig(true); break;
      case "drain": isDraining = true; reportStats(); break;
      case "shutdown": await gracefulShutdown(); break;
    }
  })().catch((err) => console.error(`[${WORKER_ID}] IPC message error:`, err));
});

for (const sig of ["disconnect", "SIGTERM", "SIGINT"] as const) process.on(sig, () => void gracefulShutdown());
send({ type: "ready", workerId: WORKER_ID, pid: process.pid });
reportStats();