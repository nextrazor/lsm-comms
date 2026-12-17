import { randomUUID } from "node:crypto";
import {
  type DeviceTokenDTO,
  deleteDeviceTokenSchema,
  registerDeviceTokenSchema,
  updateDeviceTokenSchema,
} from "@lsm/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { deviceTokens } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireUser } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import {
  registerDeviceStream,
  replayActiveCallsToStream,
  updateDeviceStreamPreferences,
} from "../services/realtime-stream.js";
import { markUserActivatedIfNeeded } from "../services/user-activity.js";

const toDeviceTokenDto = (r: typeof deviceTokens.$inferSelect): DeviceTokenDTO => ({
  id: r.id,
  platform: r.platform,
  token: r.token,
  deviceLabel: r.deviceLabel,
  appVersion: r.appVersion ?? null,
  notifyMessages: r.notifyMessages,
  notifyCalls: r.notifyCalls,
  notifyMail: r.notifyMail,
  notifyMeetings: r.notifyMeetings,
  privacyHideContent: r.privacyHideContent,
  createdAt: toIso(r.createdAt),
  updatedAt: toIso(r.updatedAt),
  lastSuccessAt: toIsoOrNull(r.lastSuccessAt),
  lastErrorAt: toIsoOrNull(r.lastErrorAt),
});

