import { randomBytes } from "node:crypto";
import type {
  CallInviteDTO,
  ExchangeNotifyMode,
  JoinMeetingResponse,
  MeetingAccessPolicy,
  MeetingAccessUserDTO,
  MeetingParticipantDTO,
  MeetingParticipantRole,
  MeetingSummary,
  ServerToClientEvents,
  TranscriptUtteranceDTO,
} from "@lsm/shared";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  attachments,
  breakoutRooms,
  breakoutSessions,
  callInvites,
  callSessions,
  conversationMembers,
  conversations,
  exchangeMeetingLinks,
  meetingParticipants,
  recordings,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import {
  type AppSocketServer,
  clearCallPresence,
  getSocketServer,
  hasActiveCallSockets,
  isUserInActiveCall,
} from "../realtime/socket.js";
import {
  dispatchCallEndedWebhooks,
  enqueueAndDispatchAgentWebhook,
  sendAgentWebhook,
} from "./ai-connector.js";
import { recordAuditLog } from "./audit.js";
import { signGuestToken, type UserTokenPayload } from "./auth.js";
import { cleanupBreakoutsForEndedMeeting } from "./breakout-rooms.js";
import { deleteMeetingFromExchangeForAllLinks } from "./exchange-sync.js";
import {
  createLivekitParticipantToken,
  deleteLivekitRoom,
  listLivekitParticipants,
  removeLivekitParticipant,
  stopMeetingRecording,
} from "./livekit.js";
import { enrichCallSummariesWithArtifactsAndMeta } from "./meeting-artifacts-meta.js";
import { toParticipantDto } from "./meeting-participants-helper.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import {
  emitMeetingUpdatedForParticipants,
  isRecordingStopping,
  listActiveSessionRecordings,
  stopAndFinalizeRecording,
} from "./recording-control.js";
import { deleteObjectFromS3 } from "./s3.js";
import { ABANDONED_VIDEO_CHAT_MS, reapStaleCallsAndInvites } from "./stale-call-cleanup.js";
import {
  createAndEmitUserNotification,
  createAndEmitUserNotificationsBatch,
  postSystemMessage,
} from "./system-message.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";
import { sendCallEndedPush, sendCallMissedPush, startIncomingCallPushPulse } from "./web-push.js";

export const MISSED_CALL_TIMEOUT_MS = 40_000;
export const missedTimers = new Map<string, NodeJS.Timeout>();
const inviteMissedTimers = new Map<string, NodeJS.Timeout>();
const CALL_WITH_VIDEO_MAX = 2_000;
export const callWithVideoMap = new Map<string, boolean>();

export function setCallWithVideo(callId: string, withVideo: boolean): void {
  callWithVideoMap.delete(callId);
  callWithVideoMap.set(callId, withVideo);
  while (callWithVideoMap.size > CALL_WITH_VIDEO_MAX) {
    const oldest = callWithVideoMap.keys().next().value;
    if (!oldest) break;
    callWithVideoMap.delete(oldest);
  }
}

const clearTimerEntry = (map: Map<string, NodeJS.Timeout>, id: string) => {
  const t = map.get(id);
  if (t) {
    clearTimeout(t);
    map.delete(id);
  }
};
const meetingEndedCleanupHooks = new Set<(meetingId: string) => void>();
export function registerMeetingEndedCleanupHook(hook: (meetingId: string) => void): void {
  meetingEndedCleanupHooks.add(hook);
}
export const clearMissedTimer = (callId: string) => clearTimerEntry(missedTimers, callId);
export const clearInviteMissedTimer = (inviteId: string) =>
  clearTimerEntry(inviteMissedTimers, inviteId);
export const invitePulseKey = (inviteId: string) => `invite:${inviteId}`;

function emitToRoomsWithServer<E extends keyof ServerToClientEvents>(
  io: AppSocketServer | null,
  rooms: string[],
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
): void {
  if (!io || rooms.length === 0) return;
  let b = io.to(rooms[0]!);
  for (let i = 1; i < rooms.length; i += 1) b = b.to(rooms[i]!);
  b.emit(event, ...args);
}
export const emitToRooms = <E extends keyof ServerToClientEvents>(
  rooms: string[],
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => emitToRoomsWithServer(getSocketServer(), rooms, event, ...args);

export function emitMeetingEventToUsers(
  userIds: Iterable<string>,
  event: "meeting:updated" | "meeting:deleted",
  meetingId: string,
): void {
  const io = getSocketServer();
  if (!io) return;
  const seen = new Set<string>();
  for (const uid of userIds) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    io.to(`user:${uid}`).emit(event, { meetingId });
  }
}

const NORMAL_BATCH_FLUSH_MS = 2_500;
const NORMAL_BATCH_MAX = 12;
interface PendingNormalBatch {
  webhookUrl: string;
  webhookSecret: string;
  sessionId: string;
  meetingId: string;
  conversationId: string;
  utterances: TranscriptUtteranceDTO[];
  timer: ReturnType<typeof setTimeout> | null;
}
const pendingNormalBatches = new Map<string, PendingNormalBatch>();
const directFollowUpUntilByMeeting = new Map<string, number>();
const sessionSpeechStartedAt = new Map<
  string,
  { startedAt: number; priority: "direct" | "heartbeat" }
>();

export function markSessionSpeechStarted(
  sessionId: string,
  priority: "direct" | "heartbeat" = "direct",
): void {
  sessionSpeechStartedAt.set(sessionId, { startedAt: Date.now(), priority });
  if (sessionSpeechStartedAt.size > 500) {
    const oldest = sessionSpeechStartedAt.keys().next().value;
    if (oldest) sessionSpeechStartedAt.delete(oldest);
  }
}
export function isSessionPastBargeInGraceWindow(sessionId: string, nowMs = Date.now()): boolean {
  const rec = sessionSpeechStartedAt.get(sessionId);
  return !rec || nowMs - rec.startedAt >= (rec.priority === "heartbeat" ? 450 : 900);
}
export function markMeetingDirectFollowUpWindow(meetingId: string, ttlMs = 11_000): void {
  directFollowUpUntilByMeeting.set(meetingId, Date.now() + Math.max(1_000, ttlMs));
  if (directFollowUpUntilByMeeting.size > 500) {
    const now = Date.now();
    for (const [k, v] of directFollowUpUntilByMeeting)
      if (v <= now) directFollowUpUntilByMeeting.delete(k);
  }
}
export function isMeetingInDirectFollowUpWindow(meetingId: string): boolean {
  const until = directFollowUpUntilByMeeting.get(meetingId);
  if (!until) return false;
  if (Date.now() > until) {
    directFollowUpUntilByMeeting.delete(meetingId);
    return false;
  }
  return true;
}

