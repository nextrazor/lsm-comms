import { createHmac, timingSafeEqual } from "node:crypto";
import type { AuthProvider, PublicUser, UserRole } from "@lsm/shared";
import { users } from "../db/schema.js";
import { env } from "../env.js";

export type DetectedAvatarImage = {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  ext: string;
};

export function inspectImageMagicBytes(buf: Buffer): DetectedAvatarImage | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
    return { mimeType: "image/png", ext: ".png" };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    return { mimeType: "image/jpeg", ext: ".jpg" };
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return { mimeType: "image/webp", ext: ".webp" };
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString("ascii") === "GIF87a" ||
      buf.subarray(0, 6).toString("ascii") === "GIF89a")
  )
    return { mimeType: "image/gif", ext: ".gif" };
  return null;
}

const signAvatarVersion = (kind: "user" | "conversation", id: string, version: string): string =>
  createHmac("sha256", env.JWT_SECRET)
    .update(`${kind}:${id}:${version}`)
    .digest("hex")
    .slice(0, 24);

export function buildSignedAvatarUrl(
  kind: "user" | "conversation",
  id: string,
  version: string | number = Date.now(),
): string {
  const v = String(version);
  return `/api/v1/${kind === "user" ? "users" : "conversations"}/${id}/avatar?v=${encodeURIComponent(v)}&sig=${signAvatarVersion(kind, id, v)}`;
}

export function verifyAvatarSignature(
  kind: "user" | "conversation",
  id: string,
  version: string | undefined,
  sig: string | undefined,
): boolean {
  if (!version || !sig) return false;
  const expectedBuf = Buffer.from(signAvatarVersion(kind, id, version), "utf8");
  const actualBuf = Buffer.from(sig, "utf8");
  return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
}

export function ensureSignedAvatarUrl(
  kind: "user" | "conversation",
  id: string,
  rawUrl: string | null | undefined,
  verify = false,
): string | null {
  if (!rawUrl) return null;
  if (!verify && rawUrl.includes("&sig=")) return rawUrl;
  if (!rawUrl.startsWith(`/api/v1/${kind === "user" ? "users" : "conversations"}/${id}/avatar`))
    return rawUrl;
  const p = new URL(rawUrl, "http://localhost");
  const v = p.searchParams.get("v") || "1";
  const sig = p.searchParams.get("sig") || undefined;
  return verifyAvatarSignature(kind, id, v, sig) ? rawUrl : buildSignedAvatarUrl(kind, id, v);
}

export async function backfillLegacyAvatarUrls(): Promise<void> {
  const [{ db }, { conversations }, { and, eq, isNotNull }] = await Promise.all([
    import("../db/index.js"),
    import("../db/schema.js"),
    import("drizzle-orm"),
  ]);
  for (const row of await db
    .select({ id: users.id, avatarUrl: users.avatarUrl })
    .from(users)
    .where(and(isNotNull(users.avatarS3Key), isNotNull(users.avatarUrl)))) {
    const signed = ensureSignedAvatarUrl("user", row.id, row.avatarUrl, true);
    if (signed && signed !== row.avatarUrl)
      await db.update(users).set({ avatarUrl: signed }).where(eq(users.id, row.id));
  }
  for (const row of await db
    .select({ id: conversations.id, avatarUrl: conversations.avatarUrl })
    .from(conversations)
    .where(and(isNotNull(conversations.avatarS3Key), isNotNull(conversations.avatarUrl)))) {
    const signed = ensureSignedAvatarUrl("conversation", row.id, row.avatarUrl, true);
    if (signed && signed !== row.avatarUrl)
      await db.update(conversations).set({ avatarUrl: signed }).where(eq(conversations.id, row.id));
  }
}

export interface PublicUserRow {
  id: string;
  email: string | null;
  displayName: string;
  fullName?: string | null;
  avatarUrl: string | null;
  role: UserRole;
  authProvider: AuthProvider;
  tags?: string[] | null;
  jobTitle?: string | null;
  phone?: string | null;
  address?: string | null;
  bio?: string | null;
  statusText?: string | null;
  statusEmoji?: string | null;
  firstLoginAt?: Date | string | null;
  hasLoggedIn?: boolean;
  hasDesktopApp?: boolean;
  hasMobileApp?: boolean;
}

export const publicUserSelectColumns = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  fullName: users.fullName,
  avatarUrl: users.avatarUrl,
  role: users.role,
  authProvider: users.authProvider,
  tags: users.tags,
  jobTitle: users.jobTitle,
  phone: users.phone,
  address: users.address,
  bio: users.bio,
  statusText: users.statusText,
  statusEmoji: users.statusEmoji,
  firstLoginAt: users.firstLoginAt,
};

export function toPublicUser(row: PublicUserRow): PublicUser {
  const hasLoggedIn =
    row.hasLoggedIn !== undefined
      ? row.hasLoggedIn
      : row.firstLoginAt !== undefined
        ? Boolean(row.firstLoginAt)
        : undefined;
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    fullName: row.fullName ?? null,
    avatarUrl: ensureSignedAvatarUrl("user", row.id, row.avatarUrl),
    role: row.role,
    authProvider: row.authProvider,
    tags: Array.isArray(row.tags) ? row.tags : [],
    jobTitle: row.jobTitle ?? null,
    phone: row.phone ?? null,
    address: row.address ?? null,
    bio: row.bio ?? null,
    statusText: row.statusText ?? null,
    statusEmoji: row.statusEmoji ?? null,
    ...(hasLoggedIn !== undefined ? { hasLoggedIn } : {}),
    ...(row.hasDesktopApp !== undefined ? { hasDesktopApp: row.hasDesktopApp } : {}),
    ...(row.hasMobileApp !== undefined ? { hasMobileApp: row.hasMobileApp } : {}),
  };
}
