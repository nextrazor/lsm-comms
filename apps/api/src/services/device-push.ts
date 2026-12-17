import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PushNotificationPayloadDTO } from "@lsm/shared";
import { inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { deviceTokens } from "../db/schema.js";
import { env } from "../env.js";
import {
  getFocusedDeviceTokensForUser,
  hasActiveDesktopSocket,
  hasFocusedSocketViewingConversation,
} from "../realtime/client-focus.js";
import { getSocketServer } from "../realtime/socket.js";
import {
  applyPrivacyMask,
  isCategoryEnabledForDevice,
  type PushNotificationCategory,
} from "./notification-privacy.js";
import { type DeviceStreamPrefs, publishToDeviceStreams } from "./realtime-stream.js";

interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedFcmAccount: FcmServiceAccount | null | undefined;
let cachedFcmToken: { token: string; expiresAtMs: number } | null = null;

function loadFcmServiceAccount(): FcmServiceAccount | null {
  if (cachedFcmAccount !== undefined) return cachedFcmAccount;
  try {
    let raw = env.FCM_SERVICE_ACCOUNT_JSON?.trim() || "";
    if (!raw && env.FCM_SERVICE_ACCOUNT_PATH?.trim()) {
      raw = readFileSync(env.FCM_SERVICE_ACCOUNT_PATH.trim(), "utf8");
    }
    if (!raw) {
      cachedFcmAccount = null;
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<FcmServiceAccount>;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      console.warn("[fcm] Invalid FCM service account credentials");
      cachedFcmAccount = null;
      return null;
    }
    cachedFcmAccount = {
      project_id: parsed.project_id,
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, "\n"),
    };
    return cachedFcmAccount;
  } catch (err) {
    console.warn("[fcm] Failed to load FCM service account:", err);
    cachedFcmAccount = null;
    return null;
  }
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function getFcmAccessToken(sa: FcmServiceAccount): Promise<string | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedFcmToken && cachedFcmToken.expiresAtMs > Date.now() + 60_000) {
    return cachedFcmToken.token;
  }
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const sig = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${header}.${claim}.${sig}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (!res.ok) {
    console.warn(`[fcm] OAuth token request failed: HTTP ${res.status}`);
    return null;
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;
  cachedFcmToken = {
    token: data.access_token,
    expiresAtMs: Date.now() + Math.max(300, (data.expires_in ?? 3600) - 120) * 1000,
  };
  return cachedFcmToken.token;
}