function takeNormalBatch(sessionId: string): PendingNormalBatch | null {
  const existing = pendingNormalBatches.get(sessionId);
  if (!existing) return null;
  if (existing.timer) {
    clearTimeout(existing.timer);
    existing.timer = null;
  }
  pendingNormalBatches.delete(sessionId);
  return existing;
}
export const drainPendingNormalBatch = (sessionId: string): TranscriptUtteranceDTO[] =>
  takeNormalBatch(sessionId)?.utterances ?? [];

export function flushPendingNormalBatch(sessionId: string): void {
  const ex = takeNormalBatch(sessionId);
  if (!ex || ex.utterances.length === 0) return;
  void sendAgentWebhook({
    webhookUrl: ex.webhookUrl,
    webhookSecret: ex.webhookSecret,
    pathSuffix: "/events",
    payload: {
      event: "transcript.utterance_batch",
      timestamp: new Date().toISOString(),
      sessionId: ex.sessionId,
      meetingId: ex.meetingId,
      conversationId: ex.conversationId,
      utterances: ex.utterances,
    },
  }).catch(() => {});
}

export function enqueueNormalUtteranceForBatch(params: {
  webhookUrl: string;
  webhookSecret: string;
  sessionId: string;
  meetingId: string;
  conversationId: string;
  utterance: TranscriptUtteranceDTO;
}): void {
  let batch = pendingNormalBatches.get(params.sessionId);
  if (!batch) {
    if (pendingNormalBatches.size >= 500) {
      const oldest = pendingNormalBatches.keys().next().value;
      if (oldest) flushPendingNormalBatch(oldest);
    }
    batch = {
      webhookUrl: params.webhookUrl,
      webhookSecret: params.webhookSecret,
      sessionId: params.sessionId,
      meetingId: params.meetingId,
      conversationId: params.conversationId,
      utterances: [],
      timer: null,
    };
    pendingNormalBatches.set(params.sessionId, batch);
  }
  batch.utterances.push(params.utterance);
  if (batch.utterances.length >= NORMAL_BATCH_MAX) {
    flushPendingNormalBatch(params.sessionId);
    return;
  }
  if (!batch.timer) {
    batch.timer = setTimeout(
      () => flushPendingNormalBatch(params.sessionId),
      NORMAL_BATCH_FLUSH_MS,
    );
    batch.timer.unref?.();
  }
}

let staleCallReaperTimer: NodeJS.Timeout | null = null;
let staleCallScheduledReapAtMs: number | null = null;
let staleCallReaperStopped = false;

function armStaleCallReaperAt(reapAtMs: number): void {
  if (staleCallReaperStopped) return;
  if (
    staleCallReaperTimer &&
    staleCallScheduledReapAtMs !== null &&
    staleCallScheduledReapAtMs <= reapAtMs
  )
    return;
  if (staleCallReaperTimer) {
    clearTimeout(staleCallReaperTimer);
    staleCallReaperTimer = null;
  }
  staleCallScheduledReapAtMs = reapAtMs;
  const delayMs = Math.max(0, Math.min(reapAtMs - Date.now() + 50, 2_147_483_647));
  staleCallReaperTimer = setTimeout(() => {
    staleCallReaperTimer = null;
    staleCallScheduledReapAtMs = null;
    void reapStaleRingingCalls();
  }, delayMs);
  staleCallReaperTimer.unref?.();
}

export function nudgeStaleCallReaper(createdAt?: Date | null): void {
  if (staleCallReaperStopped) return;
  const timeoutMs = MISSED_CALL_TIMEOUT_MS + 10_000;
  if (createdAt) armStaleCallReaperAt(createdAt.getTime() + timeoutMs);
  else void scheduleNextStaleCallReap();
}

async function scheduleNextStaleCallReap(): Promise<void> {
  if (staleCallReaperStopped) return;
  try {
    const res = await db.execute(
      sql`SELECT (SELECT min(created_at) FROM call_sessions WHERE kind = 'direct_call' AND status = 'ringing') AS next_call, (SELECT min(created_at) FROM call_invites WHERE status = 'ringing') AS next_invite, (SELECT min(started_at) FROM conversation_video_chats WHERE status = 'active') AS next_video_chat`,
    );
    const row = (res.rows[0] ?? {}) as {
      next_call?: unknown;
      next_invite?: unknown;
      next_video_chat?: unknown;
    };
    const toMs = (v: unknown) => (v ? new Date(String(v)).getTime() : NaN);
    const dueTimes = [toMs(row.next_call), toMs(row.next_invite)]
      .filter((ms) => Number.isFinite(ms))
      .map((ms) => ms + MISSED_CALL_TIMEOUT_MS + 10_000);
    const videoChatMs = toMs(row.next_video_chat);
    // Active video chats are re-checked at most once per minute until they are abandoned.
    if (Number.isFinite(videoChatMs))
      dueTimes.push(Math.max(videoChatMs + ABANDONED_VIDEO_CHAT_MS, Date.now() + 60_000));
    if (dueTimes.length === 0) return;
    armStaleCallReaperAt(Math.min(...dueTimes));
  } catch {
    /* ignore startup/transient error */
  }
}

async function reapStaleRingingCalls(): Promise<void> {
  if (staleCallReaperStopped) return;
  const cutoff = new Date(Date.now() - MISSED_CALL_TIMEOUT_MS - 10_000);
  try {
    await reapStaleCallsAndInvites(cutoff, {
      clearMissedTimer,
      clearInviteMissedTimer,
      deleteCallWithVideo: (callId) => callWithVideoMap.delete(callId),
    });
  } catch {
    /* ignore startup/transient error */
  } finally {
    await scheduleNextStaleCallReap();
  }
}

export function startStaleCallReaper(): void {
  staleCallReaperStopped = false;
  void scheduleNextStaleCallReap();
}

