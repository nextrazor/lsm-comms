import { randomBytes } from "node:crypto";
import {
  computeMailThreadKey,
  createExchangeMailFolderSchema,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeMailFolderDTO,
  type ExchangeMailInviteInfoDTO,
  type ExchangeMailMessageDTO,
  type ExchangeSystemMailFolder,
  emptyMailFolderSchema,
  exchangeMailSettingsSchema,
  exchangeOofSettingsSchema,
  markFolderReadAllSchema,
  rsvpExchangeMailInviteSchema,
  SYSTEM_MAIL_FOLDERS,
  syncLegacyMailSignatureFields,
} from "@lsm/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import { exchangeAccounts, exchangeMailFolders, exchangeMailMessages } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireEmployee } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import {
  ewsCreateMailFolder,
  ewsDeleteMailFolder,
  ewsDeleteMailItem,
  ewsGetAttachment,
  ewsGetUserOofSettings,
  ewsMarkAllFolderItemsRead,
  ewsMarkMailRead,
  ewsRenameMailFolder,
  ewsRespondToMeetingInvite,
  ewsSetUserOofSettings,
} from "../services/ews-mail.js";
import { accountRowToEwsConfig, toExchangeAccountDto } from "../services/exchange-sync.js";
import { parseIcsDateWithTzid, runWithConcurrency } from "./exchange-mail-eml.js";

const SYSTEM_FOLDER_LABELS: Record<ExchangeSystemMailFolder, string> = {
  inbox: "Входящие",
  sentitems: "Отправленные",
  drafts: "Черновики",
  archive: "Архив",
  junkemail: "Спам",
  deleteditems: "Удалённые",
};

export const requireExchEmployee = (request: FastifyRequest) =>
  requireEmployee(request, "Внешним пользователям интеграция с Exchange недоступна");
export const emitExch = (userId: string, scope: "account" | "mail") =>
  getSocketServer()?.to(`user:${userId}`).emit("exchange:updated", { scope });
const getAccount = (userId: string) =>
  db
    .select()
    .from(exchangeAccounts)
    .where(eq(exchangeAccounts.userId, userId))
    .limit(1)
    .then((r) => r[0] ?? null);
export const getConnectedAccount = (userId: string) =>
  getAccount(userId).then((a) => (a && a.status !== "disconnected" ? a : null));

export type MailRowForDto = Omit<
  typeof exchangeMailMessages.$inferSelect,
  "userId" | "ewsChangeKey" | "syncedAt" | "bodyText" | "bodyHtml"
> & {
  bodyText?: string | null;
  bodyHtml?: string | null;
};

export function toMailDto(r: MailRowForDto): ExchangeMailMessageDTO {
  return {
    id: r.id,
    folder: r.folder,
    ewsItemId: r.ewsItemId,
    conversationId: r.conversationId ?? null,
    threadKey: r.threadKey?.trim()
      ? r.threadKey
      : computeMailThreadKey(r.conversationId, r.subject),
    internetMessageId: r.internetMessageId ?? null,
    inReplyTo: r.inReplyTo ?? null,
    subject: r.subject,
    fromName: r.fromName,
    fromEmail: r.fromEmail,
    replyTo: Array.isArray(r.replyTo) ? r.replyTo : [],
    toRecipients: Array.isArray(r.toRecipients) ? r.toRecipients : [],
    ccRecipients: Array.isArray(r.ccRecipients) ? r.ccRecipients : [],
    bccRecipients: Array.isArray(r.bccRecipients) ? r.bccRecipients : [],
    bodyPreview: r.bodyPreview,
    bodyText: r.bodyText ?? null,
    bodyHtml: r.bodyHtml ?? null,
    importance: r.importance ?? "normal",
    isRead: r.isRead,
    isFlagged: Boolean(r.isFlagged),
    hasAttachments: r.hasAttachments,
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    categories: Array.isArray(r.categories) ? r.categories : [],
    meetingInvite: r.meetingInvite ?? null,
    receivedAt: toIso(r.receivedAt),
  };
}

const toCustomFolderDto = (
  r: typeof exchangeMailFolders.$inferSelect,
  totalCount = 0,
  unreadCount = 0,
): ExchangeMailFolderDTO => ({
  id: r.folderKey,
  ewsFolderId: r.ewsFolderId ?? null,
  name: r.name,
  kind: "custom",
  systemType: null,
  unreadCount,
  totalCount,
  remoteTotalCount: r.remoteTotalCount ?? null,
});

