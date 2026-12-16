import {
  type AttachmentDTO,
  type AttachmentTranscriptStatus,
  type ChatMessageDTO,
  type TranscribeAttachmentResponseDTO,
  transcribeAttachmentSchema,
} from "@lsm/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { attachments, messages } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireEmployee } from "../lib/http.js";
import { toAttachmentDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { hydrateMessages } from "../services/message-hydration.js";
import { triggerRecordingPostprocess } from "../services/recording-control.js";
import { readObjectBufferFromS3 } from "../services/s3.js";
import { resolvePlushkinControl } from "./ai-config.js";
import { canUserAccessMeetingArtifact, findMeetingOrThrow } from "./meetings.js";

export const MAX_VOICE_TRANSCRIPTION_BYTES = 15 * 1024 * 1024;
const STT_TIMEOUT_MS = 125_000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 15;

interface RateBucket {
  timestamps: number[];
}

export interface VoiceSttResponse {
  ok: boolean;
  text: string | null;
  engine?: string;
  model?: string;
  latencyMs?: number;
  error?: string;
}

export interface VoiceTranscriptionDeps {
  loadAttachment: (id: string) => Promise<typeof attachments.$inferSelect | null>;
  loadMessage: (id: string) => Promise<typeof messages.$inferSelect | null>;
  updateAttachmentTranscript: (
    id: string,
    patch: {
      transcript?: string | null;
      transcriptStatus: AttachmentTranscriptStatus;
      transcriptError: string | null;
      transcriptUpdatedAt: Date;
    },
  ) => Promise<typeof attachments.$inferSelect | null>;
  hydrateMessage: (
    msg: typeof messages.$inferSelect,
    viewerId: string | null,
  ) => Promise<ChatMessageDTO>;
  emitMessageUpdated: (conversationId: string, dto: ChatMessageDTO) => void;
  readAudioBuffer: (s3Key: string, maxBytes: number) => Promise<Buffer | null>;
  runServerStt: (input: {
    audioBuf: Buffer;
    mimeType: string;
    language: string;
    conversationId: string;
  }) => Promise<VoiceSttResponse>;
  now: () => number;
}

const rateBuckets = new Map<string, RateBucket>();
const inFlightTranscriptions = new Map<string, Promise<TranscribeAttachmentResponseDTO>>();

let transcriptColsPromise: Promise<void> | null = null;
export function ensureAttachmentTranscriptColumns(): Promise<void> {
  if (!transcriptColsPromise) {
    transcriptColsPromise = db
      .execute(
        sql`ALTER TABLE attachments
          ADD COLUMN IF NOT EXISTS transcript text,
          ADD COLUMN IF NOT EXISTS transcript_status text,
          ADD COLUMN IF NOT EXISTS transcript_error text,
          ADD COLUMN IF NOT EXISTS transcript_updated_at timestamptz`,
      )
      .then(() => undefined)
      .catch((err) => {
        transcriptColsPromise = null;
        throw err;
      });
  }
  return transcriptColsPromise;
}

function checkVoiceTranscriptionRate(
  actorKey: string,
  nowMs = Date.now(),
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const cutoff = nowMs - RATE_WINDOW_MS;
  if (rateBuckets.size > 500) {
    for (const [key, bucket] of rateBuckets) {
      const fresh = bucket.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(key);
      else bucket.timestamps = fresh;
    }
  }
  const bucket = rateBuckets.get(actorKey) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
  if (bucket.timestamps.length >= RATE_MAX_REQUESTS) {
    const oldest = bucket.timestamps[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - nowMs) / 1000));
    rateBuckets.set(actorKey, bucket);
    return { allowed: false, retryAfterSec };
  }
  bucket.timestamps.push(nowMs);
  rateBuckets.set(actorKey, bucket);
  return { allowed: true };
}

export function resetVoiceTranscriptionStateForTests(): void {
  rateBuckets.clear();
  inFlightTranscriptions.clear();
}

