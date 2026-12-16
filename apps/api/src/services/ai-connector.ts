import type { AgentWebhookPayload, RecordingMode } from "@lsm/shared";
import { LSM_SIGNATURE_HEADER, signWebhookPayload } from "@lsm/shared/crypto";
import { and, asc, count, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  type callSessions,
  recordings,
  webhookDeliveries,
} from "../db/schema.js";
import { env } from "../env.js";
import { signRecordingDownloadToken } from "./auth.js";
import { invalidateGlobalStorageUsageCache } from "./quotas.js";
import { headObjectSizeFromS3 } from "./s3.js";
import { validateOutboundUrl } from "./url-guard.js";

export async function sendAgentWebhook(input: {
  webhookUrl: string;
  webhookSecret: string;
  pathSuffix: string;
  payload: AgentWebhookPayload;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const url = `${input.webhookUrl.replace(/\/+$/, "")}${input.pathSuffix}`;
  const urlCheck = await validateOutboundUrl(url, {
    requireHttps: false,
    allowPrivateNetwork: true,
  });
  if (!urlCheck.ok)
    return { ok: false, status: 0, error: `Blocked webhook URL: ${urlCheck.error}` };

  const rawBody = JSON.stringify(input.payload);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [LSM_SIGNATURE_HEADER]: signWebhookPayload(rawBody, input.webhookSecret),
      },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { ok: false, status: response.status, error: text || response.statusText };
    }
    return { ok: true, status: response.status };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "Unknown webhook error",
    };
  }
}

const computeNextRetryAt = (attempts: number) =>
  new Date(Date.now() + Math.min(300_000, 2_000 * 3 ** Math.max(0, attempts - 1)));