export async function findMailOrThrow(userId: string, rawId: string) {
  const id = assertUuid(rawId, 404, "Письмо не найдено");
  const [row] = await db
    .select()
    .from(exchangeMailMessages)
    .where(and(eq(exchangeMailMessages.id, id), eq(exchangeMailMessages.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "Письмо не найдено");
  return row;
}

async function findCustomFolderOrThrow(userId: string, folderKey: string) {
  const [row] = await db
    .select()
    .from(exchangeMailFolders)
    .where(
      and(
        eq(exchangeMailFolders.userId, userId),
        eq(exchangeMailFolders.folderKey, folderKey),
        eq(exchangeMailFolders.kind, "custom"),
      ),
    )
    .limit(1);
  if (!row) throw new HttpError(404, "Папка не найдена или является системной");
  return row;
}

export async function getBadgeCounts(userId: string) {
  const [row] = await db
    .select({
      unreadInbox: sql<number>`count(*) filter (where ${exchangeMailMessages.folder} = 'inbox' and ${exchangeMailMessages.isRead} = false)::int`,
      flagged: sql<number>`count(*) filter (where ${exchangeMailMessages.isFlagged} = true and ${exchangeMailMessages.folder} <> 'deleteditems')::int`,
    })
    .from(exchangeMailMessages)
    .where(eq(exchangeMailMessages.userId, userId));
  return {
    unreadInboxCount: Number(row?.unreadInbox ?? 0),
    flaggedCount: Number(row?.flagged ?? 0),
  };
}

let mailSchemaEnsured = false;
export async function ensureMailSchemaColumns(): Promise<void> {
  if (mailSchemaEnsured) return;
  try {
    await db.execute(
      sql`ALTER TABLE exchange_mail_messages ADD COLUMN IF NOT EXISTS is_flagged boolean NOT NULL DEFAULT false`,
    );
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS exchange_mail_user_flagged_idx ON exchange_mail_messages (user_id, is_flagged, received_at)`,
    );
    await db.execute(
      sql`ALTER TABLE exchange_mail_folders ADD COLUMN IF NOT EXISTS remote_total_count integer`,
    );
    await db.execute(
      sql`ALTER TABLE exchange_mail_messages ADD COLUMN IF NOT EXISTS reply_to jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await db.execute(
      sql`ALTER TABLE exchange_mail_messages ADD COLUMN IF NOT EXISTS meeting_invite jsonb`,
    );
    await db.execute(
      sql`ALTER TABLE exchange_mail_messages ADD COLUMN IF NOT EXISTS categories jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await db.execute(
      sql`CREATE TABLE IF NOT EXISTS exchange_scheduled_mail (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, scheduled_at timestamptz NOT NULL, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', error text, created_at timestamptz NOT NULL DEFAULT now())`,
    );
    mailSchemaEnsured = true;
  } catch {
    /* ignore */
  }
}

export const mailSummaryCols = {
  id: exchangeMailMessages.id,
  folder: exchangeMailMessages.folder,
  ewsItemId: exchangeMailMessages.ewsItemId,
  conversationId: exchangeMailMessages.conversationId,
  threadKey: exchangeMailMessages.threadKey,
  internetMessageId: exchangeMailMessages.internetMessageId,
  inReplyTo: exchangeMailMessages.inReplyTo,
  subject: exchangeMailMessages.subject,
  fromName: exchangeMailMessages.fromName,
  fromEmail: exchangeMailMessages.fromEmail,
  replyTo: exchangeMailMessages.replyTo,
  toRecipients: exchangeMailMessages.toRecipients,
  ccRecipients: exchangeMailMessages.ccRecipients,
  bccRecipients: exchangeMailMessages.bccRecipients,
  bodyPreview: exchangeMailMessages.bodyPreview,
  importance: exchangeMailMessages.importance,
  isRead: exchangeMailMessages.isRead,
  isFlagged: exchangeMailMessages.isFlagged,
  hasAttachments: exchangeMailMessages.hasAttachments,
  attachments: exchangeMailMessages.attachments,
  categories: exchangeMailMessages.categories,
  meetingInvite: exchangeMailMessages.meetingInvite,
  receivedAt: exchangeMailMessages.receivedAt,
};

export function registerExchangeMailFolderRoutes(app: FastifyInstance): void {
  app.patch("/api/v1/exchange/mail/settings", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(
      exchangeMailSettingsSchema.partial(),
      request.body,
      "Некорректные настройки почты",
    );
    const account = await getAccount(auth.sub);
    if (!account) throw new HttpError(404, "Аккаунт Exchange не подключён");
    const nextSettings = syncLegacyMailSignatureFields(
      exchangeMailSettingsSchema.parse({
        ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
        ...(account.mailSettings ?? {}),
        ...data,
      }),
    );
    const [updated] = await db
      .update(exchangeAccounts)
      .set({ mailSettings: nextSettings, updatedAt: new Date() })
      .where(eq(exchangeAccounts.id, account.id))
      .returning();
    return { mailSettings: nextSettings, account: toExchangeAccountDto(updated!) };
  });

  app.get("/api/v1/exchange/mail/folders", async (request) => {
    const auth = await requireExchEmployee(request);
    const [allFolderRows, folderCounts, badges] = await Promise.all([
      db
        .select()
        .from(exchangeMailFolders)
        .where(eq(exchangeMailFolders.userId, auth.sub))
        .orderBy(asc(exchangeMailFolders.name)),
      db
        .select({
          folder: exchangeMailMessages.folder,
          total: sql<number>`count(*)::int`,
          unread: sql<number>`count(*) filter (where ${exchangeMailMessages.isRead} = false)::int`,
        })
        .from(exchangeMailMessages)
        .where(eq(exchangeMailMessages.userId, auth.sub))
        .groupBy(exchangeMailMessages.folder),
      getBadgeCounts(auth.sub),
    ]);
    const counts = new Map(
      folderCounts.map((r) => [
        r.folder,
        { total: Number(r.total ?? 0), unread: Number(r.unread ?? 0) },
      ]),
    );
    const remoteByKey = new Map(
      allFolderRows.map((r) => [r.folderKey, r.remoteTotalCount ?? null]),
    );
    const customFolders = allFolderRows.filter((r) => r.kind === "custom");
    return {
      flaggedCount: badges.flaggedCount,
      folders: [
        ...SYSTEM_MAIL_FOLDERS.map((k): ExchangeMailFolderDTO => {
          const c = counts.get(k) ?? { total: 0, unread: 0 };
          return {
            id: k,
            ewsFolderId: null,
            name: SYSTEM_FOLDER_LABELS[k],
            kind: "system",
            systemType: k,
            unreadCount: c.unread,
            totalCount: c.total,
            remoteTotalCount: remoteByKey.get(k) ?? null,
          };
        }),
        ...customFolders.map((cf) => {
          const c = counts.get(cf.folderKey) ?? { total: 0, unread: 0 };
          return toCustomFolderDto(cf, c.total, c.unread);
        }),
      ],
    };
  });

  app.post("/api/v1/exchange/mail/folders", async (request, reply) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(
      createExchangeMailFolderSchema,
      request.body,
      "Укажите корректное название папки",
    );
    const account = await getConnectedAccount(auth.sub);
    let ewsFolderId: string | null = null;
    let ewsChangeKey: string | null = null;
    if (account) {
      try {
        ({ ewsFolderId, ewsChangeKey } = await ewsCreateMailFolder(
          accountRowToEwsConfig(account),
          data.name,
        ));
      } catch {
        /* keep locally */
      }
    }
    const folderKey = ewsFolderId
      ? `ews:${ewsFolderId.slice(0, 120)}`
      : `custom:${randomBytes(8).toString("hex")}`;
    const [inserted] = await db
      .insert(exchangeMailFolders)
      .values({
        userId: auth.sub,
        folderKey,
        ewsFolderId,
        ewsChangeKey,
        name: data.name,
        kind: "custom",
        systemType: null,
      })
      .returning();
    emitExch(auth.sub, "mail");
    return reply.code(201).send({ folder: toCustomFolderDto(inserted!) });
  });

  app.patch<{ Params: { folderKey: string } }>(
    "/api/v1/exchange/mail/folders/:folderKey",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const data = parseBody(
        createExchangeMailFolderSchema,
        request.body,
        "Укажите корректное название папки",
      );
      const existing = await findCustomFolderOrThrow(auth.sub, request.params.folderKey);
      let nextChangeKey = existing.ewsChangeKey;
      if (existing.ewsFolderId) {
        const account = await getConnectedAccount(auth.sub);
        if (account)
          try {
            nextChangeKey = (
              await ewsRenameMailFolder(
                accountRowToEwsConfig(account),
                existing.ewsFolderId,
                existing.ewsChangeKey,
                data.name,
              )
            ).ewsChangeKey;
          } catch {
            /* keep local */
          }
      }
      const [updated] = await db
        .update(exchangeMailFolders)
        .set({ name: data.name, ewsChangeKey: nextChangeKey, updatedAt: new Date() })
        .where(eq(exchangeMailFolders.id, existing.id))
        .returning();
      emitExch(auth.sub, "mail");
      return { folder: toCustomFolderDto(updated!) };
    },
  );

  app.delete<{ Params: { folderKey: string } }>(
    "/api/v1/exchange/mail/folders/:folderKey",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const existing = await findCustomFolderOrThrow(auth.sub, request.params.folderKey);
      if (existing.ewsFolderId) {
        const account = await getConnectedAccount(auth.sub);
        if (account)
          await ewsDeleteMailFolder(accountRowToEwsConfig(account), existing.ewsFolderId).catch(
            () => {},
          );
      }
      await db
        .update(exchangeMailMessages)
        .set({ folder: "deleteditems" })
        .where(
          and(
            eq(exchangeMailMessages.userId, auth.sub),
            eq(exchangeMailMessages.folder, existing.folderKey),
          ),
        );
      await db.delete(exchangeMailFolders).where(eq(exchangeMailFolders.id, existing.id));
      emitExch(auth.sub, "mail");
      return { ok: true };
    },
  );

  app.post("/api/v1/exchange/mail/folder/read-all", async (request) => {
    const auth = await requireExchEmployee(request);
    const { folder } = parseBody(markFolderReadAllSchema, request.body);
    const cond = [
      eq(exchangeMailMessages.userId, auth.sub),
      eq(exchangeMailMessages.isRead, false),
    ];
    if (folder === "flagged") cond.push(eq(exchangeMailMessages.isFlagged, true));
    else if (folder !== "all") cond.push(eq(exchangeMailMessages.folder, folder));

    const unreadRows = await db
      .select({
        id: exchangeMailMessages.id,
        ewsItemId: exchangeMailMessages.ewsItemId,
        ewsChangeKey: exchangeMailMessages.ewsChangeKey,
      })
      .from(exchangeMailMessages)
      .where(and(...cond));

    if (unreadRows.length > 0) {
      await db
        .update(exchangeMailMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(exchangeMailMessages.userId, auth.sub),
            inArray(
              exchangeMailMessages.id,
              unreadRows.map((r) => r.id),
            ),
          ),
        );
      const account = await getConnectedAccount(auth.sub);
      if (account) {
        const cfg = accountRowToEwsConfig(account);
        if (folder !== "all" && folder !== "flagged") {
          const isSystem = SYSTEM_MAIL_FOLDERS.includes(folder as ExchangeSystemMailFolder);
          const customRow = !isSystem
            ? await db
                .select({ ewsFolderId: exchangeMailFolders.ewsFolderId })
                .from(exchangeMailFolders)
                .where(
                  and(
                    eq(exchangeMailFolders.userId, auth.sub),
                    eq(exchangeMailFolders.folderKey, folder),
                  ),
                )
                .limit(1)
                .then((r) => r[0])
            : null;
          void ewsMarkAllFolderItemsRead(cfg, folder, customRow?.ewsFolderId ?? null).catch(() =>
            runWithConcurrency(unreadRows, 5, async (r) => {
              await ewsMarkMailRead(cfg, r.ewsItemId, r.ewsChangeKey, true).catch(() => null);
            }),
          );
        } else {
          void runWithConcurrency(unreadRows, 5, async (r) => {
            await ewsMarkMailRead(cfg, r.ewsItemId, r.ewsChangeKey, true).catch(() => null);
          });
        }
      }
      emitExch(auth.sub, "mail");
    }
    const badges = await getBadgeCounts(auth.sub);
    return { ok: true, updatedCount: unreadRows.length, unreadInboxCount: badges.unreadInboxCount };
  });

  app.post("/api/v1/exchange/mail/folder/empty", async (request) => {
    const auth = await requireExchEmployee(request);
    const { folder } = parseBody(emptyMailFolderSchema, request.body);
    const rows = await db
      .select({
        id: exchangeMailMessages.id,
        ewsItemId: exchangeMailMessages.ewsItemId,
        ewsChangeKey: exchangeMailMessages.ewsChangeKey,
      })
      .from(exchangeMailMessages)
      .where(
        and(eq(exchangeMailMessages.userId, auth.sub), eq(exchangeMailMessages.folder, folder)),
      );

    if (rows.length > 0) {
      const account = await getConnectedAccount(auth.sub);
      if (account) {
        const cfg = accountRowToEwsConfig(account);
        await runWithConcurrency(rows, 5, async (r) => {
          await ewsDeleteMailItem(cfg, r.ewsItemId, r.ewsChangeKey, true).catch(() => null);
        });
      }
      await db
        .delete(exchangeMailMessages)
        .where(
          and(eq(exchangeMailMessages.userId, auth.sub), eq(exchangeMailMessages.folder, folder)),
        );
      emitExch(auth.sub, "mail");
    }
    const badges = await getBadgeCounts(auth.sub);
    return { ok: true, deletedCount: rows.length, ...badges };
  });

  app.get("/api/v1/exchange/mail/oof", async (request) => {
    const auth = await requireExchEmployee(request);
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
    try {
      const oof = await ewsGetUserOofSettings(accountRowToEwsConfig(account), account.email);
      return { oof };
    } catch {
      throw new HttpError(502, "Не удалось получить статус автоответа с сервера Exchange");
    }
  });

  app.patch("/api/v1/exchange/mail/oof", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(exchangeOofSettingsSchema, request.body);
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
    const normalized = {
      state: data.state,
      startTime: data.startTime ?? null,
      endTime: data.endTime ?? null,
      internalReply: data.internalReply,
      externalReply: data.externalReply,
    };
    await ewsSetUserOofSettings(accountRowToEwsConfig(account), account.email, normalized);
    return { ok: true, oof: normalized };
  });

  app.get<{ Params: { id: string; attachmentId: string } }>(
    "/api/v1/exchange/mail/:id/invite/:attachmentId",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const row = await findMailOrThrow(auth.sub, request.params.id);
      const attId = decodeURIComponent(request.params.attachmentId);
      const attMeta = (Array.isArray(row.attachments) ? row.attachments : []).find(
        (a) => a.attachmentId === attId,
      );
      if (!attMeta) throw new HttpError(404, "Вложение .ics не найдено");
      const account = await getConnectedAccount(auth.sub);
      if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
      const downloaded = await ewsGetAttachment(
        accountRowToEwsConfig(account),
        attMeta.attachmentId,
      );
      const raw = downloaded.contentBytes.toString("utf8").replace(/\r\n[ \t]/g, "");
      const getFieldWithParams = (key: string) => {
        const m = new RegExp(`^${key}(;[^:]*)?:(.*)$`, "mi").exec(raw);
        if (!m) return { value: null, tzid: null };
        const tzMatch = /TZID=([^;:]+)/i.exec(m[1] || "");
        return {
          value: m[2]!.replace(/\\n/g, "\n").replace(/\\,/g, ",").trim(),
          tzid: tzMatch ? tzMatch[1]!.trim() : null,
        };
      };
      const dtStart = getFieldWithParams("DTSTART");
      const dtEnd = getFieldWithParams("DTEND");
      const invite: ExchangeMailInviteInfoDTO = {
        summary: getFieldWithParams("SUMMARY").value || row.subject,
        start: parseIcsDateWithTzid(dtStart.value, dtStart.tzid),
        end: parseIcsDateWithTzid(dtEnd.value, dtEnd.tzid),
        location: getFieldWithParams("LOCATION").value,
        organizer: getFieldWithParams("ORGANIZER").value?.replace(/^mailto:/i, "") || row.fromEmail,
        uid: getFieldWithParams("UID").value,
      };
      return { invite };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/rsvp", async (request) => {
    const auth = await requireExchEmployee(request);
    const { response } = parseBody(rsvpExchangeMailInviteSchema, request.body);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Аккаунт Exchange не подключён");
    let syncedToServer = true;
    try {
      await ewsRespondToMeetingInvite(
        accountRowToEwsConfig(account),
        row.ewsItemId,
        row.ewsChangeKey,
        response,
      );
    } catch {
      syncedToServer = false;
    }
    const nextInvite: ExchangeMailInviteInfoDTO = {
      summary: row.meetingInvite?.summary ?? row.subject,
      start: row.meetingInvite?.start ?? null,
      end: row.meetingInvite?.end ?? null,
      location: row.meetingInvite?.location ?? null,
      organizer: row.meetingInvite?.organizer ?? row.fromEmail,
      uid: row.meetingInvite?.uid ?? null,
      isNative: row.meetingInvite?.isNative,
      responseStatus: response,
    };
    await db
      .update(exchangeMailMessages)
      .set({ meetingInvite: nextInvite })
      .where(eq(exchangeMailMessages.id, row.id));
    return { ok: true, response, syncedToServer, meetingInvite: nextInvite };
  });
}
