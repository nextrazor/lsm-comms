import type {
  ConversationType,
  MessageType,
  PushNotificationPayloadDTO,
  SendPushChannelsDTO,
  SendPushResultDTO,
} from "@lsm/shared";
import { eq, inArray } from "drizzle-orm";
import * as webpush from "web-push";
import { db } from "../db/index.js";
import { pushSubscriptions, pushVapidKeys } from "../db/schema.js";
import { env } from "../env.js";
import {
  getFocusedPushEndpointsForUser,
  hasFocusedSocketViewingConversation,
} from "../realtime/client-focus.js";
import { sendDevicePushToUsers } from "./device-push.js";
import {
  applyPrivacyMask,
  isCategoryEnabledForDevice,
  type PushNotificationCategory,
} from "./notification-privacy.js";
import { validateOutboundUrl } from "./url-guard.js";

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}
export type SendPushResult = SendPushResultDTO;

let cachedVapid: VapidConfig | null = null;
let vapidInitPromise: Promise<VapidConfig | null> | null = null;
let warnedPartialVapid = false;
const callPushPulseTimers = new Map<string, { timer: NodeJS.Timeout; recipients: Set<string> }>();
const notifiedCallSubIds = new Map<string, Set<string>>();

async function ensureVapidConfigured(): Promise<VapidConfig | null> {
  if (cachedVapid) return cachedVapid;
  if (vapidInitPromise !== null) return vapidInitPromise;
  vapidInitPromise = (async () => {
    try {
      const apply = (cfg: VapidConfig) => {
        webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
        cachedVapid = cfg;
        return cfg;
      };
      if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
        return apply({
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT,
        });
      }
      if ((env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) && !warnedPartialVapid) {
        warnedPartialVapid = true;
        console.warn(
          "[web-push] Only one of VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY is set; falling back to stored/auto-generated VAPID keys.",
        );
      }
      const [existing] = await db
        .select()
        .from(pushVapidKeys)
        .where(eq(pushVapidKeys.id, "default"))
        .limit(1);
      if (existing)
        return apply({
          publicKey: existing.publicKey,
          privateKey: existing.privateKey,
          subject: existing.subject || env.VAPID_SUBJECT,
        });

      const gen = webpush.generateVAPIDKeys();
      const subject = env.VAPID_SUBJECT;
      await db
        .insert(pushVapidKeys)
        .values({ id: "default", publicKey: gen.publicKey, privateKey: gen.privateKey, subject })
        .onConflictDoNothing();
      const [stored] = await db
        .select()
        .from(pushVapidKeys)
        .where(eq(pushVapidKeys.id, "default"))
        .limit(1);
      return apply({
        publicKey: stored?.publicKey ?? gen.publicKey,
        privateKey: stored?.privateKey ?? gen.privateKey,
        subject: stored?.subject || subject,
      });
    } catch (err) {
      console.warn("[web-push] Failed to initialize VAPID config:", err);
      return null;
    } finally {
      vapidInitPromise = null;
    }
  })();
  return vapidInitPromise;
}

export async function getVapidPublicConfig(): Promise<{
  enabled: boolean;
  publicKey: string | null;
}> {
  const cfg = await ensureVapidConfigured();
  return cfg ? { enabled: true, publicKey: cfg.publicKey } : { enabled: false, publicKey: null };
}

const PUSH_HOST_CACHE_TTL_MS = 5 * 60_000;
const PUSH_HOST_CACHE_MAX = 500;
const validatedPushHosts = new Map<string, number>();

async function isValidatedPushEndpoint(endpoint: string): Promise<boolean> {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) {
      const host = parsed.hostname.toLowerCase();
      const now = Date.now();
      const exp = validatedPushHosts.get(host);
      if (exp && exp > now) {
        validatedPushHosts.delete(host);
        validatedPushHosts.set(host, exp);
        return true;
      }
      const check = await validateOutboundUrl(endpoint, {
        requireHttps: true,
        allowPrivateNetwork: false,
      });
      if (!check.ok) return false;
      validatedPushHosts.delete(host);
      validatedPushHosts.set(host, now + PUSH_HOST_CACHE_TTL_MS);
      while (validatedPushHosts.size > PUSH_HOST_CACHE_MAX) {
        const oldest = validatedPushHosts.keys().next().value;
        if (!oldest) break;
        validatedPushHosts.delete(oldest);
      }
      return true;
    }
  } catch {
    /* fall through to validateOutboundUrl */
  }
  return (await validateOutboundUrl(endpoint, { requireHttps: true, allowPrivateNetwork: false }))
    .ok;
}

