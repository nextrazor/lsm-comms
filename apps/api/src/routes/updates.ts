import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {} from "@fastify/multipart";
import {
  type ClientReleaseChannel,
  type ClientReleaseDTO,
  type ClientReleasePlatform,
  clientReleaseChannelSchema,
  clientReleasePlatformSchema,
  semverStringSchema,
  updateClientReleaseSchema,
} from "@lsm/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import { clientReleases, users } from "../db/schema.js";
import {
  assertUuid,
  HttpError,
  isFileTooLargeError,
  parseBody,
  requireAdmin,
  sendJsonWithEtag,
} from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { recordAuditLog } from "../services/audit.js";
import { extractBearerToken, verifyAuthToken } from "../services/auth.js";
import { deleteObjectFromS3, streamS3ToFastifyReply, uploadStreamToS3 } from "../services/s3.js";

const MAX_RELEASE_BYTES = 300 * 1024 * 1024;
const checkQuerySchema = z.object({
  platform: clientReleasePlatformSchema,
  version: semverStringSchema,
  build: z.coerce.number().int().min(0).optional(),
  channel: clientReleaseChannelSchema.default("stable"),
});
const latestQuerySchema = z.object({ channel: clientReleaseChannelSchema.default("stable") });

const PLATFORM_EXTS: Record<ClientReleasePlatform, string[]> = {
  desktop_mac_arm64: [".dmg", ".zip"],
  desktop_mac_x64: [".dmg", ".zip"],
  desktop_win_x64: [".exe"],
  desktop_win_portable: [".exe"],
  android_arm64: [".apk"],
  android_universal: [".apk"],
};
const MIME_BY_EXT: Record<string, string> = {
  ".apk": "application/vnd.android.package-archive",
  ".dmg": "application/x-apple-diskimage",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".zip": "application/zip",
};

function parseSemver(raw: string) {
  const [core, pre] = raw.trim().replace(/^v/i, "").split("-", 2);
  const parts = (core || "").split(".");
  if (parts.length !== 3) return null;
  const nums = parts.map(Number);
  return nums.some((n) => !Number.isInteger(n) || n < 0)
    ? null
    : { major: nums[0]!, minor: nums[1]!, patch: nums[2]!, pre: pre ? pre.split(".") : null };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const sA = pa.pre[i];
    const sB = pb.pre[i];
    if (sA === undefined) return -1;
    if (sB === undefined) return 1;
    const nA = /^\d+$/.test(sA) ? Number(sA) : null;
    const nB = /^\d+$/.test(sB) ? Number(sB) : null;
    if (nA !== null && nB !== null) {
      if (nA !== nB) return nA - nB;
    } else if (nA !== null) return -1;
    else if (nB !== null) return 1;
    else {
      const c = sA.localeCompare(sB);
      if (c !== 0) return c;
    }
  }
  return 0;
}

const sanitizeReleaseFileName = (raw: string) =>
  path
    .basename(raw || "release.bin")
    .replace(/[\x00-\x1F\x7F/\\]+/g, "_")
    .replace(/\.\.+/g, ".")
    .trim() || "release.bin";

const toClientReleaseDto = (
  row: typeof clientReleases.$inferSelect,
  publishedByName: string | null,
): ClientReleaseDTO => ({
  id: row.id,
  platform: row.platform,
  channel: row.channel,
  version: row.version,
  versionCode: row.versionCode,
  minSupportedVersion: row.minSupportedVersion ?? null,
  mandatory: row.mandatory,
  releaseNotes: row.releaseNotes,
  fileName: row.fileName,
  sizeBytes: row.sizeBytes,
  sha256: row.sha256,
  sha512Base64: row.sha512Base64,
  contentType: row.contentType,
  isActive: row.isActive,
  downloadUrl: `/api/v1/updates/download/${row.id}/${encodeURIComponent(row.fileName)}`,
  publishedById: row.publishedById ?? null,
  publishedByName,
  createdAt: toIso(row.createdAt),
});

