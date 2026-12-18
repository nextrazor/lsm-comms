import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  meetingParticipants,
  recordings,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { dispatchRecordingReadyWebhooks } from "./ai-connector.js";
import { stopMeetingRecording } from "./livekit.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import { headObjectSizeFromS3 } from "./s3.js";
import { postSystemMessage } from "./system-message.js";

const pendingFallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();
const stoppingRecordingIds = new Set<string>();

export function isRecordingStopping(recordingId: string): boolean {
  return stoppingRecordingIds.has(recordingId);
}

export function cancelRecordingCompletionFallback(recordingId: string): void {
  stoppingRecordingIds.delete(recordingId);
  const timer = pendingFallbackTimers.get(recordingId);
  if (!timer) return;
  clearTimeout(timer);
  pendingFallbackTimers.delete(recordingId);
}

export function stopRecordingFallbackTimers(): void {
  for (const timer of pendingFallbackTimers.values()) clearTimeout(timer);
  pendingFallbackTimers.clear();
  stoppingRecordingIds.clear();
}

const hasRealLivekitEgress = (egressId: string | null | undefined) => {
  const trimmed = egressId?.trim();
  return Boolean(trimmed && !trimmed.startsWith("mock") && !trimmed.startsWith("local"));
};

export function listActiveSessionRecordings(meetingId: string) {
  return db
    .select()
    .from(recordings)
    .where(
      and(
        eq(recordings.callSessionId, meetingId),
        inArray(recordings.status, ["starting", "active"]),
      ),
    )
    .orderBy(desc(recordings.createdAt));
}

export async function findActiveLiveRecording(
  meetingId: string,
): Promise<typeof recordings.$inferSelect | null> {
  const rows = await listActiveSessionRecordings(meetingId);
  return rows.find((r) => !stoppingRecordingIds.has(r.id)) ?? null;
}

export async function hasOtherActiveRecording(
  meetingId: string,
  excludeRecordingId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: recordings.id })
    .from(recordings)
    .where(
      and(
        eq(recordings.callSessionId, meetingId),
        inArray(recordings.status, ["starting", "active"]),
        ...(excludeRecordingId ? [ne(recordings.id, excludeRecordingId)] : []),
      ),
    );
  return rows.some((r) => !stoppingRecordingIds.has(r.id));
}

export async function emitMeetingUpdatedForParticipants(meeting: {
  id: string;
  createdById: string | null;
  conversationId?: string | null;
}): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  try {
    const [parts, members] = await Promise.all([
      db
        .select({ userId: meetingParticipants.userId })
        .from(meetingParticipants)
        .where(eq(meetingParticipants.callSessionId, meeting.id)),
      meeting.conversationId
        ? db
            .select({ userId: conversationMembers.userId })
            .from(conversationMembers)
            .where(eq(conversationMembers.conversationId, meeting.conversationId))
        : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    for (const uid of [
      ...parts.map((p) => p.userId),
      ...members.map((m) => m.userId),
      meeting.createdById ?? "",
    ]) {
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      io.to(`user:${uid}`).emit("meeting:updated", { meetingId: meeting.id });
    }
  } catch {
    /* ignore transient socket/DB broadcast error */
  }
}

export function emitRecordingStatus(
  meetingId: string,
  conversationId: string,
  status: "stopping" | "completed" | "failed",
): void {
  const io = getSocketServer();
  if (!io) return;
  io.to(`conversation:${conversationId}`).to(`meeting:${meetingId}`).emit("meeting:recording", {
    meetingId,
    recordingId: null,
    mode: null,
    layout: null,
    status,
  });
}

function scheduleRecordingCompletionFallback(
  meetingId: string,
  recordingId: string,
  delayMs = 12_000,
  attempt = 1,
): void {
  const existing = pendingFallbackTimers.get(recordingId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pendingFallbackTimers.delete(recordingId);
    void (async () => {
      try {
        const [rec] = await db
          .select()
          .from(recordings)
          .where(eq(recordings.id, recordingId))
          .limit(1);
        if (!rec || rec.status === "completed" || rec.status === "failed") {
          stoppingRecordingIds.delete(recordingId);
          return;
        }
        const sizeBytes = await headObjectSizeFromS3(rec.s3Key);
        const completedAt = new Date();
        const durationSec = Math.max(
          0,
          Math.round((completedAt.getTime() - rec.createdAt.getTime()) / 1000),
        );
        if (sizeBytes === null || sizeBytes <= 0) {
          if (attempt < 3) {
            scheduleRecordingCompletionFallback(
              meetingId,
              recordingId,
              attempt === 1 ? 20_000 : 30_000,
              attempt + 1,
            );
            return;
          }
          // After 3 checks (~62s) without an S3 file or egress_ended webhook, close the orphaned
          // recording row as failed so it never stays stuck in "active" forever.
          stoppingRecordingIds.delete(recordingId);
          const [failedRec] = await db
            .update(recordings)
            .set({ status: "failed", completedAt, durationSec })
            .where(
              and(
                eq(recordings.id, rec.id),
                ne(recordings.status, "completed"),
                ne(recordings.status, "failed"),
              ),
            )
            .returning();
          if (!failedRec) return;
          const [meeting] = await db
            .select()
            .from(callSessions)
            .where(eq(callSessions.id, meetingId))
            .limit(1);
          if (!meeting) return;
          if (!(await hasOtherActiveRecording(meeting.id, failedRec.id))) {
            emitRecordingStatus(meeting.id, meeting.conversationId, "failed");
          }
          void emitMeetingUpdatedForParticipants(meeting);
          return;
        }
        stoppingRecordingIds.delete(recordingId);
        const [updatedRec] = await db
          .update(recordings)
          .set({ status: "completed", completedAt, durationSec, sizeBytes })
          .where(
            and(
              eq(recordings.id, rec.id),
              ne(recordings.status, "completed"),
              ne(recordings.status, "failed"),
            ),
          )
          .returning();
        if (!updatedRec) return;
        invalidateGlobalStorageUsageCache();
        const [meeting] = await db
          .select()
          .from(callSessions)
          .where(eq(callSessions.id, meetingId))
          .limit(1);
        if (!meeting) return;
        if (!(await hasOtherActiveRecording(meeting.id, updatedRec.id))) {
          emitRecordingStatus(meeting.id, meeting.conversationId, "completed");
        }
        void emitMeetingUpdatedForParticipants(meeting);
        await postSystemMessage(
          meeting.conversationId,
          `Запись встречи готова и сохранена в S3: ${updatedRec.s3Key}`,
        );
        await dispatchRecordingReadyWebhooks(meeting, updatedRec);
      } catch (err) {
        console.error("[recording-control] Fallback completion check failed:", err);
      }
    })();
  }, delayMs);
  timer.unref?.();
  pendingFallbackTimers.set(recordingId, timer);
}

