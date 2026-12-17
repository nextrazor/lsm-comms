import { randomBytes } from "node:crypto";
import {
  type CalendarFeedInfoDTO,
  connectExchangeSchema,
  type ExchangeContactDTO,
} from "@lsm/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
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
import { assertUuid, HttpError, parseBody, requireEmployee, requireUser } from "../lib/http.js";
import { toIso, toOverrideDto } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { ewsFindPersonalContacts, ewsResolveNames, testEwsConnection } from "../services/ews.js";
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
import { registerExchangeMailRoutes } from "./exchange-mail.js";
import { canUserViewMeeting, listVisibleMeetingsForUser } from "./meetings.js";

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
        isOptional: meetingParticipants.isOptional,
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
    l.push({
      displayName: p.displayName,
      email: p.email,
      role: p.role,
      rsvpStatus: p.rsvpStatus,
      isOptional: p.isOptional,
    });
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
    optionalExternalAttendeeEmails: Array.isArray(m.optionalExternalAttendeeEmails)
      ? m.optionalExternalAttendeeEmails
      : [],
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
      (uid: string) => syncUserCalendarFromExchange(uid, { forceHydrate: true }),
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

  await registerExchangeMailRoutes(app);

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