export function stopMeetingOpsTimers(): void {
  staleCallReaperStopped = true;
  if (staleCallReaperTimer) {
    clearTimeout(staleCallReaperTimer);
    staleCallReaperTimer = null;
    staleCallScheduledReapAtMs = null;
  }
  for (const t of missedTimers.values()) clearTimeout(t);
  missedTimers.clear();
  for (const t of inviteMissedTimers.values()) clearTimeout(t);
  inviteMissedTimers.clear();
  for (const b of pendingNormalBatches.values()) if (b.timer) clearTimeout(b.timer);
  pendingNormalBatches.clear();
}

export const isMeetingHostOrAdmin = (
  auth: UserTokenPayload,
  meeting: { createdById: string | null },
): boolean =>
  auth.role === "admin" || (Boolean(meeting.createdById) && meeting.createdById === auth.sub);

export async function canManageCallAgent(
  auth: UserTokenPayload,
  callSession: Pick<
    typeof callSessions.$inferSelect,
    "id" | "kind" | "conversationId" | "createdById"
  >,
): Promise<boolean> {
  if (callSession.kind === "meeting") return isMeetingHostOrAdmin(auth, callSession);
  if (callSession.kind !== "direct_call" || auth.role === "guest") return false;
  if (isMeetingHostOrAdmin(auth, callSession)) return true;
  const [[participantRow], [conversationRow], [memberRow]] = await Promise.all([
    db
      .select({ id: meetingParticipants.id })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, callSession.id),
          eq(meetingParticipants.userId, auth.sub),
        ),
      )
      .limit(1),
    db
      .select({ type: conversations.type })
      .from(conversations)
      .where(eq(conversations.id, callSession.conversationId))
      .limit(1),
    db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, callSession.conversationId),
          eq(conversationMembers.userId, auth.sub),
        ),
      )
      .limit(1),
  ]);
  return Boolean(participantRow || (conversationRow?.type === "dm" && memberRow));
}

export function evaluateArtifactAccess(params: {
  viewer: UserTokenPayload | null | undefined;
  meeting: Pick<typeof callSessions.$inferSelect, "createdById">;
  policy: MeetingAccessPolicy;
  selectedUserIds: string[];
  participantUserIds: Set<string>;
  conversationMemberIds: Set<string>;
}): boolean {
  const { viewer, meeting, policy, selectedUserIds, participantUserIds, conversationMemberIds } =
    params;
  if (!viewer || viewer.role === "guest") return false;
  if (viewer.role === "admin" || (meeting.createdById && meeting.createdById === viewer.sub))
    return true;
  if (policy === "organizer_only") return false;
  if (policy === "all_employees") return true;
  if (policy === "participants")
    return participantUserIds.has(viewer.sub) || conversationMemberIds.has(viewer.sub);
  return selectedUserIds.includes(viewer.sub);
}

export async function listMeetingParticipantsDto(
  callSessionId: string,
): Promise<MeetingParticipantDTO[]> {
  const rows = await db
    .select({
      userId: meetingParticipants.userId,
      role: meetingParticipants.role,
      rsvpStatus: meetingParticipants.rsvpStatus,
      isOptional: meetingParticipants.isOptional,
      displayName: users.displayName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      tags: users.tags,
    })
    .from(meetingParticipants)
    .innerJoin(users, eq(meetingParticipants.userId, users.id))
    .where(eq(meetingParticipants.callSessionId, callSessionId))
    .orderBy(asc(meetingParticipants.addedAt));
  return rows.map(toParticipantDto);
}

