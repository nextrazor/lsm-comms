import { EMPTY_MEETING_AUTO_END_MS, shouldAutoEndMeetingAfterEmptyTimeout } from "@lsm/shared";
import { and, eq, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { aiAgentSessions, breakoutSessions, callSessions, recordings } from "../db/schema.js";
import type { PausedRecordingState } from "../db/schema-columns.js";
import {
  createDefaultEmptyMeetingDeps,
  type EmptyLifecycleCallRow,
  type EmptyLifecycleRecordingRow,
  type EmptyMeetingLifecycleDeps,
  type MeetingHumanPresence,
} from "./meeting-empty-adapters.js";
import { registerMeetingEndedCleanupHook } from "./meeting-ops.js";
import { postSystemMessage } from "./system-message.js";

export type { EmptyMeetingLifecycleDeps, MeetingHumanPresence };

const BREAKOUT_TRANSITION_EMPTY_GRACE_MS = 6_000;
const EMPTY_REAPER_INTERVAL_MS = 60_000;
const EMPTY_REAPER_STARTUP_DELAY_MS = 5_000;
const ORPHAN_RECORDING_GRACE_MS = 45_000;
const ORPHAN_AGENT_GRACE_MS = 60_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

const meetingLocks = new Map<string, Promise<unknown>>();
const emptyAutoEndTimers = new Map<string, ReturnType<typeof setTimeout>>();
const breakoutEmptyCheckTimers = new Map<string, ReturnType<typeof setTimeout>>();
let emptyReaperInterval: ReturnType<typeof setInterval> | null = null;
let emptyReaperStartupTimer: ReturnType<typeof setTimeout> | null = null;
let emptyReaperRunning = false;
let lifecycleStopped = false;

function withMeetingLock<T>(meetingId: string, fn: () => Promise<T>): Promise<T> {
  const prev = meetingLocks.get(meetingId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tracked = next.finally(() => {
    if (meetingLocks.get(meetingId) === tracked) meetingLocks.delete(meetingId);
  });
  meetingLocks.set(meetingId, tracked);
  return next;
}

export function cancelEmptyMeetingTimers(meetingId: string): void {
  const endTimer = emptyAutoEndTimers.get(meetingId);
  if (endTimer) {
    clearTimeout(endTimer);
    emptyAutoEndTimers.delete(meetingId);
  }
  const boTimer = breakoutEmptyCheckTimers.get(meetingId);
  if (boTimer) {
    clearTimeout(boTimer);
    breakoutEmptyCheckTimers.delete(meetingId);
  }
}

export function stopEmptyMeetingLifecycleTimers(): void {
  lifecycleStopped = true;
  if (emptyReaperStartupTimer) {
    clearTimeout(emptyReaperStartupTimer);
    emptyReaperStartupTimer = null;
  }
  if (emptyReaperInterval) {
    clearInterval(emptyReaperInterval);
    emptyReaperInterval = null;
  }
  for (const t of emptyAutoEndTimers.values()) clearTimeout(t);
  emptyAutoEndTimers.clear();
  for (const t of breakoutEmptyCheckTimers.values()) clearTimeout(t);
  breakoutEmptyCheckTimers.clear();
}

export async function clearPausedRecordingState(meetingId: string): Promise<void> {
  await db
    .update(callSessions)
    .set({ pausedRecordingState: null })
    .where(and(eq(callSessions.id, meetingId), isNotNull(callSessions.pausedRecordingState)));
}

function scheduleEmptyMeetingAutoEnd(
  meetingId: string,
  emptySince: Date,
  overrides?: Partial<EmptyMeetingLifecycleDeps>,
): void {
  if (lifecycleStopped && !overrides) return;
  const existing = emptyAutoEndTimers.get(meetingId);
  if (existing) clearTimeout(existing);
  const nowMs = (overrides?.now ?? (() => new Date()))().getTime();
  const delayMs = Math.max(
    0,
    Math.min(emptySince.getTime() + EMPTY_MEETING_AUTO_END_MS - nowMs + 50, MAX_TIMEOUT_MS),
  );
  const timer = setTimeout(() => {
    emptyAutoEndTimers.delete(meetingId);
    void executeEmptyMeetingAutoEnd(meetingId, overrides).catch((err) =>
      console.error("[meeting-empty-lifecycle] Empty auto-end execution failed:", meetingId, err),
    );
  }, delayMs);
  timer.unref?.();
  emptyAutoEndTimers.set(meetingId, timer);
}

async function pauseActiveRecordingsForEmptyMeeting(
  meeting: EmptyLifecycleCallRow,
  now: Date,
  deps: EmptyMeetingLifecycleDeps,
): Promise<boolean> {
  const activeRecs = (await deps.listActiveRecordings(meeting.id)).filter(
    (r) => !deps.isRecordingStopping(r.id),
  );
  if (activeRecs.length === 0) return false;

  const primary = activeRecs[0]!;
  const pausedState: PausedRecordingState = {
    mode: primary.mode,
    layout: primary.layout === "speaker" ? "speaker" : "smart",
    startedById: primary.startedById ?? meeting.createdById ?? null,
    pausedAt: now.toISOString(),
  };
  await deps.savePausedRecordingState(meeting.id, pausedState);

  for (const rec of activeRecs) {
    await deps
      .stopRecording({
        meeting,
        recording: rec,
        stoppedAt: now,
        immediateSystemMessage:
          "Все участники вышли — запись приостановлена и сохранена в S3. Запись возобновится автоматически, если кто-то вернётся.",
        stoppingSystemMessage:
          "Все участники вышли — запись приостановлена (файл сохраняется в S3). Запись возобновится автоматически, если кто-то вернётся.",
      })
      .catch((err) =>
        console.error("[meeting-empty-lifecycle] Failed to pause active recording:", rec.id, err),
      );
  }
  return true;
}

export async function evaluateEmptyMeetingNow(
  meetingId: string,
  opts: {
    knownAllRoomsEmpty?: boolean;
    scheduleTimer?: boolean;
    deps?: Partial<EmptyMeetingLifecycleDeps>;
  } = {},
): Promise<{
  outcome: "ended_or_missing" | "uncertain" | "occupied" | "marked_empty";
  recordingPaused: boolean;
  emptySince: Date | null;
}> {
  const deps: EmptyMeetingLifecycleDeps = { ...createDefaultEmptyMeetingDeps(), ...opts.deps };
  return withMeetingLock(meetingId, async () => {
    const meeting = await deps.loadMeeting(meetingId);
    if (!meeting || meeting.status === "ended") {
      cancelEmptyMeetingTimers(meetingId);
      return { outcome: "ended_or_missing", recordingPaused: false, emptySince: null };
    }
    if (!opts.knownAllRoomsEmpty) {
      const presence = await deps.checkHumanPresence(meeting);
      if (presence.status === "uncertain") {
        return { outcome: "uncertain", recordingPaused: false, emptySince: meeting.emptyRoomSince };
      }
      if (presence.status === "occupied") {
        cancelEmptyMeetingTimers(meetingId);
        if (meeting.emptyRoomSince) await deps.clearEmptySince(meetingId);
        return { outcome: "occupied", recordingPaused: false, emptySince: null };
      }
    }

    const now = deps.now();
    const recordingPaused = await pauseActiveRecordingsForEmptyMeeting(meeting, now, deps);
    const effectiveEmptySince = (await deps.markEmptySinceIfUnset(meetingId, now)) ?? now;
    if (opts.scheduleTimer !== false) {
      scheduleEmptyMeetingAutoEnd(meetingId, effectiveEmptySince, opts.deps);
    }
    return { outcome: "marked_empty", recordingPaused, emptySince: effectiveEmptySince };
  });
}

async function attemptResumeRecording(
  meeting: EmptyLifecycleCallRow,
  paused: PausedRecordingState,
  deps: EmptyMeetingLifecycleDeps,
): Promise<{ resumed: boolean; recording?: EmptyLifecycleRecordingRow }> {
  const tryStart = () =>
    deps.startRecording({
      meeting,
      mode: paused.mode,
      layout: paused.layout,
      startedById: paused.startedById,
    });

  try {
    const res = await tryStart();
    return { resumed: res.started, recording: res.recording };
  } catch (firstErr) {
    console.warn(
      "[meeting-empty-lifecycle] First resume recording attempt failed, retrying:",
      meeting.id,
      firstErr,
    );
    if (deps.resumeRetryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, deps.resumeRetryDelayMs));
    }
    const fresh = await deps.loadMeeting(meeting.id);
    if (!fresh || fresh.status === "ended") return { resumed: false };
    const presence = await deps.checkHumanPresence(fresh);
    if (presence.status === "empty") {
      await deps.savePausedRecordingState(meeting.id, paused);
      return { resumed: false };
    }
    try {
      const retryRes = await tryStart();
      return { resumed: retryRes.started, recording: retryRes.recording };
    } catch (retryErr) {
      console.error(
        "[meeting-empty-lifecycle] Resume recording retry failed:",
        meeting.id,
        retryErr,
      );
      await postSystemMessage(
        meeting.conversationId,
        "Не удалось автоматически возобновить запись встречи. Вы можете запустить запись вручную.",
      ).catch(() => {});
      return { resumed: false };
    }
  }
}

