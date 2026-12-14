import { randomBytes } from "node:crypto";
import {
  computeMailThreadKey,
  type ExchangeScheduledMailDTO,
  type SendExchangeMailInput,
  setExchangeMailCategoriesSchema,
} from "@lsm/shared";
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { exchangeMailMessages, exchangeScheduledMail } from "../db/schema.js";
import { assertUuid, HttpError, parseBody } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { stripHtmlToText } from "../services/ews.js";
import {
  ewsDeleteMailItem,
  ewsGetAttachment,
  ewsGetMailMessagesBatch,
  ewsGetMailMimeContent,
  ewsSendMail,
  ewsSetMailCategories,
} from "../services/ews-mail.js";
import { accountRowToEwsConfig } from "../services/exchange-sync.js";
import { buildRfc5322Eml } from "./exchange-mail-eml.js";
import {
  emitExch,
  findMailOrThrow,
  getConnectedAccount,
  requireExchEmployee,
  toMailDto,
} from "./exchange-mail-folders.js";

function toScheduledDto(r: typeof exchangeScheduledMail.$inferSelect): ExchangeScheduledMailDTO {
  return {
    id: r.id,
    scheduledAt: toIso(r.scheduledAt),
    subject: r.payload.subject || "(Без темы)",
    to: r.payload.to ?? [],
    cc: r.payload.cc ?? [],
    status: r.status,
    error: r.error ?? null,
    createdAt: toIso(r.createdAt),
  };
}

