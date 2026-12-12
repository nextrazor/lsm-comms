import {
  type DeviceTokenDTO,
  deleteDeviceTokenSchema,
  registerDeviceTokenSchema,
} from "@lsm/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { deviceTokens } from "../db/schema.js";
import { HttpError, parseBody, requireUser } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";

const toDeviceTokenDto = (r: typeof deviceTokens.$inferSelect): DeviceTokenDTO => ({
  id: r.id,
  platform: r.platform,
  token: r.token,
  deviceLabel: r.deviceLabel,
  appVersion: r.appVersion ?? null,
  createdAt: toIso(r.createdAt),
  updatedAt: toIso(r.updatedAt),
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
    const { platform, token, deviceLabel, appVersion } = parseBody(
      registerDeviceTokenSchema,
      request.body,
    );
    const now = new Date();
    const [existing] = await db
      .select()
      .from(deviceTokens)
      .where(and(eq(deviceTokens.userId, auth.sub), eq(deviceTokens.token, token)))
      .limit(1);
    if (existing) {
      const [updated] = await db
        .update(deviceTokens)
        .set({
          platform,
          deviceLabel: deviceLabel ?? existing.deviceLabel,
          appVersion: appVersion ?? existing.appVersion,
          updatedAt: now,
        })
        .where(eq(deviceTokens.id, existing.id))
        .returning();
      return { device: toDeviceTokenDto(updated!) };
    }
    const [created] = await db
      .insert(deviceTokens)
      .values({
        userId: auth.sub,
        platform,
        token,
        deviceLabel:
          deviceLabel ?? (platform === "desktop_electron" ? "Desktop App" : "Mobile App"),
        appVersion: appVersion ?? null,
        updatedAt: now,
      })
      .returning();
    return reply.code(201).send({ device: toDeviceTokenDto(created!) });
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
}