export async function buildCallSummariesBatch(
  rows: Array<typeof callSessions.$inferSelect>,
  viewer?: UserTokenPayload | null,
): Promise<MeetingSummary[]> {
  if (rows.length === 0) return [];
  const sessionIds = Array.from(new Set(rows.map((r) => r.id)));
  const conversationIds = Array.from(new Set(rows.map((r) => r.conversationId)));
  const hasDirectCalls = rows.some((r) => r.kind === "direct_call");
  const accessLookupIds = Array.from(
    new Set(
      rows.flatMap((r) => [
        ...(Array.isArray(r.recordingAccessUserIds) ? r.recordingAccessUserIds : []),
        ...(Array.isArray(r.transcriptAccessUserIds) ? r.transcriptAccessUserIds : []),
        ...(r.createdById ? [r.createdById] : []),
      ]),
    ),
  );

  const [activeRecRows, activeAgentRows, participantRows, memberRows, lookupUsers, exchangeLinks] =
    await Promise.all([
      db
        .select()
        .from(recordings)
        .where(
          and(
            inArray(recordings.callSessionId, sessionIds),
            inArray(recordings.status, ["starting", "active"]),
          ),
        )
        .orderBy(desc(recordings.createdAt)),
      db
        .select({
          callSessionId: aiAgentSessions.callSessionId,
          sessionId: aiAgentSessions.id,
          agentId: aiAgentSessions.agentId,
          mode: aiAgentSessions.mode,
          status: aiAgentSessions.status,
          displayName: aiAgents.displayName,
        })
        .from(aiAgentSessions)
        .innerJoin(aiAgents, eq(aiAgentSessions.agentId, aiAgents.id))
        .where(
          and(
            inArray(aiAgentSessions.callSessionId, sessionIds),
            inArray(aiAgentSessions.status, [
              "requested",
              "joining",
              "listening",
              "thinking",
              "waiting_for_silence",
              "speaking",
              "summarizing",
            ]),
          ),
        )
        .orderBy(desc(aiAgentSessions.createdAt)),
      db
        .select({
          callSessionId: meetingParticipants.callSessionId,
          userId: meetingParticipants.userId,
          role: meetingParticipants.role,
          rsvpStatus: meetingParticipants.rsvpStatus,
          isOptional: meetingParticipants.isOptional,
          displayName: users.displayName,
          email: users.email,
          avatarUrl: users.avatarUrl,
          tags: users.tags,
        })
        .from(meetingParticipants)
        .innerJoin(users, eq(meetingParticipants.userId, users.id))
        .where(inArray(meetingParticipants.callSessionId, sessionIds))
        .orderBy(asc(meetingParticipants.addedAt)),
      hasDirectCalls
        ? db
            .select({
              conversationId: conversationMembers.conversationId,
              userId: conversationMembers.userId,
              role: conversationMembers.role,
              displayName: users.displayName,
              email: users.email,
              avatarUrl: users.avatarUrl,
              tags: users.tags,
            })
            .from(conversationMembers)
            .innerJoin(users, eq(conversationMembers.userId, users.id))
            .where(inArray(conversationMembers.conversationId, conversationIds))
            .orderBy(asc(conversationMembers.joinedAt))
        : db
            .select({
              conversationId: conversationMembers.conversationId,
              userId: conversationMembers.userId,
            })
            .from(conversationMembers)
            .where(inArray(conversationMembers.conversationId, conversationIds)),
      accessLookupIds.length > 0
        ? db
            .select({ id: users.id, displayName: users.displayName, email: users.email })
            .from(users)
            .where(inArray(users.id, accessLookupIds))
        : Promise.resolve([]),
      viewer
        ? db
            .select({
              callSessionId: exchangeMeetingLinks.callSessionId,
              syncStatus: exchangeMeetingLinks.syncStatus,
            })
            .from(exchangeMeetingLinks)
            .where(
              and(
                inArray(exchangeMeetingLinks.callSessionId, sessionIds),
                eq(exchangeMeetingLinks.userId, viewer.sub),
              ),
            )
        : Promise.resolve([]),
    ]);

  const activeRecBySession = new Map<string, (typeof activeRecRows)[number]>();
  for (const r of activeRecRows)
    if (!isRecordingStopping(r.id) && !activeRecBySession.has(r.callSessionId))
      activeRecBySession.set(r.callSessionId, r);
  const activeAgentBySession = new Map<string, NonNullable<MeetingSummary["activeAgentSession"]>>();
  for (const a of activeAgentRows)
    if (!activeAgentBySession.has(a.callSessionId))
      activeAgentBySession.set(a.callSessionId, {
        sessionId: a.sessionId,
        agentId: a.agentId,
        mode: a.mode,
        status: a.status,
        displayName: a.displayName,
      });

  const participantsBySession = new Map<string, MeetingParticipantDTO[]>();
  for (const p of participantRows) {
    const l = participantsBySession.get(p.callSessionId) ?? [];
    l.push(toParticipantDto(p));
    participantsBySession.set(p.callSessionId, l);
  }

  const memberIdsByConv = new Map<string, Set<string>>();
  const memberDetailsByConv = new Map<string, Array<(typeof memberRows)[number]>>();
  for (const m of memberRows) {
    let set = memberIdsByConv.get(m.conversationId);
    if (!set) {
      set = new Set<string>();
      memberIdsByConv.set(m.conversationId, set);
    }
    set.add(m.userId);
    const l = memberDetailsByConv.get(m.conversationId) ?? [];
    l.push(m);
    memberDetailsByConv.set(m.conversationId, l);
  }
  const userById = new Map(lookupUsers.map((u) => [u.id, u]));
  const exchangeStatusBySession = new Map(
    exchangeLinks.map((l) => [l.callSessionId, l.syncStatus]),
  );

  const summaries: MeetingSummary[] = await Promise.all(
    rows.map(async (row): Promise<MeetingSummary> => {
      const recAccessIds = Array.isArray(row.recordingAccessUserIds)
        ? row.recordingAccessUserIds
        : [];
      const transAccessIds = Array.isArray(row.transcriptAccessUserIds)
        ? row.transcriptAccessUserIds
        : [];
      const activeRec = activeRecBySession.get(row.id);
      const rawParticipants = participantsBySession.get(row.id) ?? [];
      const conversationMemberIds = memberIdsByConv.get(row.conversationId) ?? new Set<string>();

      let participants = rawParticipants;
      if (row.kind === "direct_call") {
        const byUid = new Map(rawParticipants.map((p) => [p.userId, { ...p }]));
        for (const m of memberDetailsByConv.get(row.conversationId) ?? []) {
          const convRole = "role" in m ? m.role : "member";
          const callRole: MeetingParticipantRole =
            convRole === "owner" || convRole === "admin" || row.createdById === m.userId
              ? "organizer"
              : convRole === "moderator"
                ? "moderator"
                : "participant";
          const ex = byUid.get(m.userId);
          if (!ex && "displayName" in m)
            byUid.set(
              m.userId,
              toParticipantDto({
                userId: m.userId,
                displayName: m.displayName,
                email: m.email,
                avatarUrl: m.avatarUrl,
                role: callRole,
                rsvpStatus: "accepted",
                tags: m.tags,
              }),
            );
          else if (ex && ex.role === "participant" && callRole !== "participant")
            ex.role = callRole;
        }
        participants = Array.from(byUid.values());
      }

      const participantUserIds = new Set(participants.map((p) => p.userId));
      const toAccessUsers = (ids: string[]): MeetingAccessUserDTO[] =>
        ids
          .map((uid) => userById.get(uid))
          .filter((u): u is { id: string; displayName: string; email: string | null } => Boolean(u))
          .map((u) => ({ userId: u.id, displayName: u.displayName, email: u.email }));
      const myParticipantRow = viewer
        ? participants.find((p) => p.userId === viewer.sub)
        : undefined;
      let isOrganizer = false;
      let isModerator = false;
      let canModerate = false;
      if (viewer && viewer.role !== "guest" && viewer.role !== "ai_agent") {
        if (
          viewer.role === "admin" ||
          (Boolean(row.createdById) && row.createdById === viewer.sub)
        ) {
          isOrganizer = true;
        } else {
          const myMember =
            row.kind === "direct_call"
              ? (memberDetailsByConv.get(row.conversationId) ?? []).find(
                  (m) => m.userId === viewer.sub,
                )
              : undefined;
          const memberRole = myMember && "role" in myMember ? myMember.role : undefined;
          const partRole = myParticipantRow?.role;
          isOrganizer =
            partRole === "organizer" ||
            (row.kind === "direct_call" && (memberRole === "owner" || memberRole === "admin"));
          isModerator =
            !isOrganizer &&
            (partRole === "moderator" ||
              (row.kind === "direct_call" && memberRole === "moderator"));
        }
        canModerate = isOrganizer || isModerator;
      }

      return {
        id: row.id,
        conversationId: row.conversationId,
        title: row.title,
        description: row.description ?? null,
        inviteSlug: row.inviteSlug,
        livekitRoomName: row.livekitRoomName,
        status: row.status,
        scheduledAt: toIsoOrNull(row.scheduledAt),
        durationMinutes: row.durationMinutes,
        timezone: row.timezone,
        recurrence: row.recurrence ?? null,
        allowExternalGuests: row.allowExternalGuests,
        lobbyEnabled: row.lobbyEnabled,
        breakoutRoomsEnabled: row.breakoutRoomsEnabled,
        recordingMode: row.recordingMode,
        recordingLayout: row.recordingLayout === "speaker" ? "speaker" : "smart",
        autoStartRecording: row.autoStartRecording,
        autoGenerateSummary: row.autoGenerateSummary,
        sendSummaryByEmail: row.sendSummaryByEmail,
        recordingAccess: row.recordingAccess,
        recordingAccessUserIds: recAccessIds,
        recordingAccessUsers: toAccessUsers(recAccessIds),
        transcriptAccess: row.transcriptAccess,
        transcriptAccessUserIds: transAccessIds,
        transcriptAccessUsers: toAccessUsers(transAccessIds),
        participants,
        externalAttendeeEmails: Array.isArray(row.externalAttendeeEmails)
          ? row.externalAttendeeEmails
          : [],
        optionalExternalAttendeeEmails: Array.isArray(row.optionalExternalAttendeeEmails)
          ? row.optionalExternalAttendeeEmails
          : [],
        organizerName:
          participants.find((p) => p.role === "organizer")?.displayName ??
          (row.createdById ? (userById.get(row.createdById)?.displayName ?? null) : null),
        createdById: row.createdById,
        createdAt: toIso(row.createdAt),
        isOrganizer,
        isModerator,
        canModerate,
        isParticipant: Boolean(
          viewer &&
            ((row.createdById && row.createdById === viewer.sub) ||
              participantUserIds.has(viewer.sub) ||
              conversationMemberIds.has(viewer.sub)),
        ),
        myRsvpStatus: myParticipantRow?.rsvpStatus ?? null,
        canAccessRecordings: evaluateArtifactAccess({
          viewer,
          meeting: row,
          policy: row.recordingAccess,
          selectedUserIds: recAccessIds,
          participantUserIds,
          conversationMemberIds,
        }),
        canAccessTranscript: evaluateArtifactAccess({
          viewer,
          meeting: row,
          policy: row.transcriptAccess,
          selectedUserIds: transAccessIds,
          participantUserIds,
          conversationMemberIds,
        }),
        exchangeSynced: exchangeStatusBySession.get(row.id) === "synced",
        activeRecordingId: activeRec?.id ?? null,
        activeRecordingMode: activeRec?.mode ?? null,
        activeRecordingLayout: activeRec
          ? activeRec.layout === "speaker"
            ? "speaker"
            : "smart"
          : null,
        activeAgentSession: activeAgentBySession.get(row.id) ?? null,
      };
    }),
  );
  return enrichCallSummariesWithArtifactsAndMeta(summaries, rows, viewer);
}