async function sendFcmMessage(
  sa: FcmServiceAccount,
  accessToken: string,
  fcmToken: string,
  payload: PushNotificationPayloadDTO,
  category: PushNotificationCategory,
): Promise<"ok" | "unregistered" | "error"> {
  const isSilentControl = payload.type === "call_ended" || payload.type === "incoming_call";
  const body = {
    message: {
      token: fcmToken,
      data: {
        type: payload.type,
        title: payload.title,
        body: payload.body,
        tag: payload.tag,
        url: payload.url,
        callId: payload.callId ?? "",
        conversationId: payload.conversationId ?? "",
        conversationTitle: payload.conversationTitle ?? "",
        conversationType: payload.conversationType ?? "",
        messageId: payload.messageId ?? "",
        messageType: payload.messageType ?? "",
        senderName: payload.senderName ?? "",
        senderAvatarUrl: payload.senderAvatarUrl ?? "",
        mediaUrl: payload.mediaUrl ?? "",
        mediaMimeType: payload.mediaMimeType ?? "",
        callerName: payload.callerName ?? "",
        withVideo: payload.withVideo ? "1" : "0",
        meetingId: payload.meetingId ?? "",
        externalEventId: payload.externalEventId ?? "",
        startAt: payload.startAt ?? "",
        timestamp: payload.timestamp,
      },
      ...(isSilentControl
        ? {}
        : {
            notification: {
              title: payload.title || "LSM.Comms",
              body: payload.body || "Новое уведомление",
            },
          }),
      android: {
        priority:
          category === "calls" || category === "meetings" || category === "test"
            ? "HIGH"
            : "NORMAL",
        ttl: category === "calls" ? "45s" : "3600s",
      },
    },
  };
  try {
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    if (res.ok) return "ok";
    const text = await res.text();
    if (res.status === 404 || text.includes("UNREGISTERED")) return "unregistered";
    console.warn(`[fcm] Send failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    return "error";
  } catch (err) {
    console.warn("[fcm] Network error:", err);
    return "error";
  }
}

export interface DevicePushDispatchResult {
  attempted: number;
  delivered: number;
  failed: number;
  removed: number;
  fcm: number;
  realtime: number;
  desktop: number;
}

export async function sendDevicePushToUsers(
  userIds: string[],
  payload: PushNotificationPayloadDTO,
  options: { category: PushNotificationCategory },
): Promise<DevicePushDispatchResult> {
  const uniqIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqIds.length === 0) {
    return { attempted: 0, delivered: 0, failed: 0, removed: 0, fcm: 0, realtime: 0, desktop: 0 };
  }

  const rows = await db.select().from(deviceTokens).where(inArray(deviceTokens.userId, uniqIds));

  const prefsByToken = new Map<string, DeviceStreamPrefs>();
  const eligibleRows: Array<typeof deviceTokens.$inferSelect> = [];
  for (const row of rows) {
    const prefs: DeviceStreamPrefs = {
      notifyMessages: row.notifyMessages,
      notifyCalls: row.notifyCalls,
      notifyMail: row.notifyMail,
      notifyMeetings: row.notifyMeetings,
      privacyHideContent: row.privacyHideContent,
    };
    prefsByToken.set(row.token, prefs);
    if (payload.type === "call_ended" || isCategoryEnabledForDevice(prefs, options.category)) {
      eligibleRows.push(row);
    }
  }

  const streamRes = publishToDeviceStreams(uniqIds, payload, options.category, prefsByToken);
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  const removedIds: string[] = [];
  let fcmDelivered = 0;
  let desktopDelivered = 0;
  let attempted = streamRes.delivered;
  let failed = 0;
  let removed = 0;

  for (const row of eligibleRows) {
    if (streamRes.deliveredTokens.has(row.token)) {
      succeededIds.push(row.id);
    }
  }

  const fcmTargets = eligibleRows.filter(
    (r) => r.platform === "android_fcm" && !streamRes.deliveredTokens.has(r.token),
  );
  if (fcmTargets.length > 0) {
    const sa = loadFcmServiceAccount();
    if (sa) {
      const accessToken = await getFcmAccessToken(sa);
      if (accessToken) {
        await Promise.all(
          fcmTargets.map(async (row) => {
            if (
              (options.category === "messages" ||
                options.category === "mail" ||
                options.category === "meetings") &&
              getFocusedDeviceTokensForUser(row.userId).has(row.token)
            ) {
              return;
            }
            if (
              options.category === "messages" &&
              payload.conversationId &&
              hasFocusedSocketViewingConversation(row.userId, payload.conversationId)
            ) {
              return;
            }
            attempted += 1;
            const masked = applyPrivacyMask(payload, row.privacyHideContent);
            const outcome = await sendFcmMessage(
              sa,
              accessToken,
              row.token,
              masked,
              options.category,
            );
            if (outcome === "ok") {
              fcmDelivered += 1;
              succeededIds.push(row.id);
            } else if (outcome === "unregistered") {
              removed += 1;
              removedIds.push(row.id);
            } else {
              failed += 1;
              failedIds.push(row.id);
            }
          }),
        );
      }
    }
  }

  if (options.category === "test") {
    const io = getSocketServer();
    for (const uid of uniqIds) {
      const desktopRows = eligibleRows.filter(
        (r) => r.userId === uid && r.platform === "desktop_electron",
      );
      if (io && (desktopRows.length > 0 || hasActiveDesktopSocket(uid))) {
        io.to(`user:${uid}`).emit("device:test_notification", {
          title: payload.title,
          body: payload.body,
          timestamp: payload.timestamp,
        });
        const activeCount = Math.max(desktopRows.length, hasActiveDesktopSocket(uid) ? 1 : 0);
        attempted += activeCount;
        desktopDelivered += activeCount;
        for (const dr of desktopRows) succeededIds.push(dr.id);
      }
    }
  }

  const now = new Date();
  const writes: Promise<unknown>[] = [];
  if (succeededIds.length > 0) {
    writes.push(
      db
        .update(deviceTokens)
        .set({ lastSuccessAt: now, updatedAt: now })
        .where(inArray(deviceTokens.id, Array.from(new Set(succeededIds)))),
    );
  }
  if (removedIds.length > 0) {
    writes.push(db.delete(deviceTokens).where(inArray(deviceTokens.id, removedIds)));
  }
  if (failedIds.length > 0) {
    writes.push(
      db
        .update(deviceTokens)
        .set({ lastErrorAt: now, updatedAt: now })
        .where(inArray(deviceTokens.id, Array.from(new Set(failedIds)))),
    );
  }
  if (writes.length > 0) await Promise.allSettled(writes);

  return {
    attempted,
    delivered: streamRes.delivered + fcmDelivered + desktopDelivered,
    failed,
    removed,
    fcm: fcmDelivered,
    realtime: streamRes.delivered,
    desktop: desktopDelivered,
  };
}
