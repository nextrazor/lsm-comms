import {
  computeMailThreadKey,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFolder,
  exchangeMailFilterSchema,
  exchangeMailFolderSchema,
  exchangeMailSortSchema,
  extractCidReferencesFromHtml,
  loadMoreExchangeMailSchema,
  searchServerExchangeMailSchema,
  selectCidInlineAttachments,
} from "@lsm/shared";
import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import { exchangeMailFolders, exchangeMailMessages } from "../db/schema.js";
import { escapeLikePattern, HttpError, parseBody, requireUser } from "../lib/http.js";
import {
  ewsFindMailMessagesPage,
  ewsGetAttachment,
  ewsGetMailMessagesBatch,
} from "../services/ews-mail.js";
import { upsertSyncedMailItems } from "../services/exchange-mail-sync.js";
import { accountRowToEwsConfig, loadMoreUserMailFromExchange } from "../services/exchange-sync.js";
import { registerExchangeMailActionRoutes } from "./exchange-mail-actions.js";
import { detectSafeInlineMime, parseMailSearchQuery } from "./exchange-mail-eml.js";
import {
  ensureMailSchemaColumns,
  findMailOrThrow,
  getBadgeCounts,
  getConnectedAccount,
  mailSummaryCols,
  registerExchangeMailFolderRoutes,
  requireExchEmployee,
  toMailDto,
} from "./exchange-mail-folders.js";
import { registerExchangeMailScheduledRoutes } from "./exchange-mail-scheduled.js";

function needsMailHydration(row: {
  ewsItemId: string;
  bodyText: string | null;
  bodyHtml: string | null;
  attachments: unknown;
}): boolean {
  if (!row.bodyText && !row.bodyHtml) return true;
  if (!row.bodyHtml || row.ewsItemId.startsWith("local-")) return false;
  const cidRefs = extractCidReferencesFromHtml(row.bodyHtml);
  if (cidRefs.length === 0) return false;
  const atts = Array.isArray(row.attachments)
    ? (row.attachments as ExchangeMailAttachmentDTO[])
    : [];
  return selectCidInlineAttachments(atts, row.bodyHtml).length === 0;
}

function safeDecodeAttachmentId(raw: string): string {
  try {
    return raw.includes("%") ? decodeURIComponent(raw) : raw;
  } catch {
    return raw;
  }
}

