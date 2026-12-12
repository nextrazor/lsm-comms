import {
  computeMailThreadKey,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeNotifyMode,
  exchangeMailSettingsSchema,
} from "@lsm/shared";
import { decryptSecret, encryptSecret } from "@lsm/shared/crypto";
import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  exchangeAccounts,
  exchangeExternalEvents,
  exchangeMailFolders,
  exchangeMailMessages,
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
  ewsFindCalendarEvents,
  ewsFindMailMessages,
  ewsListMailFolders,
  ewsUpdateCalendarItem,
  ewsUpdateCalendarOccurrence,
  stopEwsAgents,
} from "./ews.js";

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
      .select({ email: users.email, userId: meetingParticipants.userId })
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
  const internalEmails = participantRows
    .filter((p) => p.userId !== userId && p.email)
    .map((p) => p.email!.trim().toLowerCase());
  const externalEmails = Array.isArray(meeting.externalAttendeeEmails)
    ? meeting.externalAttendeeEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [];
  const attendeeEmails = Array.from(new Set([...internalEmails, ...externalEmails])).filter(
    (e) => e !== account.email.toLowerCase(),
  );
  const payload: EwsCalendarItemInput = {
    subject: meeting.title,
    bodyHtml: buildMeetingHtmlBody(meeting, joinUrl),
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    location: joinUrl,
    attendeeEmails,
    recurrence: meeting.scheduledAt ? meeting.recurrence : null,
  };
  const config = accountRowToEwsConfig(account);
  const effectiveSendMode: EwsUpdateSendMode =
    options?.sendMode ?? (attendeeEmails.length > 0 ? "SendToAllAndSaveCopy" : "SendToNone");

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

