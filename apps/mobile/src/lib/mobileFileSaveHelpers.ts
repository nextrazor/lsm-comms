import { stripSensitiveUrlParams } from "./mobileChatTelegramHelpers";

const EXT_MIME_MAP: Record<string, string> = {
  apk: "application/vnd.android.package-archive",
  pdf: "application/pdf",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  xml: "application/xml",
  eml: "message/rfc822",
  ics: "text/calendar",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const GENERIC_MIME_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream", "*/*"]);

export function getFileExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return "";
  return trimmed.slice(dotIdx + 1).toLowerCase();
}

/**
 * Resolves a concrete MIME type for SAF/system save dialogs so Android preserves the file
 * extension (especially `.apk`, which must use `application/vnd.android.package-archive` rather
 * than `text/plain` or `application/octet-stream`).
 */
export function resolveSaveMimeType(fileName: string, providedMimeType?: string | null): string {
  const ext = getFileExtension(fileName);
  if (ext === "apk") {
    return "application/vnd.android.package-archive";
  }
  const normalized = (providedMimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized && !GENERIC_MIME_TYPES.has(normalized)) {
    return normalized;
  }
  return EXT_MIME_MAP[ext] ?? "application/octet-stream";
}

export function sanitizeSaveFileName(fileName: string, fallback = "file"): string {
  const cleaned = fileName
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function sanitizeCacheFileName(fileName: string, fallback = "file"): string {
  const cleaned = (fileName || fallback).replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+/, "");
  return cleaned || fallback;
}

export function computeDownloadPercent(bytesWritten: number, totalBytes: number): number | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  if (!Number.isFinite(bytesWritten) || bytesWritten <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((bytesWritten / totalBytes) * 100)));
}

export function isPickerCancelledError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /cancel/i.test(message);
}

export function sanitizeDownloadError(err: unknown, fallback = "Не удалось загрузить файл"): Error {
  const raw = err instanceof Error ? err.message : fallback;
  const clean = raw.replace(/https?:\/\/\S+/g, (m) => stripSensitiveUrlParams(m));
  return new Error(clean || fallback);
}
