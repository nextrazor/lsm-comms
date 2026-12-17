import {
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeNewMailNoticeDTO,
  type ExchangeNotifyMode,
  exchangeMailSettingsSchema,
} from "@lsm/shared";
import { decryptSecret, encryptSecret } from "@lsm/shared/crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  exchangeAccounts,
  exchangeMeetingLinks,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import {
  type EwsCalendarItemInput,
  type EwsConnectionConfig,
  type EwsDeleteSendMode,
  type EwsUpdateSendMode,
  escapeXml,
  ewsCreateCalendarItem,
  ewsDeleteCalendarItem,
  ewsDeleteCalendarOccurrence,
  ewsUpdateCalendarItem,
  ewsUpdateCalendarOccurrence,
  stopEwsAgents,
} from "./ews.js";
import { syncUserCalendarFromExchange } from "./exchange-calendar-sync.js";

export { loadMoreUserMailFromExchange, syncUserMailFromExchange } from "./exchange-mail-sync.js";
export { syncUserCalendarFromExchange };

const getExchangeEncryptionKey = (): string => env.EXCHANGE_ENCRYPTION_KEY ?? env.JWT_SECRET;
export const encryptExchangePassword = (password: string): string =>
  encryptSecret(password, getExchangeEncryptionKey());
export const decryptExchangePassword = (encrypted: string): string =>
  decryptSecret(encrypted, getExchangeEncryptionKey());