export async function scheduleMailSend(
  userId: string,
  payload: SendExchangeMailInput,
  scheduledAtIso: string,
): Promise<ExchangeScheduledMailDTO> {
  const scheduledDate = new Date(scheduledAtIso);
  if (!Number.isFinite(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now() + 15_000) {
    throw new HttpError(400, "Время отложенной отправки должно быть в будущем");
  }
  const [inserted] = await db
    .insert(exchangeScheduledMail)
    .values({
      userId,
      scheduledAt: scheduledDate,
      payload: { ...payload, scheduledAt: undefined, saveAsDraft: false },
      status: "pending",
    })
    .returning();
  emitExch(userId, "mail");
  return toScheduledDto(inserted!);
}

let scheduledMailBusy = false;
export async function dispatchDueScheduledMail(): Promise<void> {
  if (scheduledMailBusy || process.env.NODE_ENV === "test") return;
  scheduledMailBusy = true;
  try {
    const due = await db
      .select()
      .from(exchangeScheduledMail)
      .where(
        and(
          eq(exchangeScheduledMail.status, "pending"),
          lte(exchangeScheduledMail.scheduledAt, new Date()),
        ),
      )
      .orderBy(asc(exchangeScheduledMail.scheduledAt))
      .limit(10);

    for (const candidate of due) {
      // Atomic claim prevents duplicate delivery across horizontal API replicas
      const [row] = await db
        .update(exchangeScheduledMail)
        .set({ status: "sent", error: null })
        .where(
          and(
            eq(exchangeScheduledMail.id, candidate.id),
            eq(exchangeScheduledMail.status, "pending"),
          ),
        )
        .returning();
      if (!row) continue;
      try {
        const account = await getConnectedAccount(row.userId);
        if (!account) throw new Error("Аккаунт Exchange не подключён");
        const cfg = accountRowToEwsConfig(account);
        const data = row.payload;
        let parentConversationId: string | null = null;
        let parentInReplyTo: string | null = null;
        let inheritedThreadKey: string | null = null;
        if (data.replyToMessageId) {
          const [parent] = await db
            .select()
            .from(exchangeMailMessages)
            .where(
              and(
                eq(exchangeMailMessages.id, data.replyToMessageId),
                eq(exchangeMailMessages.userId, row.userId),
              ),
            )
            .limit(1);
          if (parent) {
            parentConversationId = parent.conversationId ?? null;
            parentInReplyTo = parent.internetMessageId ?? null;
            inheritedThreadKey = parent.threadKey || null;
          }
        }
        const mergedAttachments = [...(data.attachments ?? [])];
        if (data.forwardAttachments && data.forwardAttachments.length > 0) {
          for (const ref of data.forwardAttachments) {
            const [src] = await db
              .select({ attachments: exchangeMailMessages.attachments })
              .from(exchangeMailMessages)
              .where(
                and(
                  eq(exchangeMailMessages.id, ref.messageId),
                  eq(exchangeMailMessages.userId, row.userId),
                ),
              )
              .limit(1);
            if (!src?.attachments?.some((a) => a.attachmentId === ref.attachmentId)) continue;
            const dl = await ewsGetAttachment(cfg, ref.attachmentId).catch(() => null);
            if (dl) {
              mergedAttachments.push({
                name: dl.name || ref.name,
                contentType: dl.contentType || ref.contentType,
                contentBase64: dl.contentBytes.toString("base64"),
              });
            }
          }
        }
        const effectiveSubject = data.subject.trim() || "(Без темы)";
        const sent = await ewsSendMail(cfg, {
          to: data.to,
          cc: data.cc,
          bcc: data.bcc,
          subject: effectiveSubject,
          body: data.body,
          isHtml: data.isHtml,
          importance: data.importance,
          inReplyTo: parentInReplyTo,
          requestReadReceipt: data.requestReadReceipt,
          attachments: mergedAttachments.length > 0 ? mergedAttachments : undefined,
        });
        const now = new Date();
        const plainText = data.isHtml ? stripHtmlToText(data.body) : data.body;
        const toList = (emails: string[]) => emails.map((email) => ({ name: email, email }));
        await db
          .insert(exchangeMailMessages)
          .values({
            userId: row.userId,
            folder: "sentitems",
            ewsItemId: sent.itemId || `local-sent-${randomBytes(8).toString("hex")}`,
            conversationId: parentConversationId,
            threadKey:
              inheritedThreadKey || computeMailThreadKey(parentConversationId, effectiveSubject),
            inReplyTo: parentInReplyTo,
            subject: effectiveSubject,
            fromName: account.email,
            fromEmail: account.email,
            toRecipients: toList(data.to),
            ccRecipients: toList(data.cc),
            bccRecipients: toList(data.bcc),
            bodyPreview: plainText.slice(0, 240),
            bodyText: plainText,
            bodyHtml: data.isHtml ? data.body : null,
            importance: data.importance,
            isRead: true,
            isFlagged: false,
            hasAttachments: sent.attachments.length > 0,
            attachments: sent.attachments,
            receivedAt: now,
            syncedAt: now,
          })
          .onConflictDoNothing();
        if (data.draftId) {
          const [oldDraft] = await db
            .select()
            .from(exchangeMailMessages)
            .where(
              and(
                eq(exchangeMailMessages.id, data.draftId),
                eq(exchangeMailMessages.userId, row.userId),
                eq(exchangeMailMessages.folder, "drafts"),
              ),
            )
            .limit(1);
          if (oldDraft) {
            await ewsDeleteMailItem(cfg, oldDraft.ewsItemId, oldDraft.ewsChangeKey, true).catch(
              () => {},
            );
            await db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.id, oldDraft.id));
          }
        }
        emitExch(row.userId, "mail");
      } catch (err) {
        await db
          .update(exchangeScheduledMail)
          .set({
            status: "failed",
            error: err instanceof Error ? err.message : "Ошибка отправки",
          })
          .where(eq(exchangeScheduledMail.id, row.id));
        emitExch(row.userId, "mail");
      }
    }
  } catch {
    /* ignore transient DB errors */
  } finally {
    scheduledMailBusy = false;
  }
}

