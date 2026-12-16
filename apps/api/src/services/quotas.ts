import {
  SYSTEM_SETTINGS_DEFAULTS,
  type SystemSettingsDTO,
  type UpdateSystemSettingsInput,
} from "@lsm/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { attachments, messages, recordings, systemSettings } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
const SETTINGS_ID = "default";
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
let cachedSettings: { value: SystemSettingsDTO; expiresAt: number } | null = null;

const invalidateSystemSettingsCache = (): void => {
  cachedSettings = null;
};

const toSettingsDto = (row: typeof systemSettings.$inferSelect): SystemSettingsDTO => ({
  maxAttachmentMb: row.maxAttachmentMb,
  defaultUserStorageQuotaMb: row.defaultUserStorageQuotaMb,
  globalStorageQuotaGb: row.globalStorageQuotaGb,
  allowAudioVideoRecording: row.allowAudioVideoRecording,
  maxRecordingDurationMinutes: row.maxRecordingDurationMinutes,
  updateDownloadMaxMbps: row.updateDownloadMaxMbps,
  updateDownloadDuringCallsMaxMbps: row.updateDownloadDuringCallsMaxMbps,
  updateDownloadMaxConcurrent: row.updateDownloadMaxConcurrent,
  autoDeployBuildMaxCpus: row.autoDeployBuildMaxCpus,
  dockerBuildCacheKeepGb: row.dockerBuildCacheKeepGb,
  updatedAt: toIso(row.updatedAt),
});

export async function getSystemSettings(bypassCache = false): Promise<SystemSettingsDTO> {
  const now = Date.now();
  if (!bypassCache && cachedSettings && cachedSettings.expiresAt > now) return cachedSettings.value;
  let [row] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.id, SETTINGS_ID))
    .limit(1);
  if (!row) {
    const [inserted] = await db
      .insert(systemSettings)
      .values({ id: SETTINGS_ID })
      .onConflictDoNothing()
      .returning();
    row =
      inserted ??
      (
        await db.select().from(systemSettings).where(eq(systemSettings.id, SETTINGS_ID)).limit(1)
      )[0];
  }
  const dto: SystemSettingsDTO = row
    ? toSettingsDto(row)
    : {
        ...SYSTEM_SETTINGS_DEFAULTS,
        updatedAt: new Date().toISOString(),
      };
  cachedSettings = { value: dto, expiresAt: now + 5_000 };
  return dto;
}

export async function updateSystemSettings(
  input: UpdateSystemSettingsInput,
  updatedById: string,
): Promise<SystemSettingsDTO> {
  await getSystemSettings(true);
  const updates: Partial<typeof systemSettings.$inferInsert> = {
    updatedById,
    updatedAt: new Date(),
    ...(input.maxAttachmentMb !== undefined ? { maxAttachmentMb: input.maxAttachmentMb } : {}),
    ...(input.defaultUserStorageQuotaMb !== undefined
      ? { defaultUserStorageQuotaMb: input.defaultUserStorageQuotaMb }
      : {}),
    ...(input.globalStorageQuotaGb !== undefined
      ? { globalStorageQuotaGb: input.globalStorageQuotaGb }
      : {}),
    ...(input.allowAudioVideoRecording !== undefined
      ? { allowAudioVideoRecording: input.allowAudioVideoRecording }
      : {}),
    ...(input.maxRecordingDurationMinutes !== undefined
      ? { maxRecordingDurationMinutes: input.maxRecordingDurationMinutes }
      : {}),
    ...(input.updateDownloadMaxMbps !== undefined
      ? { updateDownloadMaxMbps: input.updateDownloadMaxMbps }
      : {}),
    ...(input.updateDownloadDuringCallsMaxMbps !== undefined
      ? { updateDownloadDuringCallsMaxMbps: input.updateDownloadDuringCallsMaxMbps }
      : {}),
    ...(input.updateDownloadMaxConcurrent !== undefined
      ? { updateDownloadMaxConcurrent: input.updateDownloadMaxConcurrent }
      : {}),
    ...(input.autoDeployBuildMaxCpus !== undefined
      ? { autoDeployBuildMaxCpus: input.autoDeployBuildMaxCpus }
      : {}),
    ...(input.dockerBuildCacheKeepGb !== undefined
      ? { dockerBuildCacheKeepGb: input.dockerBuildCacheKeepGb }
      : {}),
  };
  const [updated] = await db
    .update(systemSettings)
    .set(updates)
    .where(eq(systemSettings.id, SETTINGS_ID))
    .returning();
  invalidateSystemSettingsCache();
  return updated ? toSettingsDto(updated) : getSystemSettings(true);
}