async function runExchangeSyncForUser<T>(
  userId: string,
  scope: "calendar" | "mail",
  fn: (
    account: typeof exchangeAccounts.$inferSelect,
    config: EwsConnectionConfig,
  ) => Promise<{ result: T; syncPatch: Partial<typeof exchangeAccounts.$inferInsert> }>,
): Promise<T> {
  const account = await getActiveAccount(userId);
  if (!account) throw new Error("Аккаунт Exchange не подключён");
  try {
    const { result, syncPatch } = await fn(account, accountRowToEwsConfig(account));
    await db
      .update(exchangeAccounts)
      .set({ status: "connected", lastError: null, updatedAt: new Date(), ...syncPatch })
      .where(eq(exchangeAccounts.id, account.id));
    getSocketServer()?.to(`user:${userId}`).emit("exchange:updated", { scope });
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

export async function syncUserCalendarFromExchange(
  userId: string,
): Promise<{ importedCount: number; skippedDuplicates: number }> {
  return runExchangeSyncForUser(userId, "calendar", async (_account, config) => {
    const now = Date.now();
    const slugRegex = /\/m\/([a-z0-9-]{6,32})/i;
    const [ewsEvents, linkedRows] = await Promise.all([
      ewsFindCalendarEvents(
        config,
        new Date(now - 30 * 86_400_000).toISOString(),
        new Date(now + 90 * 86_400_000).toISOString(),
      ),
      db
        .select({ ewsItemId: exchangeMeetingLinks.ewsItemId })
        .from(exchangeMeetingLinks)
        .where(eq(exchangeMeetingLinks.userId, userId)),
    ]);
    const linkedIds = new Set(linkedRows.map((r) => r.ewsItemId));
    const candidateSlugs = Array.from(
      new Set(
        ewsEvents
          .filter((e) => !linkedIds.has(e.ewsItemId))
          .map((e) => `${e.location ?? ""} ${e.bodyPreview ?? ""}`.match(slugRegex)?.[1])
          .filter((s): s is string => Boolean(s)),
      ),
    );
    const knownSlugs = new Set(
      (candidateSlugs.length > 0
        ? await db
            .select({ inviteSlug: callSessions.inviteSlug })
            .from(callSessions)
            .where(
              and(
                eq(callSessions.kind, "meeting"),
                inArray(callSessions.inviteSlug, candidateSlugs),
              ),
            )
        : []
      ).map((m) => m.inviteSlug),
    );
    const filtered: typeof ewsEvents = [];
    let skippedDuplicates = 0;
    for (const ev of ewsEvents) {
      const slug = `${ev.location ?? ""} ${ev.bodyPreview ?? ""}`.match(slugRegex)?.[1];
      if (linkedIds.has(ev.ewsItemId) || (slug && knownSlugs.has(slug))) {
        skippedDuplicates += 1;
        continue;
      }
      filtered.push(ev);
    }
    await db.transaction(async (tx) => {
      await tx.delete(exchangeExternalEvents).where(eq(exchangeExternalEvents.userId, userId));
      if (filtered.length > 0) {
        await tx
          .insert(exchangeExternalEvents)
          .values(
            filtered.map((ev) => ({
              userId,
              ewsItemId: ev.ewsItemId,
              ewsChangeKey: ev.ewsChangeKey,
              subject: ev.subject,
              bodyPreview: ev.bodyPreview,
              location: ev.location,
              organizerName: ev.organizerName,
              organizerEmail: ev.organizerEmail,
              startAt: new Date(ev.startAt),
              endAt: new Date(ev.endAt),
              isAllDay: ev.isAllDay,
              isRecurring: ev.isRecurring,
              isCancelled: ev.isCancelled,
              myResponseType: ev.myResponseType,
              attendees: ev.attendees,
              syncedAt: new Date(),
            })),
          )
          .onConflictDoNothing();
      }
    });
    return {
      result: { importedCount: filtered.length, skippedDuplicates },
      syncPatch: { lastCalendarSyncAt: new Date() },
    };
  });
}

const SYSTEM_FOLDER_DISPLAY_NAMES = new Set([
  "inbox",
  "входящие",
  "sent items",
  "отправленные",
  "drafts",
  "черновики",
  "deleted items",
  "удаленные",
  "удалённые",
  "junk email",
  "junk e-mail",
  "нежелательная почта",
  "спам",
  "archive",
  "архив",
  "outbox",
  "исходящие",
  "calendar",
  "календарь",
  "contacts",
  "контакты",
  "tasks",
  "задачи",
  "notes",
  "заметки",
  "journal",
  "журнал",
  "conversation history",
  "conversation action settings",
  "настройка быстрых действий",
  "quick step settings",
  "sync issues",
  "rss feeds",
  "rss subscriptions",
  "yammer root",
  "files",
  "scheduled",
]);

export async function syncUserMailFromExchange(
  userId: string,
): Promise<{ inboxCount: number; sentCount: number }> {
  return runExchangeSyncForUser(userId, "mail", async (_account, config) => {
    const knownRows = await db
      .select({ ewsItemId: exchangeMailMessages.ewsItemId })
      .from(exchangeMailMessages)
      .where(
        and(
          eq(exchangeMailMessages.userId, userId),
          ne(exchangeMailMessages.folder, "drafts"),
          or(isNotNull(exchangeMailMessages.bodyText), isNotNull(exchangeMailMessages.bodyHtml)),
        ),
      );
    const findOpts = { skipHydrateIds: new Set(knownRows.map((r) => r.ewsItemId)) };
    const [
      inboxItems,
      sentItems,
      draftsItems,
      archiveItems,
      junkItems,
      deletedItems,
      remoteFolders,
    ] = await Promise.all([
      ewsFindMailMessages(config, "inbox", 50, null, findOpts),
      ewsFindMailMessages(config, "sentitems", 40, null, findOpts),
      ewsFindMailMessages(config, "drafts", 20, null, findOpts).catch(() => []),
      ewsFindMailMessages(config, "archive", 30, null, findOpts).catch(() => []),
      ewsFindMailMessages(config, "junkemail", 20, null, findOpts).catch(() => []),
      ewsFindMailMessages(config, "deleteditems", 20, null, findOpts).catch(() => []),
      ewsListMailFolders(config).catch(() => []),
    ]);

    const customFolderRows = await db
      .select()
      .from(exchangeMailFolders)
      .where(and(eq(exchangeMailFolders.userId, userId), eq(exchangeMailFolders.kind, "custom")));
    const existingByEwsId = new Map(
      customFolderRows.filter((f) => f.ewsFolderId).map((f) => [f.ewsFolderId!, f]),
    );
    const syncedCustomFolders: Array<{ folderKey: string; ewsFolderId: string }> = [];
    const foldersToUpsert = new Map<
      string,
      { folderKey: string; ewsFolderId: string; ewsChangeKey: string | null; name: string }
    >();
    const folderUpdates: Promise<unknown>[] = [];

    for (const rf of remoteFolders) {
      if (SYSTEM_FOLDER_DISPLAY_NAMES.has(rf.displayName.trim().toLowerCase())) continue;
      const existing = existingByEwsId.get(rf.ewsFolderId);
      if (existing) {
        if (existing.name !== rf.displayName)
          folderUpdates.push(
            db
              .update(exchangeMailFolders)
              .set({ name: rf.displayName, ewsChangeKey: rf.ewsChangeKey, updatedAt: new Date() })
              .where(eq(exchangeMailFolders.id, existing.id)),
          );
        syncedCustomFolders.push({ folderKey: existing.folderKey, ewsFolderId: rf.ewsFolderId });
      } else {
        const folderKey = `ews:${rf.ewsFolderId.slice(0, 120)}`;
        if (!foldersToUpsert.has(folderKey)) {
          foldersToUpsert.set(folderKey, {
            folderKey,
            ewsFolderId: rf.ewsFolderId,
            ewsChangeKey: rf.ewsChangeKey,
            name: rf.displayName,
          });
          syncedCustomFolders.push({ folderKey, ewsFolderId: rf.ewsFolderId });
        }
      }
    }
    if (folderUpdates.length > 0) await Promise.all(folderUpdates);
    if (foldersToUpsert.size > 0) {
      await db
        .insert(exchangeMailFolders)
        .values(
          Array.from(foldersToUpsert.values()).map((f) => ({
            userId,
            folderKey: f.folderKey,
            ewsFolderId: f.ewsFolderId,
            ewsChangeKey: f.ewsChangeKey,
            name: f.name,
            kind: "custom" as const,
            systemType: null,
          })),
        )
        .onConflictDoUpdate({
          target: [exchangeMailFolders.userId, exchangeMailFolders.folderKey],
          set: {
            name: sql`excluded.name`,
            ewsChangeKey: sql`excluded.ews_change_key`,
            updatedAt: new Date(),
          },
        });
    }

    const customNested = await Promise.all(
      syncedCustomFolders
        .slice(0, 15)
        .map((cf) =>
          ewsFindMailMessages(config, cf.folderKey, 30, cf.ewsFolderId, findOpts).catch(() => []),
        ),
    );
    const seen = new Set<string>();
    const allItems = [
      ...inboxItems,
      ...sentItems,
      ...draftsItems,
      ...archiveItems,
      ...junkItems,
      ...deletedItems,
      ...customNested.flat(),
    ].filter((it) => !seen.has(it.ewsItemId) && Boolean(seen.add(it.ewsItemId)));

    const syncedAt = new Date();
    for (let i = 0; i < allItems.length; i += 50) {
      await db
        .insert(exchangeMailMessages)
        .values(
          allItems.slice(i, i + 50).map((item) => ({
            userId,
            folder: item.folder,
            ewsItemId: item.ewsItemId,
            ewsChangeKey: item.ewsChangeKey,
            conversationId: item.conversationId,
            threadKey: computeMailThreadKey(item.conversationId, item.subject),
            internetMessageId: item.internetMessageId,
            inReplyTo: item.inReplyTo,
            subject: item.subject,
            fromName: item.fromName,
            fromEmail: item.fromEmail,
            toRecipients: item.toRecipients,
            ccRecipients: item.ccRecipients,
            bccRecipients: item.bccRecipients,
            bodyPreview: item.bodyPreview,
            bodyText: item.bodyText,
            bodyHtml: item.bodyHtml,
            importance: item.importance,
            isRead: item.isRead,
            hasAttachments: item.hasAttachments,
            attachments: item.attachments,
            receivedAt: new Date(item.receivedAt),
            syncedAt,
          })),
        )
        .onConflictDoUpdate({
          target: [exchangeMailMessages.userId, exchangeMailMessages.ewsItemId],
          set: {
            folder: sql`excluded.folder`,
            ewsChangeKey: sql`excluded.ews_change_key`,
            threadKey: sql`excluded.thread_key`,
            subject: sql`excluded.subject`,
            importance: sql`excluded.importance`,
            isRead: sql`excluded.is_read`,
            hasAttachments: sql`excluded.has_attachments`,
            receivedAt: sql`excluded.received_at`,
            syncedAt: sql`excluded.synced_at`,
            conversationId: sql`CASE WHEN excluded.conversation_id IS NOT NULL AND excluded.conversation_id <> '' THEN excluded.conversation_id ELSE ${exchangeMailMessages.conversationId} END`,
            internetMessageId: sql`CASE WHEN excluded.internet_message_id IS NOT NULL AND excluded.internet_message_id <> '' THEN excluded.internet_message_id ELSE ${exchangeMailMessages.internetMessageId} END`,
            inReplyTo: sql`CASE WHEN excluded.in_reply_to IS NOT NULL AND excluded.in_reply_to <> '' THEN excluded.in_reply_to ELSE ${exchangeMailMessages.inReplyTo} END`,
            fromName: sql`CASE WHEN excluded.from_name IS NOT NULL AND excluded.from_name <> '' THEN excluded.from_name ELSE ${exchangeMailMessages.fromName} END`,
            fromEmail: sql`CASE WHEN excluded.from_email IS NOT NULL AND excluded.from_email <> '' THEN excluded.from_email ELSE ${exchangeMailMessages.fromEmail} END`,
            toRecipients: sql`CASE WHEN jsonb_array_length(excluded.to_recipients) > 0 THEN excluded.to_recipients ELSE ${exchangeMailMessages.toRecipients} END`,
            ccRecipients: sql`CASE WHEN jsonb_array_length(excluded.cc_recipients) > 0 THEN excluded.cc_recipients ELSE ${exchangeMailMessages.ccRecipients} END`,
            bccRecipients: sql`CASE WHEN jsonb_array_length(excluded.bcc_recipients) > 0 THEN excluded.bcc_recipients ELSE ${exchangeMailMessages.bccRecipients} END`,
            bodyPreview: sql`CASE WHEN excluded.body_preview IS NOT NULL AND excluded.body_preview <> '' THEN excluded.body_preview ELSE ${exchangeMailMessages.bodyPreview} END`,
            bodyText: sql`CASE WHEN excluded.body_text IS NOT NULL AND excluded.body_text <> '' THEN excluded.body_text ELSE ${exchangeMailMessages.bodyText} END`,
            bodyHtml: sql`CASE WHEN excluded.body_html IS NOT NULL AND excluded.body_html <> '' THEN excluded.body_html ELSE ${exchangeMailMessages.bodyHtml} END`,
            attachments: sql`CASE WHEN jsonb_array_length(excluded.attachments) > 0 THEN excluded.attachments ELSE ${exchangeMailMessages.attachments} END`,
          },
        });
    }
    return {
      result: { inboxCount: inboxItems.length, sentCount: sentItems.length },
      syncPatch: { lastMailSyncAt: new Date() },
    };
  });
}

let bgSyncTimer: ReturnType<typeof setInterval> | null = null;
let bgSyncRunning = false;
const BG_SYNC_BASE_RETRY_MS = 180_000;
const BG_SYNC_MAX_RETRY_MS = 60 * 60_000;
const bgSyncRetryState = new Map<string, { failures: number; nextRetryAt: number }>();

async function runWithConcurrency<T>(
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
      await runWithConcurrency(eligible, 3, async (acc) => {
        let hadError = false;
        if (acc.syncCalendarEnabled)
          try {
            await syncUserCalendarFromExchange(acc.userId);
          } catch {
            hadError = true;
          }
        if (acc.syncMailEnabled)
          try {
            await syncUserMailFromExchange(acc.userId);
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