export const buildMeetingSummary = async (
  row: typeof callSessions.$inferSelect,
  viewer?: UserTokenPayload | null,
): Promise<MeetingSummary> => (await buildCallSummariesBatch([row], viewer))[0]!;

export async function issueGuestJoinSession(
  meeting: typeof callSessions.$inferSelect,
  rawDisplayName: string,
  existingIdentity?: string,
): Promise<JoinMeetingResponse> {
  const guestIdentity = existingIdentity || `guest:${randomBytes(6).toString("hex")}`;
  const trimmed = rawDisplayName.trim();
  const displayName = trimmed.endsWith(" (Гость)") ? trimmed : `${trimmed} (Гость)`;
  const [lkToken, chatToken, summary] = await Promise.all([
    createLivekitParticipantToken({
      roomName: meeting.livekitRoomName,
      identity: guestIdentity,
      name: displayName,
      isExternal: true,
    }),
    signGuestToken({
      identity: guestIdentity,
      displayName,
      meetingId: meeting.id,
      conversationId: meeting.conversationId,
    }),
    buildMeetingSummary(meeting, null),
  ]);
  return {
    meeting: summary,
    livekit: { url: env.LIVEKIT_PUBLIC_URL, roomName: meeting.livekitRoomName, token: lkToken },
    chatToken,
    participant: { identity: guestIdentity, displayName, isExternal: true },
  };
}

export async function isMeetingCurrentlyLive(
  meetingId: string,
  livekitRoomName?: string,
): Promise<boolean> {
  if (hasActiveCallSockets(meetingId)) return true;
  let roomName = livekitRoomName;
  if (!roomName)
    roomName = (
      await db
        .select({ livekitRoomName: callSessions.livekitRoomName })
        .from(callSessions)
        .where(eq(callSessions.id, meetingId))
        .limit(1)
    )[0]?.livekitRoomName;
  const hasHuman = async (rn: string) =>
    (await listLivekitParticipants(rn).catch(() => [])).some(
      (p) => !p.isAiAgent && !p.identity.startsWith("agent:"),
    );
  if (roomName && (await hasHuman(roomName))) return true;
  try {
    const openBreakouts = await db
      .select({ livekitRoomName: breakoutRooms.livekitRoomName })
      .from(breakoutRooms)
      .innerJoin(breakoutSessions, eq(breakoutRooms.breakoutSessionId, breakoutSessions.id))
      .where(
        and(
          eq(breakoutSessions.callSessionId, meetingId),
          inArray(breakoutSessions.status, ["open", "closing"]),
        ),
      );
    for (const r of openBreakouts) if (await hasHuman(r.livekitRoomName)) return true;
  } catch {
    /* ignore transient lookup failure */
  }
  return false;
}

