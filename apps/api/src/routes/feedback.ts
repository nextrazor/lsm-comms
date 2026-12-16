import {
  createProviderIncidentSchema,
  FEEDBACK_TOKEN_HEADER,
  type FeedbackMetadataDTO,
  type FeedbackProduct,
  type FeedbackTicketCategory,
  feedbackMetadataSchema,
  feedbackProductSchema,
  feedbackTicketCategorySchema,
  feedbackTriageSchema,
  submitFeedbackCommentSchema,
  submitFeedbackTicketSchema,
  updateFeedbackBotSchema,
  updateProviderIncidentSchema,
} from "@lsm/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { assertUuid, HttpError, parseBody, requireAdmin, requireEmployee } from "../lib/http.js";
import { recordAuditLog } from "../services/audit.js";
import type { UserTokenPayload } from "../services/auth.js";
import {
  addExternalFeedbackComment,
  getFeedbackTicketDetail,
  submitExternalFeedbackTicket,
} from "../services/feedback-api-ingest.js";
import {
  authenticateFeedbackToken,
  type FeedbackBotBundle,
  getAdminFeedbackOverview,
  openFeedbackBotDmForUser,
  rotateFeedbackBotToken,
  updateFeedbackBotConfig,
} from "../services/feedback-bots.js";
import type { FeedbackUploadFile } from "../services/feedback-ticket-helpers.js";
import {
  createManualProviderIncident,
  deleteProviderIncident,
  getProviderIncidentsReport,
  pollAllProviderStatuses,
  runFirstLineTriage,
  updateManualProviderIncident,
} from "../services/provider-status.js";
import { getSystemSettings } from "../services/quotas.js";
import { chatRateLimits } from "../services/rate-limit.js";

const MAX_FEEDBACK_FILES = 10;

type FeedbackRequestAuth =
  | { kind: "feedback_token"; bundle: FeedbackBotBundle; rateKey: string }
  | { kind: "user"; auth: UserTokenPayload; rateKey: string };

function parseProductParam(raw: string): FeedbackProduct {
  const parsed = feedbackProductSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "Неизвестный продукт обратной связи (допустимо: lsm_ai, comms)");
  }
  return parsed.data;
}

async function resolveFeedbackAuth(
  request: FastifyRequest,
  requiredProduct?: FeedbackProduct,
): Promise<FeedbackRequestAuth> {
  const tokenHeader = request.headers[FEEDBACK_TOKEN_HEADER.toLowerCase()];
  const authHeader = request.headers.authorization;
  const bundle = await authenticateFeedbackToken(authHeader, tokenHeader);
  if (bundle) {
    if (requiredProduct && bundle.config.product !== requiredProduct) {
      throw new HttpError(403, "API-ключ обратной связи выдан для другого продукта");
    }
    return { kind: "feedback_token", bundle, rateKey: `token:${bundle.config.id}` };
  }
  const hasExplicitFeedbackToken =
    Boolean(tokenHeader) || Boolean(authHeader && /\blsmfb_[A-Za-z0-9]+/.test(authHeader));
  if (hasExplicitFeedbackToken) {
    throw new HttpError(401, "Недействительный API-ключ обратной связи");
  }
  const auth = await requireEmployee(
    request,
    "Требуется авторизация сотрудника или X-Feedback-Token",
  );
  return { kind: "user", auth, rateKey: `user:${auth.sub}` };
}

function decodeBase64Attachments(
  items: ReadonlyArray<{ fileName: string; mimeType: string; base64: string }>,
): FeedbackUploadFile[] {
  const out: FeedbackUploadFile[] = [];
  for (const item of items) {
    const clean = item.base64.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
    const buffer = Buffer.from(clean, "base64");
    if (buffer.length === 0) throw new HttpError(400, `Пустой файл: ${item.fileName}`);
    out.push({ fileName: item.fileName, mimeType: item.mimeType, buffer });
  }
  return out;
}

