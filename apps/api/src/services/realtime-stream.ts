import type { PushNotificationPayloadDTO } from "@lsm/shared";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  conversations,
  users,
} from "../db/schema.js";
import {
  getFocusedDeviceTokensForUser,
  hasFocusedSocketViewingConversation,
} from "../realtime/client-focus.js";
import {
  applyPrivacyMask,
  isCategoryEnabledForDevice,
  type PushNotificationCategory,
} from "./notification-privacy.js";

export interface DeviceStreamPrefs {
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
  privacyHideContent: boolean;
}

export interface DeviceStreamClient {
  id: string;
  userId: string;
  deviceToken: string;
  prefs: DeviceStreamPrefs;
  write: (chunk: string) => void;
  close: () => void;
}

const streamsByUser = new Map<string, Set<DeviceStreamClient>>();
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

function ensureHeartbeat(): void {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    for (const [uid, set] of streamsByUser) {
      for (const client of Array.from(set)) {
        try {
          client.write(": ping\n\n");
        } catch {
          set.delete(client);
          try {
            client.close();
          } catch {
            /* stream already closed */
          }
        }
      }
      if (set.size === 0) streamsByUser.delete(uid);
    }
  }, 25_000);
  heartbeatTimer.unref?.();
}

export function stopDeviceStreamTimers(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  for (const set of streamsByUser.values()) {
    for (const client of Array.from(set)) {
      try {
        client.close();
      } catch {
        /* ignore */
      }
    }
  }
  streamsByUser.clear();
}

export function registerDeviceStream(client: DeviceStreamClient): () => void {
  ensureHeartbeat();
  let set = streamsByUser.get(client.userId);
  if (!set) {
    set = new Set();
    streamsByUser.set(client.userId, set);
  }
  for (const existing of Array.from(set)) {
    if (existing.deviceToken === client.deviceToken && existing.id !== client.id) {
      set.delete(existing);
      try {
        existing.close();
      } catch {
        /* ignore */
      }
    }
  }
  set.add(client);
  return () => {
    const currentSet = streamsByUser.get(client.userId);
    if (!currentSet) return;
    currentSet.delete(client);
    if (currentSet.size === 0) streamsByUser.delete(client.userId);
  };
}

export function updateDeviceStreamPreferences(
  userId: string,
  deviceToken: string,
  prefs: Partial<DeviceStreamPrefs>,
): void {
  const set = streamsByUser.get(userId);
  if (!set) return;
  for (const client of set) {
    if (client.deviceToken !== deviceToken) continue;
    client.prefs = { ...client.prefs, ...prefs };
  }
}

export function publishToDeviceStreams(
  userIds: string[],
  payload: PushNotificationPayloadDTO,
  category: PushNotificationCategory,
  prefsByDeviceToken?: Map<string, DeviceStreamPrefs>,
): { delivered: number; deliveredTokens: Set<string> } {
  let delivered = 0;
  const deliveredTokens = new Set<string>();
  for (const userId of userIds) {
    const set = streamsByUser.get(userId);
    if (!set || set.size === 0) continue;
    if (
      category === "messages" &&
      payload.conversationId &&
      hasFocusedSocketViewingConversation(userId, payload.conversationId)
    ) {
      continue;
    }
    const focusedTokens =
      category === "messages" || category === "mail" || category === "meetings"
        ? getFocusedDeviceTokensForUser(userId)
        : null;
    for (const client of Array.from(set)) {
      const prefs = prefsByDeviceToken?.get(client.deviceToken) ?? client.prefs;
      if (payload.type !== "call_ended" && !isCategoryEnabledForDevice(prefs, category)) {
        continue;
      }
      if (focusedTokens?.has(client.deviceToken)) {
        continue;
      }
      const masked = applyPrivacyMask(payload, prefs.privacyHideContent);
      try {
        client.write(`event: notification\ndata: ${JSON.stringify(masked)}\n\n`);
        delivered += 1;
        deliveredTokens.add(client.deviceToken);
      } catch {
        set.delete(client);
        try {
          client.close();
        } catch {
          /* ignore */
        }
      }
    }
    if (set.size === 0) streamsByUser.delete(userId);
  }
  return { delivered, deliveredTokens };
}