async function serveMailAttachment(
  request: FastifyRequest,
  reply: FastifyReply,
  messageId: string,
  rawAttachmentId: string,
  query: { token?: string; download?: string },
) {
  const auth = await requireUser(request, typeof query.token === "string" ? query.token : null);
  if (auth.role === "guest") throw new HttpError(401, "Unauthorized");
  const row = await findMailOrThrow(auth.sub, messageId);
  const attId = safeDecodeAttachmentId(rawAttachmentId);
  const normSlashes = attId.replace(/\/+/g, "/");
  const atts = Array.isArray(row.attachments) ? row.attachments : [];
  const attMeta =
    atts.find((a) => a.attachmentId === attId) ??
    atts.find((a) => a.attachmentId === rawAttachmentId) ??
    atts.find((a) => a.attachmentId.replace(/\/+/g, "/") === normSlashes);
  if (!attMeta) throw new HttpError(404, "Вложение не найдено");
  const account = await getConnectedAccount(auth.sub);
  if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
  const downloaded = await ewsGetAttachment(accountRowToEwsConfig(account), attMeta.attachmentId);
  const safeFileName = (downloaded.name || attMeta.name || "attachment").replace(/["\r\n]/g, "_");
  const rawContentType = (
    downloaded.contentType ||
    attMeta.contentType ||
    "application/octet-stream"
  )
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const detectedMime = detectSafeInlineMime(downloaded.contentBytes, rawContentType, safeFileName);
  const isInlineSafe = detectedMime !== null;
  const forceDownload = query.download === "1" || !isInlineSafe;
  const responseMime = detectedMime ?? "application/octet-stream";
  reply
    .header("Content-Type", responseMime)
    .header(
      "Content-Disposition",
      `${forceDownload ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeFileName)}`,
    )
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "sandbox")
    .header("Cache-Control", "private, max-age=86400");
  return reply.send(downloaded.contentBytes);
}

export async function registerExchangeMailRoutes(app: FastifyInstance): Promise<void> {
  await ensureMailSchemaColumns();
  registerExchangeMailFolderRoutes(app);

  app.get<{
    Querystring: {
      folder?: string;
      q?: string;
      searchAllFolders?: string;
      limit?: string;
      offset?: string;
      filter?: string;
      sort?: string;
    };
  }>("/api/v1/exchange/mail", async (request) => {
    const auth = await requireExchEmployee(request);
    const folder: ExchangeMailFolder = request.query.folder
      ? parseBody(exchangeMailFolderSchema, request.query.folder, "Некорректная папка почты")
      : "inbox";
    const filter = request.query.filter
      ? parseBody(exchangeMailFilterSchema, request.query.filter, "Некорректный фильтр")
      : "all";
    const sort = request.query.sort
      ? parseBody(exchangeMailSortSchema, request.query.sort, "Некорректная сортировка")
      : "newest";
    const limit = Math.max(10, Math.min(200, Number(request.query.limit) || 40));
    const offset = Math.max(0, Number(request.query.offset) || 0);
    const q = request.query.q?.trim();
    const searchAll = Boolean(q && request.query.searchAllFolders === "1");

    const conditions = [eq(exchangeMailMessages.userId, auth.sub)];
    if (!searchAll) {
      if (folder === "flagged") {
        conditions.push(eq(exchangeMailMessages.isFlagged, true));
        conditions.push(ne(exchangeMailMessages.folder, "deleteditems"));
      } else if (folder === "all") {
        conditions.push(notInArray(exchangeMailMessages.folder, ["deleteditems", "junkemail"]));
      } else {
        conditions.push(eq(exchangeMailMessages.folder, folder));
      }
    }
    if (filter === "unread") conditions.push(eq(exchangeMailMessages.isRead, false));
    if (filter === "flagged") conditions.push(eq(exchangeMailMessages.isFlagged, true));
    if (filter === "attachments") conditions.push(eq(exchangeMailMessages.hasAttachments, true));

    if (q) {
      const parsed = parseMailSearchQuery(q);
      if (parsed.requireAttachment) conditions.push(eq(exchangeMailMessages.hasAttachments, true));
      if (parsed.requireUnread) conditions.push(eq(exchangeMailMessages.isRead, false));
      if (parsed.requireFlagged) conditions.push(eq(exchangeMailMessages.isFlagged, true));
      for (const ft of parsed.fromTerms) {
        const fp = `%${escapeLikePattern(ft)}%`;
        conditions.push(
          or(ilike(exchangeMailMessages.fromName, fp), ilike(exchangeMailMessages.fromEmail, fp))!,
        );
      }
      for (const tt of parsed.toTerms) {
        const tp = `%${escapeLikePattern(tt)}%`;
        conditions.push(
          or(
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.toRecipients}) e WHERE e->>'email' ILIKE ${tp} OR e->>'name' ILIKE ${tp})`,
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.ccRecipients}) e WHERE e->>'email' ILIKE ${tp} OR e->>'name' ILIKE ${tp})`,
          )!,
        );
      }
      for (const st of parsed.subjectTerms) {
        conditions.push(ilike(exchangeMailMessages.subject, `%${escapeLikePattern(st)}%`));
      }
      for (const fn of parsed.filenameTerms) {
        const fnp = `%${escapeLikePattern(fn)}%`;
        conditions.push(
          sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.attachments}) a WHERE a->>'name' ILIKE ${fnp})`,
        );
      }
      for (const cat of parsed.categoryTerms) {
        const cp = `%${escapeLikePattern(cat)}%`;
        conditions.push(
          sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(${exchangeMailMessages.categories}) c WHERE c ILIKE ${cp})`,
        );
      }
      if (parsed.beforeDate)
        conditions.push(lte(exchangeMailMessages.receivedAt, parsed.beforeDate));
      if (parsed.afterDate) conditions.push(gte(exchangeMailMessages.receivedAt, parsed.afterDate));
      for (const tok of parsed.freeTokens) {
        const p = `%${escapeLikePattern(tok)}%`;
        conditions.push(
          or(
            ilike(exchangeMailMessages.subject, p),
            ilike(exchangeMailMessages.fromName, p),
            ilike(exchangeMailMessages.fromEmail, p),
            ilike(exchangeMailMessages.bodyPreview, p),
            ilike(exchangeMailMessages.bodyText, p),
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.toRecipients}) e WHERE e->>'email' ILIKE ${p} OR e->>'name' ILIKE ${p})`,
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.ccRecipients}) e WHERE e->>'email' ILIKE ${p} OR e->>'name' ILIKE ${p})`,
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${exchangeMailMessages.attachments}) a WHERE a->>'name' ILIKE ${p})`,
          )!,
        );
      }
    }

    const orderExpr =
      sort === "oldest"
        ? asc(exchangeMailMessages.receivedAt)
        : desc(exchangeMailMessages.receivedAt);
    const idOrderExpr =
      sort === "oldest" ? asc(exchangeMailMessages.id) : desc(exchangeMailMessages.id);

    const [rows, [countRow], badges, folderMetaRow, [folderDbCountRow]] = await Promise.all([
      db
        .select(mailSummaryCols)
        .from(exchangeMailMessages)
        .where(and(...conditions))
        .orderBy(orderExpr, idOrderExpr)
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(exchangeMailMessages)
        .where(and(...conditions)),
      getBadgeCounts(auth.sub),
      folder !== "all" && folder !== "flagged"
        ? db
            .select({ remoteTotalCount: exchangeMailFolders.remoteTotalCount })
            .from(exchangeMailFolders)
            .where(
              and(
                eq(exchangeMailFolders.userId, auth.sub),
                eq(exchangeMailFolders.folderKey, folder),
              ),
            )
            .limit(1)
            .then((r) => r[0] ?? null)
        : Promise.resolve(null),
      folder !== "all" && folder !== "flagged"
        ? db
            .select({ count: sql<number>`count(*)::int` })
            .from(exchangeMailMessages)
            .where(
              and(
                eq(exchangeMailMessages.userId, auth.sub),
                eq(exchangeMailMessages.folder, folder),
              ),
            )
        : Promise.resolve([{ count: 0 }]),
    ]);

    const totalCount = Number(countRow?.count ?? 0);
    const folderLocalTotal = Number(folderDbCountRow?.count ?? 0);
    const isUnfilteredFolderView =
      folder !== "all" && folder !== "flagged" && filter === "all" && !q;
    const remoteTotalCount = isUnfilteredFolderView
      ? (folderMetaRow?.remoteTotalCount ?? null)
      : null;
    const hasMore = offset + rows.length < totalCount;
    const hasMoreOnServer =
      isUnfilteredFolderView && remoteTotalCount !== null && remoteTotalCount > folderLocalTotal;

    const mappedMessages = rows.map(toMailDto);
    const uniqueThreadKeys = Array.from(
      new Set(mappedMessages.map((m) => m.threadKey).filter(Boolean)),
    );
    const threadCounts: Record<string, number> = {};
    if (uniqueThreadKeys.length > 0) {
      const tcConds = [
        eq(exchangeMailMessages.userId, auth.sub),
        inArray(exchangeMailMessages.threadKey, uniqueThreadKeys),
        ...(folder !== "deleteditems" && folder !== "junkemail"
          ? [notInArray(exchangeMailMessages.folder, ["deleteditems", "junkemail"])]
          : []),
      ];
      const tcRows = await db
        .select({ threadKey: exchangeMailMessages.threadKey, count: sql<number>`count(*)::int` })
        .from(exchangeMailMessages)
        .where(and(...tcConds))
        .groupBy(exchangeMailMessages.threadKey);
      for (const tc of tcRows) threadCounts[tc.threadKey] = Number(tc.count ?? 1);
    }

    return {
      folder,
      unreadInboxCount: badges.unreadInboxCount,
      flaggedCount: badges.flaggedCount,
      totalCount,
      offset,
      limit,
      hasMore,
      remoteTotalCount,
      hasMoreOnServer,
      threadCounts,
      messages: mappedMessages,
    };
  });

  app.post("/api/v1/exchange/mail/load-more", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(loadMoreExchangeMailSchema, request.body);
    if (data.folder === "all" || data.folder === "flagged") {
      throw new HttpError(400, "Догрузка с сервера доступна только для конкретной папки");
    }
    let effectiveOffset = data.offset;
    if (effectiveOffset === undefined) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(exchangeMailMessages)
        .where(
          and(
            eq(exchangeMailMessages.userId, auth.sub),
            eq(exchangeMailMessages.folder, data.folder),
          ),
        );
      effectiveOffset = Number(row?.count ?? 0);
    }
    const result = await loadMoreUserMailFromExchange(
      auth.sub,
      data.folder,
      effectiveOffset,
      data.limit,
    );
    const [afterCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(exchangeMailMessages)
      .where(
        and(
          eq(exchangeMailMessages.userId, auth.sub),
          eq(exchangeMailMessages.folder, data.folder),
        ),
      );
    const totalCount = Number(afterCount?.count ?? 0);
    const hasMoreAfter =
      result.loadedCount > 0 &&
      result.hasMoreOnServer &&
      (result.remoteTotalCount === null || result.remoteTotalCount > totalCount);
    if (!hasMoreAfter && result.loadedCount === 0) {
      await db
        .update(exchangeMailFolders)
        .set({ remoteTotalCount: totalCount, updatedAt: new Date() })
        .where(
          and(
            eq(exchangeMailFolders.userId, auth.sub),
            eq(exchangeMailFolders.folderKey, data.folder),
          ),
        );
    }
    return {
      folder: data.folder,
      loadedCount: result.loadedCount,
      totalCount,
      remoteTotalCount: hasMoreAfter ? result.remoteTotalCount : totalCount,
      hasMoreOnServer: hasMoreAfter,
    };
  });

  app.post("/api/v1/exchange/mail/search-server", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(searchServerExchangeMailSchema, request.body);
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
    const cfg = accountRowToEwsConfig(account);
    let targetFolders: string[];
    if (data.folder && data.folder !== "all" && data.folder !== "flagged") {
      targetFolders = [data.folder];
    } else {
      const customRows = await db
        .select({ folderKey: exchangeMailFolders.folderKey })
        .from(exchangeMailFolders)
        .where(
          and(eq(exchangeMailFolders.userId, auth.sub), eq(exchangeMailFolders.kind, "custom")),
        )
        .limit(5);
      targetFolders = ["inbox", "sentitems", "archive", ...customRows.map((r) => r.folderKey)];
    }
    const foundItems = [];
    for (const fKey of targetFolders) {
      let ewsFolderId: string | null = null;
      if (
        !["inbox", "sentitems", "drafts", "archive", "junkemail", "deleteditems"].includes(fKey)
      ) {
        const [cf] = await db
          .select({ ewsFolderId: exchangeMailFolders.ewsFolderId })
          .from(exchangeMailFolders)
          .where(
            and(eq(exchangeMailFolders.userId, auth.sub), eq(exchangeMailFolders.folderKey, fKey)),
          )
          .limit(1);
        ewsFolderId = cf?.ewsFolderId ?? null;
      }
      try {
        const page = await ewsFindMailMessagesPage(cfg, fKey, {
          limit: data.limit,
          offset: 0,
          ewsFolderId,
          queryString: data.q,
        });
        foundItems.push(...page.items);
      } catch {
        /* continue other folders */
      }
    }
    if (foundItems.length > 0) {
      await upsertSyncedMailItems(auth.sub, foundItems);
    }
    const ewsIds = foundItems.map((it) => it.ewsItemId);
    const rows =
      ewsIds.length > 0
        ? await db
            .select(mailSummaryCols)
            .from(exchangeMailMessages)
            .where(
              and(
                eq(exchangeMailMessages.userId, auth.sub),
                inArray(exchangeMailMessages.ewsItemId, ewsIds),
              ),
            )
            .orderBy(desc(exchangeMailMessages.receivedAt), desc(exchangeMailMessages.id))
        : [];
    return {
      query: data.q,
      syncedCount: foundItems.length,
      messages: rows.map(toMailDto),
    };
  });

  app.get<{ Querystring: { threadKey?: string; conversationId?: string; scopeFolder?: string } }>(
    "/api/v1/exchange/mail/thread",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const threadKey = request.query.threadKey?.trim();
      const conversationId = request.query.conversationId?.trim();
      const scopeFolder = request.query.scopeFolder?.trim();
      if (!threadKey && !conversationId)
        throw new HttpError(400, "Укажите threadKey или conversationId");
      const matchCond =
        threadKey && conversationId
          ? or(
              eq(exchangeMailMessages.threadKey, threadKey),
              eq(exchangeMailMessages.conversationId, conversationId),
            )!
          : threadKey
            ? eq(exchangeMailMessages.threadKey, threadKey)
            : eq(exchangeMailMessages.conversationId, conversationId!);
      const threadConds = [eq(exchangeMailMessages.userId, auth.sub), matchCond];
      if (scopeFolder !== "deleteditems" && scopeFolder !== "junkemail") {
        threadConds.push(notInArray(exchangeMailMessages.folder, ["deleteditems", "junkemail"]));
      }
      const rows = await db
        .select({
          ...mailSummaryCols,
          bodyText: exchangeMailMessages.bodyText,
          bodyHtml: exchangeMailMessages.bodyHtml,
        })
        .from(exchangeMailMessages)
        .where(and(...threadConds))
        .orderBy(asc(exchangeMailMessages.receivedAt), asc(exchangeMailMessages.id))
        .limit(100);

      const unhydrated = rows.filter(needsMailHydration);
      if (unhydrated.length > 0) {
        const account = await getConnectedAccount(auth.sub);
        if (account) {
          try {
            const hydrated = await ewsGetMailMessagesBatch(
              accountRowToEwsConfig(account),
              unhydrated.map((u) => u.ewsItemId),
              unhydrated[0]!.folder,
            );
            const byEwsId = new Map(hydrated.map((h) => [h.ewsItemId, h]));
            await Promise.all(
              unhydrated.map(async (u) => {
                const full = byEwsId.get(u.ewsItemId);
                if (!full) return;
                await db
                  .update(exchangeMailMessages)
                  .set({
                    bodyPreview: full.bodyPreview ?? u.bodyPreview,
                    bodyText: full.bodyText,
                    bodyHtml: full.bodyHtml,
                    toRecipients: full.toRecipients.length ? full.toRecipients : u.toRecipients,
                    ccRecipients: full.ccRecipients.length ? full.ccRecipients : u.ccRecipients,
                    bccRecipients: full.bccRecipients.length ? full.bccRecipients : u.bccRecipients,
                    hasAttachments: full.hasAttachments,
                    attachments: full.attachments.length ? full.attachments : u.attachments,
                    ...(full.receivedAt ? { receivedAt: new Date(full.receivedAt) } : {}),
                  })
                  .where(eq(exchangeMailMessages.id, u.id));
                u.bodyText = full.bodyText;
                u.bodyHtml = full.bodyHtml;
                if (full.bodyPreview) u.bodyPreview = full.bodyPreview;
                if (full.attachments.length) u.attachments = full.attachments;
                if (full.receivedAt) u.receivedAt = new Date(full.receivedAt);
              }),
            );
          } catch {
            /* keep cached snippets */
          }
        }
      }

      return {
        threadKey: threadKey || (rows[0] ? toMailDto(rows[0]).threadKey : ""),
        messages: rows.map(toMailDto),
      };
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/exchange/mail/:id", async (request) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    if (needsMailHydration(row)) {
      const account = await getConnectedAccount(auth.sub);
      if (account) {
        try {
          const [full] = await ewsGetMailMessagesBatch(
            accountRowToEwsConfig(account),
            [row.ewsItemId],
            row.folder,
          );
          if (full) {
            const [updated] = await db
              .update(exchangeMailMessages)
              .set({
                ewsChangeKey: full.ewsChangeKey,
                conversationId: full.conversationId ?? row.conversationId,
                threadKey: computeMailThreadKey(
                  full.conversationId ?? row.conversationId,
                  full.subject || row.subject,
                ),
                internetMessageId: full.internetMessageId ?? row.internetMessageId,
                inReplyTo: full.inReplyTo ?? row.inReplyTo,
                bodyPreview: full.bodyPreview ?? row.bodyPreview,
                bodyText: full.bodyText,
                bodyHtml: full.bodyHtml,
                toRecipients: full.toRecipients,
                ccRecipients: full.ccRecipients,
                bccRecipients: full.bccRecipients,
                importance: full.importance,
                isFlagged: full.isFlagged,
                hasAttachments: full.hasAttachments,
                attachments: full.attachments,
                ...(full.receivedAt ? { receivedAt: new Date(full.receivedAt) } : {}),
              })
              .where(eq(exchangeMailMessages.id, row.id))
              .returning();
            if (updated) return { message: toMailDto(updated) };
          }
        } catch {
          /* fallback to cached snippet */
        }
      }
    }
    return { message: toMailDto(row) };
  });

  app.get<{
    Params: { id: string };
    Querystring: { attachmentId?: string; token?: string; download?: string };
  }>("/api/v1/exchange/mail/:id/attachment", async (request, reply) => {
    const rawId = request.query.attachmentId?.trim();
    if (!rawId) throw new HttpError(400, "Укажите attachmentId");
    return serveMailAttachment(request, reply, request.params.id, rawId, request.query);
  });

  app.get<{
    Params: { id: string; "*": string };
    Querystring: { token?: string; download?: string };
  }>("/api/v1/exchange/mail/:id/attachments/*", async (request, reply) => {
    const rawId = request.params["*"];
    if (!rawId) throw new HttpError(400, "Укажите attachmentId");
    return serveMailAttachment(request, reply, request.params.id, rawId, request.query);
  });

  registerExchangeMailActionRoutes(app);
  registerExchangeMailScheduledRoutes(app);
}