export async function handleHumanParticipantJoined(
  meetingId: string,
  opts: { direct: boolean; deps?: Partial<EmptyMeetingLifecycleDeps> },
): Promise<{ resumedRecording: boolean; autoStartedRecording: boolean }> {
  cancelEmptyMeetingTimers(meetingId);
  const deps: EmptyMeetingLifecycleDeps = { ...createDefaultEmptyMeetingDeps(), ...opts.deps };

  return withMeetingLock(meetingId, async () => {
    await deps.clearEmptySince(meetingId);
    const meeting = await deps.loadMeeting(meetingId);
    if (!meeting || meeting.status === "ended") {
      return { resumedRecording: false, autoStartedRecording: false };
    }
    if (!opts.direct) {
      return { resumedRecording: false, autoStartedRecording: false };
    }

    const paused = await deps.consumePausedRecordingState(meetingId);
    if (paused) {
      const liveRecs = (await deps.listActiveRecordings(meetingId)).filter(
        (r) => !deps.isRecordingStopping(r.id),
      );
      if (liveRecs.length > 0) {
        return { resumedRecording: false, autoStartedRecording: false };
      }
      const res = await attemptResumeRecording(meeting, paused, deps);
      if (res.resumed && res.recording) {
        const postPresence = await deps.checkHumanPresence(meeting);
        if (postPresence.status === "empty") {
          const now = deps.now();
          await deps.savePausedRecordingState(meetingId, {
            ...paused,
            pausedAt: now.toISOString(),
          });
          await deps
            .stopRecording({
              meeting,
              recording: res.recording,
              stoppedAt: now,
              immediateSystemMessage:
                "Все участники вышли — запись приостановлена и сохранена в S3. Запись возобновится автоматически, если кто-то вернётся.",
              stoppingSystemMessage:
                "Все участники вышли — запись приостановлена (файл сохраняется в S3). Запись возобновится автоматически, если кто-то вернётся.",
            })
            .catch(() => {});
          const emptySince = (await deps.markEmptySinceIfUnset(meetingId, now)) ?? now;
          scheduleEmptyMeetingAutoEnd(meetingId, emptySince, opts.deps);
          return { resumedRecording: false, autoStartedRecording: false };
        }
      }
      return { resumedRecording: res.resumed, autoStartedRecording: false };
    }

    if (meeting.autoStartRecording) {
      await deps.autoStartRecording(meeting);
      return { resumedRecording: false, autoStartedRecording: true };
    }
    return { resumedRecording: false, autoStartedRecording: false };
  });
}

