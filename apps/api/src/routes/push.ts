import {
  deletePushSubscriptionSchema,
  type PushSubscriptionDTO,
  updatePushPreferencesSchema,
  upsertPushSubscriptionSchema,
} from "@lsm/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { pushSubscriptions } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireUser } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { validateOutboundUrl } from "../services/url-guard.js";
import { getVapidPublicConfig, sendPushToUsers } from "../services/web-push.js";

const toDto = (r: typeof pushSubscriptions.$inferSelect): PushSubscriptionDTO => ({
  id: r.id,
  endpoint: r.endpoint,
  deviceLabel: r.deviceLabel,
  userAgent: r.userAgent ?? null,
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

function inferDeviceLabel(uaRaw?: string): string {
  if (!uaRaw) return "Веб-браузер";
  const ua = uaRaw.toLowerCase();
  const os =
    [
      ["iphone", "iPhone"],
      ["ipad", "iPad"],
      ["android", "Android"],
      ["mac os", "macOS"],
      ["macintosh", "macOS"],
      ["windows", "Windows"],
      ["linux", "Linux"],
    ].find(([k]) => ua.includes(k!))?.[1] ?? "Устройство";
  const br =
    [
      ["edg/", "Edge"],
      ["firefox/", "Firefox"],
      ["chrome/", "Chrome"],
      ["crios/", "Chrome"],
      ["safari/", "Safari"],
    ].find(([k]) => ua.includes(k!))?.[1] ?? "Браузер";
  return `${os} • ${br}`;
}

export async function registerPushRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/push/vapid-public-key", async () => getVapidPublicConfig());

  app.get("/api/v1/push/subscriptions", async (request) => {
    const auth = await requireUser(request);
    const rows = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, auth.sub))
      .orderBy(desc(pushSubscriptions.updatedAt));
    return { subscriptions: rows.map(toDto) };
  });

  app.post("/api/v1/push/subscriptions", async (request, reply) => {
    const auth = await requireUser(request);
    const data = parseBody(
      upsertPushSubscriptionSchema,
      request.body,
      "Некорректные данные подписки",
    );
    const check = await validateOutboundUrl(data.endpoint, {
      requireHttps: true,
      allowPrivateNetwork: false,
    });
    if (!check.ok) throw new HttpError(400, `Недопустимый endpoint Web Push: ${check.error}`);

    const ua =
      typeof request.headers["user-agent"] === "string"
        ? request.headers["user-agent"].slice(0, 500)
        : null;
    const label = data.deviceLabel?.trim() || inferDeviceLabel(ua ?? undefined);
    const now = new Date();
    const [existing] = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, data.endpoint))
      .limit(1);
    const same = existing && existing.userId === auth.sub;

    const [saved] = await db
      .insert(pushSubscriptions)
      .values({
        userId: auth.sub,
        endpoint: data.endpoint,
        p256dh: data.keys.p256dh,
        auth: data.keys.auth,
        deviceLabel: label,
        userAgent: ua,
        notifyMessages: data.notifyMessages ?? true,
        notifyCalls: data.notifyCalls ?? true,
        notifyMail: data.notifyMail ?? true,
        notifyMeetings: data.notifyMeetings ?? true,
        privacyHideContent: data.privacyHideContent ?? false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId: auth.sub,
          p256dh: data.keys.p256dh,
          auth: data.keys.auth,
          deviceLabel: same ? data.deviceLabel?.trim() || existing.deviceLabel || label : label,
          userAgent: ua,
          notifyMessages: data.notifyMessages ?? (same ? existing.notifyMessages : true),
          notifyCalls: data.notifyCalls ?? (same ? existing.notifyCalls : true),
          notifyMail: data.notifyMail ?? (same ? existing.notifyMail : true),
          notifyMeetings: data.notifyMeetings ?? (same ? existing.notifyMeetings : true),
          privacyHideContent:
            data.privacyHideContent ?? (same ? existing.privacyHideContent : false),
          lastSuccessAt: same ? existing.lastSuccessAt : null,
          lastErrorAt: same ? existing.lastErrorAt : null,
          updatedAt: now,
        },
      })
      .returning();

    return reply.code(existing ? 200 : 201).send({ subscription: toDto(saved!) });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/push/subscriptions/:id", async (request) => {
    const auth = await requireUser(request);
    const id = assertUuid(request.params.id, 404, "Подписка не найдена");
    const data = parseBody(
      updatePushPreferencesSchema,
      request.body,
      "Некорректные настройки уведомлений",
    );
    const [existing] = await db
      .select()
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, auth.sub)))
      .limit(1);
    if (!existing) throw new HttpError(404, "Подписка не найдена");

    const [updated] = await db
      .update(pushSubscriptions)
      .set({
        deviceLabel: data.deviceLabel?.trim() || existing.deviceLabel,
        notifyMessages: data.notifyMessages ?? existing.notifyMessages,
        notifyCalls: data.notifyCalls ?? existing.notifyCalls,
        notifyMail: data.notifyMail ?? existing.notifyMail,
        notifyMeetings: data.notifyMeetings ?? existing.notifyMeetings,
        privacyHideContent: data.privacyHideContent ?? existing.privacyHideContent,
        updatedAt: new Date(),
      })
      .where(eq(pushSubscriptions.id, existing.id))
      .returning();
    return { subscription: toDto(updated!) };
  });

  app.delete("/api/v1/push/subscriptions", async (request) => {
    const auth = await requireUser(request);
    const data = parseBody(deletePushSubscriptionSchema, request.body ?? {});
    if (!data.endpoint && !data.id) throw new HttpError(400, "Укажите endpoint или id подписки");
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, auth.sub),
          data.id
            ? eq(pushSubscriptions.id, data.id)
            : eq(pushSubscriptions.endpoint, data.endpoint!),
        ),
      );
    return { ok: true };
  });

  app.post("/api/v1/push/test", async (request) => {
    const auth = await requireUser(request);
    const result = await sendPushToUsers(
      [auth.sub],
      {
        type: "test",
        title: "LSM.Comms • Проверка уведомлений",
        body: `Фоновые push-уведомления работают для ${auth.displayName}`,
        tag: "lsm-test-push",
        url: "/",
        renotify: true,
        timestamp: new Date().toISOString(),
      },
      { category: "test", ttl: 60, urgency: "high" },
    );
    return { ok: true, result };
  });
}