export async function registerDeviceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/devices", async (request) => {
    const auth = await requireUser(request);
    const rows = await db
      .select()
      .from(deviceTokens)
      .where(eq(deviceTokens.userId, auth.sub))
      .orderBy(desc(deviceTokens.updatedAt));
    return { devices: rows.map(toDeviceTokenDto) };
  });

  app.post("/api/v1/devices/token", async (request, reply) => {
    const auth = await requireUser(request);
    void markUserActivatedIfNeeded(auth.sub);
    const {
      platform,
      token,
      deviceLabel,
      appVersion,
      notifyMessages,
      notifyCalls,
      notifyMail,
      notifyMeetings,
      privacyHideContent,
    } = parseBody(registerDeviceTokenSchema, request.body);
    const now = new Date();
    // Reassign device token if another account used this device previously without online logout.
    await db
      .delete(deviceTokens)
      .where(and(eq(deviceTokens.token, token), ne(deviceTokens.userId, auth.sub)));

    const [existing] = await db
      .select()
      .from(deviceTokens)
      .where(and(eq(deviceTokens.userId, auth.sub), eq(deviceTokens.token, token)))
      .limit(1);
    if (existing) {
      const nextPrefs = {
        notifyMessages: notifyMessages ?? existing.notifyMessages,
        notifyCalls: notifyCalls ?? existing.notifyCalls,
        notifyMail: notifyMail ?? existing.notifyMail,
        notifyMeetings: notifyMeetings ?? existing.notifyMeetings,
        privacyHideContent: privacyHideContent ?? existing.privacyHideContent,
      };
      const [updated] = await db
        .update(deviceTokens)
        .set({
          platform,
          deviceLabel: deviceLabel ?? existing.deviceLabel,
          appVersion: appVersion ?? existing.appVersion,
          ...nextPrefs,
          updatedAt: now,
        })
        .where(eq(deviceTokens.id, existing.id))
        .returning();
      updateDeviceStreamPreferences(auth.sub, token, nextPrefs);
      return { device: toDeviceTokenDto(updated!) };
    }
    const defaultPrefs = {
      notifyMessages: notifyMessages ?? true,
      notifyCalls: notifyCalls ?? true,
      notifyMail: notifyMail ?? true,
      notifyMeetings: notifyMeetings ?? true,
      privacyHideContent: privacyHideContent ?? false,
    };
    const [created] = await db
      .insert(deviceTokens)
      .values({
        userId: auth.sub,
        platform,
        token,
        deviceLabel:
          deviceLabel ?? (platform === "desktop_electron" ? "Desktop App" : "Mobile App"),
        appVersion: appVersion ?? null,
        ...defaultPrefs,
        updatedAt: now,
      })
      .returning();
    updateDeviceStreamPreferences(auth.sub, token, defaultPrefs);
    return reply.code(201).send({ device: toDeviceTokenDto(created!) });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/devices/:id", async (request) => {
    const auth = await requireUser(request);
    const id = assertUuid(request.params.id, 404, "Устройство не найдено");
    const data = parseBody(
      updateDeviceTokenSchema,
      request.body,
      "Некорректные настройки уведомлений устройства",
    );
    const [existing] = await db
      .select()
      .from(deviceTokens)
      .where(and(eq(deviceTokens.id, id), eq(deviceTokens.userId, auth.sub)))
      .limit(1);
    if (!existing) throw new HttpError(404, "Устройство не найдено");

    const nextPrefs = {
      notifyMessages: data.notifyMessages ?? existing.notifyMessages,
      notifyCalls: data.notifyCalls ?? existing.notifyCalls,
      notifyMail: data.notifyMail ?? existing.notifyMail,
      notifyMeetings: data.notifyMeetings ?? existing.notifyMeetings,
      privacyHideContent: data.privacyHideContent ?? existing.privacyHideContent,
    };
    const [updated] = await db
      .update(deviceTokens)
      .set({
        deviceLabel: data.deviceLabel?.trim() || existing.deviceLabel,
        ...nextPrefs,
        updatedAt: new Date(),
      })
      .where(eq(deviceTokens.id, existing.id))
      .returning();
    updateDeviceStreamPreferences(auth.sub, existing.token, nextPrefs);
    return { device: toDeviceTokenDto(updated!) };
  });

  app.delete("/api/v1/devices/token", async (request) => {
    const auth = await requireUser(request);
    const data = parseBody(deleteDeviceTokenSchema, request.body ?? {});
    if (!data.id && !data.token) throw new HttpError(400, "Укажите id или token устройства");
    await db
      .delete(deviceTokens)
      .where(
        and(
          eq(deviceTokens.userId, auth.sub),
          data.id ? eq(deviceTokens.id, data.id) : eq(deviceTokens.token, data.token!),
        ),
      );
    return { ok: true };
  });

  app.get("/api/v1/devices/stream", async (request, reply) => {
    const q = (request.query ?? {}) as { token?: unknown; deviceToken?: unknown };
    const auth = await requireUser(request, typeof q.token === "string" ? q.token : null);
    const deviceToken = typeof q.deviceToken === "string" ? q.deviceToken.trim() : "";

    let prefs = {
      notifyMessages: true,
      notifyCalls: true,
      notifyMail: true,
      notifyMeetings: true,
      privacyHideContent: false,
    };
    if (deviceToken) {
      const [row] = await db
        .select({
          notifyMessages: deviceTokens.notifyMessages,
          notifyCalls: deviceTokens.notifyCalls,
          notifyMail: deviceTokens.notifyMail,
          notifyMeetings: deviceTokens.notifyMeetings,
          privacyHideContent: deviceTokens.privacyHideContent,
        })
        .from(deviceTokens)
        .where(and(eq(deviceTokens.userId, auth.sub), eq(deviceTokens.token, deviceToken)))
        .limit(1);
      if (row) prefs = row;
    }

    reply.hijack();
    const rawRes = reply.raw;
    rawRes.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    rawRes.flushHeaders?.();
    rawRes.write(": connected\n\n");

    const client = {
      id: randomUUID(),
      userId: auth.sub,
      deviceToken: deviceToken || `stream-${auth.sub}`,
      prefs,
      write: (chunk: string) => {
        if (!rawRes.writableEnded && !rawRes.destroyed) {
          rawRes.write(chunk);
        }
      },
      close: () => {
        if (!rawRes.writableEnded && !rawRes.destroyed) {
          rawRes.end();
        }
      },
    };
    const unregister = registerDeviceStream(client);
    const cleanup = () => unregister();
    request.raw.once("close", cleanup);
    rawRes.once("error", cleanup);
    void replayActiveCallsToStream(client).catch(() => {});
  });
}
