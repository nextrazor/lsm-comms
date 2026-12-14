import type { ChatMessageDTO } from "@lsm/shared";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { exchangeAccounts, messages, scheduledMessages, users } from "../db/schema.js";
import { getSocketServer } from "../realtime/socket.js";
import { hydrateMessages } from "../routes/conversations.js";
import { dispatchDueScheduledMail } from "../routes/exchange-mail-scheduled.js";
import {
  assertConversationAccess,
  markSenderReadAndNotifyNewMessage,
} from "../routes/messenger.js";
import { syncUserMailFromExchange } from "./exchange-mail-sync.js";
import { scheduleLinkPreviewUnfurl } from "./link-preview.js";

export async function dispatchScheduledMessageById(
  scheduledId: string,
): Promise<ChatMessageDTO | null> {
  const [candidate] = await db
    .select()
    .from(scheduledMessages)
    .where(and(eq(scheduledMessages.id, scheduledId), eq(scheduledMessages.status, "pending")))
    .limit(1);
  if (!candidate) return null;

  const [sender] = await db
    .select({
      id: users.id,
      role: users.role,
      displayName: users.displayName,
      isBlocked: users.isBlocked,
    })
    .from(users)
    .where(eq(users.id, candidate.senderId))
    .limit(1);
  const cancelPending = async () => {
    await db
      .update(scheduledMessages)
      .set({ status: "cancelled" })
      .where(and(eq(scheduledMessages.id, scheduledId), eq(scheduledMessages.status, "pending")));
    getSocketServer()
      ?.to(`user:${candidate.senderId}`)
      .emit("scheduled:updated", { conversationId: candidate.conversationId });
    return null;
  };
  if (!sender || sender.isBlocked) {
    await db
      .update(scheduledMessages)
      .set({ status: "cancelled" })
      .where(and(eq(scheduledMessages.id, scheduledId), eq(scheduledMessages.status, "pending")));
    if (sender?.isBlocked)
      getSocketServer()
        ?.to(`user:${candidate.senderId}`)
        .emit("scheduled:updated", { conversationId: candidate.conversationId });
    return null;
  }

  const access = await assertConversationAccess(
    { kind: "user", sub: sender.id, role: sender.role, displayName: sender.displayName },
    candidate.conversationId,
    "post",
  );
  if (!access.ok) return cancelPending();

  const now = new Date();
  const txResult = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(scheduledMessages)
      .set({ status: "sent", sentAt: now })
      .where(and(eq(scheduledMessages.id, scheduledId), eq(scheduledMessages.status, "pending")))
      .returning();
    if (!claimed) return null;
    const [inserted] = await tx
      .insert(messages)
      .values({
        conversationId: claimed.conversationId,
        senderId: claimed.senderId,
        senderName: claimed.senderName,
        senderRole: claimed.senderRole,
        type: claimed.type,
        content: claimed.content,
        replyToId: claimed.replyToId,
      })
      .returning();
    await tx
      .update(scheduledMessages)
      .set({ sentMessageId: inserted!.id })
      .where(eq(scheduledMessages.id, claimed.id));
    return { claimed, inserted: inserted! };
  });
  if (!txResult) return null;

  const { claimed, inserted } = txResult;
  const [dto] = await hydrateMessages([inserted], claimed.senderId, {
    includeThreadSummaries: false,
  });
  const io = getSocketServer();
  io?.to(`conversation:${claimed.conversationId}`).emit("message:new", dto!);
  io?.to(`user:${claimed.senderId}`).emit("scheduled:updated", {
    conversationId: claimed.conversationId,
  });
  void markSenderReadAndNotifyNewMessage(claimed.conversationId, dto!);
  if (claimed.type === "text") {
    scheduleLinkPreviewUnfurl({
      messageId: inserted.id,
      conversationId: claimed.conversationId,
      content: claimed.content,
    });
  }
  return dto!;
}

let schedulerTimer: ReturnType<typeof setTimeout> | null = null;
let schedulerDueMs: number | null = null;
let isPolling = false;
let schedulerStopped = false;

