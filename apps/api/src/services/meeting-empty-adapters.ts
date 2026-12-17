import type { RecordingLayout, RecordingMode } from "@lsm/shared";
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  breakoutRooms,
  breakoutSessions,
  callSessions,
  conversationMembers,
  meetingOccurrenceOverrides,
  recordings,
} from "../db/schema.js";
import type { PausedRecordingState } from "../db/schema-columns.js";
import { toOverrideDto } from "../lib/serializers.js";
import { clearCallPresence, getSocketServer } from "../realtime/socket.js";
import { enqueueAndDispatchAgentWebhook } from "./ai-connector.js";
import { recordAuditLog } from "./audit.js";
import { cleanupBreakoutsForEndedMeeting, hasActiveBreakoutSession } from "./breakout-rooms.js";
import { hasActiveGroupVideoChat, syncGroupVideoChatOnCallEnded } from "./group-video-chat.js";
import {
  deleteLivekitRoom,
  listLivekitParticipantsStrict,
  removeLivekitParticipant,
  startMeetingRecording,
} from "./livekit.js";
import { isHumanLivekitIdentity, maybeAutoStartMeetingRecording } from "./meeting-automation.js";
import {
  cancelAllRingingInvitesForCall,
  drainPendingNormalBatch,
  endMeetingLifecycle,
} from "./meeting-ops.js";
import { checkRecordingQuota } from "./quotas.js";
import {
  emitMeetingUpdatedForParticipants,
  isRecordingStopping,
  listActiveSessionRecordings,
  stopAndFinalizeRecording,
} from "./recording-control.js";
import { postSystemMessage } from "./system-message.js";

const RECORDING_RESUME_RETRY_DELAY_MS = 2_000;

export type EmptyLifecycleCallRow = typeof callSessions.$inferSelect;
export type EmptyLifecycleRecordingRow = typeof recordings.$inferSelect;

export type MeetingHumanPresence =
  | { status: "uncertain" }
  | { status: "occupied"; mainHumans: number; breakoutHumans: number }
  | { status: "empty" };

export interface EmptyMeetingLifecycleDeps {
  now: () => Date;
  loadMeeting: (meetingId: string) => Promise<EmptyLifecycleCallRow | null>;
  checkHumanPresence: (meeting: EmptyLifecycleCallRow) => Promise<MeetingHumanPresence>;
  listActiveRecordings: (meetingId: string) => Promise<EmptyLifecycleRecordingRow[]>;
  savePausedRecordingState: (
    meetingId: string,
    state: PausedRecordingState | null,
  ) => Promise<void>;
  consumePausedRecordingState: (meetingId: string) => Promise<PausedRecordingState | null>;
  markEmptySinceIfUnset: (meetingId: string, now: Date) => Promise<Date | null>;
  clearEmptySince: (meetingId: string) => Promise<void>;
  stopRecording: (input: {
    meeting: EmptyLifecycleCallRow;
    recording: EmptyLifecycleRecordingRow;
    stoppedAt: Date;
    immediateSystemMessage?: string;
    stoppingSystemMessage?: string;
  }) => Promise<void>;
  startRecording: (input: {
    meeting: EmptyLifecycleCallRow;
    mode: RecordingMode;
    layout: RecordingLayout;
    startedById: string | null;
  }) => Promise<{ started: boolean; recording?: EmptyLifecycleRecordingRow }>;
  autoStartRecording: (meeting: EmptyLifecycleCallRow) => Promise<unknown>;
  hasOpenBreakout: (meetingId: string) => Promise<boolean>;
  loadOccurrenceOverrides: (meetingId: string) => Promise<ReturnType<typeof toOverrideDto>[]>;
  endMeeting: (meeting: EmptyLifecycleCallRow) => Promise<void>;
  teardownIdleSession: (meeting: EmptyLifecycleCallRow) => Promise<void>;
  isRecordingStopping: (recordingId: string) => boolean;
  resumeRetryDelayMs: number;
}

function formatRecordingModeLabel(mode: RecordingMode, layout: RecordingLayout): string {
  if (mode === "audio_only") return "только звук";
  return layout === "speaker"
    ? "видео + звук (активный докладчик)"
    : "видео + звук (сетка + экран)";
}

