import type {
  AgentSessionStatus,
  DeployBlockingReason,
  DeployReadinessCountsDTO,
  DeployReadinessDTO,
  DeployReadinessRoomDTO,
} from "@lsm/shared";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  callInvites,
  callSessions,
  lobbyRequests,
  recordings,
} from "../db/schema.js";
import { getActiveCallSessionCount } from "../realtime/socket.js";
import { type LivekitRoomSummary, listLivekitRoomsStrict } from "./livekit.js";

/** Freshness windows prevent orphaned pre-crash rows from blocking deploys indefinitely. */
const ACTIVE_RECORDING_WINDOW_MS = 6 * 60 * 60_000;
const RINGING_CALL_WINDOW_MS = 3 * 60_000;
const WAITING_LOBBY_WINDOW_MS = 30 * 60_000;
const ACTIVE_AI_SESSION_WINDOW_MS = 6 * 60 * 60_000;
export const ACTIVE_AI_SESSION_STATUSES: readonly AgentSessionStatus[] = [
  "requested",
  "joining",
  "listening",
  "thinking",
  "waiting_for_silence",
  "speaking",
  "summarizing",
];

export interface DeployReadinessDbCounts {
  activeRecordings: number;
  ringingCalls: number;
  waitingLobby: number;
  activeAiSessions: number;
}

export interface DeployReadinessDeps {
  now: () => Date;
  listLivekitRooms: () => Promise<LivekitRoomSummary[]>;
  queryDbCounts: (now: Date) => Promise<DeployReadinessDbCounts>;
  getInMemoryActiveCalls: () => number;
}

/**
 * Restrict internal deploy-readiness probes to container/host loopback interfaces only.
 */
export function isLoopbackAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  const trimmed = ip.trim().toLowerCase();
  return (
    trimmed === "127.0.0.1" ||
    trimmed === "::1" ||
    trimmed === "::ffff:127.0.0.1" ||
    trimmed.startsWith("127.") ||
    trimmed.startsWith("::ffff:127.")
  );
}