export function registerExchangeMailScheduledRoutes(app: FastifyInstance): void {
  app.get("/api/v1/exchange/mail/scheduled", async (request) => {
    const auth = await requireExchEmployee(request);
    const rows = await db
      .select()
      .from(exchangeScheduledMail)
      .where(
        and(
          eq(exchangeScheduledMail.userId, auth.sub),
          inArray(exchangeScheduledMail.status, ["pending", "failed"]),
        ),
      )
      .orderBy(asc(exchangeScheduledMail.scheduledAt))
      .limit(50);
    return { items: rows.map(toScheduledDto) };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/exchange/mail/scheduled/:id", async (request) => {
    const auth = await requireExchEmployee(request);
    const id = assertUuid(request.params.id, 404, "Запланированное письмо не найдено");
    const [removed] = await db
      .delete(exchangeScheduledMail)
      .where(
        and(
          eq(exchangeScheduledMail.id, id),
          eq(exchangeScheduledMail.userId, auth.sub),
          inArray(exchangeScheduledMail.status, ["pending", "failed"]),
        ),
      )
      .returning();
    if (!removed) throw new HttpError(404, "Запланированное письмо не найдено или уже отправлено");
    emitExch(auth.sub, "mail");
    return { ok: true, payload: removed.payload };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/categories", async (request) => {
    const auth = await requireExchEmployee(request);
    const { categories } = parseBody(setExchangeMailCategoriesSchema, request.body);
    const uniqueCats = Array.from(new Set(categories.map((c) => c.trim()).filter(Boolean)));
    const row = await findMailOrThrow(auth.sub, request.params.id);
    let nextChangeKey = row.ewsChangeKey;
    let syncedToServer = true;
    const account = await getConnectedAccount(auth.sub);
    if (account && !row.ewsItemId.startsWith("local-")) {
      try {
        nextChangeKey = (
          await ewsSetMailCategories(
            accountRowToEwsConfig(account),
            row.ewsItemId,
            row.ewsChangeKey,
            uniqueCats,
          )
        ).changeKey;
      } catch {
        syncedToServer = false;
      }
    }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ categories: uniqueCats, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    emitExch(auth.sub, "mail");
    return { message: toMailDto(updated!), syncedToServer };
  });

  app.get<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/headers", async (request) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    const account = await getConnectedAccount(auth.sub);
    let internetHeaders: Array<{ name: string; value: string }> = [];
    if (account && !row.ewsItemId.startsWith("local-")) {
      try {
        const [full] = await ewsGetMailMessagesBatch(
          accountRowToEwsConfig(account),
          [row.ewsItemId],
          row.folder,
        );
        if (full?.internetHeaders?.length) internetHeaders = full.internetHeaders;
      } catch {
        /* fallback to DB headers */
      }
    }
    return { headers: internetHeaders };
  });

  app.get<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/eml", async (request, reply) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    const dto = toMailDto(row);
    const safeName = `${(dto.subject || "message").replace(/[^\p{L}\p{N}_ -]+/gu, "_").slice(0, 60)}.eml`;
    const account = await getConnectedAccount(auth.sub);
    if (account && !row.ewsItemId.startsWith("local-")) {
      try {
        const nativeMime = await ewsGetMailMimeContent(
          accountRowToEwsConfig(account),
          row.ewsItemId,
        );
        if (nativeMime) {
          reply
            .header("Content-Type", "message/rfc822; charset=utf-8")
            .header(
              "Content-Disposition",
              `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
            )
            .header("X-Content-Type-Options", "nosniff");
          return reply.send(nativeMime);
        }
      } catch {
        /* fallback to synthesized RFC 5322 EML */
      }
    }
    const downloadedAtts: Array<{ name: string; contentType: string; contentBytes: Buffer }> = [];
    const nonInlineAtts = dto.attachments.filter((a) => !a.isInline).slice(0, 10);
    if (nonInlineAtts.length > 0 && account) {
      const cfg = accountRowToEwsConfig(account);
      for (const att of nonInlineAtts) {
        try {
          downloadedAtts.push(await ewsGetAttachment(cfg, att.attachmentId));
        } catch {
          /* skip unavailable attachment */
        }
      }
    }
    const eml = buildRfc5322Eml(dto, downloadedAtts);
    reply
      .header("Content-Type", "message/rfc822; charset=utf-8")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`)
      .header("X-Content-Type-Options", "nosniff");
    return reply.send(eml);
  });
}
