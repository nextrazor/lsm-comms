import { eq, sql } from "drizzle-orm";
import type { SystemSettingsDTO, UpdateSystemSettingsInput } from "@lsm/shared";
import { db } from "../db/index.js";
import { attachments, messages, recordings, systemSettings, users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
const SETTINGS_ID = "default";
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
let cachedSettings: { value: SystemSettingsDTO; expiresAt: number } | null = null;

export const invalidateSystemSettingsCache = (): void => { cachedSettings = null; };

const toSettingsDto = (row: typeof systemSettings.$inferSelect): SystemSettingsDTO => ({
  maxAttachmentMb: row.maxAttachmentMb, defaultUserStorageQuotaMb: row.defaultUserStorageQuotaMb,
  globalStorageQuotaGb: row.globalStorageQuotaGb, allowAudioVideoRecording: row.allowAudioVideoRecording,
  maxRecordingDurationMinutes: row.maxRecordingDurationMinutes, updatedAt: toIso(row.updatedAt),
});

export async function getSystemSettings(bypassCache = false): Promise<SystemSettingsDTO> {
  const now = Date.now();
  if (!bypassCache && cachedSettings && cachedSettings.expiresAt > now) return cachedSettings.value;
  let [row] = await db.select().from(systemSettings).where(eq(systemSettings.id, SETTINGS_ID)).limit(1);
  if (!row) {
    const [inserted] = await db.insert(systemSettings).values({ id: SETTINGS_ID }).onConflictDoNothing().returning();
    row = inserted ?? (await db.select().from(systemSettings).where(eq(systemSettings.id, SETTINGS_ID)).limit(1))[0];
  }
  const dto: SystemSettingsDTO = row ? toSettingsDto(row) : {
    maxAttachmentMb: 50, defaultUserStorageQuotaMb: 2048, globalStorageQuotaGb: 25,
    allowAudioVideoRecording: true, maxRecordingDurationMinutes: 180, updatedAt: new Date().toISOString(),
  };
  cachedSettings = { value: dto, expiresAt: now + 5_000 };
  return dto;
}

export async function updateSystemSettings(input: UpdateSystemSettingsInput, updatedById: string): Promise<SystemSettingsDTO> {
  await getSystemSettings(true);
  const updates: Partial<typeof systemSettings.$inferInsert> = {
    updatedById, updatedAt: new Date(),
    ...(input.maxAttachmentMb !== undefined ? { maxAttachmentMb: input.maxAttachmentMb } : {}),
    ...(input.defaultUserStorageQuotaMb !== undefined ? { defaultUserStorageQuotaMb: input.defaultUserStorageQuotaMb } : {}),
    ...(input.globalStorageQuotaGb !== undefined ? { globalStorageQuotaGb: input.globalStorageQuotaGb } : {}),
    ...(input.allowAudioVideoRecording !== undefined ? { allowAudioVideoRecording: input.allowAudioVideoRecording } : {}),
    ...(input.maxRecordingDurationMinutes !== undefined ? { maxRecordingDurationMinutes: input.maxRecordingDurationMinutes } : {}),
  };
  const [updated] = await db.update(systemSettings).set(updates).where(eq(systemSettings.id, SETTINGS_ID)).returning();
  invalidateSystemSettingsCache();
  return updated ? toSettingsDto(updated) : getSystemSettings(true);
}

const sumAttSql = () => sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)::double precision`;
const sumRecSql = () => sql<number>`coalesce(sum(${recordings.sizeBytes}), 0)::double precision`;
const toBytes = (v: unknown) => Math.max(0, Math.round(Number(v ?? 0)));

export async function getGlobalStorageUsage(exec: DbExecutor = db): Promise<{ attachmentsBytes: number; recordingsBytes: number; totalBytes: number }> {
  const [[att], [rec]] = await Promise.all([exec.select({ total: sumAttSql() }).from(attachments), exec.select({ total: sumRecSql() }).from(recordings)]);
  const attachmentsBytes = toBytes(att?.total), recordingsBytes = toBytes(rec?.total);
  return { attachmentsBytes, recordingsBytes, totalBytes: attachmentsBytes + recordingsBytes };
}

export async function getUserStorageUsage(userId: string, exec: DbExecutor = db): Promise<{ attachmentsBytes: number; recordingsBytes: number; totalBytes: number }> {
  const [[att], [rec]] = await Promise.all([
    exec.select({ total: sumAttSql() }).from(attachments).innerJoin(messages, eq(attachments.messageId, messages.id)).where(eq(messages.senderId, userId)),
    exec.select({ total: sumRecSql() }).from(recordings).where(eq(recordings.startedById, userId)),
  ]);
  const attachmentsBytes = toBytes(att?.total), recordingsBytes = toBytes(rec?.total);
  return { attachmentsBytes, recordingsBytes, totalBytes: attachmentsBytes + recordingsBytes };
}

export async function getAllUsersStorageUsage(): Promise<Map<string, { attachmentsBytes: number; recordingsBytes: number; totalBytes: number }>> {
  const [attRows, recRows] = await Promise.all([
    db.select({ userId: messages.senderId, total: sumAttSql() }).from(attachments).innerJoin(messages, eq(attachments.messageId, messages.id)).groupBy(messages.senderId),
    db.select({ userId: recordings.startedById, total: sumRecSql() }).from(recordings).groupBy(recordings.startedById),
  ]);
  const map = new Map<string, { attachmentsBytes: number; recordingsBytes: number; totalBytes: number }>();
  for (const r of attRows) if (r.userId) { const b = toBytes(r.total); map.set(r.userId, { attachmentsBytes: b, recordingsBytes: 0, totalBytes: b }); }
  for (const r of recRows) if (r.userId) {
    const b = toBytes(r.total), prev = map.get(r.userId) ?? { attachmentsBytes: 0, recordingsBytes: 0, totalBytes: 0 };
    map.set(r.userId, { attachmentsBytes: prev.attachmentsBytes, recordingsBytes: b, totalBytes: prev.attachmentsBytes + b });
  }
  return map;
}

async function checkQuotaLimits(exec: DbExecutor, settings: SystemSettingsDTO, userId: string | null, deltaBytes: number, isRecording: boolean): Promise<string | null> {
  const globalUsage = await getGlobalStorageUsage(exec);
  const globalLimit = settings.globalStorageQuotaGb * GB;
  if (isRecording ? globalUsage.totalBytes >= globalLimit : globalUsage.totalBytes + deltaBytes > globalLimit) {
    return isRecording
      ? `Невозможно начать запись: достигнута общая квота хранилища (${settings.globalStorageQuotaGb} ГБ).`
      : `Превышена общая квота хранилища платформы (${settings.globalStorageQuotaGb} ГБ). Обратитесь к администратору.`;
  }
  if (userId) {
    const [[u], userUsage] = await Promise.all([
      exec.select({ storageQuotaMb: users.storageQuotaMb }).from(users).where(eq(users.id, userId)).limit(1),
      getUserStorageUsage(userId, exec),
    ]);
    const quotaMb = u?.storageQuotaMb ?? settings.defaultUserStorageQuotaMb, quotaBytes = quotaMb * MB;
    if (isRecording ? userUsage.totalBytes >= quotaBytes : userUsage.totalBytes + deltaBytes > quotaBytes) {
      return isRecording
        ? `Невозможно начать запись: превышена ваша квота хранилища (${quotaMb} МБ).`
        : `Превышена ваша квота хранилища (${quotaMb} МБ). Удалите старые файлы или обратитесь к администратору.`;
    }
  }
  return null;
}

export async function checkAttachmentUploadQuota(input: { userId: string | null; fileSizes: number[] }): Promise<{ ok: true; settings: SystemSettingsDTO } | { ok: false; status: number; error: string }> {
  const settings = await getSystemSettings(), maxBytes = settings.maxAttachmentMb * MB;
  let batchBytes = 0;
  for (const size of input.fileSizes) {
    if (size > maxBytes) return { ok: false, status: 413, error: `Размер файла превышает установленный администратором лимит (${settings.maxAttachmentMb} МБ)` };
    batchBytes += size;
  }
  const err = await checkQuotaLimits(db, settings, input.userId, batchBytes, false);
  return err ? { ok: false, status: 413, error: err } : { ok: true, settings };
}

export async function assertUploadQuotaInTx(tx: DbExecutor, input: { userId: string | null; batchBytes: number }): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(71829301)`);
  const settings = await getSystemSettings();
  const err = await checkQuotaLimits(tx, settings, input.userId, input.batchBytes, false);
  if (err) throw new HttpError(413, err);
}

export async function checkRecordingQuota(input: { userId: string; mode: "audio_video" | "audio_only" }): Promise<{ ok: true; settings: SystemSettingsDTO } | { ok: false; status: number; error: string }> {
  const settings = await getSystemSettings();
  if (input.mode === "audio_video" && !settings.allowAudioVideoRecording) {
    return { ok: false, status: 403, error: "Видеозапись встреч (audio_video) отключена политикой администратора. Используйте режим «Только звук»." };
  }
  const err = await checkQuotaLimits(db, settings, input.userId, 0, true);
  return err ? { ok: false, status: 413, error: err } : { ok: true, settings };
}
