import { randomBytes } from "node:crypto";
import {
  bulkExchangeMailActionSchema,
  computeMailThreadKey,
  type ExchangeSystemMailFolder,
  flagExchangeMailSchema,
  markExchangeMailReadSchema,
  markExchangeMailThreadReadSchema,
  moveExchangeMailSchema,
  SYSTEM_MAIL_FOLDERS,
  sendExchangeMailSchema,
} from "@lsm/shared";
import { and, eq, inArray, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { exchangeMailFolders, exchangeMailMessages } from "../db/schema.js";
import { HttpError, parseBody } from "../lib/http.js";
import { stripHtmlToText } from "../services/ews.js";
import {
  ewsDeleteMailItem,
  ewsGetAttachment,
  ewsMarkMailRead,
  ewsMoveMailItem,
  ewsSendMail,
  ewsSetMailFlag,
} from "../services/ews-mail.js";
import { accountRowToEwsConfig } from "../services/exchange-sync.js";
import { runWithConcurrency } from "./exchange-mail-eml.js";
import {
  emitExch,
  findMailOrThrow,
  getBadgeCounts,
  getConnectedAccount,
  requireExchEmployee,
  toMailDto,
} from "./exchange-mail-folders.js";
import { scheduleMailSend } from "./exchange-mail-scheduled.js";

export function registerExchangeMailActionRoutes(app: FastifyInstance): void {
  app.post("/api/v1/exchange/mail/thread/read", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(markExchangeMailThreadReadSchema, request.body);
    if (!data.threadKey && !data.conversationId)
      throw new HttpError(400, "Укажите threadKey или conversationId");
    const matchCond =
      data.threadKey && data.conversationId
        ? or(
            eq(exchangeMailMessages.threadKey, data.threadKey),
            eq(exchangeMailMessages.conversationId, data.conversationId),
          )!
        : data.threadKey
          ? eq(exchangeMailMessages.threadKey, data.threadKey)
          : eq(exchangeMailMessages.conversationId, data.conversationId!);

    const targetRows = await db
      .select({
        id: exchangeMailMessages.id,
        ewsItemId: exchangeMailMessages.ewsItemId,
        ewsChangeKey: exchangeMailMessages.ewsChangeKey,
        isRead: exchangeMailMessages.isRead,
      })
      .from(exchangeMailMessages)
      .where(
        and(
          eq(exchangeMailMessages.userId, auth.sub),
          matchCond,
          eq(exchangeMailMessages.isRead, !data.isRead),
        ),
      );

    let syncedToServer = true;
    if (targetRows.length > 0) {
      const account = await getConnectedAccount(auth.sub);
      const ewsCfg = account ? accountRowToEwsConfig(account) : null;
      await Promise.all(
        targetRows.map(async (r) => {
          let nextCk = r.ewsChangeKey;
          if (ewsCfg) {
            try {
              nextCk = (await ewsMarkMailRead(ewsCfg, r.ewsItemId, r.ewsChangeKey, data.isRead))
                .changeKey;
            } catch {
              syncedToServer = false;
            }
          }
          await db
            .update(exchangeMailMessages)
            .set({ isRead: data.isRead, ewsChangeKey: nextCk })
            .where(eq(exchangeMailMessages.id, r.id));
        }),
      );
      emitExch(auth.sub, "mail");
    }

    const badges = await getBadgeCounts(auth.sub);
    return {
      updatedIds: targetRows.map((r) => r.id),
      unreadInboxCount: badges.unreadInboxCount,
      syncedToServer,
    };
  });

  app.post("/api/v1/exchange/mail/bulk", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(bulkExchangeMailActionSchema, request.body);
    if (data.action === "move" && !data.targetFolder)
      throw new HttpError(400, "Укажите целевую папку для перемещения");

    const matchCond =
      data.threadKeys && data.threadKeys.length > 0
        ? or(
            inArray(exchangeMailMessages.id, data.ids),
            inArray(exchangeMailMessages.threadKey, data.threadKeys),
          )!
        : inArray(exchangeMailMessages.id, data.ids);
    const allMatched = await db
      .select()
      .from(exchangeMailMessages)
      .where(and(eq(exchangeMailMessages.userId, auth.sub), matchCond));
    // Protect sentitems/deleteditems/junkemail/drafts copies when archiving/moving/deleting a thread
    // from another folder so Trash items are never silently HardDeleted and Drafts/Sent stay intact
    let rows =
      (data.action === "move" || data.action === "delete") && data.scopeFolder
        ? allMatched.filter((r) => {
            if (data.ids.includes(r.id)) return true;
            if (r.folder === "deleteditems" && data.scopeFolder !== "deleteditems") return false;
            if (r.folder === "junkemail" && data.scopeFolder !== "junkemail") return false;
            if (r.folder === "drafts" && data.scopeFolder !== "drafts") return false;
            if (
              r.folder === "sentitems" &&
              data.scopeFolder !== "sentitems" &&
              data.scopeFolder !== "all"
            )
              return false;
            return true;
          })
        : allMatched;
    if (data.action === "flag" && data.threadKeys && data.threadKeys.length > 0) {
      const latestByThread = new Map<string, (typeof rows)[number]>();
      for (const r of rows) {
        const cur = latestByThread.get(r.threadKey);
        if (!cur || r.receivedAt.getTime() > cur.receivedAt.getTime()) {
          latestByThread.set(r.threadKey, r);
        }
      }
      rows = Array.from(latestByThread.values());
    }
    if (rows.length === 0) {
      const badges = await getBadgeCounts(auth.sub);
      return { ok: true, updatedCount: 0, syncedToServer: true, ...badges };
    }

    let targetEwsFolderId: string | null = null;
    if (
      data.action === "move" &&
      data.targetFolder &&
      !SYSTEM_MAIL_FOLDERS.includes(data.targetFolder as ExchangeSystemMailFolder)
    ) {
      const [cf] = await db
        .select()
        .from(exchangeMailFolders)
        .where(
          and(
            eq(exchangeMailFolders.userId, auth.sub),
            eq(exchangeMailFolders.folderKey, data.targetFolder),
          ),
        )
        .limit(1);
      if (!cf) throw new HttpError(404, "Целевая папка не найдена");
      targetEwsFolderId = cf.ewsFolderId;
    }

    const account = await getConnectedAccount(auth.sub);
    const ewsCfg = account ? accountRowToEwsConfig(account) : null;
    let ewsFailed = false;

    await runWithConcurrency(rows, 5, async (row) => {
      if (data.action === "read" || data.action === "unread") {
        const isRead = data.action === "read";
        let ck = row.ewsChangeKey;
        if (ewsCfg)
          try {
            ck = (await ewsMarkMailRead(ewsCfg, row.ewsItemId, row.ewsChangeKey, isRead)).changeKey;
          } catch {
            ewsFailed = true;
          }
        await db
          .update(exchangeMailMessages)
          .set({ isRead, ewsChangeKey: ck })
          .where(eq(exchangeMailMessages.id, row.id));
      } else if (data.action === "flag" || data.action === "unflag") {
        const isFlagged = data.action === "flag";
        let ck = row.ewsChangeKey;
        if (ewsCfg)
          try {
            ck = (await ewsSetMailFlag(ewsCfg, row.ewsItemId, row.ewsChangeKey, isFlagged))
              .changeKey;
          } catch {
            ewsFailed = true;
          }
        await db
          .update(exchangeMailMessages)
          .set({ isFlagged, ewsChangeKey: ck })
          .where(eq(exchangeMailMessages.id, row.id));
      } else if (data.action === "move" && data.targetFolder) {
        let nextItemId = row.ewsItemId;
        let nextCk = row.ewsChangeKey;
        if (ewsCfg)
          try {
            ({ itemId: nextItemId, changeKey: nextCk } = await ewsMoveMailItem(
              ewsCfg,
              row.ewsItemId,
              row.ewsChangeKey,
              data.targetFolder,
              targetEwsFolderId,
            ));
          } catch {
            ewsFailed = true;
          }
        await db
          .update(exchangeMailMessages)
          .set({ folder: data.targetFolder, ewsItemId: nextItemId, ewsChangeKey: nextCk })
          .where(eq(exchangeMailMessages.id, row.id));
      } else if (data.action === "delete") {
        const hard = row.folder === "deleteditems";
        if (hard) {
          if (ewsCfg)
            await ewsDeleteMailItem(ewsCfg, row.ewsItemId, row.ewsChangeKey, true).catch(() => {
              ewsFailed = true;
            });
          await db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.id, row.id));
        } else {
          let nextItemId = row.ewsItemId;
          let nextCk = row.ewsChangeKey;
          if (ewsCfg)
            try {
              ({ itemId: nextItemId, changeKey: nextCk } = await ewsMoveMailItem(
                ewsCfg,
                row.ewsItemId,
                row.ewsChangeKey,
                "deleteditems",
              ));
            } catch {
              ewsFailed = true;
            }
          await db
            .update(exchangeMailMessages)
            .set({ folder: "deleteditems", ewsItemId: nextItemId, ewsChangeKey: nextCk })
            .where(eq(exchangeMailMessages.id, row.id));
        }
      }
    });

    emitExch(auth.sub, "mail");
    const badges = await getBadgeCounts(auth.sub);
    return {
      ok: true,
      updatedCount: rows.length,
      syncedToServer: !ewsFailed,
      movedItems:
        data.action === "move" || data.action === "delete"
          ? rows.map((r) => ({ id: r.id, prevFolder: r.folder }))
          : undefined,
      ...badges,
    };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/read", async (request) => {
    const auth = await requireExchEmployee(request);
    const { isRead } = parseBody(markExchangeMailReadSchema, request.body);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    let nextChangeKey = row.ewsChangeKey;
    let syncedToServer = true;
    const account = await getConnectedAccount(auth.sub);
    if (account)
      try {
        nextChangeKey = (
          await ewsMarkMailRead(
            accountRowToEwsConfig(account),
            row.ewsItemId,
            row.ewsChangeKey,
            isRead,
          )
        ).changeKey;
      } catch {
        syncedToServer = false;
      }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ isRead, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    emitExch(auth.sub, "mail");
    return { message: toMailDto(updated!), syncedToServer };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/flag", async (request) => {
    const auth = await requireExchEmployee(request);
    const { isFlagged } = parseBody(flagExchangeMailSchema, request.body);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    let nextChangeKey = row.ewsChangeKey;
    let syncedToServer = true;
    const account = await getConnectedAccount(auth.sub);
    if (account)
      try {
        nextChangeKey = (
          await ewsSetMailFlag(
            accountRowToEwsConfig(account),
            row.ewsItemId,
            row.ewsChangeKey,
            isFlagged,
          )
        ).changeKey;
      } catch {
        syncedToServer = false;
      }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ isFlagged, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    const badges = await getBadgeCounts(auth.sub);
    emitExch(auth.sub, "mail");
    return { message: toMailDto(updated!), flaggedCount: badges.flaggedCount, syncedToServer };
  });

  app.post<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/move", async (request) => {
    const auth = await requireExchEmployee(request);
    const { targetFolder } = parseBody(
      moveExchangeMailSchema,
      request.body,
      "Укажите целевую папку",
    );
    const row = await findMailOrThrow(auth.sub, request.params.id);
    let targetEwsFolderId: string | null = null;
    if (!SYSTEM_MAIL_FOLDERS.includes(targetFolder as ExchangeSystemMailFolder)) {
      const [cf] = await db
        .select()
        .from(exchangeMailFolders)
        .where(
          and(
            eq(exchangeMailFolders.userId, auth.sub),
            eq(exchangeMailFolders.folderKey, targetFolder),
          ),
        )
        .limit(1);
      if (!cf) throw new HttpError(404, "Целевая папка не найдена");
      targetEwsFolderId = cf.ewsFolderId;
    }
    let nextItemId = row.ewsItemId;
    let nextChangeKey = row.ewsChangeKey;
    let syncedToServer = true;
    const account = await getConnectedAccount(auth.sub);
    if (account) {
      try {
        ({ itemId: nextItemId, changeKey: nextChangeKey } = await ewsMoveMailItem(
          accountRowToEwsConfig(account),
          row.ewsItemId,
          row.ewsChangeKey,
          targetFolder,
          targetEwsFolderId,
        ));
      } catch {
        syncedToServer = false;
      }
    }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ folder: targetFolder, ewsItemId: nextItemId, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    emitExch(auth.sub, "mail");
    return { message: toMailDto(updated!), syncedToServer };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/exchange/mail/:id", async (request) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    const hardDelete = row.folder === "deleteditems";
    let syncedToServer = true;
    const account = await getConnectedAccount(auth.sub);
    if (hardDelete) {
      if (account)
        await ewsDeleteMailItem(
          accountRowToEwsConfig(account),
          row.ewsItemId,
          row.ewsChangeKey,
          true,
        ).catch(() => {
          syncedToServer = false;
        });
      await db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.id, row.id));
    } else {
      let nextItemId = row.ewsItemId;
      let nextCk = row.ewsChangeKey;
      if (account)
        try {
          ({ itemId: nextItemId, changeKey: nextCk } = await ewsMoveMailItem(
            accountRowToEwsConfig(account),
            row.ewsItemId,
            row.ewsChangeKey,
            "deleteditems",
          ));
        } catch {
          syncedToServer = false;
        }
      await db
        .update(exchangeMailMessages)
        .set({ folder: "deleteditems", ewsItemId: nextItemId, ewsChangeKey: nextCk })
        .where(eq(exchangeMailMessages.id, row.id));
    }
    emitExch(auth.sub, "mail");
    return { ok: true, hardDeleted: hardDelete, syncedToServer };
  });

  app.post("/api/v1/exchange/mail/send", async (request, reply) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(
      sendExchangeMailSchema,
      request.body,
      "Проверьте адреса получателей, тему и текст письма",
    );
    if (!data.saveAsDraft) {
      if (data.to.length === 0) throw new HttpError(400, "Укажите хотя бы одного получателя");
      if (!data.subject.trim()) throw new HttpError(400, "Укажите тему письма");
      const hasAnyAttachment =
        (data.attachments?.length ?? 0) > 0 || (data.forwardAttachments?.length ?? 0) > 0;
      if (!data.body.trim() && !hasAnyAttachment) throw new HttpError(400, "Введите текст письма");
    }
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Подключите аккаунт Exchange, чтобы отправлять письма");
    if (!data.saveAsDraft && data.scheduledAt) {
      const scheduled = await scheduleMailSend(auth.sub, data, data.scheduledAt);
      return reply.code(201).send({ ok: true, message: null, scheduled });
    }

    let parentConversationId: string | null = null;
    let parentInReplyTo: string | null = null;
    let inheritedThreadKey: string | null = null;
    if (data.replyToMessageId) {
      const [pm] = await db
        .select()
        .from(exchangeMailMessages)
        .where(
          and(
            eq(exchangeMailMessages.id, data.replyToMessageId),
            eq(exchangeMailMessages.userId, auth.sub),
          ),
        )
        .limit(1);
      if (pm) {
        parentConversationId = pm.conversationId;
        parentInReplyTo = pm.internetMessageId;
        inheritedThreadKey = pm.threadKey || computeMailThreadKey(pm.conversationId, pm.subject);
      }
    } else if (data.draftId) {
      const [prevDraft] = await db
        .select()
        .from(exchangeMailMessages)
        .where(
          and(
            eq(exchangeMailMessages.id, data.draftId),
            eq(exchangeMailMessages.userId, auth.sub),
            eq(exchangeMailMessages.folder, "drafts"),
          ),
        )
        .limit(1);
      if (prevDraft) {
        parentConversationId = prevDraft.conversationId;
        parentInReplyTo = prevDraft.inReplyTo;
        if (prevDraft.inReplyTo || prevDraft.conversationId) {
          inheritedThreadKey = prevDraft.threadKey;
        }
      }
    }

    const effectiveSubject = data.subject.trim() || "(Без темы)";
    const resolvedForwardAttachments: Array<{
      name: string;
      contentType: string;
      contentBase64: string;
    }> = [];
    if (data.forwardAttachments && data.forwardAttachments.length > 0) {
      const cfg = accountRowToEwsConfig(account);
      for (const ref of data.forwardAttachments) {
        const srcRow = await findMailOrThrow(auth.sub, ref.messageId);
        const srcAtt = (Array.isArray(srcRow.attachments) ? srcRow.attachments : []).find(
          (a) => a.attachmentId === ref.attachmentId,
        );
        if (!srcAtt) continue;
        const downloaded = await ewsGetAttachment(cfg, srcAtt.attachmentId);
        resolvedForwardAttachments.push({
          name: downloaded.name || ref.name,
          contentType: downloaded.contentType || ref.contentType || "application/octet-stream",
          contentBase64: downloaded.contentBytes.toString("base64"),
        });
      }
    }
    const mergedAttachments = [...(data.attachments ?? []), ...resolvedForwardAttachments];
    if (mergedAttachments.length > 20) {
      throw new HttpError(400, "Слишком много вложений (максимум 20)");
    }
    try {
      const sent = await ewsSendMail(accountRowToEwsConfig(account), {
        to: data.to,
        cc: data.cc,
        bcc: data.bcc,
        subject: effectiveSubject,
        body: data.body || "",
        isHtml: data.isHtml,
        importance: data.importance,
        inReplyTo: parentInReplyTo,
        saveAsDraft: data.saveAsDraft,
        requestReadReceipt: data.requestReadReceipt,
        attachments: mergedAttachments.length > 0 ? mergedAttachments : undefined,
      });
      const now = new Date();
      const plainText = data.isHtml ? stripHtmlToText(data.body) : data.body;
      const toList = (emails: string[]) => emails.map((email) => ({ name: email, email }));
      const [inserted] = await db
        .insert(exchangeMailMessages)
        .values({
          userId: auth.sub,
          folder: data.saveAsDraft ? "drafts" : "sentitems",
          ewsItemId: sent.itemId || `local-sent-${randomBytes(8).toString("hex")}`,
          conversationId: parentConversationId,
          threadKey:
            inheritedThreadKey || computeMailThreadKey(parentConversationId, effectiveSubject),
          inReplyTo: parentInReplyTo,
          subject: effectiveSubject,
          fromName: auth.displayName,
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
        .onConflictDoNothing()
        .returning();
      if (data.draftId) {
        const [oldDraft] = await db
          .select()
          .from(exchangeMailMessages)
          .where(
            and(
              eq(exchangeMailMessages.id, data.draftId),
              eq(exchangeMailMessages.userId, auth.sub),
              eq(exchangeMailMessages.folder, "drafts"),
            ),
          )
          .limit(1);
        if (oldDraft) {
          await ewsDeleteMailItem(
            accountRowToEwsConfig(account),
            oldDraft.ewsItemId,
            oldDraft.ewsChangeKey,
            true,
          ).catch(() => {});
          await db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.id, oldDraft.id));
        }
      }
      emitExch(auth.sub, "mail");
      return reply.code(201).send({ ok: true, message: inserted ? toMailDto(inserted) : null });
    } catch (err) {
      throw new HttpError(
        502,
        err instanceof Error ? err.message : "Не удалось отправить письмо через Exchange",
      );
    }
  });
}