const sortReleasesDesc = (rows: ClientReleaseDTO[]) =>
  [...rows].sort(
    (a, b) =>
      compareSemver(b.version, a.version) ||
      b.versionCode - a.versionCode ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

const streamRelease = (
  row: typeof clientReleases.$inferSelect,
  request: FastifyRequest,
  reply: FastifyReply,
) =>
  streamS3ToFastifyReply({
    key: row.s3Key,
    request,
    reply,
    fallbackContentType: row.contentType,
    fileName: row.fileName,
    download: true,
    cacheControl: "public, max-age=3600, immutable",
    extraHeaders: { "X-Checksum-SHA256": row.sha256 },
  });

export async function registerUpdateRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/updates/check", async (request, reply) => {
    const { platform, version, build, channel } = parseBody(
      checkQuerySchema,
      request.query ?? {},
      "Invalid update query",
    );
    const rows = await db
      .select({ release: clientReleases, publishedByName: users.displayName })
      .from(clientReleases)
      .leftJoin(users, eq(clientReleases.publishedById, users.id))
      .where(
        and(
          eq(clientReleases.platform, platform),
          eq(clientReleases.channel, channel),
          eq(clientReleases.isActive, true),
        ),
      );
    const latest =
      sortReleasesDesc(
        rows.map((r) => toClientReleaseDto(r.release, r.publishedByName ?? null)),
      )[0] ?? null;
    const cmp = latest ? compareSemver(latest.version, version) : 0;
    const updateAvailable = latest
      ? cmp !== 0
        ? cmp > 0
        : build !== undefined && Number.isFinite(build) && latest.versionCode > build
      : false;
    const mandatory = Boolean(
      updateAvailable &&
        latest &&
        (latest.mandatory ||
          (latest.minSupportedVersion && compareSemver(version, latest.minSupportedVersion) < 0)),
    );
    reply.header("Cache-Control", "no-store");
    return {
      updateAvailable,
      mandatory,
      currentVersion: version,
      ...(build !== undefined ? { currentBuild: build } : {}),
      latest,
    };
  });

  app.get("/api/v1/updates/latest", async (request, reply) => {
    const { channel } = parseBody(latestQuerySchema, request.query ?? {}, "Invalid query");
    const rows = await db
      .select({ release: clientReleases, publishedByName: users.displayName })
      .from(clientReleases)
      .leftJoin(users, eq(clientReleases.publishedById, users.id))
      .where(and(eq(clientReleases.channel, channel), eq(clientReleases.isActive, true)));
    const byPlatform = new Map<ClientReleasePlatform, ClientReleaseDTO[]>();
    for (const r of rows) {
      const dto = toClientReleaseDto(r.release, r.publishedByName ?? null);
      (byPlatform.get(dto.platform) ?? byPlatform.set(dto.platform, []).get(dto.platform)!).push(
        dto,
      );
    }
    return sendJsonWithEtag(
      request,
      reply,
      {
        channel,
        releases: Array.from(byPlatform.values())
          .map((l) => sortReleasesDesc(l)[0]!)
          .filter(Boolean),
      },
      "public, no-cache",
    );
  });

  const handleDownloadById = async (
    idParam: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const id = assertUuid(idParam, 400, "Некорректный ID релиза");
    const [row] = await db.select().from(clientReleases).where(eq(clientReleases.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Релиз не найден");
    if (!row.isActive) {
      const tok = extractBearerToken(request.headers.authorization);
      const auth = tok ? await verifyAuthToken(tok) : null;
      if (auth?.kind !== "user" || auth.role !== "admin")
        throw new HttpError(404, "Релиз снят с публикации");
    }
    return streamRelease(row, request, reply);
  };
  app.get<{ Params: { id: string } }>("/api/v1/updates/download/:id", (req, rep) =>
    handleDownloadById(req.params.id, req, rep),
  );
  app.get<{ Params: { id: string; fileName: string } }>(
    "/api/v1/updates/download/:id/:fileName",
    (req, rep) => handleDownloadById(req.params.id, req, rep),
  );

  async function sendElectronManifest(
    channel: ClientReleaseChannel,
    platform: ClientReleasePlatform,
    reply: FastifyReply,
  ) {
    const rows = await db
      .select({ release: clientReleases, publishedByName: users.displayName })
      .from(clientReleases)
      .leftJoin(users, eq(clientReleases.publishedById, users.id))
      .where(
        and(
          eq(clientReleases.channel, channel),
          eq(clientReleases.platform, platform),
          eq(clientReleases.isActive, true),
        ),
      );
    const latest = sortReleasesDesc(
      rows.map((r) => toClientReleaseDto(r.release, r.publishedByName ?? null)),
    )[0];
    if (!latest) throw new HttpError(404, "Активный релиз не найден");
    const enc = encodeURIComponent(latest.fileName);
    reply.header("Content-Type", "text/yaml; charset=utf-8").header("Cache-Control", "no-store");
    return `version: ${latest.version}\nfiles:\n  - url: ${enc}\n    sha512: ${latest.sha512Base64}\n    size: ${latest.sizeBytes}\npath: ${enc}\nsha512: ${latest.sha512Base64}\nreleaseDate: '${latest.createdAt}'\n`;
  }

  app.get<{ Params: { channel: string } }>(
    "/api/v1/updates/electron/:channel/latest.yml",
    (req, rep) => {
      const channel = parseBody(
        clientReleaseChannelSchema,
        req.params.channel,
        "Invalid update channel",
      );
      return sendElectronManifest(channel, "desktop_win_x64", rep);
    },
  );

  app.get<{ Params: { channel: string }; Querystring: { arch?: string } }>(
    "/api/v1/updates/electron/:channel/latest-mac.yml",
    (req, rep) => {
      const channel = parseBody(
        clientReleaseChannelSchema,
        req.params.channel,
        "Invalid update channel",
      );
      const arch = req.query.arch?.trim().toLowerCase();
      const platform: ClientReleasePlatform =
        !arch || arch === "arm64" || arch === "aarch64"
          ? "desktop_mac_arm64"
          : arch === "x64" || arch === "x86_64"
            ? "desktop_mac_x64"
            : (() => {
                throw new HttpError(400, "Invalid macOS architecture");
              })();
      return sendElectronManifest(channel, platform, rep);
    },
  );

  app.get<{ Params: { channel: string; fileName: string } }>(
    "/api/v1/updates/electron/:channel/:fileName",
    async (request, reply) => {
      const { channel, fileName } = parseBody(
        z.object({ channel: clientReleaseChannelSchema, fileName: z.string().min(1).max(255) }),
        request.params,
        "Invalid electron feed parameters",
      );
      let decoded: string;
      try {
        decoded = decodeURIComponent(fileName);
      } catch {
        throw new HttpError(400, "Invalid file name encoding");
      }
      const [row] = await db
        .select()
        .from(clientReleases)
        .where(
          and(
            eq(clientReleases.channel, channel),
            eq(clientReleases.fileName, sanitizeReleaseFileName(decoded)),
            eq(clientReleases.isActive, true),
          ),
        )
        .orderBy(desc(clientReleases.createdAt))
        .limit(1);
      if (!row) throw new HttpError(404, "Файл релиза не найден");
      return streamRelease(row, request, reply);
    },
  );

  app.get("/api/v1/admin/releases", async (request) => {
    await requireAdmin(request);
    const rows = await db
      .select({ release: clientReleases, publishedByName: users.displayName })
      .from(clientReleases)
      .leftJoin(users, eq(clientReleases.publishedById, users.id))
      .orderBy(desc(clientReleases.createdAt));
    return { releases: rows.map((r) => toClientReleaseDto(r.release, r.publishedByName ?? null)) };
  });

  app.post("/api/v1/admin/releases", async (request, reply) => {
    const auth = await requireAdmin(request);
    if (!request.isMultipart())
      throw new HttpError(400, "Ожидается multipart/form-data запрос с файлом релиза");
    const tmpPath = path.join(os.tmpdir(), `lsm-release-${randomUUID()}.bin`);
    let hasFile = false;
    let rawFilename = "";
    let sizeBytes = 0;
    let sha256 = "";
    let sha512Base64 = "";
    const fields: Record<string, string> = {};
    try {
      for await (const part of request.parts({
        limits: { fileSize: MAX_RELEASE_BYTES, files: 1, fields: 20 },
      })) {
        if (part.type === "field")
          fields[part.fieldname] =
            typeof part.value === "string" ? part.value : String(part.value ?? "");
        else if (part.type === "file") {
          if (hasFile) {
            await part.toBuffer().catch(() => {});
            throw new HttpError(400, "Допускается загрузка только одного файла за раз");
          }
          hasFile = true;
          rawFilename = part.filename || "release.bin";
          const h256 = createHash("sha256");
          const h512 = createHash("sha512");
          await pipeline(
            part.file,
            new Transform({
              transform(c: Buffer, _e, cb) {
                sizeBytes += c.length;
                h256.update(c);
                h512.update(c);
                cb(null, c);
              },
            }),
            fs.createWriteStream(tmpPath),
          );
          if (part.file.truncated)
            throw new HttpError(
              413,
              `Файл превышает максимальный размер ${Math.round(MAX_RELEASE_BYTES / (1024 * 1024))} МБ`,
            );
          sha256 = h256.digest("hex");
          sha512Base64 = h512.digest("base64");
        }
      }
      if (!hasFile || sizeBytes <= 0)
        throw new HttpError(400, "Не передан файл релиза или файл пуст");
      const metaSchema = z.object({
        platform: clientReleasePlatformSchema,
        channel: clientReleaseChannelSchema.default("stable"),
        version: semverStringSchema,
        versionCode: z.coerce.number().int().min(1).default(1),
        minSupportedVersion: semverStringSchema.nullable().optional(),
        mandatory: z
          .union([z.boolean(), z.string()])
          .transform((v) => v === true || v === "true" || v === "1" || v === "on")
          .default(false),
        releaseNotes: z.string().max(10000).default(""),
      });
      const meta = parseBody(
        metaSchema,
        {
          platform: fields.platform,
          channel: fields.channel || "stable",
          version: fields.version,
          versionCode: fields.versionCode || 1,
          minSupportedVersion: fields.minSupportedVersion?.trim() || null,
          mandatory: fields.mandatory ?? false,
          releaseNotes: fields.releaseNotes ?? "",
        },
        "Некорректные метаданные релиза",
      );
      const safeFileName = sanitizeReleaseFileName(rawFilename);
      const ext = path.extname(safeFileName).toLowerCase();
      if (!PLATFORM_EXTS[meta.platform].includes(ext))
        throw new HttpError(
          400,
          `Неподходящее расширение файла (${ext || "без расширения"}) для платформы ${meta.platform}`,
        );

      const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
      const s3Key = `releases/${meta.channel}/${meta.platform}/${meta.version}/${safeFileName}`;
      await uploadStreamToS3({
        key: s3Key,
        body: fs.createReadStream(tmpPath),
        contentLength: sizeBytes,
        contentType,
      });

      const [existing] = await db
        .select()
        .from(clientReleases)
        .where(
          and(
            eq(clientReleases.platform, meta.platform),
            eq(clientReleases.channel, meta.channel),
            eq(clientReleases.version, meta.version),
          ),
        )
        .limit(1);
      const values = {
        ...meta,
        fileName: safeFileName,
        s3Key,
        sizeBytes,
        sha256,
        sha512Base64,
        contentType,
        isActive: true,
        publishedById: auth.sub,
      };
      const saved = existing
        ? (
            await db
              .update(clientReleases)
              .set({ ...values, createdAt: new Date() })
              .where(eq(clientReleases.id, existing.id))
              .returning()
          )[0]!
        : (await db.insert(clientReleases).values(values).returning())[0]!;
      if (existing?.s3Key && existing.s3Key !== s3Key)
        await deleteObjectFromS3(existing.s3Key).catch(() => {});

      await recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "admin.release_published",
        targetType: "client_release",
        targetId: saved.id,
        summary: `Опубликован релиз ${meta.platform} v${meta.version} (${meta.channel})`,
        metadata: {
          platform: meta.platform,
          channel: meta.channel,
          version: meta.version,
          versionCode: meta.versionCode,
          mandatory: meta.mandatory,
          fileName: safeFileName,
          sizeBytes,
          sha256,
        },
        ipAddress: request.ip,
      });
      return reply.code(201).send({ release: toClientReleaseDto(saved, auth.displayName) });
    } catch (err) {
      if (isFileTooLargeError(err))
        throw new HttpError(
          413,
          `Файл превышает максимальный размер ${Math.round(MAX_RELEASE_BYTES / (1024 * 1024))} МБ`,
        );
      throw err;
    } finally {
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
    }
  });

  app.patch<{ Params: { id: string } }>("/api/v1/admin/releases/:id", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 400, "Некорректный ID релиза");
    const data = parseBody(updateClientReleaseSchema, request.body ?? {});
    const updates: Partial<typeof clientReleases.$inferInsert> = {
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(data.mandatory !== undefined ? { mandatory: data.mandatory } : {}),
      ...(data.minSupportedVersion !== undefined
        ? { minSupportedVersion: data.minSupportedVersion }
        : {}),
      ...(data.releaseNotes !== undefined ? { releaseNotes: data.releaseNotes } : {}),
    };
    if (Object.keys(updates).length === 0) throw new HttpError(400, "Нет полей для обновления");
    const [updated] = await db
      .update(clientReleases)
      .set(updates)
      .where(eq(clientReleases.id, id))
      .returning();
    if (!updated) throw new HttpError(404, "Релиз не найден");
    const pub = updated.publishedById
      ? (
          await db
            .select({ displayName: users.displayName })
            .from(users)
            .where(eq(users.id, updated.publishedById))
            .limit(1)
        )[0]
      : undefined;
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.release_updated",
      targetType: "client_release",
      targetId: updated.id,
      summary: `Обновлён релиз ${updated.platform} v${updated.version} (активен: ${updated.isActive ? "да" : "нет"})`,
      metadata: updates,
      ipAddress: request.ip,
    });
    return { release: toClientReleaseDto(updated, pub?.displayName ?? null) };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/admin/releases/:id", async (request) => {
    const auth = await requireAdmin(request);
    const id = assertUuid(request.params.id, 400, "Некорректный ID релиза");
    const [deleted] = await db.delete(clientReleases).where(eq(clientReleases.id, id)).returning();
    if (!deleted) throw new HttpError(404, "Релиз не найден");
    await deleteObjectFromS3(deleted.s3Key).catch(() => {});
    await recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.release_deleted",
      targetType: "client_release",
      targetId: deleted.id,
      summary: `Удалён релиз ${deleted.platform} v${deleted.version} (${deleted.fileName})`,
      metadata: {
        platform: deleted.platform,
        channel: deleted.channel,
        version: deleted.version,
        fileName: deleted.fileName,
      },
      ipAddress: request.ip,
    });
    return { ok: true };
  });
}