const sumAttSql = () => sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)::double precision`;
const sumRecSql = () => sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::double precision`;
const toBytes = (v: unknown) => Math.max(0, Math.round(Number(v ?? 0)));
const GLOBAL_USAGE_TTL_MS = 10_000;
let cachedGlobalUsage: {
  attachmentsBytes: number;
  recordingsBytes: number;
  totalBytes: number;
  expiresAt: number;
} | null = null;

export function invalidateGlobalStorageUsageCache(): void {
  cachedGlobalUsage = null;
}

export function adjustGlobalStorageUsageCache(
  deltaAttachmentsBytes: number,
  deltaRecordingsBytes = 0,
): void {
  if (!cachedGlobalUsage) return;
  const attachmentsBytes = Math.max(
    0,
    cachedGlobalUsage.attachmentsBytes + Math.round(deltaAttachmentsBytes),
  );
  const recordingsBytes = Math.max(
    0,
    cachedGlobalUsage.recordingsBytes + Math.round(deltaRecordingsBytes),
  );
  cachedGlobalUsage = {
    attachmentsBytes,
    recordingsBytes,
    totalBytes: attachmentsBytes + recordingsBytes,
    expiresAt: cachedGlobalUsage.expiresAt,
  };
}

export async function getGlobalStorageUsage(
  exec: DbExecutor = db,
  bypassCache = false,
): Promise<{ attachmentsBytes: number; recordingsBytes: number; totalBytes: number }> {
  const now = Date.now();
  if (!bypassCache && cachedGlobalUsage && cachedGlobalUsage.expiresAt > now) {
    return {
      attachmentsBytes: cachedGlobalUsage.attachmentsBytes,
      recordingsBytes: cachedGlobalUsage.recordingsBytes,
      totalBytes: cachedGlobalUsage.totalBytes,
    };
  }
  const res = await exec.execute(
    sql`SELECT (SELECT coalesce(sum(size_bytes), 0)::double precision FROM attachments) AS att, (SELECT coalesce(sum(size_bytes), 0)::double precision FROM recordings) AS rec`,
  );
  const row = (res.rows[0] ?? {}) as { att?: unknown; rec?: unknown };
  const attachmentsBytes = toBytes(row.att);
  const recordingsBytes = toBytes(row.rec);
  const totalBytes = attachmentsBytes + recordingsBytes;
  cachedGlobalUsage = {
    attachmentsBytes,
    recordingsBytes,
    totalBytes,
    expiresAt: now + GLOBAL_USAGE_TTL_MS,
  };
  return { attachmentsBytes, recordingsBytes, totalBytes };
}

export async function getUserStorageUsage(
  userId: string,
  exec: DbExecutor = db,
): Promise<{ attachmentsBytes: number; recordingsBytes: number; totalBytes: number }> {
  const res = await exec.execute(
    sql`SELECT (SELECT coalesce(sum(a.size_bytes), 0)::double precision FROM attachments a INNER JOIN messages m ON a.message_id = m.id WHERE m.sender_id = ${userId}) AS att, (SELECT coalesce(sum(r.size_bytes), 0)::double precision FROM recordings r WHERE r.started_by_id = ${userId}) AS rec`,
  );
  const row = (res.rows[0] ?? {}) as { att?: unknown; rec?: unknown };
  const attachmentsBytes = toBytes(row.att);
  const recordingsBytes = toBytes(row.rec);
  return { attachmentsBytes, recordingsBytes, totalBytes: attachmentsBytes + recordingsBytes };
}

export async function getAllUsersStorageUsage(
  userIds?: string[],
): Promise<Map<string, { attachmentsBytes: number; recordingsBytes: number; totalBytes: number }>> {
  const map = new Map<
    string,
    { attachmentsBytes: number; recordingsBytes: number; totalBytes: number }
  >();
  if (userIds && userIds.length === 0) return map;
  const attBase = db
    .select({ userId: messages.senderId, total: sumAttSql() })
    .from(attachments)
    .innerJoin(messages, eq(attachments.messageId, messages.id));
  const recBase = db
    .select({ userId: recordings.startedById, total: sumRecSql() })
    .from(recordings);
  const [attRows, recRows] = await Promise.all([
    (userIds ? attBase.where(inArray(messages.senderId, userIds)) : attBase).groupBy(
      messages.senderId,
    ),
    (userIds ? recBase.where(inArray(recordings.startedById, userIds)) : recBase).groupBy(
      recordings.startedById,
    ),
  ]);
  for (const r of attRows)
    if (r.userId) {
      const b = toBytes(r.total);
      map.set(r.userId, { attachmentsBytes: b, recordingsBytes: 0, totalBytes: b });
    }
  for (const r of recRows)
    if (r.userId) {
      const b = toBytes(r.total);
      const prev = map.get(r.userId) ?? { attachmentsBytes: 0, recordingsBytes: 0, totalBytes: 0 };
      map.set(r.userId, {
        attachmentsBytes: prev.attachmentsBytes,
        recordingsBytes: b,
        totalBytes: prev.attachmentsBytes + b,
      });
    }
  return map;
}