export async function hydrateCallInvites(
  rows: (typeof callInvites.$inferSelect)[],
): Promise<CallInviteDTO[]> {
  if (rows.length === 0) return [];
  const userIds = Array.from(
    new Set(rows.flatMap((r) => [r.inviterId, r.inviteeId]).filter(Boolean)),
  );
  const userRows =
    userIds.length > 0
      ? await db
          .select({ id: users.id, displayName: users.displayName, email: users.email })
          .from(users)
          .where(inArray(users.id, userIds))
      : [];
  const map = new Map(userRows.map((u) => [u.id, u]));
  return rows.map((r) => ({
    id: r.id,
    callSessionId: r.callSessionId,
    inviterId: r.inviterId,
    inviterName: map.get(r.inviterId)?.displayName ?? "Коллега",
    inviteeId: r.inviteeId,
    inviteeName: map.get(r.inviteeId)?.displayName ?? "Сотрудник",
    inviteeEmail: map.get(r.inviteeId)?.email ?? null,
    withVideo: r.withVideo,
    status: r.status,
    createdAt: toIso(r.createdAt),
    respondedAt: toIsoOrNull(r.respondedAt),
  }));
}

export function emitCallInviteUpdated(
  call: Pick<typeof callSessions.$inferSelect, "id" | "conversationId">,
  invite: CallInviteDTO,
): void {
  emitToRooms(
    Array.from(
      new Set([
        `call:${call.id}`,
        `conversation:${call.conversationId}`,
        `user:${invite.inviterId}`,
        `user:${invite.inviteeId}`,
      ]),
    ),
    "call:invite_updated",
    { callSessionId: call.id, invite },
  );
}

async function handleMissedInviteTimeout(
  inviteId: string,
  call: Pick<typeof callSessions.$inferSelect, "id" | "conversationId" | "kind" | "title">,
  inviterName: string,
): Promise<void> {
  inviteMissedTimers.delete(inviteId);
  try {
    const [updated] = await db
      .update(callInvites)
      .set({ status: "missed", respondedAt: new Date() })
      .where(and(eq(callInvites.id, inviteId), eq(callInvites.status, "ringing")))
      .returning();
    if (!updated) return;
    const [dto] = await hydrateCallInvites([updated]);
    if (dto) emitCallInviteUpdated(call, dto);
    emitToRooms([`user:${updated.inviteeId}`], "call:ended", { callId: call.id, reason: "missed" });
    await createAndEmitUserNotification(getSocketServer(), {
      userId: updated.inviteeId,
      type: "missed_call",
      title: "Пропущенный звонок",
      body:
        call.kind === "meeting" && call.title?.trim()
          ? `${inviterName} звал(а) вас на встречу «${call.title.trim()}»`
          : `Пропущенный звонок от ${inviterName}`,
      payload: {
        callId: call.id,
        callerId: updated.inviterId,
        callerName: inviterName,
        conversationId: call.conversationId,
      },
    });
    void sendCallMissedPush({
      recipientUserIds: [updated.inviteeId],
      callId: call.id,
      conversationId: call.conversationId,
      callerName: inviterName,
      callKind: call.kind,
      conversationTitle: call.title,
      pulseKey: invitePulseKey(inviteId),
    });
  } catch {
    /* ignore background timeout errors */
  }
}

export interface DispatchMeetingCallInvitesInput {
  io?: AppSocketServer | null;
  call?: typeof callSessions.$inferSelect;
  callSessionId?: string;
  inviterId: string;
  inviterName?: string;
  targetUsers?: Array<{ id: string }>;
  targetUserIds?: string[];
  withVideo?: boolean;
  addToMeeting?: boolean;
}

export async function dispatchMeetingCallInvites(
  input: DispatchMeetingCallInvitesInput,
): Promise<CallInviteDTO[]> {
  const call =
    input.call ??
    (input.callSessionId
      ? (
          await db
            .select()
            .from(callSessions)
            .where(eq(callSessions.id, input.callSessionId))
            .limit(1)
        )[0]
      : undefined);
  if (!call || call.status === "ended") return [];
  const uniqueTargetIds = Array.from(
    new Set(
      [...(input.targetUsers ?? []).map((u) => u.id), ...(input.targetUserIds ?? [])].filter(
        (u) => Boolean(u) && u !== input.inviterId,
      ),
    ),
  );
  if (uniqueTargetIds.length === 0) return [];

  const [inviterRow] = await db
    .select({ displayName: users.displayName, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, input.inviterId))
    .limit(1);
  const inviterName = input.inviterName ?? inviterRow?.displayName ?? "Коллега";
  const withVideo = input.withVideo ?? callWithVideoMap.get(call.id) ?? true;
  const io = input.io ?? getSocketServer();
  const existingRinging = await db
    .select()
    .from(callInvites)
    .where(
      and(
        eq(callInvites.callSessionId, call.id),
        eq(callInvites.status, "ringing"),
        inArray(callInvites.inviteeId, uniqueTargetIds),
      ),
    );
  const existingByInvitee = new Map(existingRinging.map((r) => [r.inviteeId, r]));
  const existingRows = uniqueTargetIds.flatMap((id) =>
    existingByInvitee.has(id) ? [existingByInvitee.get(id)!] : [],
  );
  const newTargetIds = uniqueTargetIds.filter((id) => !existingByInvitee.has(id));

  let insertedRows: (typeof callInvites.$inferSelect)[] = [];
  if (newTargetIds.length > 0) {
    insertedRows = await db
      .insert(callInvites)
      .values(
        newTargetIds.map((inviteeId) => ({
          callSessionId: call.id,
          inviterId: input.inviterId,
          inviteeId,
          withVideo,
          status: "ringing" as const,
        })),
      )
      .returning();
    nudgeStaleCallReaper(insertedRows[0]?.createdAt);
    if ((input.addToMeeting ?? call.kind === "meeting") && call.kind === "meeting") {
      await Promise.all([
        db
          .insert(meetingParticipants)
          .values(
            newTargetIds.map((userId) => ({
              callSessionId: call.id,
              userId,
              role: "participant" as const,
              rsvpStatus: "pending" as const,
            })),
          )
          .onConflictDoNothing(),
        db
          .insert(conversationMembers)
          .values(
            newTargetIds.map((userId) => ({
              conversationId: call.conversationId,
              userId,
              role: "member" as const,
            })),
          )
          .onConflictDoNothing(),
      ]);
      emitToRoomsWithServer(
        io,
        [`meeting:${call.id}`, `conversation:${call.conversationId}`],
        "meeting:participants_updated",
        { meetingId: call.id, participants: await listMeetingParticipantsDto(call.id) },
      );
      for (const tid of newTargetIds)
        emitToRoomsWithServer(io, [`user:${tid}`], "meeting:updated", { meetingId: call.id });
    }
  }

  const dtos = await hydrateCallInvites([...existingRows, ...insertedRows]);
  const insertedIds = new Set(insertedRows.map((r) => r.id));
  const callTitle = call.title?.trim() || "Созвон";
  const callerAvatarUrl = ensureSignedAvatarUrl("user", input.inviterId, inviterRow?.avatarUrl);
  for (const dto of dtos) {
    if (!insertedIds.has(dto.id)) continue;
    clearInviteMissedTimer(dto.id);
    emitCallInviteUpdated(call, dto);
    emitToRoomsWithServer(io, [`user:${dto.inviteeId}`], "call:incoming", {
      callId: call.id,
      conversationId: call.conversationId,
      conversationTitle: callTitle,
      callerId: input.inviterId,
      callerName: inviterName,
      callerAvatarUrl,
      withVideo: dto.withVideo,
      callKind: call.kind,
      inviteId: dto.id,
      isCallWaiting: isUserInActiveCall(dto.inviteeId),
    });
    startIncomingCallPushPulse({
      callId: call.id,
      conversationId: call.conversationId,
      conversationTitle: callTitle,
      callerName: inviterName,
      withVideo: dto.withVideo,
      recipientUserIds: [dto.inviteeId],
      callKind: call.kind,
      pulseKey: invitePulseKey(dto.id),
    });
    const timer = setTimeout(
      () => void handleMissedInviteTimeout(dto.id, call, inviterName),
      MISSED_CALL_TIMEOUT_MS,
    );
    timer.unref();
    inviteMissedTimers.set(dto.id, timer);
  }
  return dtos;
}