export async function handleHumanParticipantLeft(
  meetingId: string,
  opts: {
    knownAllRoomsEmpty?: boolean;
    deps?: Partial<EmptyMeetingLifecycleDeps>;
  } = {},
): Promise<void> {
  const deps: EmptyMeetingLifecycleDeps = { ...createDefaultEmptyMeetingDeps(), ...opts.deps };
  if (!opts.knownAllRoomsEmpty && (await deps.hasOpenBreakout(meetingId).catch(() => false))) {
    const existing = breakoutEmptyCheckTimers.get(meetingId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      breakoutEmptyCheckTimers.delete(meetingId);
      void evaluateEmptyMeetingNow(meetingId, {
        knownAllRoomsEmpty: false,
        deps: opts.deps,
      }).catch((err) =>
        console.error("[meeting-empty-lifecycle] Deferred breakout empty check failed:", err),
      );
    }, BREAKOUT_TRANSITION_EMPTY_GRACE_MS);
    timer.unref?.();
    breakoutEmptyCheckTimers.set(meetingId, timer);
    return;
  }

  const existingBo = breakoutEmptyCheckTimers.get(meetingId);
  if (existingBo) {
    clearTimeout(existingBo);
    breakoutEmptyCheckTimers.delete(meetingId);
  }
  await evaluateEmptyMeetingNow(meetingId, {
    knownAllRoomsEmpty: opts.knownAllRoomsEmpty,
    deps: opts.deps,
  });
}