async function checkQuotaLimits(
  exec: DbExecutor,
  settings: SystemSettingsDTO,
  userId: string | null,
  deltaBytes: number,
  isRecording: boolean,
  inTx = false,
): Promise<string | null> {
  const globalLimit = settings.globalStorageQuotaGb * GB;
  let globalUsage = await getGlobalStorageUsage(exec);
  if (inTx && globalUsage.totalBytes + deltaBytes > globalLimit * 0.9) {
    globalUsage = await getGlobalStorageUsage(exec, true);
  }
  if (
    isRecording
      ? globalUsage.totalBytes >= globalLimit
      : globalUsage.totalBytes + deltaBytes > globalLimit
  ) {
    return isRecording
      ? `Невозможно начать запись: достигнута общая квота хранилища (${settings.globalStorageQuotaGb} ГБ).`
      : `Превышена общая квота хранилища платформы (${settings.globalStorageQuotaGb} ГБ). Обратитесь к администратору.`;
  }
  if (userId) {
    const res = await exec.execute(
      sql`SELECT (SELECT storage_quota_mb FROM users WHERE id = ${userId}) AS quota_mb, (SELECT coalesce(sum(a.size_bytes), 0)::double precision FROM attachments a INNER JOIN messages m ON a.message_id = m.id WHERE m.sender_id = ${userId}) AS att, (SELECT coalesce(sum(r.size_bytes), 0)::double precision FROM recordings r WHERE r.started_by_id = ${userId}) AS rec`,
    );
    const row = (res.rows[0] ?? {}) as { quota_mb?: number | null; att?: unknown; rec?: unknown };
    const quotaMb = row.quota_mb ?? settings.defaultUserStorageQuotaMb;
    const quotaBytes = quotaMb * MB;
    const totalUserBytes = toBytes(row.att) + toBytes(row.rec);
    if (isRecording ? totalUserBytes >= quotaBytes : totalUserBytes + deltaBytes > quotaBytes) {
      return isRecording
        ? `Невозможно начать запись: превышена ваша квота хранилища (${quotaMb} МБ).`
        : `Превышена ваша квота хранилища (${quotaMb} МБ). Удалите старые файлы или обратитесь к администратору.`;
    }
  }
  return null;
}

export async function checkAttachmentUploadQuota(input: {
  userId: string | null;
  fileSizes: number[];
}): Promise<
  { ok: true; settings: SystemSettingsDTO } | { ok: false; status: number; error: string }
> {
  const settings = await getSystemSettings();
  const maxBytes = settings.maxAttachmentMb * MB;
  let batchBytes = 0;
  for (const size of input.fileSizes) {
    if (size > maxBytes)
      return {
        ok: false,
        status: 413,
        error: `Размер файла превышает установленный администратором лимит (${settings.maxAttachmentMb} МБ)`,
      };
    batchBytes += size;
  }
  const err = await checkQuotaLimits(db, settings, input.userId, batchBytes, false);
  return err ? { ok: false, status: 413, error: err } : { ok: true, settings };
}

export async function assertUploadQuotaInTx(
  tx: DbExecutor,
  input: { userId: string | null; batchBytes: number },
): Promise<void> {
  const settings = await getSystemSettings();
  const cachedGlobal = await getGlobalStorageUsage(tx);
  if (cachedGlobal.totalBytes + input.batchBytes > settings.globalStorageQuotaGb * GB * 0.9) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(71829301)`);
  } else if (input.userId) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${input.userId}))`);
  } else {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(71829302)`);
  }
  const err = await checkQuotaLimits(tx, settings, input.userId, input.batchBytes, false, true);
  if (err) throw new HttpError(413, err);
}

export async function checkRecordingQuota(input: {
  userId: string;
  mode: "audio_video" | "audio_only";
}): Promise<
  { ok: true; settings: SystemSettingsDTO } | { ok: false; status: number; error: string }
> {
  const settings = await getSystemSettings();
  if (input.mode === "audio_video" && !settings.allowAudioVideoRecording) {
    return {
      ok: false,
      status: 403,
      error:
        "Видеозапись встреч (audio_video) отключена политикой администратора. Используйте режим «Только звук».",
    };
  }
  const err = await checkQuotaLimits(db, settings, input.userId, 0, true);
  return err ? { ok: false, status: 413, error: err } : { ok: true, settings };
}