function armSchedulerAt(dueMs: number): void {
  if (schedulerStopped) return;
  if (schedulerTimer && schedulerDueMs !== null && schedulerDueMs <= dueMs) return;
  if (schedulerTimer) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }
  schedulerDueMs = dueMs;
  const delayMs = Math.max(0, Math.min(dueMs - Date.now() + 25, 2_147_483_647));
  schedulerTimer = setTimeout(() => {
    schedulerTimer = null;
    schedulerDueMs = null;
    void pollDueScheduledMessages();
  }, delayMs);
  schedulerTimer.unref?.();
}

export function nudgeScheduler(dueAt?: Date | null): void {
  if (schedulerStopped) return;
  if (dueAt) armSchedulerAt(dueAt.getTime());
  else void scheduleNextScheduledMessage();
}

async function scheduleNextScheduledMessage(): Promise<void> {
  if (schedulerStopped) return;
  try {
    const [row] = await db
      .select({ nextDue: sql<Date | string | null>`min(${scheduledMessages.scheduledFor})` })
      .from(scheduledMessages)
      .where(eq(scheduledMessages.status, "pending"));
    if (!row?.nextDue) return;
    const dueMs = new Date(row.nextDue).getTime();
    if (Number.isFinite(dueMs)) armSchedulerAt(dueMs);
  } catch {
    /* ignore transient errors */
  }
}

async function pollDueScheduledMessages(): Promise<void> {
  if (isPolling || schedulerStopped) return;
  isPolling = true;
  try {
    const dueRows = await db
      .select({ id: scheduledMessages.id })
      .from(scheduledMessages)
      .where(
        and(
          eq(scheduledMessages.status, "pending"),
          lte(scheduledMessages.scheduledFor, new Date()),
        ),
      )
      .orderBy(asc(scheduledMessages.scheduledFor))
      .limit(20);
    for (const row of dueRows) {
      await dispatchScheduledMessageById(row.id).catch((err) =>
        console.error("[scheduler] Failed to dispatch scheduled message", row.id, err),
      );
    }
  } catch {
    /* ignore transient errors */
  } finally {
    isPolling = false;
    await scheduleNextScheduledMessage();
  }
}

let mailSyncInterval: ReturnType<typeof setInterval> | null = null;
let mailSyncRunning = false;

async function pollExchangeMailAccounts(): Promise<void> {
  if (mailSyncRunning || schedulerStopped || process.env.NODE_ENV === "test") return;
  mailSyncRunning = true;
  try {
    const accounts = await db
      .select({ userId: exchangeAccounts.userId })
      .from(exchangeAccounts)
      .where(
        and(eq(exchangeAccounts.status, "connected"), eq(exchangeAccounts.syncMailEnabled, true)),
      )
      .orderBy(sql`${exchangeAccounts.lastMailSyncAt} ASC NULLS FIRST`)
      .limit(50);
    const io = getSocketServer();
    for (let i = 0; i < accounts.length; i += 3) {
      await Promise.all(
        accounts.slice(i, i + 3).map(async ({ userId }) => {
          try {
            const res = await syncUserMailFromExchange(userId);
            if (res.newCount > 0 || res.changedCount > 0) {
              io?.to(`user:${userId}`).emit("exchange:updated", { scope: "mail" });
            }
          } catch {
            /* skip transient per-account sync errors */
          }
        }),
      );
    }
  } catch {
    /* ignore transient DB errors */
  } finally {
    mailSyncRunning = false;
  }
}

export function startScheduledMessagesDispatcher(): void {
  schedulerStopped = false;
  void scheduleNextScheduledMessage();
  if (!mailSyncInterval && process.env.NODE_ENV !== "test") {
    const intervalMs = Math.max(
      30_000,
      Number(process.env.EXCHANGE_MAIL_SYNC_INTERVAL_MS) || 90_000,
    );
    mailSyncInterval = setInterval(() => {
      void dispatchDueScheduledMail();
      void pollExchangeMailAccounts();
    }, intervalMs);
    mailSyncInterval.unref?.();
    void dispatchDueScheduledMail();
  }
}

export function stopScheduledMessagesDispatcher(): void {
  schedulerStopped = true;
  if (mailSyncInterval) {
    clearInterval(mailSyncInterval);
    mailSyncInterval = null;
  }
  if (!schedulerTimer) return;
  clearTimeout(schedulerTimer);
  schedulerTimer = null;
  schedulerDueMs = null;
}