export async function cancelAllRingingInvitesForCall(
  call: Pick<typeof callSessions.$inferSelect, "id" | "conversationId">,
): Promise<void> {
  const cancelled = await db
    .update(callInvites)
    .set({ status: "cancelled", respondedAt: new Date() })
    .where(and(eq(callInvites.callSessionId, call.id), eq(callInvites.status, "ringing")))
    .returning();
  if (cancelled.length === 0) return;
  for (const dto of await hydrateCallInvites(cancelled)) {
    clearInviteMissedTimer(dto.id);
    emitCallInviteUpdated(call, dto);
    emitToRooms([`user:${dto.inviteeId}`], "call:ended", { callId: call.id, reason: "cancelled" });
    void sendCallEndedPush([dto.inviteeId], call.id, call.conversationId, {
      pulseKey: invitePulseKey(dto.id),
    });
  }
}

export interface EndMeetingLifecycleParams {
  session: typeof callSessions.$inferSelect;
  reason: "host_ended" | "room_finished" | "call_ended";
  mode?: "end" | "delete";
  actor?: { id: string | null; name: string; role: string; ipAddress?: string };
  notifyMode?: ExchangeNotifyMode;
  deleteNotifyUserIds?: Iterable<string>;
  systemMessage?: string | null;
  systemMessageType?: "system" | "call_log";
  emitCallEndedToMembers?: string[];
  /** Drop-in group video chats: sockets refresh UIs live, so no offline "call ended" push. */
  skipOfflineCallEndedPush?: boolean;
  directCallReason?: "cancelled" | "ended";
  deleteRoom?: boolean;
  asyncTeardown?: boolean;
  auditAction?: string;
  auditSummary?: string;
  auditMetadata?: Record<string, unknown>;
}
export interface EndMeetingLifecycleResult {
  endedAt: Date;
  updatedSession: typeof callSessions.$inferSelect;
  webhooksDispatched: number;
  alreadyEnded: boolean;
}