export async function executeEmptyMeetingAutoEnd(
  meetingId: string,
  overrides?: Partial<EmptyMeetingLifecycleDeps>,
): Promise<"ended" | "torn_down_idle" | "rescheduled" | "occupied" | "uncertain" | "skipped"> {
  const deps: EmptyMeetingLifecycleDeps = { ...createDefaultEmptyMeetingDeps(), ...overrides };
  return withMeetingLock(meetingId, async () => {
    const existing = emptyAutoEndTimers.get(meetingId);
    if (existing) {
      clearTimeout(existing);
      emptyAutoEndTimers.delete(meetingId);
    }

    const meeting = await deps.loadMeeting(meetingId);
    if (!meeting || meeting.status === "ended" || !meeting.emptyRoomSince) return "skipped";

    const now = deps.now();
    const nowMs = now.getTime();
    const emptySinceMs = meeting.emptyRoomSince.getTime();
    if (nowMs - emptySinceMs < EMPTY_MEETING_AUTO_END_MS - 250) {
      scheduleEmptyMeetingAutoEnd(meetingId, meeting.emptyRoomSince, overrides);
      return "rescheduled";
    }

    const presence = await deps.checkHumanPresence(meeting);
    if (presence.status === "uncertain") {
      const retryAt = new Date(nowMs - EMPTY_MEETING_AUTO_END_MS + EMPTY_REAPER_INTERVAL_MS);
      scheduleEmptyMeetingAutoEnd(meetingId, retryAt, overrides);
      return "uncertain";
    }
    if (presence.status === "occupied") {
      await deps.clearEmptySince(meetingId);
      return "occupied";
    }

    const overridesList =
      meeting.recurrence && meeting.recurrence.frequency !== "none"
        ? await deps.loadOccurrenceOverrides(meeting.id).catch(() => [])
        : undefined;

    const shouldEnd = shouldAutoEndMeetingAfterEmptyTimeout(
      {
        id: meeting.id,
        kind: meeting.kind,
        scheduledAt: meeting.scheduledAt,
        createdAt: meeting.createdAt,
        durationMinutes: meeting.durationMinutes,
        timezone: meeting.timezone,
        recurrence: meeting.recurrence,
        overrides: overridesList,
      },
      emptySinceMs,
      nowMs,
    );

    if (shouldEnd) {
      await deps.endMeeting(meeting);
      return "ended";
    }

    await deps.teardownIdleSession(meeting);
    return "torn_down_idle";
  });
}

