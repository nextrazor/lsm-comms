import path from "node:path";
import { type ClientReleaseDTO, type ClientReleasePlatform, compareSemver } from "@lsm/shared";
import { jwtVerify, SignJWT } from "jose";
import type { clientReleases } from "../db/schema.js";
import { toIso } from "./serializers.js";

export const MAX_RELEASE_BYTES = 300 * 1024 * 1024;

export const PLATFORM_EXTS: Record<ClientReleasePlatform, string[]> = {
  desktop_mac_arm64: [".dmg", ".zip"],
  desktop_mac_x64: [".dmg", ".zip"],
  desktop_win_x64: [".exe"],
  desktop_win_portable: [".exe"],
  android_arm64: [".apk"],
  android_universal: [".apk"],
};

export const MIME_BY_EXT: Record<string, string> = {
  ".apk": "application/vnd.android.package-archive",
  ".dmg": "application/x-apple-diskimage",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".zip": "application/zip",
};

/**
 * Strip path traversal and control characters from an uploaded release file name.
 */
export function sanitizeReleaseFileName(raw: string): string {
  return (
    path
      .basename(raw || "release.bin")
      .replace(/[\x00-\x1F\x7F/\\]+/g, "_")
      .replace(/\.\.+/g, ".")
      .trim() || "release.bin"
  );
}

/**
 * Map a `client_releases` DB row and publisher name to the public `ClientReleaseDTO`.
 */
export function toClientReleaseDto(
  row: typeof clientReleases.$inferSelect,
  publishedByName: string | null,
): ClientReleaseDTO {
  return {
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
  };
}

/**
 * Sort release DTOs from newest to oldest by SemVer, build code, and creation timestamp.
 */
export function sortReleasesDesc(rows: ClientReleaseDTO[]): ClientReleaseDTO[] {
  return [...rows].sort(
    (a, b) =>
      compareSemver(b.version, a.version) ||
      b.versionCode - a.versionCode ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/**
 * Resolve ordered candidate platforms for an update check; `android_arm64` falls back to `android_universal`.
 */
export function resolveUpdateCheckPlatforms(
  platform: ClientReleasePlatform,
): ClientReleasePlatform[] {
  return platform === "android_arm64" ? ["android_arm64", "android_universal"] : [platform];
}

function parseBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  const spaceIdx = trimmed.indexOf(" ");
  if (spaceIdx <= 0) return null;
  const scheme = trimmed.slice(0, spaceIdx);
  const token = trimmed.slice(spaceIdx + 1).trim();
  return scheme.toLowerCase() === "bearer" && token ? token : null;
}

/**
 * Mint a short-lived HS256 JWT authorizing deploy-worker release publication.
 */
export async function signDeployReleaseToken(secret: string, ttlSeconds = 300): Promise<string> {
  if (!secret) throw new Error("JWT secret is required to sign deploy release token");
  const exp = Math.floor(Date.now() / 1000) + Math.floor(ttlSeconds);
  return new SignJWT({ kind: "deploy_worker", scope: "releases:publish" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("deploy-worker")
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(secret));
}

/**
 * Verify a Bearer Authorization header carrying a deploy-worker release token.
 */
export async function verifyDeployReleaseToken(
  authHeader: string | undefined,
  secret: string,
): Promise<boolean> {
  const token = parseBearerToken(authHeader);
  if (!token || !secret) return false;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });
    return payload.kind === "deploy_worker" && payload.scope === "releases:publish";
  } catch {
    return false;
  }
}