async function runPlushkinBinaryStt(input: {
  audioBuf: Buffer;
  mimeType: string;
  language: string;
  conversationId: string;
}): Promise<VoiceSttResponse> {
  const ctrl = await resolvePlushkinControl();
  if (!ctrl) {
    throw new HttpError(503, "Сервис распознавания речи («Плюшкин») не зарегистрирован");
  }
  let res: Response;
  try {
    res = await fetch(`${ctrl.baseUrl}/stt/transcribe`, {
      method: "POST",
      headers: {
        "x-lsm-agent-secret": ctrl.secret,
        "content-type": "application/octet-stream",
        "x-stt-mime": input.mimeType || "audio/webm",
        "x-stt-language": input.language || "ru",
        "x-stt-operation": "stt_postprocess",
        "x-stt-conversation-id": input.conversationId,
      },
      body: new Uint8Array(input.audioBuf),
      signal: AbortSignal.timeout(STT_TIMEOUT_MS),
    });
  } catch (err) {
    throw new HttpError(
      502,
      err instanceof Error ? err.message : "Не удалось связаться с сервисом распознавания речи",
    );
  }
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    text?: string | null;
    engine?: string;
    model?: string;
    latencyMs?: number;
    error?: string;
  };
  if (!res.ok || data.ok === false) {
    return {
      ok: false,
      text: null,
      engine: data.engine,
      model: data.model,
      latencyMs: data.latencyMs,
      error: data.error || `Серверный STT вернул HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    text: data.text ?? "",
    engine: data.engine,
    model: data.model,
    latencyMs: data.latencyMs,
  };
}

const defaultDeps: VoiceTranscriptionDeps = {
  loadAttachment: async (id) => {
    const [row] = await db.select().from(attachments).where(eq(attachments.id, id)).limit(1);
    return row ?? null;
  },
  loadMessage: async (id) => {
    const [row] = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
    return row ?? null;
  },
  updateAttachmentTranscript: async (id, patch) => {
    const [row] = await db.update(attachments).set(patch).where(eq(attachments.id, id)).returning();
    return row ?? null;
  },
  hydrateMessage: async (msg, viewerId) => {
    const [dto] = await hydrateMessages([msg], viewerId, { includeThreadSummaries: false });
    if (!dto) throw new HttpError(404, "Сообщение не найдено");
    return dto;
  },
  emitMessageUpdated: (conversationId, dto) => {
    getSocketServer()?.to(`conversation:${conversationId}`).emit("message:updated", dto);
  },
  readAudioBuffer: readObjectBufferFromS3,
  runServerStt: runPlushkinBinaryStt,
  now: () => Date.now(),
};

export async function transcribeAudioAttachment(
  params: {
    attachmentId: string;
    actorKey: string;
    viewerUserId: string | null;
    force?: boolean;
    language?: string;
    preloadedAttachment?: typeof attachments.$inferSelect;
  },
  deps: VoiceTranscriptionDeps = defaultDeps,
): Promise<TranscribeAttachmentResponseDTO> {
  const att = params.preloadedAttachment ?? (await deps.loadAttachment(params.attachmentId));
  if (!att) throw new HttpError(404, "Вложение не найдено");
  if (att.kind !== "audio") {
    throw new HttpError(400, "Расшифровка доступна только для голосовых и аудиосообщений");
  }
  const msg = await deps.loadMessage(att.messageId);
  if (!msg || msg.deletedAt) throw new HttpError(404, "Сообщение не найдено или удалено");

  if (!params.force && att.transcriptStatus === "completed" && att.transcript !== null) {
    const dto = await deps.hydrateMessage(msg, params.viewerUserId);
    const attDto: AttachmentDTO =
      dto.attachments?.find((a) => a.id === att.id) ?? toAttachmentDto(att);
    return { attachment: attDto, message: dto, cached: true };
  }

  const existingInFlight = inFlightTranscriptions.get(att.id);
  if (existingInFlight !== undefined) return existingInFlight;

  if (att.sizeBytes > MAX_VOICE_TRANSCRIPTION_BYTES) {
    throw new HttpError(
      413,
      `Голосовое сообщение слишком большое для расшифровки (максимум ${Math.round(MAX_VOICE_TRANSCRIPTION_BYTES / (1024 * 1024))} МБ)`,
    );
  }

  const rate = checkVoiceTranscriptionRate(params.actorKey, deps.now());
  if (!rate.allowed) {
    throw new HttpError(
      429,
      "Слишком много запросов на расшифровку. Повторите через несколько секунд.",
      undefined,
      { retryAfterSec: rate.retryAfterSec },
    );
  }

  const task = (async (): Promise<TranscribeAttachmentResponseDTO> => {
    const pendingAt = new Date(deps.now());
    await deps.updateAttachmentTranscript(att.id, {
      transcriptStatus: "pending",
      transcriptError: null,
      transcriptUpdatedAt: pendingAt,
    });
    const pendingDto = await deps.hydrateMessage(msg, null);
    deps.emitMessageUpdated(att.conversationId, pendingDto);

    const markFailed = async (errMsg: string, statusCode: number): Promise<never> => {
      await deps.updateAttachmentTranscript(att.id, {
        transcriptStatus: "failed",
        transcriptError: errMsg.slice(0, 400),
        transcriptUpdatedAt: new Date(deps.now()),
      });
      const failedDto = await deps.hydrateMessage(msg, null);
      deps.emitMessageUpdated(att.conversationId, failedDto);
      throw new HttpError(statusCode, errMsg);
    };

    const audioBuf = await deps.readAudioBuffer(att.s3Key, MAX_VOICE_TRANSCRIPTION_BYTES + 1);
    if (!audioBuf || audioBuf.length === 0) {
      return markFailed("Аудиофайл не найден в хранилище", 404);
    }
    if (audioBuf.length > MAX_VOICE_TRANSCRIPTION_BYTES) {
      return markFailed(
        `Голосовое сообщение слишком большое для расшифровки (максимум ${Math.round(MAX_VOICE_TRANSCRIPTION_BYTES / (1024 * 1024))} МБ)`,
        413,
      );
    }

    let sttRes: VoiceSttResponse;
    try {
      sttRes = await deps.runServerStt({
        audioBuf,
        mimeType: att.mimeType,
        language: params.language || "ru",
        conversationId: att.conversationId,
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.statusCode : 502;
      const errMsg =
        err instanceof Error ? err.message : "Не удалось расшифровать голосовое сообщение";
      return markFailed(errMsg, status);
    }

    if (!sttRes.ok) {
      const errMsg = sttRes.error || "Серверный STT не смог распознать голосовое сообщение";
      return markFailed(errMsg, sttRes.engine === "disabled" ? 503 : 502);
    }

    const finalText = (sttRes.text ?? "").trim();
    const updatedAtt = await deps.updateAttachmentTranscript(att.id, {
      transcript: finalText,
      transcriptStatus: "completed",
      transcriptError: null,
      transcriptUpdatedAt: new Date(deps.now()),
    });
    const finalDto = await deps.hydrateMessage(msg, null);
    deps.emitMessageUpdated(att.conversationId, finalDto);
    const attDto: AttachmentDTO =
      finalDto.attachments?.find((a) => a.id === att.id) ?? toAttachmentDto(updatedAtt ?? att);
    return {
      attachment: attDto,
      message: finalDto,
      cached: false,
      engine: sttRes.engine,
      model: sttRes.model,
      latencyMs: sttRes.latencyMs,
    };
  })();

  inFlightTranscriptions.set(att.id, task);
  try {
    return await task;
  } finally {
    if (inFlightTranscriptions.get(att.id) === task) {
      inFlightTranscriptions.delete(att.id);
    }
  }
}

export async function registerVoiceTranscriptionRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>(
    "/api/v1/attachments/:id/transcribe",
    async (request, reply) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      const attachmentId = assertUuid(request.params.id, 404, "Вложение не найдено");
      const body = parseBody(transcribeAttachmentSchema, request.body ?? {});

      const [att] = await db
        .select()
        .from(attachments)
        .where(eq(attachments.id, attachmentId))
        .limit(1);
      if (!att) throw new HttpError(404, "Вложение не найдено");

      const access = await assertConversationAccess(auth, att.conversationId, "read");
      if (!access.ok) throw new HttpError(access.status, access.error);

      try {
        const result = await transcribeAudioAttachment({
          attachmentId,
          actorKey: auth.kind === "user" ? `user:${auth.sub}` : `guest:${auth.sub}`,
          viewerUserId: auth.kind === "user" ? auth.sub : null,
          force: body.force,
          language: body.language,
          preloadedAttachment: att,
        });
        return result;
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 429 && err.extra?.retryAfterSec) {
          reply.header("Retry-After", String(err.extra.retryAfterSec));
        }
        throw err;
      }
    },
  );

  app.post<{ Params: { id: string; recordingId: string } }>(
    "/api/v1/meetings/:id/recordings/:recordingId/transcribe",
    async (request) => {
      const auth = await requireEmployee(request);
      const meeting = await findMeetingOrThrow(request.params.id, false);
      if (!(await canUserAccessMeetingArtifact(auth, meeting, "recording")))
        throw new HttpError(
          403,
          "Доступ к записям этой встречи ограничен настройками организатора",
        );
      const recordingId = assertUuid(request.params.recordingId, 404, "Запись не найдена");
      return triggerRecordingPostprocess(meeting, recordingId);
    },
  );
}