export async function endMeetingLifecycle(
  params: EndMeetingLifecycleParams,
): Promise<EndMeetingLifecycleResult> {
  const { session, reason, mode = "end" } = params;
  const endedAt = new Date();
  const isDelete = mode === "delete";
  clearMissedTimer(session.id);
  callWithVideoMap.delete(session.id);
  directFollowUpUntilByMeeting.delete(session.id);
  clearCallPresence(session.id);
  for (const hook of meetingEndedCleanupHooks) hook(session.id);

  let updatedSession = session;
  let alreadyEnded = session.status === "ended";
  if (!isDelete) {
    const [updated] = await db
      .update(callSessions)
      .set({ status: "ended", endedAt, emptyRoomSince: null, pausedRecordingState: null })
      .where(
        session.kind === "direct_call"
          ? and(eq(callSessions.id, session.id), ne(callSessions.status, "ended"))
          : eq(callSessions.id, session.id),
      )
      .returning();
    if (!updated && session.kind === "direct_call")
      return { endedAt, updatedSession: session, webhooksDispatched: 0, alreadyEnded: true };
    if (updated) {
      updatedSession = updated;
      alreadyEnded = false;
    }
  }

  await cancelAllRingingInvitesForCall(session).catch(() => {});
  const activeSessions = await db
    .select({ session: aiAgentSessions, agent: aiAgents })
    .from(aiAgentSessions)
    .innerJoin(aiAgents, eq(aiAgentSessions.agentId, aiAgents.id))
    .where(
      and(
        eq(aiAgentSessions.callSessionId, session.id),
        ne(aiAgentSessions.status, "disconnected"),
      ),
    );
  for (const row of activeSessions) drainPendingNormalBatch(row.session.id);

  if (!isDelete) {
    await db
      .update(aiAgentSessions)
      .set({ status: "disconnected", endedAt })
      .where(
        and(
          eq(aiAgentSessions.callSessionId, session.id),
          ne(aiAgentSessions.status, "disconnected"),
        ),
      );
    for (const row of activeSessions) {
      getSocketServer()?.to(`conversation:${session.conversationId}`).emit("meeting:agent_status", {
        meetingId: session.id,
        sessionId: row.session.id,
        agentId: row.agent.id,
        displayName: row.agent.displayName,
        mode: row.session.mode,
        status: "disconnected",
      });
    }
  }

  const activeRecs = await listActiveSessionRecordings(session.id);
  if (isDelete) {
    const [allRecs, convAtts, convRow] = await Promise.all([
      db
        .select({ s3Key: recordings.s3Key })
        .from(recordings)
        .where(eq(recordings.callSessionId, session.id)),
      db
        .select({ s3Key: attachments.s3Key })
        .from(attachments)
        .where(eq(attachments.conversationId, session.conversationId)),
      db
        .select({ avatarS3Key: conversations.avatarS3Key })
        .from(conversations)
        .where(eq(conversations.id, session.conversationId))
        .limit(1),
    ]);
    for (const r of activeRecs) await stopMeetingRecording(r.egressId).catch(() => {});
    await cleanupBreakoutsForEndedMeeting(session.id).catch(() => {});
    for (const row of activeSessions) {
      await removeLivekitParticipant(session.livekitRoomName, row.session.livekitIdentity).catch(
        () => {},
      );
      await enqueueAndDispatchAgentWebhook({
        agentId: row.agent.id,
        callSessionId: null,
        pathSuffix: "/events",
        dedupeKey: `agent.session.terminated:${row.session.id}`,
        payload: {
          event: "agent.session.terminated",
          timestamp: endedAt.toISOString(),
          sessionId: row.session.id,
          meetingId: session.id,
          conversationId: session.conversationId,
          reason: "meeting_ended",
        },
      }).catch(() => {});
    }
    await deleteMeetingFromExchangeForAllLinks(session.id, params.notifyMode ?? "none");
    await db.delete(conversations).where(eq(conversations.id, session.conversationId));
    invalidateGlobalStorageUsageCache();

    const uniqueAttKeys = Array.from(new Set(convAtts.map((a) => a.s3Key)));
    const remaining =
      uniqueAttKeys.length > 0
        ? await db
            .select({ s3Key: attachments.s3Key })
            .from(attachments)
            .where(inArray(attachments.s3Key, uniqueAttKeys))
        : [];
    const stillRef = new Set(remaining.map((r) => r.s3Key));
    const keysToDelete = Array.from(
      new Set([
        ...allRecs.map((r) => r.s3Key),
        ...uniqueAttKeys.filter((k) => !stillRef.has(k)),
        ...(convRow[0]?.avatarS3Key ? [convRow[0].avatarS3Key] : []),
      ]),
    );
    if (keysToDelete.length > 0)
      await Promise.allSettled(keysToDelete.map((k) => deleteObjectFromS3(k)));

    const notifySet = new Set<string>(params.deleteNotifyUserIds ?? []);
    const io = getSocketServer();
    const notifyTargets = Array.from(notifySet).filter(
      (uid) => !params.actor?.id || uid !== params.actor.id,
    );
    if (notifyTargets.length > 0) {
      await createAndEmitUserNotificationsBatch(
        io,
        notifyTargets.map((userId) => ({
          userId,
          type: "meeting_deleted",
          title: "Встреча отменена",
          body: session.title,
          payload: { meetingId: session.id },
        })),
      );
    }
    emitMeetingEventToUsers(notifySet, "meeting:deleted", session.id);
    if (params.auditAction) {
      void recordAuditLog({
        actorId: params.actor?.id ?? null,
        actorName: params.actor?.name ?? "Система",
        actorRole: params.actor?.role ?? "system",
        action: params.auditAction,
        targetType: "meeting",
        targetId: session.id,
        summary: params.auditSummary ?? `Удалена встреча «${session.title}»`,
        ipAddress: params.actor?.ipAddress,
      });
    }
    return { endedAt, updatedSession, webhooksDispatched: 0, alreadyEnded };
  }

  if (params.systemMessage) {
    await postSystemMessage(session.conversationId, params.systemMessage, {
      type: params.systemMessageType ?? "system",
      notifyMembers: params.systemMessageType === "call_log",
    });
  }
  if (session.kind === "meeting") {
    emitToRooms(
      [`conversation:${session.conversationId}`, `meeting:${session.id}`],
      "meeting:room_updated",
      {
        meetingId: session.id,
        title: session.title,
        lobbyEnabled: session.lobbyEnabled,
        allowExternalGuests: session.allowExternalGuests,
        breakoutRoomsEnabled: session.breakoutRoomsEnabled,
        status: "ended",
      },
    );
  }
  void emitMeetingUpdatedForParticipants(session);
  if (params.emitCallEndedToMembers) {
    emitToRooms(
      [
        ...params.emitCallEndedToMembers.map((u) => `user:${u}`),
        `conversation:${session.conversationId}`,
      ],
      "call:ended",
      { callId: session.id, reason: params.directCallReason ?? "ended" },
    );
    if (!params.skipOfflineCallEndedPush)
      void sendCallEndedPush(params.emitCallEndedToMembers, session.id, session.conversationId);
  }

  let webhooksDispatched = 0;
  const runSlowTeardown = async (): Promise<void> => {
    await Promise.allSettled(
      activeSessions.map((r) =>
        removeLivekitParticipant(session.livekitRoomName, r.session.livekitIdentity),
      ),
    );
    for (const rec of activeRecs)
      if (!isRecordingStopping(rec.id))
        await stopAndFinalizeRecording({
          meeting: updatedSession,
          recording: rec,
          stoppedAt: endedAt,
        }).catch(() => {});
    await cleanupBreakoutsForEndedMeeting(session.id).catch(() => {});
    if (params.deleteRoom) await deleteLivekitRoom(session.livekitRoomName).catch(() => {});
    webhooksDispatched = await dispatchCallEndedWebhooks(updatedSession, reason).catch(() => 0);
  };
  if (params.asyncTeardown) void runSlowTeardown();
  else await runSlowTeardown();

  if (params.auditAction) {
    void recordAuditLog({
      actorId: params.actor?.id ?? null,
      actorName: params.actor?.name ?? "Система",
      actorRole: params.actor?.role ?? "system",
      action: params.auditAction,
      targetType: session.kind === "meeting" ? "meeting" : "call",
      targetId: session.id,
      summary: params.auditSummary ?? `Завершена встреча «${session.title}»`,
      metadata: params.asyncTeardown
        ? params.auditMetadata
        : { webhooksDispatched, ...(params.auditMetadata ?? {}) },
      ipAddress: params.actor?.ipAddress,
    });
  }
  return { endedAt, updatedSession, webhooksDispatched, alreadyEnded };
}