/**
 * Stops an active recording cleanly: delegates real Egress finalization to `egress_ended`
 * (with an S3-verified fallback timer) or finalizes local/mock recordings immediately.
 */
export async function stopAndFinalizeRecording(input: {
  meeting: typeof callSessions.$inferSelect;
  recording: typeof recordings.$inferSelect;
  stoppedAt?: Date;
  immediateSystemMessage?: string;
  stoppingSystemMessage?: string;
}): Promise<{
  status: "completed" | "stopping";
  durationSec: number;
  sizeBytes: number | null;
  recording: typeof recordings.$inferSelect | null;
}> {
  const { meeting, recording } = input;
  const stoppedAt = input.stoppedAt ?? new Date();
  const durationSec = Math.max(
    0,
    Math.round((stoppedAt.getTime() - recording.createdAt.getTime()) / 1000),
  );
  const isRealEgress = hasRealLivekitEgress(recording.egressId);
  if (isRealEgress) stoppingRecordingIds.add(recording.id);
  if (recording.egressId) await stopMeetingRecording(recording.egressId).catch(() => {});

  if (isRealEgress) {
    if (!(await hasOtherActiveRecording(meeting.id, recording.id))) {
      emitRecordingStatus(meeting.id, meeting.conversationId, "stopping");
    }
    if (input.stoppingSystemMessage)
      await postSystemMessage(meeting.conversationId, input.stoppingSystemMessage);
    scheduleRecordingCompletionFallback(meeting.id, recording.id, 12_000, 1);
    void emitMeetingUpdatedForParticipants(meeting);
    return { status: "stopping", durationSec, sizeBytes: null, recording: null };
  }

  stoppingRecordingIds.delete(recording.id);
  const sizeBytes = await headObjectSizeFromS3(recording.s3Key);
  const [updatedRec] = await db
    .update(recordings)
    .set({
      status: "completed",
      completedAt: stoppedAt,
      durationSec,
      ...(sizeBytes !== null ? { sizeBytes } : {}),
    })
    .where(eq(recordings.id, recording.id))
    .returning();
  if (sizeBytes !== null) invalidateGlobalStorageUsageCache();
  if (!(await hasOtherActiveRecording(meeting.id, recording.id))) {
    emitRecordingStatus(meeting.id, meeting.conversationId, "completed");
  }
  void emitMeetingUpdatedForParticipants(meeting);
  if (input.immediateSystemMessage)
    await postSystemMessage(meeting.conversationId, input.immediateSystemMessage);
  if (updatedRec) void dispatchRecordingReadyWebhooks(meeting, updatedRec).catch(() => {});
  return { status: "completed", durationSec, sizeBytes, recording: updatedRec ?? null };
}

export async function triggerRecordingPostprocess(
  meeting: typeof callSessions.$inferSelect,
  recordingId: string,
): Promise<{ ok: true; webhooksDispatched: number }> {
  const [rec] = await db
    .select()
    .from(recordings)
    .where(and(eq(recordings.id, recordingId), eq(recordings.callSessionId, meeting.id)))
    .limit(1);
  if (!rec) throw new HttpError(404, "Запись не найдена");
  if (rec.status !== "completed")
    throw new HttpError(409, "Транскрибация доступна только для завершённых записей");
  const webhooksDispatched = await dispatchRecordingReadyWebhooks(meeting, rec, { force: true });
  if (webhooksDispatched === 0)
    throw new HttpError(
      409,
      "Нет активного ИИ-агента с правом чтения записей. Проверьте настройки Плюшкина в Админ-панели.",
    );
  return { ok: true, webhooksDispatched };
}