async function readStreamWithLimit(
  stream: AsyncIterable<Buffer>,
  maxBytes: number,
  fileName: string,
  maxMb: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, `Файл "${fileName}" превышает допустимый лимит (${maxMb} МБ)`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

interface ParsedMultipartFeedback {
  fields: Record<string, string>;
  files: FeedbackUploadFile[];
}

async function parseMultipartFeedback(request: FastifyRequest): Promise<ParsedMultipartFeedback> {
  const settings = await getSystemSettings();
  const maxMb = Math.max(1, settings.maxAttachmentMb);
  const maxFileBytes = maxMb * 1024 * 1024;
  const fields: Record<string, string> = {};
  const files: FeedbackUploadFile[] = [];

  for await (const part of request.parts()) {
    if (part.type === "file") {
      if (files.length >= MAX_FEEDBACK_FILES) {
        part.file.resume();
        throw new HttpError(400, `Можно приложить не более ${MAX_FEEDBACK_FILES} файлов`);
      }
      const buffer = await readStreamWithLimit(
        part.file,
        maxFileBytes,
        part.filename || "file",
        maxMb,
      );
      files.push({
        fileName: part.filename || "attachment",
        mimeType: part.mimetype || "application/octet-stream",
        buffer,
      });
    } else if (typeof part.value === "string") {
      fields[part.fieldname] = part.value;
    }
  }
  return { fields, files };
}

function parseOptionalMetadataJson(raw: string | undefined): FeedbackMetadataDTO | undefined {
  if (!raw?.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Поле metadata должно содержать корректный JSON");
  }
  return parseBody(feedbackMetadataSchema, parsed);
}

export async function registerFeedbackRoutes(app: FastifyInstance): Promise<void> {
  // --- Provider L1 Status & Incidents API ---

  app.get<{ Querystring: { product?: string; includeResolved?: string; limit?: string } }>(
    "/api/v1/feedback/incidents",
    async (request) => {
      const caller = await resolveFeedbackAuth(request);
      chatRateLimits.feedbackRead.consumeOrThrow(caller.rateKey);
      const product = request.query.product ? parseProductParam(request.query.product) : undefined;
      const includeResolved =
        request.query.includeResolved === "true" || request.query.includeResolved === "1";
      const reqLimit = Number(request.query.limit);
      const limit = Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(reqLimit, 200) : 50;
      return getProviderIncidentsReport({ product, includeResolved, limit });
    },
  );

  app.get<{
    Params: { product: string };
    Querystring: { includeResolved?: string; limit?: string };
  }>("/api/v1/feedback/:product/incidents", async (request) => {
    const product = parseProductParam(request.params.product);
    const caller = await resolveFeedbackAuth(request);
    chatRateLimits.feedbackRead.consumeOrThrow(caller.rateKey);
    const includeResolved =
      request.query.includeResolved === "true" || request.query.includeResolved === "1";
    const reqLimit = Number(request.query.limit);
    const limit = Number.isFinite(reqLimit) && reqLimit > 0 ? Math.min(reqLimit, 200) : 50;
    return getProviderIncidentsReport({ product, includeResolved, limit });
  });

  app.post("/api/v1/feedback/triage", async (request) => {
    const caller = await resolveFeedbackAuth(request);
    chatRateLimits.feedbackRead.consumeOrThrow(caller.rateKey);
    const data = parseBody(feedbackTriageSchema, request.body);
    const triage = await runFirstLineTriage({
      product: data.product,
      text: data.text,
      providerHint: data.provider ?? null,
      errorCode: data.errorCode ?? null,
      errorText: data.errorText ?? null,
    });
    return { ok: true, triage };
  });

  // --- Quick DM with Feedback Bot (for LSM.Comms employees) ---

  app.post<{ Params: { product: string } }>(
    "/api/v1/feedback/:product/dm",
    async (request, reply) => {
      const auth = await requireEmployee(request);
      const product = parseProductParam(request.params.product);
      const res = await openFeedbackBotDmForUser(auth, product);
      return reply.code(200).send(res);
    },
  );

  // --- External & Internal Feedback Submission API (JSON + base64 or multipart/form-data) ---

  app.post<{ Params: { product: string } }>(
    "/api/v1/feedback/:product/tickets",
    async (request, reply) => {
      const product = parseProductParam(request.params.product);
      const caller = await resolveFeedbackAuth(request, product);
      chatRateLimits.feedbackSubmit.consumeOrThrow(
        caller.rateKey,
        "Слишком много отправок обратной связи, попробуйте позже",
      );

      let messageText: string;
      let title: string | undefined;
      let category: FeedbackTicketCategory | undefined;
      let authorName: string;
      let authorEmail: string | undefined;
      let authorLogin: string | undefined;
      let metadata: FeedbackMetadataDTO | undefined;
      let files: FeedbackUploadFile[];

      if (request.isMultipart()) {
        const mp = await parseMultipartFeedback(request);
        messageText = (mp.fields.message ?? "").trim();
        if (!messageText) {
          throw new HttpError(400, "Поле message обязательно для отправки обращения");
        }
        title = mp.fields.title?.trim() || undefined;
        category = mp.fields.category
          ? parseBody(feedbackTicketCategorySchema, mp.fields.category)
          : undefined;
        authorName =
          mp.fields.authorName?.trim() ||
          (caller.kind === "user" ? caller.auth.displayName : "Пользователь API");
        authorEmail = mp.fields.authorEmail?.trim() || undefined;
        authorLogin = mp.fields.authorLogin?.trim() || undefined;
        metadata = parseOptionalMetadataJson(mp.fields.metadata);
        files = mp.files;
      } else {
        const data = parseBody(submitFeedbackTicketSchema, request.body);
        messageText = data.message;
        title = data.title;
        category = data.category;
        authorName =
          data.author?.name ||
          (caller.kind === "user" ? caller.auth.displayName : "Пользователь API");
        authorEmail = data.author?.email;
        authorLogin = data.author?.login;
        metadata = data.metadata;
        files = decodeBase64Attachments(data.attachments);
      }

      const result = await submitExternalFeedbackTicket({
        product,
        message: messageText,
        title,
        category,
        authorName,
        authorEmail,
        authorLogin,
        authorUser: caller.kind === "user" ? caller.auth : null,
        metadata,
        files,
      });
      return reply.code(201).send(result);
    },
  );

  app.get<{ Params: { product: string; ticketCode: string } }>(
    "/api/v1/feedback/:product/tickets/:ticketCode",
    async (request) => {
      const product = parseProductParam(request.params.product);
      const caller = await resolveFeedbackAuth(request, product);
      chatRateLimits.feedbackRead.consumeOrThrow(caller.rateKey);
      const detail = await getFeedbackTicketDetail(product, request.params.ticketCode);
      if (
        caller.kind === "user" &&
        caller.auth.role !== "admin" &&
        detail.ticket.authorUserId !== caller.auth.sub
      ) {
        throw new HttpError(403, "Доступ к чужому обращению запрещён");
      }
      return detail;
    },
  );

  app.post<{ Params: { product: string; ticketCode: string } }>(
    "/api/v1/feedback/:product/tickets/:ticketCode/comments",
    async (request, reply) => {
      const product = parseProductParam(request.params.product);
      const caller = await resolveFeedbackAuth(request, product);
      chatRateLimits.feedbackSubmit.consumeOrThrow(caller.rateKey);
      const existing = await getFeedbackTicketDetail(product, request.params.ticketCode);
      if (
        caller.kind === "user" &&
        caller.auth.role !== "admin" &&
        existing.ticket.authorUserId !== caller.auth.sub
      ) {
        throw new HttpError(403, "Нельзя комментировать чужое обращение через API");
      }

      let messageText: string;
      let authorName: string | undefined;
      let files: FeedbackUploadFile[];
      if (request.isMultipart()) {
        const mp = await parseMultipartFeedback(request);
        messageText = (mp.fields.message ?? "").trim();
        if (!messageText && mp.files.length === 0) {
          throw new HttpError(400, "Нужен текст комментария или хотя бы один файл");
        }
        authorName =
          mp.fields.authorName?.trim() ||
          (caller.kind === "user" ? caller.auth.displayName : undefined);
        files = mp.files;
      } else {
        const data = parseBody(submitFeedbackCommentSchema, request.body);
        messageText = data.message;
        authorName =
          data.authorName || (caller.kind === "user" ? caller.auth.displayName : undefined);
        files = decodeBase64Attachments(data.attachments);
      }

      const res = await addExternalFeedbackComment({
        product,
        ticketCode: request.params.ticketCode,
        message: messageText || "Прикреплённые файлы",
        authorName,
        files,
      });
      return reply.code(201).send(res);
    },
  );

  // --- Admin Endpoints ---

  app.get("/api/v1/admin/feedback/overview", async (request) => {
    await requireAdmin(request, "Доступ только для администраторов");
    return getAdminFeedbackOverview();
  });

  app.patch<{ Params: { product: string } }>(
    "/api/v1/admin/feedback/bots/:product",
    async (request) => {
      const auth = await requireAdmin(request, "Доступ только для администраторов");
      const product = parseProductParam(request.params.product);
      const data = parseBody(updateFeedbackBotSchema, request.body);
      const bot = await updateFeedbackBotConfig(product, data);
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "admin.feedback_bot_updated",
        targetType: "feedback_bot",
        targetId: bot.id,
        summary: `Обновлены настройки бота обратной связи ${product}`,
        ipAddress: request.ip,
      });
      return { ok: true, bot };
    },
  );

  app.post<{ Params: { product: string } }>(
    "/api/v1/admin/feedback/bots/:product/rotate-token",
    async (request) => {
      const auth = await requireAdmin(request, "Доступ только для администраторов");
      const product = parseProductParam(request.params.product);
      const res = await rotateFeedbackBotToken(product);
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "admin.feedback_token_rotated",
        targetType: "feedback_bot",
        targetId: res.bot.id,
        summary: `Перевыпущен Feedback API токен для ${product}`,
        ipAddress: request.ip,
      });
      return { ok: true, ...res };
    },
  );

  app.post("/api/v1/admin/feedback/incidents", async (request, reply) => {
    const auth = await requireAdmin(request, "Доступ только для администраторов");
    const data = parseBody(createProviderIncidentSchema, request.body);
    const incident = await createManualProviderIncident(data, auth.sub);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.provider_incident_created",
      targetType: "provider_incident",
      targetId: incident.id,
      summary: `Создан инцидент провайдера ${incident.providerName}: ${incident.title}`,
      ipAddress: request.ip,
    });
    return reply.code(201).send({ ok: true, incident });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/admin/feedback/incidents/:id", async (request) => {
    const auth = await requireAdmin(request, "Доступ только для администраторов");
    const id = assertUuid(request.params.id, 404, "Инцидент не найден");
    const data = parseBody(updateProviderIncidentSchema, request.body);
    const incident = await updateManualProviderIncident(id, data);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.provider_incident_updated",
      targetType: "provider_incident",
      targetId: incident.id,
      summary: `Обновлён инцидент провайдера ${incident.providerName} (${incident.status})`,
      ipAddress: request.ip,
    });
    return { ok: true, incident };
  });

  app.delete<{ Params: { id: string } }>(
    "/api/v1/admin/feedback/incidents/:id",
    async (request) => {
      const auth = await requireAdmin(request, "Доступ только для администраторов");
      const id = assertUuid(request.params.id, 404, "Инцидент не найден");
      await deleteProviderIncident(id);
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "admin.provider_incident_deleted",
        targetType: "provider_incident",
        targetId: id,
        summary: `Удалён инцидент провайдера ${id}`,
        ipAddress: request.ip,
      });
      return { ok: true };
    },
  );

  app.post("/api/v1/admin/feedback/providers/poll", async (request) => {
    await requireAdmin(request, "Доступ только для администраторов");
    const res = await pollAllProviderStatuses();
    return { ok: true, ...res };
  });
}