async function sendWebPushToUserSubs(
  uniqIds: string[],
  payload: PushNotificationPayloadDTO,
  options: {
    category: PushNotificationCategory;
    ttl?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
  },
): Promise<{ attempted: number; delivered: number; failed: number; removed: number }> {
  if (!(await ensureVapidConfigured())) {
    return { attempted: 0, delivered: 0, failed: 0, removed: 0 };
  }
  const subs = await db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, uniqIds));

  const callId = payload.callId;
  const trackedSubs =
    payload.type === "call_ended" && callId ? notifiedCallSubIds.get(callId) : undefined;

  const eligible = subs.filter((s) => {
    if (payload.type === "call_ended") {
      return trackedSubs ? trackedSubs.has(s.id) : s.notifyCalls;
    }
    if (!isCategoryEnabledForDevice(s, options.category)) return false;
    if (
      options.category === "messages" ||
      options.category === "mail" ||
      options.category === "meetings"
    ) {
      if (getFocusedPushEndpointsForUser(s.userId).has(s.endpoint)) return false;
    }
    if (
      options.category === "messages" &&
      payload.conversationId &&
      hasFocusedSocketViewingConversation(s.userId, payload.conversationId)
    ) {
      return false;
    }
    return true;
  });
  if (eligible.length === 0) return { attempted: 0, delivered: 0, failed: 0, removed: 0 };

  let delivered = 0;
  let failed = 0;
  let removed = 0;
  const succeededIds: string[] = [];
  const removedIds: string[] = [];
  const failedIds: string[] = [];

  await Promise.all(
    eligible.map(async (sub) => {
      if (!(await isValidatedPushEndpoint(sub.endpoint))) {
        console.warn("[web-push] Blocked push endpoint via outbound URL guard:", sub.id);
        failed += 1;
        failedIds.push(sub.id);
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(applyPrivacyMask(payload, sub.privacyHideContent)),
          {
            TTL: options.ttl ?? (options.category === "calls" ? 45 : 3600),
            urgency: options.urgency ?? (options.category === "calls" ? "high" : "normal"),
          },
        );
        delivered += 1;
        succeededIds.push(sub.id);
        if (payload.type === "incoming_call" && callId) {
          let set = notifiedCallSubIds.get(callId);
          if (!set) {
            set = new Set();
            notifiedCallSubIds.set(callId, set);
          }
          set.add(sub.id);
        }
      } catch (err) {
        const code =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (code === 404 || code === 410) {
          removed += 1;
          removedIds.push(sub.id);
        } else {
          console.warn(
            `[web-push] Delivery failed (HTTP ${code || "unknown"}) for sub ${sub.id}:`,
            err instanceof Error ? err.message : String(err),
          );
          failed += 1;
          failedIds.push(sub.id);
        }
      }
    }),
  );

  const now = new Date();
  const writes: Promise<unknown>[] = [];
  if (succeededIds.length > 0)
    writes.push(
      db
        .update(pushSubscriptions)
        .set({ lastSuccessAt: now, updatedAt: now })
        .where(inArray(pushSubscriptions.id, succeededIds)),
    );
  if (removedIds.length > 0)
    writes.push(db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, removedIds)));
  if (failedIds.length > 0)
    writes.push(
      db
        .update(pushSubscriptions)
        .set({ lastErrorAt: now, updatedAt: now })
        .where(inArray(pushSubscriptions.id, failedIds)),
    );
  if (writes.length > 0) await Promise.allSettled(writes);

  return { attempted: eligible.length, delivered, failed, removed };
}

export async function sendPushToUsers(
  userIds: string[],
  payload: PushNotificationPayloadDTO,
  options: {
    category: PushNotificationCategory;
    ttl?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
  },
): Promise<SendPushResult> {
  const uniqIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqIds.length === 0) {
    return {
      attempted: 0,
      delivered: 0,
      failed: 0,
      removed: 0,
      channels: { webPush: 0, fcm: 0, realtime: 0, desktop: 0 },
    };
  }

  const [webRes, devRes] = await Promise.all([
    sendWebPushToUserSubs(uniqIds, payload, options),
    sendDevicePushToUsers(uniqIds, payload, { category: options.category }),
  ]);

  const channels: SendPushChannelsDTO = {
    webPush: webRes.delivered,
    fcm: devRes.fcm,
    realtime: devRes.realtime,
    desktop: devRes.desktop,
  };
  return {
    attempted: webRes.attempted + devRes.attempted,
    delivered: webRes.delivered + devRes.delivered,
    failed: webRes.failed + devRes.failed,
    removed: webRes.removed + devRes.removed,
    channels,
  };
}