async function defaultQueryDbCounts(now: Date): Promise<DeployReadinessDbCounts> {
  const recCutoff = new Date(now.getTime() - ACTIVE_RECORDING_WINDOW_MS);
  const ringCutoff = new Date(now.getTime() - RINGING_CALL_WINDOW_MS);
  const lobbyCutoff = new Date(now.getTime() - WAITING_LOBBY_WINDOW_MS);
  const aiCutoff = new Date(now.getTime() - ACTIVE_AI_SESSION_WINDOW_MS);

  const [[recRow], [ringCallRow], [ringInviteRow], [lobbyRow], [aiRow]] = await Promise.all([
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(recordings)
      .where(
        and(
          inArray(recordings.status, ["starting", "active"]),
          gt(recordings.createdAt, recCutoff),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(callSessions)
      .where(and(eq(callSessions.status, "ringing"), gt(callSessions.createdAt, ringCutoff))),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(callInvites)
      .where(and(eq(callInvites.status, "ringing"), gt(callInvites.createdAt, ringCutoff))),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(lobbyRequests)
      .innerJoin(callSessions, eq(lobbyRequests.callSessionId, callSessions.id))
      .where(
        and(
          eq(lobbyRequests.status, "waiting"),
          ne(callSessions.status, "ended"),
          gt(lobbyRequests.createdAt, lobbyCutoff),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(aiAgentSessions)
      .where(
        and(
          inArray(aiAgentSessions.status, [...ACTIVE_AI_SESSION_STATUSES]),
          gt(aiAgentSessions.createdAt, aiCutoff),
        ),
      ),
  ]);

  return {
    activeRecordings: Number(recRow?.cnt ?? 0),
    ringingCalls: Math.max(Number(ringCallRow?.cnt ?? 0), Number(ringInviteRow?.cnt ?? 0)),
    waitingLobby: Number(lobbyRow?.cnt ?? 0),
    activeAiSessions: Number(aiRow?.cnt ?? 0),
  };
}

function buildSummary(
  blockingReasons: DeployBlockingReason[],
  counts: DeployReadinessCountsDTO,
): string {
  if (blockingReasons.length === 0) {
    return "No active meetings, calls, recordings, or AI sessions";
  }
  const parts: string[] = [];
  if (blockingReasons.includes("livekit_unreachable"))
    parts.push("LiveKit unreachable (fail-safe)");
  if (counts.livekitRooms > 0) {
    parts.push(
      `${counts.livekitRooms} active room(s) (${counts.livekitParticipants} participant(s))`,
    );
  }
  if (counts.livekitRecordings > 0) parts.push(`${counts.livekitRecordings} livekit recording(s)`);
  if (counts.activeRecordings > 0) parts.push(`${counts.activeRecordings} server recording(s)`);
  if (counts.ringingCalls > 0) parts.push(`${counts.ringingCalls} ringing call(s)`);
  if (counts.waitingLobby > 0) parts.push(`${counts.waitingLobby} waiting lobby request(s)`);
  if (counts.activeAiSessions > 0) parts.push(`${counts.activeAiSessions} active AI session(s)`);
  if (counts.inMemoryActiveCalls > 0) {
    parts.push(`${counts.inMemoryActiveCalls} active call socket session(s)`);
  }
  return parts.join(", ");
}

/**
 * Evaluate whether the server can safely restart/update without interrupting any live meeting,
 * direct call, recording, lobby wait, or AI-agent session.
 */
export async function evaluateDeployReadiness(
  overrides?: Partial<DeployReadinessDeps>,
): Promise<DeployReadinessDTO> {
  const deps: DeployReadinessDeps = {
    now: overrides?.now ?? (() => new Date()),
    listLivekitRooms: overrides?.listLivekitRooms ?? listLivekitRoomsStrict,
    queryDbCounts: overrides?.queryDbCounts ?? defaultQueryDbCounts,
    getInMemoryActiveCalls: overrides?.getInMemoryActiveCalls ?? getActiveCallSessionCount,
  };

  const now = deps.now();
  let livekitReachable = true;
  let allRooms: LivekitRoomSummary[] = [];

  const [lkResult, dbCounts] = await Promise.all([
    deps.listLivekitRooms().catch(() => {
      livekitReachable = false;
      return [] as LivekitRoomSummary[];
    }),
    deps.queryDbCounts(now),
  ]);
  allRooms = lkResult;

  const activeRooms: DeployReadinessRoomDTO[] = allRooms
    .filter((r) => r.numParticipants > 0 || r.activeRecording)
    .map((r) => ({
      name: r.name,
      numParticipants: r.numParticipants,
      activeRecording: r.activeRecording,
    }));

  const livekitParticipants = activeRooms.reduce(
    (sum, r) => sum + Math.max(0, r.numParticipants),
    0,
  );
  const livekitRecordings = activeRooms.filter((r) => r.activeRecording).length;
  const inMemoryActiveCalls = Math.max(0, deps.getInMemoryActiveCalls());

  const counts: DeployReadinessCountsDTO = {
    livekitRooms: activeRooms.length,
    livekitParticipants,
    livekitRecordings,
    activeRecordings: Math.max(0, dbCounts.activeRecordings),
    ringingCalls: Math.max(0, dbCounts.ringingCalls),
    waitingLobby: Math.max(0, dbCounts.waitingLobby),
    activeAiSessions: Math.max(0, dbCounts.activeAiSessions),
    inMemoryActiveCalls,
  };

  const blockingReasons: DeployBlockingReason[] = [];
  if (!livekitReachable) blockingReasons.push("livekit_unreachable");
  if (counts.livekitRooms > 0) blockingReasons.push("livekit_active_rooms");
  if (counts.livekitRecordings > 0) blockingReasons.push("livekit_active_recordings");
  if (counts.activeRecordings > 0) blockingReasons.push("db_active_recordings");
  if (counts.ringingCalls > 0) blockingReasons.push("ringing_calls");
  if (counts.waitingLobby > 0) blockingReasons.push("waiting_lobby");
  if (counts.activeAiSessions > 0) blockingReasons.push("active_ai_sessions");
  if (counts.inMemoryActiveCalls > 0) blockingReasons.push("in_memory_active_calls");

  return {
    safeToDeploy: blockingReasons.length === 0,
    livekitReachable,
    blockingReasons,
    summary: buildSummary(blockingReasons, counts),
    counts,
    rooms: activeRooms,
    checkedAt: now.toISOString(),
  };
}
