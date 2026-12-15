import { and, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import { callSessions, recordings } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import { dispatchRecordingReadyWebhooks } from "./ai-connector.js";
import { stopMeetingRecording } from "./livekit.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import { headObjectSizeFromS3 } from "./s3.js";
import { postSystemMessage } from "./system-message.js";

const pendingFallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function cancelRecordingCompletionFallback(recordingId: string): void {
  const timer = pendingFallbackTimers.get(recordingId);
  if (!timer) return;
  clearTimeout(timer);
  pendingFallbackTimers.delete(recordingId);
}

export function stopRecordingFallbackTimers(): void {
  for (const timer of pendingFallbackTimers.values()) clearTimeout(timer);
  pendingFallbackTimers.clear();
}

const hasRealLivekitEgress = (egressId: string | null | undefined) => {
  const trimmed = egressId?.trim();
  return Boolean(trimmed && !trimmed.startsWith("mock") && !trimmed.startsWith("local"));
};

function emitRecordingStatus(
  meetingId: string,
  conversationId: string,
  status: "stopping" | "completed",
): void {
  getSocketServer()?.to(`conversation:${conversationId}`).emit("meeting:recording", {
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
  cancelRecordingCompletionFallback(recordingId);
  const timer = setTimeout(() => {
    pendingFallbackTimers.delete(recordingId);
    void (async () => {
      try {
        const [rec] = await db
          .select()
          .from(recordings)
          .where(eq(recordings.id, recordingId))
          .limit(1);
        if (!rec || rec.status === "completed" || rec.status === "failed") return;
        const sizeBytes = await headObjectSizeFromS3(rec.s3Key);
        if (sizeBytes === null || sizeBytes <= 0) {
          if (attempt < 2)
            scheduleRecordingCompletionFallback(meetingId, recordingId, 20_000, attempt + 1);
          return;
        }
        const completedAt = new Date();
        const durationSec = Math.max(
          0,
          Math.round((completedAt.getTime() - rec.createdAt.getTime()) / 1000),
        );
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
        emitRecordingStatus(meeting.id, meeting.conversationId, "completed");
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
  if (recording.egressId) await stopMeetingRecording(recording.egressId).catch(() => {});

  if (hasRealLivekitEgress(recording.egressId)) {
    emitRecordingStatus(meeting.id, meeting.conversationId, "stopping");
    if (input.stoppingSystemMessage)
      await postSystemMessage(meeting.conversationId, input.stoppingSystemMessage);
    scheduleRecordingCompletionFallback(meeting.id, recording.id, 12_000, 1);
    return { status: "stopping", durationSec, sizeBytes: null, recording: null };
  }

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
  emitRecordingStatus(meeting.id, meeting.conversationId, "completed");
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