function stopIncomingCallPushPulse(pulseKey: string): void {
  const entry = callPushPulseTimers.get(pulseKey);
  if (!entry) return;
  clearInterval(entry.timer);
  callPushPulseTimers.delete(pulseKey);
}

export function stopCallPushPulseTimers(): void {
  for (const entry of callPushPulseTimers.values()) clearInterval(entry.timer);
  callPushPulseTimers.clear();
  notifiedCallSubIds.clear();
}

export function startIncomingCallPushPulse(params: {
  callId: string;
  conversationId: string;
  conversationTitle: string;
  callerName: string;
  withVideo: boolean;
  recipientUserIds: string[];
  callKind?: "direct_call" | "meeting";
  pulseKey?: string;
}): void {
  const key = params.pulseKey ?? params.callId;
  stopIncomingCallPushPulse(key);
  if (params.recipientUserIds.length === 0) return;

  if (!notifiedCallSubIds.has(params.callId)) {
    notifiedCallSubIds.set(params.callId, new Set());
  }

  const isMeeting = params.callKind === "meeting";
  const makePayload = (): PushNotificationPayloadDTO => ({
    type: "incoming_call",
    title: isMeeting
      ? `Приглашение в созвон от ${params.callerName}`
      : params.withVideo
        ? `Видеозвонок от ${params.callerName}`
        : `Звонок от ${params.callerName}`,
    body: isMeeting
      ? `Созвон «${params.conversationTitle}» — нажмите, чтобы подключиться`
      : params.conversationTitle && params.conversationTitle !== params.callerName
        ? `Чат «${params.conversationTitle}» — нажмите, чтобы ответить`
        : "Нажмите, чтобы ответить в LSM.Comms",
    tag: `call-${params.callId}`,
    url: `/?openCall=${encodeURIComponent(params.callId)}&conv=${encodeURIComponent(params.conversationId)}`,
    renotify: true,
    requireInteraction: true,
    callId: params.callId,
    conversationId: params.conversationId,
    callerName: params.callerName,
    withVideo: params.withVideo,
    timestamp: new Date().toISOString(),
  });
  void sendPushToUsers(params.recipientUserIds, makePayload(), {
    category: "calls",
    ttl: 45,
    urgency: "high",
  });

  let pulses = 0;
  const recipients = new Set(params.recipientUserIds);
  const timer = setInterval(() => {
    pulses += 1;
    if (pulses > 4 || recipients.size === 0) {
      stopIncomingCallPushPulse(key);
      return;
    }
    void sendPushToUsers(Array.from(recipients), makePayload(), {
      category: "calls",
      ttl: 15,
      urgency: "high",
    });
  }, 7_000);
  timer.unref?.();
  callPushPulseTimers.set(key, { timer, recipients });
}

export async function sendCallEndedPush(
  recipientUserIds: string[],
  callId: string,
  conversationId: string,
  options?: { stopPulse?: boolean; pulseKey?: string },
): Promise<void> {
  const key = options?.pulseKey ?? callId;
  if (options?.stopPulse === false) {
    const entry = callPushPulseTimers.get(key);
    if (entry) {
      for (const uid of recipientUserIds) entry.recipients.delete(uid);
      if (entry.recipients.size === 0) stopIncomingCallPushPulse(key);
    }
  } else {
    stopIncomingCallPushPulse(key);
  }
  try {
    if (recipientUserIds.length === 0) return;
    await sendPushToUsers(
      recipientUserIds,
      {
        type: "call_ended",
        title: "",
        body: "",
        tag: `call-${callId}`,
        url: `/?openChat=${encodeURIComponent(conversationId)}`,
        callId,
        conversationId,
        timestamp: new Date().toISOString(),
      },
      { category: "calls", ttl: 30, urgency: "high" },
    );
  } finally {
    if (options?.stopPulse !== false) {
      notifiedCallSubIds.delete(callId);
    }
  }
}

