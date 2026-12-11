import { createHmac, timingSafeEqual } from "node:crypto";
import type { AuthProvider, PublicUser, UserRole } from "@lsm/shared";
import { users } from "../db/schema.js";
import { env } from "../env.js";

export type DetectedAvatarImage = {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  ext: string;
};

export function inspectImageMagicBytes(buffer: Buffer): DetectedAvatarImage | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: "image/png", ext: ".png" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: ".jpg" };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: ".webp" };
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") {
      return { mimeType: "image/gif", ext: ".gif" };
    }
  }
  return null;
}

export function signAvatarVersion(
  kind: "user" | "conversation",
  id: string,
  version: string,
): string {
  return createHmac("sha256", env.JWT_SECRET)
    .update(`${kind}:${id}:${version}`)
    .digest("hex")
    .slice(0, 24);
}

export function buildSignedAvatarUrl(
  kind: "user" | "conversation",
  id: string,
  version: string | number = Date.now(),
): string {
  const v = String(version);
  const sig = signAvatarVersion(kind, id, v);
  const resource = kind === "user" ? "users" : "conversations";
  return `/api/v1/${resource}/${id}/avatar?v=${encodeURIComponent(v)}&sig=${sig}`;
}

export function verifyAvatarSignature(
  kind: "user" | "conversation",
  id: string,
  version: string | undefined,
  sig: string | undefined,
): boolean {
  if (!version || !sig) return false;
  const expected = signAvatarVersion(kind, id, version);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(sig, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

export function ensureSignedAvatarUrl(
  kind: "user" | "conversation",
  id: string,
  rawUrl: string | null | undefined,
): string | null {
  if (!rawUrl) return null;
  const resource = kind === "user" ? "users" : "conversations";
  const prefix = `/api/v1/${resource}/${id}/avatar`;
  if (!rawUrl.startsWith(prefix)) return rawUrl;
  const parsed = new URL(rawUrl, "http://localhost");
  const v = parsed.searchParams.get("v") || "1";
  const sig = parsed.searchParams.get("sig") || undefined;
  if (verifyAvatarSignature(kind, id, v, sig)) {
    return rawUrl;
  }
  return buildSignedAvatarUrl(kind, id, v);
}

export async function backfillLegacyAvatarUrls(): Promise<void> {
  const [{ db }, { conversations }, { and, eq, isNotNull }] = await Promise.all([
    import("../db/index.js"),
    import("../db/schema.js"),
    import("drizzle-orm"),
  ]);

  const legacyUsers = await db
    .select({ id: users.id, avatarUrl: users.avatarUrl })
    .from(users)
    .where(and(isNotNull(users.avatarS3Key), isNotNull(users.avatarUrl)));

  for (const row of legacyUsers) {
    const signed = ensureSignedAvatarUrl("user", row.id, row.avatarUrl);
    if (signed && signed !== row.avatarUrl) {
      await db.update(users).set({ avatarUrl: signed }).where(eq(users.id, row.id));
    }
  }

  const legacyConvs = await db
    .select({ id: conversations.id, avatarUrl: conversations.avatarUrl })
    .from(conversations)
    .where(and(isNotNull(conversations.avatarS3Key), isNotNull(conversations.avatarUrl)));

  for (const row of legacyConvs) {
    const signed = ensureSignedAvatarUrl("conversation", row.id, row.avatarUrl);
    if (signed && signed !== row.avatarUrl) {
      await db
        .update(conversations)
        .set({ avatarUrl: signed })
        .where(eq(conversations.id, row.id));
    }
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
};

export function toPublicUser(row: PublicUserRow): PublicUser {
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
  };
}
