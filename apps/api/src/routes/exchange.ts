import { randomBytes } from "node:crypto";
import {
  type CalendarFeedInfoDTO,
  computeMailThreadKey,
  connectExchangeSchema,
  createExchangeMailFolderSchema,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeContactDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeSystemMailFolder,
  exchangeMailFolderSchema,
  exchangeMailSettingsSchema,
  markExchangeMailReadSchema,
  moveExchangeMailSchema,
  SYSTEM_MAIL_FOLDERS,
  sendExchangeMailSchema,
} from "@lsm/shared";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db/index.js";
import {
  calendarFeedTokens,
  callSessions,
  exchangeAccounts,
  exchangeExternalEvents,
  exchangeMailFolders,
  exchangeMailMessages,
  exchangeMeetingLinks,
  meetingOccurrenceOverrides,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import {
  assertUuid,
  escapeLikePattern,
  HttpError,
  parseBody,
  requireEmployee,
  requireUser,
} from "../lib/http.js";
import { toIso, toOverrideDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import {
  ewsCreateMailFolder,
  ewsDeleteMailFolder,
  ewsDeleteMailItem,
  ewsFindPersonalContacts,
  ewsGetMailMessagesBatch,
  ewsMarkMailRead,
  ewsMoveMailItem,
  ewsRenameMailFolder,
  ewsResolveNames,
  ewsSendMail,
  testEwsConnection,
} from "../services/ews.js";
import {
  accountRowToEwsConfig,
  decryptExchangePassword,
  encryptExchangePassword,
  pushMeetingToExchangeForUser,
  syncUserCalendarFromExchange,
  syncUserMailFromExchange,
  toExchangeAccountDto,
} from "../services/exchange-sync.js";
import {
  generateCalendarFeedIcs,
  generateMeetingIcs,
  type IcsMeetingInput,
} from "../services/ical.js";
import { validateOutboundUrl } from "../services/url-guard.js";
import { canUserViewMeeting, listVisibleMeetingsForUser } from "./meetings.js";

const SYSTEM_FOLDER_LABELS: Record<ExchangeSystemMailFolder, string> = {
  inbox: "Входящие",
  sentitems: "Отправленные",
  drafts: "Черновики",
  archive: "Архив",
  junkemail: "Спам",
  deleteditems: "Удалённые",
};
const CONTACTS_CACHE_TTL_MS = 5 * 60_000;
const CONTACTS_CACHE_MAX = 100;
const contactsCache = new Map<string, { expiresAt: number; contacts: ExchangeContactDTO[] }>();
let contactsCleanupTimer: NodeJS.Timeout | null = null;

function pruneContactsCache(now = Date.now()): void {
  for (const [k, v] of contactsCache) if (v.expiresAt <= now) contactsCache.delete(k);
  while (contactsCache.size > CONTACTS_CACHE_MAX) {
    const oldest = contactsCache.keys().next().value;
    if (!oldest) break;
    contactsCache.delete(oldest);
  }
}
export function stopExchangeRouteTimers(): void {
  if (contactsCleanupTimer) {
    clearInterval(contactsCleanupTimer);
    contactsCleanupTimer = null;
  }
}

const requireExchEmployee = (request: FastifyRequest) =>
  requireEmployee(request, "Внешним пользователям интеграция с Exchange недоступна");
const emitExch = (userId: string, scope: "account" | "mail") =>
  getSocketServer()?.to(`user:${userId}`).emit("exchange:updated", { scope });
const getAccount = (userId: string) =>
  db
    .select()
    .from(exchangeAccounts)
    .where(eq(exchangeAccounts.userId, userId))
    .limit(1)
    .then((r) => r[0] ?? null);
const getConnectedAccount = (userId: string) =>
  getAccount(userId).then((a) => (a && a.status !== "disconnected" ? a : null));

function buildFeedInfo(token: string, rotatedAt: Date | string = new Date()): CalendarFeedInfoDTO {
  const httpsUrl = `${env.API_PUBLIC_URL.replace(/\/$/, "")}/api/v1/calendar/feed/${token}.ics`;
  return {
    token,
    httpsUrl,
    webcalUrl: httpsUrl.replace(/^https?:\/\//i, "webcal://"),
    rotatedAt: toIso(rotatedAt),
  };
}

type MailRowForDto = Omit<
  typeof exchangeMailMessages.$inferSelect,
  "userId" | "ewsChangeKey" | "syncedAt" | "bodyText" | "bodyHtml"
> & {
  bodyText?: string | null;
  bodyHtml?: string | null;
};
function toMailDto(r: MailRowForDto): ExchangeMailMessageDTO {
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
    toRecipients: Array.isArray(r.toRecipients) ? r.toRecipients : [],
    ccRecipients: Array.isArray(r.ccRecipients) ? r.ccRecipients : [],
    bccRecipients: Array.isArray(r.bccRecipients) ? r.bccRecipients : [],
    bodyPreview: r.bodyPreview,
    bodyText: r.bodyText ?? null,
    bodyHtml: r.bodyHtml ?? null,
    importance: r.importance ?? "normal",
    isRead: r.isRead,
    hasAttachments: r.hasAttachments,
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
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
});

async function loadMeetingsForIcs(
  meetingRows: Array<typeof callSessions.$inferSelect>,
): Promise<IcsMeetingInput[]> {
  if (meetingRows.length === 0) return [];
  const ids = meetingRows.map((m) => m.id);
  const [pRows, ovRows] = await Promise.all([
    db
      .select({
        callSessionId: meetingParticipants.callSessionId,
        role: meetingParticipants.role,
        rsvpStatus: meetingParticipants.rsvpStatus,
        displayName: users.displayName,
        email: users.email,
      })
      .from(meetingParticipants)
      .innerJoin(users, eq(meetingParticipants.userId, users.id))
      .where(inArray(meetingParticipants.callSessionId, ids)),
    db
      .select()
      .from(meetingOccurrenceOverrides)
      .where(inArray(meetingOccurrenceOverrides.callSessionId, ids)),
  ]);
  const byMeeting = new Map<string, IcsMeetingInput["participants"]>();
  for (const p of pRows) {
    const l = byMeeting.get(p.callSessionId) ?? [];
    l.push({ displayName: p.displayName, email: p.email, role: p.role, rsvpStatus: p.rsvpStatus });
    byMeeting.set(p.callSessionId, l);
  }
  const ovByMeeting = new Map<string, NonNullable<IcsMeetingInput["overrides"]>>();
  for (const o of ovRows) {
    const l = ovByMeeting.get(o.callSessionId) ?? [];
    l.push(toOverrideDto(o));
    ovByMeeting.set(o.callSessionId, l);
  }
  return meetingRows.map((m) => ({
    id: m.id,
    title: m.title,
    description: m.description ?? null,
    inviteSlug: m.inviteSlug,
    scheduledAt: m.scheduledAt,
    createdAt: m.createdAt,
    durationMinutes: m.durationMinutes,
    recurrence: m.recurrence ?? null,
    overrides: ovByMeeting.get(m.id) ?? [],
    participants: byMeeting.get(m.id) ?? [],
    externalAttendeeEmails: Array.isArray(m.externalAttendeeEmails) ? m.externalAttendeeEmails : [],
  }));
}

async function resolveExchangeInput(userId: string, body: unknown) {
  const data = parseBody(connectExchangeSchema, body, "Проверьте корректность полей Exchange");
  const urlCheck = await validateOutboundUrl(data.ewsUrl, {
    requireHttps: false,
    allowPrivateNetwork: true,
  });
  if (!urlCheck.ok) throw new HttpError(400, `Недопустимый EWS URL: ${urlCheck.error}`);
  const existing = await getAccount(userId);
  let password = data.password;
  if (!password) {
    if (!existing) throw new HttpError(400, "Укажите пароль от аккаунта Exchange");
    if (
      existing.ewsUrl !== data.ewsUrl ||
      existing.username !== data.username ||
      existing.authType !== data.authType
    ) {
      throw new HttpError(
        400,
        "При изменении адреса EWS, логина или типа аутентификации необходимо повторно ввести пароль",
      );
    }
    password = decryptExchangePassword(existing.encryptedPassword);
  }
  return { data, existing, password };
}

async function findMailOrThrow(userId: string, rawId: string) {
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

export async function registerExchangeRoutes(app: FastifyInstance): Promise<void> {
  if (!contactsCleanupTimer) {
    contactsCleanupTimer = setInterval(() => pruneContactsCache(), 60_000);
    contactsCleanupTimer.unref?.();
  }

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    "/api/v1/meetings/:id/ics",
    async (request, reply) => {
      const auth = await requireUser(
        request,
        typeof request.query.token === "string" ? request.query.token : null,
      );
      if (auth.role === "guest") throw new HttpError(401, "Unauthorized");
      const id = assertUuid(request.params.id, 404, "Встреча не найдена");
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(and(eq(callSessions.id, id), eq(callSessions.kind, "meeting")))
        .limit(1);
      if (!meeting) throw new HttpError(404, "Встреча не найдена");
      if (!(await canUserViewMeeting(auth, meeting, { allowAdminOverride: true })))
        throw new HttpError(403, "Нет доступа к этой встрече");
      const [icsInput] = await loadMeetingsForIcs([meeting]);
      reply
        .header("Content-Type", "text/calendar; charset=utf-8")
        .header(
          "Content-Disposition",
          `attachment; filename="lsm-meeting-${meeting.inviteSlug}.ics"`,
        )
        .header("Cache-Control", "no-store");
      return generateMeetingIcs(icsInput!, env.WEB_URL, "PUBLISH");
    },
  );

  app.get("/api/v1/calendar/feed-token", async (request) => {
    const auth = await requireExchEmployee(request);
    let [row] = await db
      .select()
      .from(calendarFeedTokens)
      .where(eq(calendarFeedTokens.userId, auth.sub))
      .limit(1);
    if (!row)
      [row] = await db
        .insert(calendarFeedTokens)
        .values({ userId: auth.sub, token: randomBytes(24).toString("hex") })
        .returning();
    return { feed: buildFeedInfo(row!.token, row!.rotatedAt) };
  });

  app.post("/api/v1/calendar/feed-token/rotate", async (request) => {
    const auth = await requireExchEmployee(request);
    const newToken = randomBytes(24).toString("hex");
    const now = new Date();
    const [existing] = await db
      .select({ id: calendarFeedTokens.id })
      .from(calendarFeedTokens)
      .where(eq(calendarFeedTokens.userId, auth.sub))
      .limit(1);
    if (existing)
      await db
        .update(calendarFeedTokens)
        .set({ token: newToken, rotatedAt: now })
        .where(eq(calendarFeedTokens.id, existing.id));
    else
      await db
        .insert(calendarFeedTokens)
        .values({ userId: auth.sub, token: newToken, rotatedAt: now });
    return { feed: buildFeedInfo(newToken, now) };
  });

  app.get<{ Params: { feedToken: string }; Querystring: { scope?: string } }>(
    "/api/v1/calendar/feed/:feedToken",
    async (request, reply) => {
      const rawParam = request.params.feedToken.replace(/\.ics$/i, "");
      if (!/^[a-f0-9]{32,128}$/i.test(rawParam))
        throw new HttpError(404, "Календарная подписка не найдена");
      const [tokenRow] = await db
        .select({ userId: calendarFeedTokens.userId, displayName: users.displayName })
        .from(calendarFeedTokens)
        .innerJoin(users, eq(calendarFeedTokens.userId, users.id))
        .where(eq(calendarFeedTokens.token, rawParam))
        .limit(1);
      if (!tokenRow) throw new HttpError(404, "Календарная подписка не найдена или отозвана");
      const scheduled = (await listVisibleMeetingsForUser(tokenRow.userId, 300)).filter(
        (m) => m.scheduledAt !== null,
      );
      const ics = generateCalendarFeedIcs(
        await loadMeetingsForIcs(scheduled),
        env.WEB_URL,
        `LSM.Comms — ${tokenRow.displayName}`,
      );
      reply
        .header("Content-Type", "text/calendar; charset=utf-8")
        .header("Content-Disposition", 'inline; filename="lsm-comms-calendar.ics"')
        .header("Cache-Control", "no-cache, must-revalidate");
      return ics;
    },
  );

  app.get("/api/v1/exchange/account", async (request) => {
    const auth = await requireExchEmployee(request);
    const account = await getAccount(auth.sub);
    return { account: account ? toExchangeAccountDto(account) : null };
  });

  app.post("/api/v1/exchange/test", async (request) => {
    const auth = await requireExchEmployee(request);
    const { data, password } = await resolveExchangeInput(auth.sub, request.body);
    try {
      return await testEwsConnection({
        ewsUrl: data.ewsUrl,
        username: data.username,
        password,
        authType: data.authType,
        allowSelfSignedTls: data.allowSelfSignedTls,
      });
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : "Не удалось подключиться к Exchange EWS",
      );
    }
  });

  app.put("/api/v1/exchange/account", async (request) => {
    const auth = await requireExchEmployee(request);
    const { data, existing, password } = await resolveExchangeInput(auth.sub, request.body);
    try {
      await testEwsConnection({
        ewsUrl: data.ewsUrl,
        username: data.username,
        password,
        authType: data.authType,
        allowSelfSignedTls: data.allowSelfSignedTls,
      });
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : "Не удалось подключиться к Exchange EWS",
      );
    }

    const values = {
      ewsUrl: data.ewsUrl,
      email: data.email.toLowerCase(),
      username: data.username,
      encryptedPassword: encryptExchangePassword(password),
      authType: data.authType,
      allowSelfSignedTls: data.allowSelfSignedTls,
      syncCalendarEnabled: data.syncCalendarEnabled,
      pushMeetingsEnabled: data.pushMeetingsEnabled,
      syncMailEnabled: data.syncMailEnabled,
      status: "connected" as const,
      lastError: null,
      updatedAt: new Date(),
    };
    const [saved] = existing
      ? await db
          .update(exchangeAccounts)
          .set(values)
          .where(eq(exchangeAccounts.id, existing.id))
          .returning()
      : await db
          .insert(exchangeAccounts)
          .values({ userId: auth.sub, ...values })
          .returning();
    const calendarSync = saved!.syncCalendarEnabled
      ? await syncUserCalendarFromExchange(auth.sub).catch(() => null)
      : null;
    const mailSync = saved!.syncMailEnabled
      ? await syncUserMailFromExchange(auth.sub).catch(() => null)
      : null;
    const fresh = await getAccount(auth.sub);
    emitExch(auth.sub, "account");
    return { account: toExchangeAccountDto(fresh ?? saved!), calendarSync, mailSync };
  });

  app.delete("/api/v1/exchange/account", async (request) => {
    const auth = await requireExchEmployee(request);
    await Promise.all([
      db.delete(exchangeAccounts).where(eq(exchangeAccounts.userId, auth.sub)),
      db.delete(exchangeExternalEvents).where(eq(exchangeExternalEvents.userId, auth.sub)),
      db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.userId, auth.sub)),
      db.delete(exchangeMailFolders).where(eq(exchangeMailFolders.userId, auth.sub)),
      db.delete(exchangeMeetingLinks).where(eq(exchangeMeetingLinks.userId, auth.sub)),
    ]);
    emitExch(auth.sub, "account");
    return { ok: true };
  });

  for (const [path, syncFn, errMsg] of [
    [
      "/api/v1/exchange/sync-calendar",
      syncUserCalendarFromExchange,
      "Ошибка синхронизации календаря Exchange",
    ],
    ["/api/v1/exchange/sync-mail", syncUserMailFromExchange, "Ошибка синхронизации почты Exchange"],
  ] as const) {
    app.post(path, async (request) => {
      const auth = await requireExchEmployee(request);
      try {
        return { ok: true, ...(await syncFn(auth.sub)) };
      } catch (err) {
        throw new HttpError(400, err instanceof Error ? err.message : errMsg);
      }
    });
  }

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/sync-exchange", async (request) => {
    const auth = await requireExchEmployee(request);
    const id = assertUuid(request.params.id, 404, "Встреча не найдена");
    const [meeting] = await db
      .select()
      .from(callSessions)
      .where(and(eq(callSessions.id, id), eq(callSessions.kind, "meeting")))
      .limit(1);
    if (!meeting) throw new HttpError(404, "Встреча не найдена");
    if (!(await canUserViewMeeting(auth, meeting, { allowAdminOverride: false })))
      throw new HttpError(403, "Нет доступа к этой встрече");
    const result = await pushMeetingToExchangeForUser(auth.sub, id, { force: true });
    if (!result.synced)
      throw new HttpError(
        400,
        result.error ||
          "Аккаунт Exchange не подключён. Подключите его в настройках Outlook / Exchange.",
      );
    return { ok: true, ewsItemId: result.ewsItemId };
  });

  app.patch("/api/v1/exchange/mail/settings", async (request) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(
      exchangeMailSettingsSchema.partial(),
      request.body,
      "Некорректные настройки почты",
    );
    const account = await getAccount(auth.sub);
    if (!account) throw new HttpError(404, "Аккаунт Exchange не подключён");
    const nextSettings = exchangeMailSettingsSchema.parse({
      ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
      ...(account.mailSettings ?? {}),
      ...data,
    });
    const [updated] = await db
      .update(exchangeAccounts)
      .set({ mailSettings: nextSettings, updatedAt: new Date() })
      .where(eq(exchangeAccounts.id, account.id))
      .returning();
    return { mailSettings: nextSettings, account: toExchangeAccountDto(updated!) };
  });

  app.get("/api/v1/exchange/mail/folders", async (request) => {
    const auth = await requireExchEmployee(request);
    const [customFolders, folderCounts] = await Promise.all([
      db
        .select()
        .from(exchangeMailFolders)
        .where(
          and(eq(exchangeMailFolders.userId, auth.sub), eq(exchangeMailFolders.kind, "custom")),
        )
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
    ]);
    const counts = new Map(
      folderCounts.map((r) => [
        r.folder,
        { total: Number(r.total ?? 0), unread: Number(r.unread ?? 0) },
      ]),
    );
    return {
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

  const mailSummaryCols = {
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
    toRecipients: exchangeMailMessages.toRecipients,
    ccRecipients: exchangeMailMessages.ccRecipients,
    bccRecipients: exchangeMailMessages.bccRecipients,
    bodyPreview: exchangeMailMessages.bodyPreview,
    importance: exchangeMailMessages.importance,
    isRead: exchangeMailMessages.isRead,
    hasAttachments: exchangeMailMessages.hasAttachments,
    attachments: exchangeMailMessages.attachments,
    receivedAt: exchangeMailMessages.receivedAt,
  };

  app.get<{ Querystring: { folder?: string; q?: string } }>(
    "/api/v1/exchange/mail",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const folder: ExchangeMailFolder = request.query.folder
        ? parseBody(exchangeMailFolderSchema, request.query.folder, "Некорректная папка почты")
        : "inbox";
      const conditions = [eq(exchangeMailMessages.userId, auth.sub)];
      if (folder !== "all") conditions.push(eq(exchangeMailMessages.folder, folder));
      const q = request.query.q?.trim();
      if (q) {
        const p = `%${escapeLikePattern(q)}%`;
        conditions.push(
          or(
            ilike(exchangeMailMessages.subject, p),
            ilike(exchangeMailMessages.fromName, p),
            ilike(exchangeMailMessages.fromEmail, p),
            ilike(exchangeMailMessages.bodyPreview, p),
          )!,
        );
      }
      const [rows, [unreadRow]] = await Promise.all([
        db
          .select(mailSummaryCols)
          .from(exchangeMailMessages)
          .where(and(...conditions))
          .orderBy(desc(exchangeMailMessages.receivedAt))
          .limit(200),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(exchangeMailMessages)
          .where(
            and(
              eq(exchangeMailMessages.userId, auth.sub),
              eq(exchangeMailMessages.folder, "inbox"),
              eq(exchangeMailMessages.isRead, false),
            ),
          ),
      ]);
      return {
        folder,
        unreadInboxCount: Number(unreadRow?.count ?? 0),
        messages: rows.map(toMailDto),
      };
    },
  );

  app.get<{ Querystring: { threadKey?: string; conversationId?: string } }>(
    "/api/v1/exchange/mail/thread",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const threadKey = request.query.threadKey?.trim();
      const conversationId = request.query.conversationId?.trim();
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
      const rows = await db
        .select({
          ...mailSummaryCols,
          bodyText: exchangeMailMessages.bodyText,
          bodyHtml: exchangeMailMessages.bodyHtml,
        })
        .from(exchangeMailMessages)
        .where(and(eq(exchangeMailMessages.userId, auth.sub), matchCond))
        .orderBy(asc(exchangeMailMessages.receivedAt))
        .limit(100);
      return {
        threadKey: threadKey || (rows[0] ? toMailDto(rows[0]).threadKey : ""),
        messages: rows.map(toMailDto),
      };
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/exchange/mail/:id", async (request) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    if (!row.bodyText && !row.bodyHtml) {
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
                hasAttachments: full.hasAttachments,
                attachments: full.attachments,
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

  app.patch<{ Params: { id: string } }>("/api/v1/exchange/mail/:id/read", async (request) => {
    const auth = await requireExchEmployee(request);
    const { isRead } = parseBody(markExchangeMailReadSchema, request.body);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    let nextChangeKey = row.ewsChangeKey;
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
        /* local */
      }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ isRead, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    return { message: toMailDto(updated!) };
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
        /* local */
      }
    }
    const [updated] = await db
      .update(exchangeMailMessages)
      .set({ folder: targetFolder, ewsItemId: nextItemId, ewsChangeKey: nextChangeKey })
      .where(eq(exchangeMailMessages.id, row.id))
      .returning();
    emitExch(auth.sub, "mail");
    return { message: toMailDto(updated!) };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/exchange/mail/:id", async (request) => {
    const auth = await requireExchEmployee(request);
    const row = await findMailOrThrow(auth.sub, request.params.id);
    const hardDelete = row.folder === "deleteditems";
    const account = await getConnectedAccount(auth.sub);
    if (account)
      await ewsDeleteMailItem(
        accountRowToEwsConfig(account),
        row.ewsItemId,
        row.ewsChangeKey,
        hardDelete,
      ).catch(() => {});
    if (hardDelete)
      await db.delete(exchangeMailMessages).where(eq(exchangeMailMessages.id, row.id));
    else
      await db
        .update(exchangeMailMessages)
        .set({ folder: "deleteditems" })
        .where(eq(exchangeMailMessages.id, row.id));
    emitExch(auth.sub, "mail");
    return { ok: true, hardDeleted: hardDelete };
  });

  app.post("/api/v1/exchange/mail/send", async (request, reply) => {
    const auth = await requireExchEmployee(request);
    const data = parseBody(
      sendExchangeMailSchema,
      request.body,
      "Проверьте адреса получателей, тему и текст письма",
    );
    const account = await getConnectedAccount(auth.sub);
    if (!account) throw new HttpError(400, "Подключите аккаунт Exchange, чтобы отправлять письма");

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
    }

    try {
      const sent = await ewsSendMail(accountRowToEwsConfig(account), {
        to: data.to,
        cc: data.cc,
        bcc: data.bcc,
        subject: data.subject,
        body: data.body,
        isHtml: data.isHtml,
        importance: data.importance,
        inReplyTo: parentInReplyTo,
        saveAsDraft: data.saveAsDraft,
      });
      const now = new Date();
      const plainText = data.isHtml
        ? data.body
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
        : data.body;
      const toList = (emails: string[]) => emails.map((email) => ({ name: email, email }));
      const [inserted] = await db
        .insert(exchangeMailMessages)
        .values({
          userId: auth.sub,
          folder: data.saveAsDraft ? "drafts" : "sentitems",
          ewsItemId: sent.itemId || `local-sent-${randomBytes(8).toString("hex")}`,
          conversationId: parentConversationId,
          threadKey: inheritedThreadKey || computeMailThreadKey(parentConversationId, data.subject),
          inReplyTo: parentInReplyTo,
          subject: data.subject,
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
          hasAttachments: false,
          attachments: [],
          receivedAt: now,
          syncedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      emitExch(auth.sub, "mail");
      return reply.code(201).send({ ok: true, message: inserted ? toMailDto(inserted) : null });
    } catch (err) {
      throw new HttpError(
        502,
        err instanceof Error ? err.message : "Не удалось отправить письмо через Exchange",
      );
    }
  });

  app.get<{ Querystring: { q?: string; limit?: string } }>(
    "/api/v1/exchange/contacts",
    async (request) => {
      const auth = await requireExchEmployee(request);
      const query = (request.query.q ?? "").trim();
      const limit = Math.max(5, Math.min(50, Number(request.query.limit) || 25));
      const account = await getConnectedAccount(auth.sub);
      if (!account)
        return { exchangeConnected: false, contacts: [] as ExchangeContactDTO[], warning: null };

      const config = accountRowToEwsConfig(account);
      let warning: string | null = null;
      let personalContacts: ExchangeContactDTO[] = [];
      const now = Date.now();
      const cached = contactsCache.get(auth.sub);
      if (cached && cached.expiresAt > now) {
        contactsCache.delete(auth.sub);
        contactsCache.set(auth.sub, cached);
        personalContacts = cached.contacts;
      } else {
        contactsCache.delete(auth.sub);
        try {
          personalContacts = await ewsFindPersonalContacts(config, 100);
          contactsCache.set(auth.sub, {
            expiresAt: now + CONTACTS_CACHE_TTL_MS,
            contacts: personalContacts,
          });
          pruneContactsCache(now);
        } catch (err) {
          warning =
            err instanceof Error ? err.message : "Не удалось загрузить личные контакты Exchange";
        }
      }

      let galContacts: ExchangeContactDTO[] = [];
      if (query.length >= 2) {
        try {
          galContacts = await ewsResolveNames(config, query, limit);
          warning = null;
        } catch (err) {
          warning =
            err instanceof Error
              ? err.message
              : "Не удалось выполнить поиск в адресной книге Exchange (GAL)";
        }
      }

      const [recentMailRows, recentCalRows] = await Promise.all([
        db
          .select({
            fromName: exchangeMailMessages.fromName,
            fromEmail: exchangeMailMessages.fromEmail,
            toRecipients: exchangeMailMessages.toRecipients,
            ccRecipients: exchangeMailMessages.ccRecipients,
          })
          .from(exchangeMailMessages)
          .where(eq(exchangeMailMessages.userId, auth.sub))
          .orderBy(desc(exchangeMailMessages.receivedAt))
          .limit(60),
        db
          .select({
            organizerName: exchangeExternalEvents.organizerName,
            organizerEmail: exchangeExternalEvents.organizerEmail,
            attendees: exchangeExternalEvents.attendees,
          })
          .from(exchangeExternalEvents)
          .where(eq(exchangeExternalEvents.userId, auth.sub))
          .limit(60),
      ]);

      const recentMap = new Map<string, ExchangeContactDTO>();
      const ownEmail = account.email.toLowerCase();
      const addRecent = (
        emailRaw: string | null | undefined,
        nameRaw: string | null | undefined,
      ) => {
        const email = emailRaw?.trim().toLowerCase();
        if (!email?.includes("@") || email === ownEmail || recentMap.has(email)) return;
        recentMap.set(email, {
          email,
          displayName: nameRaw?.trim() || email,
          jobTitle: null,
          department: null,
          company: null,
          mailboxType: "Mailbox",
          source: "exchange_recent",
        });
      };
      for (const m of recentMailRows) {
        addRecent(m.fromEmail, m.fromName);
        m.toRecipients?.forEach((r) => {
          addRecent(r.email, r.name);
        });
        m.ccRecipients?.forEach((r) => {
          addRecent(r.email, r.name);
        });
      }
      for (const c of recentCalRows) {
        addRecent(c.organizerEmail, c.organizerName);
        c.attendees?.forEach((a) => {
          addRecent(a.email, a.name);
        });
      }

      const merged = new Map<string, ExchangeContactDTO>(
        galContacts.map((i) => [i.email.toLowerCase(), i]),
      );
      const qLower = query.toLowerCase();
      for (const item of [...personalContacts, ...recentMap.values()]) {
        const k = item.email.toLowerCase();
        if (
          !merged.has(k) &&
          (!qLower ||
            [item.displayName, item.email, item.department, item.jobTitle, item.company].some((v) =>
              v?.toLowerCase().includes(qLower),
            ))
        )
          merged.set(k, item);
      }
      return {
        exchangeConnected: true,
        contacts: Array.from(merged.values()).slice(0, limit),
        warning,
      };
    },
  );
}