export function toExchangeAccountDto(
  row: typeof exchangeAccounts.$inferSelect,
): ExchangeAccountDTO {
  const parsed = exchangeMailSettingsSchema.safeParse({
    ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
    ...(row.mailSettings ?? {}),
  });
  return {
    id: row.id,
    ewsUrl: row.ewsUrl,
    email: row.email,
    username: row.username,
    authType: row.authType,
    allowSelfSignedTls: row.allowSelfSignedTls,
    syncCalendarEnabled: row.syncCalendarEnabled,
    pushMeetingsEnabled: row.pushMeetingsEnabled,
    syncMailEnabled: row.syncMailEnabled,
    mailSettings: parsed.success ? parsed.data : DEFAULT_EXCHANGE_MAIL_SETTINGS,
    status: row.status,
    lastError: row.lastError ?? null,
    lastCalendarSyncAt: toIsoOrNull(row.lastCalendarSyncAt),
    lastMailSyncAt: toIsoOrNull(row.lastMailSyncAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export const accountRowToEwsConfig = (
  row: Pick<
    typeof exchangeAccounts.$inferSelect,
    "ewsUrl" | "username" | "encryptedPassword" | "authType" | "allowSelfSignedTls"
  >,
): EwsConnectionConfig => ({
  ewsUrl: row.ewsUrl,
  username: row.username,
  password: decryptExchangePassword(row.encryptedPassword),
  authType: row.authType,
  allowSelfSignedTls: row.allowSelfSignedTls,
});

function buildMeetingHtmlBody(meeting: typeof callSessions.$inferSelect, joinUrl: string): string {
  const parts: string[] = [];
  if (meeting.description?.trim())
    parts.push(`<p>${escapeXml(meeting.description.trim()).replace(/\n/g, "<br/>")}</p>`);
  parts.push(
    `<p><strong>Подключиться к встрече в LSM.Comms:</strong><br/><a href="${escapeXml(joinUrl)}">${escapeXml(joinUrl)}</a></p>`,
    `<p style="color:#64748b;font-size:12px;">Код комнаты: ${escapeXml(meeting.inviteSlug)}</p>`,
  );
  return `<html><body>${parts.join("")}</body></html>`;
}

export function resolveAntiSpamUpdateMode(p: {
  notifyMode?: ExchangeNotifyMode;
  scheduleChanged: boolean;
  contentChanged: boolean;
  participantsChanged: boolean;
  hasAttendees: boolean;
}): EwsUpdateSendMode | "SKIP" {
  const {
    notifyMode = "auto",
    scheduleChanged,
    contentChanged,
    participantsChanged,
    hasAttendees,
  } = p;
  if (!scheduleChanged && !contentChanged && !participantsChanged) return "SKIP";
  if (!hasAttendees || notifyMode === "none") return "SendToNone";
  if (notifyMode === "changed_only") return "SendToChangedAndSaveCopy";
  if (notifyMode === "all") return "SendToAllAndSaveCopy";
  return !scheduleChanged && !contentChanged && participantsChanged
    ? "SendToChangedAndSaveCopy"
    : "SendToAllAndSaveCopy";
}

async function getActiveAccount(userId: string) {
  const [acc] = await db
    .select()
    .from(exchangeAccounts)
    .where(eq(exchangeAccounts.userId, userId))
    .limit(1);
  return acc && acc.status !== "disconnected" ? acc : null;
}
async function getLinkAndAccount(userId: string, meetingId: string) {
  const [[link], account] = await Promise.all([
    db
      .select()
      .from(exchangeMeetingLinks)
      .where(
        and(
          eq(exchangeMeetingLinks.callSessionId, meetingId),
          eq(exchangeMeetingLinks.userId, userId),
        ),
      )
      .limit(1),
    getActiveAccount(userId),
  ]);
  return link && account ? { link, account } : null;
}

export async function pushMeetingToExchangeForUser(
  userId: string,
  meetingId: string,
  options?: { force?: boolean; sendMode?: EwsUpdateSendMode },
): Promise<{ synced: boolean; error?: string; ewsItemId?: string; sendMode?: EwsUpdateSendMode }> {
  const account = await getActiveAccount(userId);
  if (!account || (!options?.force && !account.pushMeetingsEnabled)) return { synced: false };
  const [meeting] = await db
    .select()
    .from(callSessions)
    .where(and(eq(callSessions.id, meetingId), eq(callSessions.kind, "meeting")))
    .limit(1);
  if (!meeting) return { synced: false, error: "Встреча не найдена" };

  const start = new Date(meeting.scheduledAt ?? meeting.createdAt);
  const end = new Date(start.getTime() + Math.max(5, meeting.durationMinutes || 60) * 60_000);
  const joinUrl = `${env.WEB_URL.replace(/\/$/, "")}/m/${meeting.inviteSlug}`;
  const [participantRows, [existingLink]] = await Promise.all([
    db
      .select({
        email: users.email,
        userId: meetingParticipants.userId,
        isOptional: meetingParticipants.isOptional,
      })
      .from(meetingParticipants)
      .innerJoin(users, eq(meetingParticipants.userId, users.id))
      .where(eq(meetingParticipants.callSessionId, meeting.id)),
    db
      .select()
      .from(exchangeMeetingLinks)
      .where(
        and(
          eq(exchangeMeetingLinks.callSessionId, meeting.id),
          eq(exchangeMeetingLinks.userId, userId),
        ),
      )
      .limit(1),
  ]);
  const selfEmail = account.email.toLowerCase();
  const internalReqEmails = participantRows
    .filter((p) => p.userId !== userId && !p.isOptional && p.email)
    .map((p) => p.email!.trim().toLowerCase());
  const internalOptEmails = participantRows
    .filter((p) => p.userId !== userId && p.isOptional && p.email)
    .map((p) => p.email!.trim().toLowerCase());
  const externalEmails = Array.isArray(meeting.externalAttendeeEmails)
    ? meeting.externalAttendeeEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [];
  const optExternalEmails = Array.isArray(meeting.optionalExternalAttendeeEmails)
    ? meeting.optionalExternalAttendeeEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [];
  const attendeeEmails = Array.from(new Set([...internalReqEmails, ...externalEmails])).filter(
    (e) => e !== selfEmail,
  );
  const reqSet = new Set(attendeeEmails);
  const optionalAttendeeEmails = Array.from(
    new Set([...internalOptEmails, ...optExternalEmails]),
  ).filter((e) => e !== selfEmail && !reqSet.has(e));
  const payload: EwsCalendarItemInput = {
    subject: meeting.title,
    bodyHtml: buildMeetingHtmlBody(meeting, joinUrl),
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    location: joinUrl,
    attendeeEmails,
    optionalAttendeeEmails,
    recurrence: meeting.scheduledAt ? meeting.recurrence : null,
  };
  const config = accountRowToEwsConfig(account);
  const hasAnyAttendees = attendeeEmails.length > 0 || optionalAttendeeEmails.length > 0;
  const effectiveSendMode: EwsUpdateSendMode =
    options?.sendMode ?? (hasAnyAttendees ? "SendToAllAndSaveCopy" : "SendToNone");

  try {
    const result = existingLink
      ? await ewsUpdateCalendarItem(
          config,
          existingLink.ewsItemId,
          existingLink.ewsChangeKey,
          payload,
          effectiveSendMode,
        )
      : await ewsCreateCalendarItem(config, payload);
    if (existingLink)
      await db
        .update(exchangeMeetingLinks)
        .set({
          ewsItemId: result.itemId,
          ewsChangeKey: result.changeKey,
          syncStatus: "synced",
          lastError: null,
          lastSyncedAt: new Date(),
        })
        .where(eq(exchangeMeetingLinks.id, existingLink.id));
    else
      await db
        .insert(exchangeMeetingLinks)
        .values({
          callSessionId: meeting.id,
          userId,
          ewsItemId: result.itemId,
          ewsChangeKey: result.changeKey,
          syncStatus: "synced",
          lastError: null,
        })
        .onConflictDoNothing();
    getSocketServer()?.to(`user:${userId}`).emit("exchange:updated", { scope: "calendar" });
    return { synced: true, ewsItemId: result.itemId, sendMode: effectiveSendMode };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (existingLink)
      await db
        .update(exchangeMeetingLinks)
        .set({ syncStatus: "error", lastError: msg, lastSyncedAt: new Date() })
        .where(eq(exchangeMeetingLinks.id, existingLink.id));
    return { synced: false, error: msg };
  }
}

export async function pushMeetingToExchangeWithGrace(
  userId: string,
  meetingId: string,
  options?: { force?: boolean; sendMode?: EwsUpdateSendMode; maxWaitMs?: number },
): Promise<void> {
  const pushTask = pushMeetingToExchangeForUser(userId, meetingId, options).catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | null = null;
  await Promise.race([
    pushTask,
    new Promise<void>((r) => {
      timer = setTimeout(r, options?.maxWaitMs ?? 2_000);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function pushOccurrenceUpdateToExchange(
  userId: string,
  meeting: typeof callSessions.$inferSelect,
  occurrenceIndex: number,
  updates: { startIso?: string; endIso?: string; title?: string; description?: string | null },
  notifyMode: ExchangeNotifyMode = "auto",
): Promise<{ synced: boolean; sendMode?: EwsUpdateSendMode; error?: string }> {
  const ctx = await getLinkAndAccount(userId, meeting.id);
  if (!ctx) return { synced: false };
  const sendMode: EwsUpdateSendMode = notifyMode === "none" ? "SendToNone" : "SendToAllAndSaveCopy";
  const joinUrl = `${env.WEB_URL.replace(/\/$/, "")}/m/${meeting.inviteSlug}`;
  const bodyHtml =
    updates.description !== undefined
      ? buildMeetingHtmlBody({ ...meeting, description: updates.description }, joinUrl)
      : undefined;
  try {
    await ewsUpdateCalendarOccurrence(
      accountRowToEwsConfig(ctx.account),
      ctx.link.ewsItemId,
      occurrenceIndex + 1,
      {
        ...(updates.title !== undefined ? { subject: updates.title } : {}),
        ...(bodyHtml !== undefined ? { bodyHtml } : {}),
        ...(updates.startIso !== undefined ? { startIso: updates.startIso } : {}),
        ...(updates.endIso !== undefined ? { endIso: updates.endIso } : {}),
      },
      sendMode,
    );
    return { synced: true, sendMode };
  } catch (err) {
    return { synced: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function pushOccurrenceCancelToExchange(
  userId: string,
  meetingId: string,
  occurrenceIndex: number,
  notifyMode: ExchangeNotifyMode = "auto",
): Promise<{ synced: boolean; sendMode?: EwsDeleteSendMode; error?: string }> {
  const ctx = await getLinkAndAccount(userId, meetingId);
  if (!ctx) return { synced: false };
  const sendMode: EwsDeleteSendMode = notifyMode === "none" ? "SendToNone" : "SendToAllAndSaveCopy";
  try {
    await ewsDeleteCalendarOccurrence(
      accountRowToEwsConfig(ctx.account),
      ctx.link.ewsItemId,
      occurrenceIndex + 1,
      sendMode,
    );
    return { synced: true, sendMode };
  } catch (err) {
    return { synced: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteMeetingFromExchangeForAllLinks(
  meetingId: string,
  notifyMode: ExchangeNotifyMode = "auto",
): Promise<void> {
  const links = await db
    .select()
    .from(exchangeMeetingLinks)
    .where(eq(exchangeMeetingLinks.callSessionId, meetingId));
  if (links.length === 0) return;
  const accounts = await db
    .select()
    .from(exchangeAccounts)
    .where(inArray(exchangeAccounts.userId, Array.from(new Set(links.map((l) => l.userId)))));
  const byUser = new Map(accounts.map((a) => [a.userId, a]));
  const sendMode: EwsDeleteSendMode = notifyMode === "none" ? "SendToNone" : "SendToAllAndSaveCopy";
  for (const link of links) {
    const account = byUser.get(link.userId);
    if (!account || account.status === "disconnected") continue;
    try {
      await ewsDeleteCalendarItem(
        accountRowToEwsConfig(account),
        link.ewsItemId,
        link.ewsChangeKey,
        sendMode,
      );
    } catch {
      /* ignore */
    }
  }
}

export async function runExchangeSyncForUser<T>(
  userId: string,
  scope: "calendar" | "mail",
  fn: (
    account: typeof exchangeAccounts.$inferSelect,
    config: EwsConnectionConfig,
  ) => Promise<{
    result: T;
    syncPatch: Partial<typeof exchangeAccounts.$inferInsert>;
    newMail?: ExchangeNewMailNoticeDTO;
    emitUpdated?: boolean;
  }>,
): Promise<T> {
  const account = await getActiveAccount(userId);
  if (!account) throw new Error("Аккаунт Exchange не подключён");
  try {
    const { result, syncPatch, newMail, emitUpdated } = await fn(
      account,
      accountRowToEwsConfig(account),
    );
    await db
      .update(exchangeAccounts)
      .set({ status: "connected", lastError: null, updatedAt: new Date(), ...syncPatch })
      .where(eq(exchangeAccounts.id, account.id));
    if (emitUpdated !== false) {
      getSocketServer()
        ?.to(`user:${userId}`)
        .emit("exchange:updated", { scope, ...(newMail ? { newMail } : {}) });
    }
    return result;
  } catch (err) {
    await db
      .update(exchangeAccounts)
      .set({
        status: "error",
        lastError: err instanceof Error ? err.message : String(err),
        updatedAt: new Date(),
      })
      .where(eq(exchangeAccounts.id, account.id));
    throw err;
  }
}

let bgSyncTimer: ReturnType<typeof setInterval> | null = null;
let bgSyncRunning = false;
const BG_SYNC_BASE_RETRY_MS = 180_000;
const BG_SYNC_MAX_RETRY_MS = 60 * 60_000;
const bgSyncRetryState = new Map<string, { failures: number; nextRetryAt: number }>();

export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) await worker(items[cursor++]!);
    }),
  );
}

export function startExchangeBackgroundSync(): void {
  if (bgSyncTimer) return;
  bgSyncTimer = setInterval(async () => {
    if (bgSyncRunning) return;
    bgSyncRunning = true;
    try {
      const candidates = await db
        .select({
          userId: exchangeAccounts.userId,
          status: exchangeAccounts.status,
          updatedAt: exchangeAccounts.updatedAt,
          syncCalendarEnabled: exchangeAccounts.syncCalendarEnabled,
          syncMailEnabled: exchangeAccounts.syncMailEnabled,
        })
        .from(exchangeAccounts)
        .where(inArray(exchangeAccounts.status, ["connected", "error"]));
      const idSet = new Set(candidates.map((a) => a.userId));
      const now = Date.now();
      for (const uid of bgSyncRetryState.keys()) if (!idSet.has(uid)) bgSyncRetryState.delete(uid);

      const eligible = candidates.filter((acc) => {
        if (acc.status === "connected") {
          bgSyncRetryState.delete(acc.userId);
          return true;
        }
        const retry = bgSyncRetryState.get(acc.userId);
        return retry
          ? now >= retry.nextRetryAt
          : now - acc.updatedAt.getTime() >= BG_SYNC_BASE_RETRY_MS;
      });
      await runWithConcurrency(eligible, 2, async (acc) => {
        let hadError = false;
        if (acc.syncCalendarEnabled)
          try {
            await syncUserCalendarFromExchange(acc.userId);
          } catch {
            hadError = true;
          }
        if (hadError) {
          const failures = (bgSyncRetryState.get(acc.userId)?.failures ?? 0) + 1;
          bgSyncRetryState.set(acc.userId, {
            failures,
            nextRetryAt:
              Date.now() +
              Math.min(
                BG_SYNC_MAX_RETRY_MS,
                BG_SYNC_BASE_RETRY_MS * 2 ** Math.min(failures - 1, 5),
              ),
          });
        } else bgSyncRetryState.delete(acc.userId);
      });
    } catch {
      /* ignore */
    } finally {
      bgSyncRunning = false;
    }
  }, 180_000);
  bgSyncTimer.unref();
}

export function stopExchangeBackgroundSync(): void {
  stopEwsAgents();
  if (!bgSyncTimer) return;
  clearInterval(bgSyncTimer);
  bgSyncTimer = null;
}