async function defaultCheckHumanPresence(
  meeting: EmptyLifecycleCallRow,
): Promise<MeetingHumanPresence> {
  let mainRes: Awaited<ReturnType<typeof listLivekitParticipantsStrict>>;
  try {
    mainRes = await listLivekitParticipantsStrict(meeting.livekitRoomName);
  } catch (err) {
    console.warn(
      `[meeting-empty-lifecycle] LiveKit check failed for main room ${meeting.livekitRoomName}:`,
      err,
    );
    return { status: "uncertain" };
  }
  const mainHumans = mainRes.exists
    ? mainRes.participants.filter((p) => isHumanLivekitIdentity(p.identity)).length
    : 0;
  if (mainHumans > 0) return { status: "occupied", mainHumans, breakoutHumans: 0 };

  const openBreakouts = await db
    .select({ livekitRoomName: breakoutRooms.livekitRoomName })
    .from(breakoutRooms)
    .innerJoin(breakoutSessions, eq(breakoutRooms.breakoutSessionId, breakoutSessions.id))
    .where(
      and(
        eq(breakoutSessions.callSessionId, meeting.id),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    );

  let breakoutHumans = 0;
  for (const bo of openBreakouts) {
    try {
      const res = await listLivekitParticipantsStrict(bo.livekitRoomName);
      if (res.exists) {
        breakoutHumans += res.participants.filter((p) => isHumanLivekitIdentity(p.identity)).length;
      }
    } catch (err) {
      console.warn(
        `[meeting-empty-lifecycle] LiveKit check failed for breakout room ${bo.livekitRoomName}:`,
        err,
      );
      return { status: "uncertain" };
    }
    if (breakoutHumans > 0) return { status: "occupied", mainHumans: 0, breakoutHumans };
  }
  return { status: "empty" };
}

async function defaultStartResumedRecording(input: {
  meeting: EmptyLifecycleCallRow;
  mode: RecordingMode;
  layout: RecordingLayout;
  startedById: string | null;
}): Promise<{ started: boolean; recording?: EmptyLifecycleRecordingRow }> {
  const { meeting, mode, layout, startedById } = input;
  if (startedById) {
    const quota = await checkRecordingQuota({ userId: startedById, mode });
    if (!quota.ok) {
      await postSystemMessage(
        meeting.conversationId,
        `Автовозобновление записи не выполнено: ${quota.error}`,
      );
      return { started: false };
    }
  }
  const s3Key = `recordings/${meeting.id}/${Date.now()}.${mode === "audio_only" ? "mp3" : "mp4"}`;
  const { egressId } = await startMeetingRecording({
    roomName: meeting.livekitRoomName,
    s3Key,
    mode,
    layout,
  });
  const [rec] = await db
    .insert(recordings)
    .values({
      callSessionId: meeting.id,
      egressId,
      mode,
      layout,
      status: "active",
      s3Key,
      startedById,
    })
    .returning();
  if (!rec) return { started: false };

  getSocketServer()
    ?.to(`conversation:${meeting.conversationId}`)
    .to(`meeting:${meeting.id}`)
    .emit("meeting:recording", {
      meetingId: meeting.id,
      recordingId: rec.id,
      mode,
      layout: mode === "audio_only" ? null : layout,
      status: "active",
    });
  void emitMeetingUpdatedForParticipants(meeting);

  const modeLabel = formatRecordingModeLabel(mode, layout);
  await postSystemMessage(
    meeting.conversationId,
    `Участник вернулся — запись встречи (${modeLabel}) возобновлена.`,
  );
  void recordAuditLog({
    actorId: startedById,
    actorName: "Система",
    actorRole: "system",
    action: "meeting.recording_auto_resumed",
    targetType: "recording",
    targetId: rec.id,
    summary: `Автоматически возобновлена запись (${modeLabel}) встречи «${meeting.title}»`,
    metadata: { meetingId: meeting.id, mode, layout, s3Key },
  });
  return { started: true, recording: rec };
}

async function defaultEndMeetingOnEmptyTimeout(meeting: EmptyLifecycleCallRow): Promise<void> {
  const isDirect = meeting.kind === "direct_call";
  const isGroupVideoChat = isDirect && (await hasActiveGroupVideoChat(meeting.id));
  const memberIds = isDirect
    ? (
        await db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(eq(conversationMembers.conversationId, meeting.conversationId))
      ).map((r) => r.userId)
    : undefined;

  await endMeetingLifecycle({
    session: meeting,
    reason: "room_finished",
    mode: "end",
    systemMessage: isDirect
      ? undefined
      : "Встреча завершена автоматически: все участники вышли более 5 минут назад.",
    ...(isDirect
      ? {
          emitCallEndedToMembers: memberIds,
          skipOfflineCallEndedPush: isGroupVideoChat,
          directCallReason: meeting.status === "ringing" ? "cancelled" : "ended",
        }
      : {}),
    deleteRoom: true,
    actor: { id: null, name: "Система", role: "system" },
    auditAction: "meeting.ended",
    auditSummary: `Встреча «${meeting.title}» завершена автоматически (пустая комната 5 мин)`,
    auditMetadata: { reason: "empty_timeout" },
  });
  if (isDirect) await syncGroupVideoChatOnCallEnded(meeting.id, { postLog: true });
}

async function defaultTeardownIdleLiveSession(meeting: EmptyLifecycleCallRow): Promise<void> {
  const now = new Date();
  await db
    .update(callSessions)
    .set({ emptyRoomSince: null, pausedRecordingState: null })
    .where(eq(callSessions.id, meeting.id));

  clearCallPresence(meeting.id);
  await cancelAllRingingInvitesForCall(meeting).catch(() => {});

  const activeRecs = await listActiveSessionRecordings(meeting.id);
  for (const rec of activeRecs) {
    if (isRecordingStopping(rec.id)) continue;
    await stopAndFinalizeRecording({ meeting, recording: rec, stoppedAt: now }).catch(() => {});
  }

  const activeSessions = await db
    .select({ session: aiAgentSessions, agent: aiAgents })
    .from(aiAgentSessions)
    .innerJoin(aiAgents, eq(aiAgentSessions.agentId, aiAgents.id))
    .where(
      and(
        eq(aiAgentSessions.callSessionId, meeting.id),
        ne(aiAgentSessions.status, "disconnected"),
      ),
    );
  for (const row of activeSessions) drainPendingNormalBatch(row.session.id);

  if (activeSessions.length > 0) {
    await db
      .update(aiAgentSessions)
      .set({ status: "disconnected", endedAt: now })
      .where(
        and(
          eq(aiAgentSessions.callSessionId, meeting.id),
          ne(aiAgentSessions.status, "disconnected"),
        ),
      );
    for (const row of activeSessions) {
      getSocketServer()?.to(`conversation:${meeting.conversationId}`).emit("meeting:agent_status", {
        meetingId: meeting.id,
        sessionId: row.session.id,
        agentId: row.agent.id,
        displayName: row.agent.displayName,
        mode: row.session.mode,
        status: "disconnected",
      });
      await removeLivekitParticipant(meeting.livekitRoomName, row.session.livekitIdentity).catch(
        () => {},
      );
      await enqueueAndDispatchAgentWebhook({
        agentId: row.agent.id,
        callSessionId: meeting.id,
        pathSuffix: "/events",
        dedupeKey: `agent.session.terminated:${row.session.id}`,
        payload: {
          event: "agent.session.terminated",
          timestamp: now.toISOString(),
          sessionId: row.session.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          reason: "meeting_ended",
        },
      }).catch(() => {});
    }
  }

  await cleanupBreakoutsForEndedMeeting(meeting.id).catch(() => {});
  await deleteLivekitRoom(meeting.livekitRoomName).catch(() => {});
  void emitMeetingUpdatedForParticipants(meeting);
}

export function createDefaultEmptyMeetingDeps(): EmptyMeetingLifecycleDeps {
  return {
    now: () => new Date(),
    loadMeeting: async (meetingId) => {
      const [row] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, meetingId))
        .limit(1);
      return row ?? null;
    },
    checkHumanPresence: defaultCheckHumanPresence,
    listActiveRecordings: listActiveSessionRecordings,
    savePausedRecordingState: async (meetingId, state) => {
      await db
        .update(callSessions)
        .set({ pausedRecordingState: state })
        .where(eq(callSessions.id, meetingId));
    },
    consumePausedRecordingState: async (meetingId) => {
      const [row] = await db
        .select({ pausedRecordingState: callSessions.pausedRecordingState })
        .from(callSessions)
        .where(eq(callSessions.id, meetingId))
        .limit(1);
      if (!row?.pausedRecordingState) return null;
      const [cleared] = await db
        .update(callSessions)
        .set({ pausedRecordingState: null })
        .where(and(eq(callSessions.id, meetingId), isNotNull(callSessions.pausedRecordingState)))
        .returning({ id: callSessions.id });
      return cleared ? row.pausedRecordingState : null;
    },
    markEmptySinceIfUnset: async (meetingId, now) => {
      const [updated] = await db
        .update(callSessions)
        .set({
          emptyRoomSince: sql`COALESCE(${callSessions.emptyRoomSince}, ${now.toISOString()}::timestamptz)`,
        })
        .where(and(eq(callSessions.id, meetingId), ne(callSessions.status, "ended")))
        .returning({ emptyRoomSince: callSessions.emptyRoomSince });
      return updated?.emptyRoomSince ?? null;
    },
    clearEmptySince: async (meetingId) => {
      await db
        .update(callSessions)
        .set({ emptyRoomSince: null })
        .where(and(eq(callSessions.id, meetingId), isNotNull(callSessions.emptyRoomSince)));
    },
    stopRecording: async (input) => {
      await stopAndFinalizeRecording(input);
    },
    startRecording: defaultStartResumedRecording,
    autoStartRecording: (meeting) => maybeAutoStartMeetingRecording(meeting),
    hasOpenBreakout: hasActiveBreakoutSession,
    loadOccurrenceOverrides: async (meetingId) =>
      (
        await db
          .select()
          .from(meetingOccurrenceOverrides)
          .where(eq(meetingOccurrenceOverrides.callSessionId, meetingId))
      ).map(toOverrideDto),
    endMeeting: defaultEndMeetingOnEmptyTimeout,
    teardownIdleSession: defaultTeardownIdleLiveSession,
    isRecordingStopping,
    resumeRetryDelayMs: RECORDING_RESUME_RETRY_DELAY_MS,
  };
}