export async function sendCallMissedPush(params: {
  recipientUserIds: string[];
  callId: string;
  conversationId: string;
  callerName: string;
  callKind?: "direct_call" | "meeting";
  conversationTitle?: string;
  pulseKey?: string;
}): Promise<void> {
  stopIncomingCallPushPulse(params.pulseKey ?? params.callId);
  notifiedCallSubIds.delete(params.callId);
  if (params.recipientUserIds.length === 0) return;
  const isMeeting = params.callKind === "meeting";
  await sendPushToUsers(
    params.recipientUserIds,
    {
      type: "call_missed",
      title: isMeeting ? "Пропущенное приглашение в созвон" : "Пропущенный звонок",
      body:
        isMeeting && params.conversationTitle
          ? `${params.callerName} звал(а) вас в «${params.conversationTitle}»`
          : `${params.callerName} звонил(а) вам`,
      tag: `call-${params.callId}`,
      url: isMeeting ? "/" : `/?openChat=${encodeURIComponent(params.conversationId)}`,
      renotify: true,
      callId: params.callId,
      conversationId: params.conversationId,
      callerName: params.callerName,
      timestamp: new Date().toISOString(),
    },
    { category: "calls", ttl: 3600, urgency: "normal" },
  );
}

const SNIPPET_BY_TYPE: Record<string, string> = {
  sticker: "Стикер",
  gif: "GIF",
  voice: "Голосовое сообщение",
};
export async function sendNewMessagePush(params: {
  recipientUserIds: string[];
  conversationId: string;
  conversationTitle: string;
  conversationType?: ConversationType;
  messageId?: string;
  senderId?: string | null;
  senderName: string;
  senderAvatarUrl?: string | null;
  messageType: MessageType;
  content: string;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
}): Promise<void> {
  if (params.recipientUserIds.length === 0) return;
  const raw = params.content.trim();
  let snippet =
    SNIPPET_BY_TYPE[params.messageType] ??
    (params.messageType === "media"
      ? raw || "Медиафайл"
      : params.messageType === "file"
        ? raw || "Файл"
        : params.messageType === "poll"
          ? raw
            ? raw.startsWith("Опрос:")
              ? raw
              : `Опрос: ${raw}`
            : "Опрос"
          : raw);
  if (snippet.length > 140) snippet = `${snippet.slice(0, 137)}...`;
  const title =
    params.conversationTitle && params.conversationTitle !== params.senderName
      ? `${params.senderName} • ${params.conversationTitle}`
      : params.senderName;
  await sendPushToUsers(
    params.recipientUserIds,
    {
      type: "message",
      title,
      body: snippet || "Новое сообщение",
      tag: `chat-${params.conversationId}`,
      url: `/?openChat=${encodeURIComponent(params.conversationId)}`,
      renotify: true,
      conversationId: params.conversationId,
      conversationTitle: params.conversationTitle,
      ...(params.conversationType ? { conversationType: params.conversationType } : {}),
      ...(params.messageId ? { messageId: params.messageId } : {}),
      messageType: params.messageType,
      ...(params.senderId !== undefined ? { senderId: params.senderId } : {}),
      senderName: params.senderName,
      ...(params.senderAvatarUrl ? { senderAvatarUrl: params.senderAvatarUrl } : {}),
      ...(params.mediaUrl ? { mediaUrl: params.mediaUrl } : {}),
      ...(params.mediaMimeType ? { mediaMimeType: params.mediaMimeType } : {}),
      timestamp: new Date().toISOString(),
    },
    { category: "messages", ttl: 3600, urgency: "normal" },
  );
}

export async function sendNewMailPush(params: {
  userId: string;
  count: number;
  latestFrom: string;
  latestSubject: string;
}): Promise<void> {
  if (!params.userId || params.count <= 0) return;
  const from = params.latestFrom.trim() || "Корпоративная почта";
  const subject = params.latestSubject.trim() || "(Без темы)";
  const title = params.count > 1 ? `Новых писем: ${params.count}` : `Письмо: ${from}`;
  const rawBody = params.count > 1 ? `От ${from}: ${subject}` : subject;
  const body = rawBody.length > 140 ? `${rawBody.slice(0, 137)}...` : rawBody;
  await sendPushToUsers(
    [params.userId],
    {
      type: "mail",
      title,
      body,
      tag: "lsm-exchange-mail",
      url: "/?openSection=mail",
      renotify: true,
      timestamp: new Date().toISOString(),
    },
    { category: "mail", ttl: 3600, urgency: "normal" },
  );
}
