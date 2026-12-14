import {
  computeMailThreadKey,
  type ExchangeMailFolder,
  type ExchangeNewMailNoticeDTO,
  type ExchangeSystemMailFolder,
  SYSTEM_MAIL_FOLDERS,
} from "@lsm/shared";
import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { exchangeMailFolders, exchangeMailMessages } from "../db/schema.js";
import {
  type EwsFindMailPageResult,
  type EwsMailItem,
  ewsFindMailMessagesPage,
  ewsListMailFolders,
} from "./ews-mail.js";
import { runExchangeSyncForUser } from "./exchange-sync.js";
import { sendNewMailPush } from "./web-push.js";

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

const SYSTEM_FOLDER_LABELS: Record<ExchangeSystemMailFolder, string> = {
  inbox: "Входящие",
  sentitems: "Отправленные",
  drafts: "Черновики",
  archive: "Архив",
  junkemail: "Спам",
  deleteditems: "Удалённые",
};

export async function upsertSyncedMailItems(userId: string, items: EwsMailItem[]): Promise<void> {
  if (items.length === 0) return;
  const seen = new Set<string>();
  const deduped = items.filter((it) => !seen.has(it.ewsItemId) && Boolean(seen.add(it.ewsItemId)));
  const syncedAt = new Date();
  for (let i = 0; i < deduped.length; i += 50) {
    await db
      .insert(exchangeMailMessages)
      .values(
        deduped.slice(i, i + 50).map((item) => ({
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
          replyTo: item.replyTo ?? [],
          toRecipients: item.toRecipients,
          ccRecipients: item.ccRecipients,
          bccRecipients: item.bccRecipients,
          bodyPreview: item.bodyPreview,
          bodyText: item.bodyText,
          bodyHtml: item.bodyHtml,
          importance: item.importance,
          isRead: item.isRead,
          isFlagged: item.isFlagged,
          hasAttachments: item.hasAttachments,
          attachments: item.attachments,
          categories: item.categories ?? [],
          meetingInvite: item.meetingInvite ?? null,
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
          isFlagged: sql`excluded.is_flagged`,
          hasAttachments: sql`excluded.has_attachments`,
          receivedAt: sql`excluded.received_at`,
          syncedAt: sql`excluded.synced_at`,
          conversationId: sql`CASE WHEN excluded.conversation_id IS NOT NULL AND excluded.conversation_id <> '' THEN excluded.conversation_id ELSE ${exchangeMailMessages.conversationId} END`,
          internetMessageId: sql`CASE WHEN excluded.internet_message_id IS NOT NULL AND excluded.internet_message_id <> '' THEN excluded.internet_message_id ELSE ${exchangeMailMessages.internetMessageId} END`,
          inReplyTo: sql`CASE WHEN excluded.in_reply_to IS NOT NULL AND excluded.in_reply_to <> '' THEN excluded.in_reply_to ELSE ${exchangeMailMessages.inReplyTo} END`,
          fromName: sql`CASE WHEN excluded.from_name IS NOT NULL AND excluded.from_name <> '' THEN excluded.from_name ELSE ${exchangeMailMessages.fromName} END`,
          fromEmail: sql`CASE WHEN excluded.from_email IS NOT NULL AND excluded.from_email <> '' THEN excluded.from_email ELSE ${exchangeMailMessages.fromEmail} END`,
          replyTo: sql`CASE WHEN jsonb_array_length(excluded.reply_to) > 0 THEN excluded.reply_to ELSE ${exchangeMailMessages.replyTo} END`,
          toRecipients: sql`CASE WHEN jsonb_array_length(excluded.to_recipients) > 0 THEN excluded.to_recipients ELSE ${exchangeMailMessages.toRecipients} END`,
          ccRecipients: sql`CASE WHEN jsonb_array_length(excluded.cc_recipients) > 0 THEN excluded.cc_recipients ELSE ${exchangeMailMessages.ccRecipients} END`,
          bccRecipients: sql`CASE WHEN jsonb_array_length(excluded.bcc_recipients) > 0 THEN excluded.bcc_recipients ELSE ${exchangeMailMessages.bccRecipients} END`,
          bodyPreview: sql`CASE WHEN excluded.body_preview IS NOT NULL AND excluded.body_preview <> '' THEN excluded.body_preview ELSE ${exchangeMailMessages.bodyPreview} END`,
          bodyText: sql`CASE WHEN excluded.body_text IS NOT NULL AND excluded.body_text <> '' THEN excluded.body_text ELSE ${exchangeMailMessages.bodyText} END`,
          bodyHtml: sql`CASE WHEN excluded.body_html IS NOT NULL AND excluded.body_html <> '' THEN excluded.body_html ELSE ${exchangeMailMessages.bodyHtml} END`,
          attachments: sql`CASE WHEN jsonb_array_length(excluded.attachments) > 0 THEN excluded.attachments ELSE ${exchangeMailMessages.attachments} END`,
          categories: sql`CASE WHEN jsonb_array_length(excluded.categories) > 0 THEN excluded.categories ELSE ${exchangeMailMessages.categories} END`,
          meetingInvite: sql`CASE WHEN excluded.meeting_invite IS NOT NULL THEN excluded.meeting_invite ELSE ${exchangeMailMessages.meetingInvite} END`,
        },
      });
  }
}

async function upsertFolderRemoteTotal(
  userId: string,
  folderKey: string,
  remoteTotalCount: number | null,
): Promise<void> {
  if (remoteTotalCount === null) return;
  const isSystem = SYSTEM_MAIL_FOLDERS.includes(folderKey as ExchangeSystemMailFolder);
  if (isSystem) {
    const sys = folderKey as ExchangeSystemMailFolder;
    await db
      .insert(exchangeMailFolders)
      .values({
        userId,
        folderKey: sys,
        ewsFolderId: null,
        ewsChangeKey: null,
        name: SYSTEM_FOLDER_LABELS[sys],
        kind: "system",
        systemType: sys,
        remoteTotalCount,
      })
      .onConflictDoUpdate({
        target: [exchangeMailFolders.userId, exchangeMailFolders.folderKey],
        set: { remoteTotalCount, updatedAt: new Date() },
      });
  } else {
    await db
      .update(exchangeMailFolders)
      .set({ remoteTotalCount, updatedAt: new Date() })
      .where(
        and(eq(exchangeMailFolders.userId, userId), eq(exchangeMailFolders.folderKey, folderKey)),
      );
  }
}

async function getHydratedItemIdSet(userId: string): Promise<Set<string>> {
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
  return new Set(knownRows.map((r) => r.ewsItemId));
}

export async function syncUserMailFromExchange(
  userId: string,
): Promise<{ inboxCount: number; sentCount: number; newCount: number; changedCount: number }> {
  return runExchangeSyncForUser(userId, "mail", async (_account, config) => {
    const [skipHydrateIds, prevSnapRows] = await Promise.all([
      getHydratedItemIdSet(userId),
      db
        .select({
          ewsItemId: exchangeMailMessages.ewsItemId,
          folder: exchangeMailMessages.folder,
          isRead: exchangeMailMessages.isRead,
          isFlagged: exchangeMailMessages.isFlagged,
        })
        .from(exchangeMailMessages)
        .where(eq(exchangeMailMessages.userId, userId)),
    ]);
    const prevSnap = new Map(prevSnapRows.map((r) => [r.ewsItemId, r]));
    const emptyPage = {
      items: [] as EwsMailItem[],
      totalItemsInView: null,
      includesLastItemInRange: true,
      nextOffset: 0,
    };
    const [inboxPage, sentPage, draftsPage, archivePage, junkPage, deletedPage, remoteFolders] =
      await Promise.all([
        ewsFindMailMessagesPage(config, "inbox", { limit: 50, offset: 0, skipHydrateIds }),
        ewsFindMailMessagesPage(config, "sentitems", { limit: 40, offset: 0, skipHydrateIds }),
        ewsFindMailMessagesPage(config, "drafts", { limit: 20, offset: 0, skipHydrateIds }).catch(
          () => emptyPage,
        ),
        ewsFindMailMessagesPage(config, "archive", { limit: 30, offset: 0, skipHydrateIds }).catch(
          () => emptyPage,
        ),
        ewsFindMailMessagesPage(config, "junkemail", {
          limit: 20,
          offset: 0,
          skipHydrateIds,
        }).catch(() => emptyPage),
        ewsFindMailMessagesPage(config, "deleteditems", {
          limit: 20,
          offset: 0,
          skipHydrateIds,
        }).catch(() => emptyPage),
        ewsListMailFolders(config).catch(() => null),
      ]);

    await Promise.all([
      upsertFolderRemoteTotal(userId, "inbox", inboxPage.totalItemsInView),
      upsertFolderRemoteTotal(userId, "sentitems", sentPage.totalItemsInView),
      upsertFolderRemoteTotal(userId, "drafts", draftsPage.totalItemsInView),
      upsertFolderRemoteTotal(userId, "archive", archivePage.totalItemsInView),
      upsertFolderRemoteTotal(userId, "junkemail", junkPage.totalItemsInView),
      upsertFolderRemoteTotal(userId, "deleteditems", deletedPage.totalItemsInView),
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
      {
        folderKey: string;
        ewsFolderId: string;
        ewsChangeKey: string | null;
        name: string;
        remoteTotalCount: number;
      }
    >();
    const folderUpdates: Promise<unknown>[] = [];

    let deletedOrphanCount = 0;
    if (remoteFolders !== null) {
      const remoteEwsIds = new Set(remoteFolders.map((rf) => rf.ewsFolderId));
      const deletedCustom = customFolderRows.filter(
        (f) => f.ewsFolderId && !remoteEwsIds.has(f.ewsFolderId),
      );
      if (deletedCustom.length > 0) {
        deletedOrphanCount = deletedCustom.length;
        await db.delete(exchangeMailFolders).where(
          and(
            eq(exchangeMailFolders.userId, userId),
            inArray(
              exchangeMailFolders.id,
              deletedCustom.map((f) => f.id),
            ),
          ),
        );
        await db.delete(exchangeMailMessages).where(
          and(
            eq(exchangeMailMessages.userId, userId),
            inArray(
              exchangeMailMessages.folder,
              deletedCustom.map((f) => f.folderKey),
            ),
          ),
        );
      }
    }

    for (const rf of remoteFolders ?? []) {
      if (SYSTEM_FOLDER_DISPLAY_NAMES.has(rf.displayName.trim().toLowerCase())) continue;
      const existing = existingByEwsId.get(rf.ewsFolderId);
      if (existing) {
        if (existing.name !== rf.displayName || existing.remoteTotalCount !== rf.totalCount) {
          folderUpdates.push(
            db
              .update(exchangeMailFolders)
              .set({
                name: rf.displayName,
                ewsChangeKey: rf.ewsChangeKey,
                remoteTotalCount: rf.totalCount,
                updatedAt: new Date(),
              })
              .where(eq(exchangeMailFolders.id, existing.id)),
          );
        }
        syncedCustomFolders.push({ folderKey: existing.folderKey, ewsFolderId: rf.ewsFolderId });
      } else {
        const folderKey = `ews:${rf.ewsFolderId.slice(0, 120)}`;
        if (!foldersToUpsert.has(folderKey)) {
          foldersToUpsert.set(folderKey, {
            folderKey,
            ewsFolderId: rf.ewsFolderId,
            ewsChangeKey: rf.ewsChangeKey,
            name: rf.displayName,
            remoteTotalCount: rf.totalCount,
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
            remoteTotalCount: f.remoteTotalCount,
          })),
        )
        .onConflictDoUpdate({
          target: [exchangeMailFolders.userId, exchangeMailFolders.folderKey],
          set: {
            name: sql`excluded.name`,
            ewsChangeKey: sql`excluded.ews_change_key`,
            remoteTotalCount: sql`excluded.remote_total_count`,
            updatedAt: new Date(),
          },
        });
    }

    const customPages = await Promise.all(
      syncedCustomFolders.slice(0, 30).map(async (cf) => {
        const page = await ewsFindMailMessagesPage(config, cf.folderKey, {
          limit: 30,
          offset: 0,
          ewsFolderId: cf.ewsFolderId,
          skipHydrateIds,
        }).catch(() => emptyPage);
        if (page.totalItemsInView !== null) {
          await upsertFolderRemoteTotal(userId, cf.folderKey, page.totalItemsInView);
        }
        return { folder: cf.folderKey as ExchangeMailFolder, page };
      }),
    );

    const allFetchedItems = [
      ...inboxPage.items,
      ...sentPage.items,
      ...draftsPage.items,
      ...archivePage.items,
      ...junkPage.items,
      ...deletedPage.items,
      ...customPages.flatMap((c) => c.page.items),
    ];
    const newCount = allFetchedItems.filter((it) => !prevSnap.has(it.ewsItemId)).length;
    const statusDiffCount = allFetchedItems.filter((it) => {
      const prev = prevSnap.get(it.ewsItemId);
      return (
        prev &&
        (prev.folder !== it.folder || prev.isRead !== it.isRead || prev.isFlagged !== it.isFlagged)
      );
    }).length;
    await upsertSyncedMailItems(userId, allFetchedItems);

    // Reconcile optimistic `local-sent-*` placeholders once Exchange returns the real Sent item
    if (sentPage.items.length > 0) {
      const localSentRows = await db
        .select({
          id: exchangeMailMessages.id,
          subject: exchangeMailMessages.subject,
          receivedAt: exchangeMailMessages.receivedAt,
        })
        .from(exchangeMailMessages)
        .where(
          and(
            eq(exchangeMailMessages.userId, userId),
            eq(exchangeMailMessages.folder, "sentitems"),
            sql`${exchangeMailMessages.ewsItemId} LIKE 'local-sent-%'`,
          ),
        );
      const dupIds = localSentRows
        .filter((lr) =>
          sentPage.items.some(
            (rs) =>
              rs.subject.trim() === lr.subject.trim() &&
              Math.abs(Date.parse(rs.receivedAt) - lr.receivedAt.getTime()) <= 10 * 60_000,
          ),
        )
        .map((lr) => lr.id);
      if (dupIds.length > 0) {
        await db
          .delete(exchangeMailMessages)
          .where(
            and(eq(exchangeMailMessages.userId, userId), inArray(exchangeMailMessages.id, dupIds)),
          );
      }
    }

    // Reconcile server-side deletions/moves within each synced folder window (system + custom)
    const folderPages: Array<{ folder: ExchangeMailFolder; page: EwsFindMailPageResult }> = [
      { folder: "inbox", page: inboxPage },
      { folder: "sentitems", page: sentPage },
      { folder: "drafts", page: draftsPage },
      { folder: "archive", page: archivePage },
      { folder: "junkemail", page: junkPage },
      { folder: "deleteditems", page: deletedPage },
      ...customPages,
    ];
    await Promise.all(
      folderPages.map(async ({ folder: f, page }) => {
        if (page.totalItemsInView === null && page.items.length === 0) return;
        const returnedIds = page.items.map((it) => it.ewsItemId);
        const oldestReturned =
          page.items.length > 0
            ? new Date(
                Math.min(
                  ...page.items.map((it) => Date.parse(it.receivedAt)).filter(Number.isFinite),
                ),
              )
            : null;
        if (page.includesLastItemInRange) {
          if (returnedIds.length === 0) {
            await db
              .delete(exchangeMailMessages)
              .where(
                and(
                  eq(exchangeMailMessages.userId, userId),
                  eq(exchangeMailMessages.folder, f),
                  sql`${exchangeMailMessages.ewsItemId} NOT LIKE 'local-%'`,
                ),
              );
          } else {
            await db.delete(exchangeMailMessages).where(
              and(
                eq(exchangeMailMessages.userId, userId),
                eq(exchangeMailMessages.folder, f),
                sql`${exchangeMailMessages.ewsItemId} NOT LIKE 'local-%'`,
                sql`${exchangeMailMessages.ewsItemId} NOT IN (${sql.join(
                  returnedIds.map((id) => sql`${id}`),
                  sql`, `,
                )})`,
              ),
            );
          }
        } else if (
          oldestReturned &&
          !Number.isNaN(oldestReturned.getTime()) &&
          returnedIds.length > 0
        ) {
          await db.delete(exchangeMailMessages).where(
            and(
              eq(exchangeMailMessages.userId, userId),
              eq(exchangeMailMessages.folder, f),
              sql`${exchangeMailMessages.ewsItemId} NOT LIKE 'local-%'`,
              sql`${exchangeMailMessages.receivedAt} >= ${oldestReturned}`,
              sql`${exchangeMailMessages.ewsItemId} NOT IN (${sql.join(
                returnedIds.map((id) => sql`${id}`),
                sql`, `,
              )})`,
            ),
          );
        }
      }),
    );

    const changedCount = newCount + statusDiffCount + deletedOrphanCount;
    let newMail: ExchangeNewMailNoticeDTO | undefined;
    if (prevSnapRows.length > 0) {
      const newUnreadInbox = inboxPage.items
        .filter((it) => !prevSnap.has(it.ewsItemId) && !it.isRead)
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
      const newest = newUnreadInbox[0];
      if (newest) {
        newMail = {
          count: newUnreadInbox.length,
          latestFrom: newest.fromName?.trim() || newest.fromEmail?.trim() || "Корпоративная почта",
          latestSubject: newest.subject.trim() || "(Без темы)",
        };
        void sendNewMailPush({ userId, ...newMail });
      }
    }

    return {
      result: {
        inboxCount: inboxPage.items.length,
        sentCount: sentPage.items.length,
        newCount,
        changedCount,
      },
      syncPatch: { lastMailSyncAt: new Date() },
      newMail,
      emitUpdated: changedCount > 0,
    };
  });
}

export async function loadMoreUserMailFromExchange(
  userId: string,
  folder: ExchangeMailFolder,
  offset: number,
  limit = 50,
): Promise<{ loadedCount: number; remoteTotalCount: number | null; hasMoreOnServer: boolean }> {
  return runExchangeSyncForUser(userId, "mail", async (_account, config) => {
    const isSystem = SYSTEM_MAIL_FOLDERS.includes(folder as ExchangeSystemMailFolder);
    let ewsFolderId: string | null = null;
    if (!isSystem) {
      const [cf] = await db
        .select({ ewsFolderId: exchangeMailFolders.ewsFolderId })
        .from(exchangeMailFolders)
        .where(
          and(eq(exchangeMailFolders.userId, userId), eq(exchangeMailFolders.folderKey, folder)),
        )
        .limit(1);
      ewsFolderId = cf?.ewsFolderId ?? null;
    }
    const skipHydrateIds = await getHydratedItemIdSet(userId);
    const page = await ewsFindMailMessagesPage(config, folder, {
      limit,
      offset,
      ewsFolderId,
      skipHydrateIds,
    });
    await upsertSyncedMailItems(userId, page.items);
    await upsertFolderRemoteTotal(userId, folder, page.totalItemsInView);
    return {
      result: {
        loadedCount: page.items.length,
        remoteTotalCount: page.totalItemsInView,
        hasMoreOnServer: !page.includesLastItemInRange,
      },
      syncPatch: { lastMailSyncAt: new Date() },
    };
  });
}