export async function replayActiveCallsToStream(client: DeviceStreamClient): Promise<void> {
  if (!client.prefs.notifyCalls) return;
  const cutoff = new Date(Date.now() - 60_000);
  const [directRows, inviteRows] = await Promise.all([
    db
      .select({
        callId: callSessions.id,
        conversationId: callSessions.conversationId,
        callTitle: callSessions.title,
        conversationTitle: conversations.title,
        callerName: users.displayName,
      })
      .from(callSessions)
      .innerJoin(
        conversationMembers,
        and(
          eq(conversationMembers.conversationId, callSessions.conversationId),
          eq(conversationMembers.userId, client.userId),
        ),
      )
      .innerJoin(conversations, eq(conversations.id, callSessions.conversationId))
      .innerJoin(users, eq(users.id, callSessions.createdById))
      .where(
        and(
          eq(callSessions.kind, "direct_call"),
          eq(callSessions.status, "ringing"),
          ne(callSessions.createdById, client.userId),
          gte(callSessions.createdAt, cutoff),
        ),
      )
      .orderBy(desc(callSessions.createdAt))
      .limit(5),
    db
      .select({
        callId: callSessions.id,
        callKind: callSessions.kind,
        conversationId: callSessions.conversationId,
        callTitle: callSessions.title,
        callerName: users.displayName,
        withVideo: callInvites.withVideo,
      })
      .from(callInvites)
      .innerJoin(callSessions, eq(callSessions.id, callInvites.callSessionId))
      .innerJoin(users, eq(users.id, callInvites.inviterId))
      .where(
        and(
          eq(callInvites.inviteeId, client.userId),
          eq(callInvites.status, "ringing"),
          ne(callSessions.status, "ended"),
          gte(callInvites.createdAt, cutoff),
        ),
      )
      .orderBy(desc(callInvites.createdAt))
      .limit(5),
  ]);

  const seenCallIds = new Set<string>();
  const events: PushNotificationPayloadDTO[] = [];
  for (const r of inviteRows) {
    seenCallIds.add(r.callId);
    const isMeeting = r.callKind === "meeting";
    const convTitle = r.callTitle?.trim() || "Созвон";
    events.push({
      type: "incoming_call",
      title: isMeeting
        ? `Приглашение в созвон от ${r.callerName}`
        : r.withVideo
          ? `Видеозвонок от ${r.callerName}`
          : `Звонок от ${r.callerName}`,
      body: isMeeting
        ? `Созвон «${convTitle}» — нажмите, чтобы подключиться`
        : "Нажмите, чтобы ответить в LSM.Comms",
      tag: `call-${r.callId}`,
      url: `/?openCall=${encodeURIComponent(r.callId)}&conv=${encodeURIComponent(r.conversationId)}`,
      renotify: true,
      requireInteraction: true,
      callId: r.callId,
      conversationId: r.conversationId,
      callerName: r.callerName,
      withVideo: r.withVideo,
      timestamp: new Date().toISOString(),
    });
  }
  for (const r of directRows) {
    if (seenCallIds.has(r.callId)) continue;
    const convTitle = r.conversationTitle?.trim() || r.callTitle?.trim() || r.callerName;
    events.push({
      type: "incoming_call",
      title: `Видеозвонок от ${r.callerName}`,
      body:
        convTitle && convTitle !== r.callerName
          ? `Чат «${convTitle}» — нажмите, чтобы ответить`
          : "Нажмите, чтобы ответить в LSM.Comms",
      tag: `call-${r.callId}`,
      url: `/?openCall=${encodeURIComponent(r.callId)}&conv=${encodeURIComponent(r.conversationId)}`,
      renotify: true,
      requireInteraction: true,
      callId: r.callId,
      conversationId: r.conversationId,
      callerName: r.callerName,
      withVideo: true,
      timestamp: new Date().toISOString(),
    });
  }

  for (const ev of events) {
    const masked = applyPrivacyMask(ev, client.prefs.privacyHideContent);
    client.write(`event: notification\ndata: ${JSON.stringify(masked)}\n\n`);
  }
}