async function reapEmptyAndStaleMeetings(): Promise<void> {
  if (emptyReaperRunning || lifecycleStopped) return;
  emptyReaperRunning = true;
  try {
    const now = new Date();
    const nowMs = now.getTime();
    const recCutoff = new Date(nowMs - ORPHAN_RECORDING_GRACE_MS);
    const agentCutoff = new Date(nowMs - ORPHAN_AGENT_GRACE_MS);

    const markedEmpty = await db
      .select({ id: callSessions.id, emptyRoomSince: callSessions.emptyRoomSince })
      .from(callSessions)
      .where(and(ne(callSessions.status, "ended"), isNotNull(callSessions.emptyRoomSince)))
      .limit(100);

    for (const row of markedEmpty) {
      if (!row.emptyRoomSince) continue;
      if (nowMs - row.emptyRoomSince.getTime() >= EMPTY_MEETING_AUTO_END_MS) {
        await executeEmptyMeetingAutoEnd(row.id).catch((err) =>
          console.warn("[meeting-empty-lifecycle] Reaper auto-end failed:", row.id, err),
        );
      } else if (!emptyAutoEndTimers.has(row.id)) {
        scheduleEmptyMeetingAutoEnd(row.id, row.emptyRoomSince);
      }
    }

    const [recSessionRows, agentSessionRows, breakoutSessionRows, pastScheduledRows] =
      await Promise.all([
        db
          .select({ callSessionId: recordings.callSessionId })
          .from(recordings)
          .innerJoin(callSessions, eq(callSessions.id, recordings.callSessionId))
          .where(
            and(
              ne(callSessions.status, "ended"),
              isNull(callSessions.emptyRoomSince),
              inArray(recordings.status, ["starting", "active"]),
              lt(recordings.createdAt, recCutoff),
            ),
          )
          .limit(50),
        db
          .select({ callSessionId: aiAgentSessions.callSessionId })
          .from(aiAgentSessions)
          .innerJoin(callSessions, eq(callSessions.id, aiAgentSessions.callSessionId))
          .where(
            and(
              ne(callSessions.status, "ended"),
              isNull(callSessions.emptyRoomSince),
              ne(aiAgentSessions.status, "disconnected"),
              lt(aiAgentSessions.createdAt, agentCutoff),
            ),
          )
          .limit(50),
        db
          .select({ callSessionId: breakoutSessions.callSessionId })
          .from(breakoutSessions)
          .innerJoin(callSessions, eq(callSessions.id, breakoutSessions.callSessionId))
          .where(
            and(
              ne(callSessions.status, "ended"),
              isNull(callSessions.emptyRoomSince),
              inArray(breakoutSessions.status, ["open", "closing"]),
            ),
          )
          .limit(50),
        db
          .select({ id: callSessions.id })
          .from(callSessions)
          .where(
            and(
              eq(callSessions.kind, "meeting"),
              eq(callSessions.status, "active"),
              isNull(callSessions.emptyRoomSince),
              isNotNull(callSessions.scheduledAt),
              isNull(callSessions.recurrence),
              sql`${callSessions.scheduledAt} + (${callSessions.durationMinutes} * interval '1 minute') < ${now.toISOString()}::timestamptz`,
            ),
          )
          .limit(50),
      ]);

    const candidateIds = new Set<string>([
      ...recSessionRows.map((r) => r.callSessionId),
      ...agentSessionRows.map((r) => r.callSessionId),
      ...breakoutSessionRows.map((r) => r.callSessionId),
      ...pastScheduledRows.map((r) => r.id),
    ]);

    for (const id of candidateIds) {
      await evaluateEmptyMeetingNow(id, { knownAllRoomsEmpty: false }).catch((err) =>
        console.warn("[meeting-empty-lifecycle] Reaper candidate check failed:", id, err),
      );
    }
  } catch (err) {
    console.warn("[meeting-empty-lifecycle] Reaper sweep failed:", err);
  } finally {
    emptyReaperRunning = false;
  }
}

export function startEmptyMeetingReaper(): void {
  lifecycleStopped = false;
  registerMeetingEndedCleanupHook(cancelEmptyMeetingTimers);
  if (process.env.NODE_ENV === "test") return;
  if (!emptyReaperStartupTimer) {
    emptyReaperStartupTimer = setTimeout(() => {
      emptyReaperStartupTimer = null;
      void reapEmptyAndStaleMeetings();
    }, EMPTY_REAPER_STARTUP_DELAY_MS);
    emptyReaperStartupTimer.unref?.();
  }
  if (!emptyReaperInterval) {
    emptyReaperInterval = setInterval(() => {
      void reapEmptyAndStaleMeetings();
    }, EMPTY_REAPER_INTERVAL_MS);
    emptyReaperInterval.unref?.();
  }
}
