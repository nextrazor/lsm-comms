import type { AuthProvider, PublicUser, UserRole } from "@lsm/shared";
import { users } from "../db/schema.js";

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
    avatarUrl: row.avatarUrl ?? null,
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