async function attemptWebhookDelivery(
  deliveryId: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const [row] = await db
    .select({ delivery: webhookDeliveries, agent: aiAgents })
    .from(webhookDeliveries)
    .innerJoin(aiAgents, eq(webhookDeliveries.agentId, aiAgents.id))
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1);
  if (!row) return { ok: false, status: 404, error: "Delivery not found" };

  const { delivery, agent } = row;
  const nextAttempts = delivery.attempts + 1;
  const result = await sendAgentWebhook({
    webhookUrl: agent.webhookUrl,
    webhookSecret: agent.webhookSecret,
    pathSuffix: delivery.pathSuffix,
    payload: delivery.payload,
  });

  const now = new Date();
  if (result.ok) {
    await db
      .update(webhookDeliveries)
      .set({
        status: "delivered",
        attempts: nextAttempts,
        lastStatusCode: result.status,
        lastError: null,
        nextRetryAt: null,
        deliveredAt: now,
        updatedAt: now,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
    return result;
  }

  const exhausted = nextAttempts >= delivery.maxAttempts;
  const nextRetryAt = exhausted ? null : computeNextRetryAt(nextAttempts);
  await db
    .update(webhookDeliveries)
    .set({
      status: exhausted ? "failed" : "pending",
      attempts: nextAttempts,
      lastStatusCode: result.status || null,
      lastError: (result.error ?? `HTTP ${result.status}`).slice(0, 1000),
      nextRetryAt,
      updatedAt: now,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
  if (nextRetryAt) nudgeWebhookRetry(nextRetryAt);
  return result;
}

export async function enqueueAndDispatchAgentWebhook(input: {
  agentId: string;
  callSessionId?: string | null;
  pathSuffix: string;
  payload: AgentWebhookPayload;
  dedupeKey?: string | null;
  maxAttempts?: number;
}): Promise<{ deliveryId: string | null; ok: boolean; status: number; error?: string }> {
  const [inserted] = await db
    .insert(webhookDeliveries)
    .values({
      dedupeKey: input.dedupeKey ?? null,
      agentId: input.agentId,
      callSessionId: input.callSessionId ?? null,
      event: input.payload.event,
      pathSuffix: input.pathSuffix,
      payload: input.payload,
      status: "pending",
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      nextRetryAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: webhookDeliveries.id });
  if (!inserted) return { deliveryId: null, ok: true, status: 200 };
  return { deliveryId: inserted.id, ...(await attemptWebhookDelivery(inserted.id)) };
}

export async function retryWebhookDeliveryById(
  deliveryId: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const [existing] = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1);
  if (!existing) return { ok: false, status: 404, error: "Доставка вебхука не найдена" };

  await db
    .update(webhookDeliveries)
    .set({
      status: "pending",
      maxAttempts:
        existing.attempts >= existing.maxAttempts ? existing.attempts + 1 : existing.maxAttempts,
      nextRetryAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(webhookDeliveries.id, existing.id));
  return attemptWebhookDelivery(existing.id);
}

async function getMeetingAgents(callSessionId: string) {
  const sessionRows = await db
    .select({ agentId: aiAgentSessions.agentId })
    .from(aiAgentSessions)
    .where(eq(aiAgentSessions.callSessionId, callSessionId));
  const uniqueIds = Array.from(new Set(sessionRows.map((r) => r.agentId)));
  if (uniqueIds.length === 0) return [];
  return db
    .select()
    .from(aiAgents)
    .where(and(inArray(aiAgents.id, uniqueIds), eq(aiAgents.enabled, true)));
}

export async function dispatchCallEndedWebhooks(
  meeting: typeof callSessions.$inferSelect,
  reason: "host_ended" | "room_finished" | "call_ended",
): Promise<number> {
  const startedAt = meeting.createdAt;
  const endedAt = meeting.endedAt ?? new Date();
  const existingAgents = await getMeetingAgents(meeting.id);
  const agents =
    existingAgents.length > 0 || !meeting.autoGenerateSummary
      ? existingAgents
      : (await db.select().from(aiAgents).where(eq(aiAgents.enabled, true))).filter(
          (a) => a.capabilities.includes("chat_write") || a.capabilities.includes("recording_read"),
        );
  const [recCountRow] = await Promise.all([
    db.select({ total: count() }).from(recordings).where(eq(recordings.callSessionId, meeting.id)),
  ]);
  await Promise.allSettled(
    agents.map((agent) =>
      enqueueAndDispatchAgentWebhook({
        agentId: agent.id,
        callSessionId: meeting.id,
        pathSuffix: "/events",
        dedupeKey: `call.ended:${meeting.id}:${agent.id}`,
        payload: {
          event: "call.ended",
          timestamp: new Date().toISOString(),
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          title: meeting.title,
          reason,
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          durationSec: Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000)),
          recordingCount: Number(recCountRow[0]?.total ?? 0),
          autoGenerateSummary: Boolean(meeting.autoGenerateSummary),
        },
      }),
    ),
  );
  return agents.length;
}

export async function dispatchRecordingReadyWebhooks(
  meeting: typeof callSessions.$inferSelect,
  rec: typeof recordings.$inferSelect,
  opts: { force?: boolean } = {},
): Promise<number> {
  if (!opts.force && !meeting.autoGenerateSummary) return 0;
  let sizeBytes = rec.sizeBytes ?? null;
  if (sizeBytes === null) {
    sizeBytes = await headObjectSizeFromS3(rec.s3Key);
    if (sizeBytes !== null) {
      await db.update(recordings).set({ sizeBytes }).where(eq(recordings.id, rec.id));
      invalidateGlobalStorageUsageCache();
    }
  }
  const agents = (await db.select().from(aiAgents).where(eq(aiAgents.enabled, true))).filter((a) =>
    a.capabilities.includes("recording_read"),
  );
  await Promise.allSettled(
    agents.map(async (agent) => {
      const { token, expiresAt } = await signRecordingDownloadToken({
        recordingId: rec.id,
        agentId: agent.id,
      });
      const downloadUrl = `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/api/v1/connector/recordings/${rec.id}/download?token=${encodeURIComponent(token)}`;
      await enqueueAndDispatchAgentWebhook({
        agentId: agent.id,
        callSessionId: meeting.id,
        pathSuffix: "/events",
        dedupeKey: opts.force
          ? `recording.ready:${rec.id}:${agent.id}:retry:${Date.now()}`
          : `recording.ready:${rec.id}:${agent.id}`,
        payload: {
          event: "recording.ready",
          timestamp: new Date().toISOString(),
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          recordingId: rec.id,
          mode: rec.mode as RecordingMode,
          s3Key: rec.s3Key,
          sizeBytes,
          durationSec: rec.durationSec,
          downloadUrl,
          expiresAt,
        },
      });
    }),
  );
  return agents.length;
}

let webhookRetryTimer: ReturnType<typeof setTimeout> | null = null;
let webhookScheduledDueMs: number | null = null;
let isPollingWebhooks = false;
let webhookRetryStopped = false;

function armWebhookRetryAt(dueMs: number): void {
  if (webhookRetryStopped) return;
  if (webhookRetryTimer && webhookScheduledDueMs !== null && webhookScheduledDueMs <= dueMs) return;
  if (webhookRetryTimer) {
    clearTimeout(webhookRetryTimer);
    webhookRetryTimer = null;
  }
  webhookScheduledDueMs = dueMs;
  const delayMs = Math.max(0, Math.min(dueMs - Date.now() + 25, 2_147_483_647));
  webhookRetryTimer = setTimeout(() => {
    webhookRetryTimer = null;
    webhookScheduledDueMs = null;
    void pollDueWebhookRetries();
  }, delayMs);
  webhookRetryTimer.unref?.();
}

function nudgeWebhookRetry(dueAt?: Date | null): void {
  if (webhookRetryStopped) return;
  if (dueAt) armWebhookRetryAt(dueAt.getTime());
  else void scheduleNextWebhookRetry();
}

async function scheduleNextWebhookRetry(): Promise<void> {
  if (webhookRetryStopped) return;
  try {
    const [row] = await db
      .select({ nextDue: sql<Date | string | null>`min(${webhookDeliveries.nextRetryAt})` })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.status, "pending"));
    if (!row?.nextDue) return;
    const dueMs = new Date(row.nextDue).getTime();
    if (Number.isFinite(dueMs)) armWebhookRetryAt(dueMs);
  } catch {
    /* ignore transient scheduling errors */
  }
}

async function pollDueWebhookRetries(): Promise<void> {
  if (isPollingWebhooks || webhookRetryStopped) return;
  isPollingWebhooks = true;
  try {
    const due = await db
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.status, "pending"),
          lte(webhookDeliveries.nextRetryAt, new Date()),
        ),
      )
      .orderBy(asc(webhookDeliveries.nextRetryAt))
      .limit(20);
    for (const row of due) {
      await attemptWebhookDelivery(row.id).catch((err) =>
        console.error("[webhooks] Retry attempt failed for", row.id, err),
      );
    }
  } catch {
    // Ignore transient startup errors
  } finally {
    isPollingWebhooks = false;
    await scheduleNextWebhookRetry();
  }
}

export function startWebhookRetryDispatcher(): void {
  webhookRetryStopped = false;
  void scheduleNextWebhookRetry();
}

export function stopWebhookRetryDispatcher(): void {
  webhookRetryStopped = true;
  if (!webhookRetryTimer) return;
  clearTimeout(webhookRetryTimer);
  webhookRetryTimer = null;
  webhookScheduledDueMs = null;
}
