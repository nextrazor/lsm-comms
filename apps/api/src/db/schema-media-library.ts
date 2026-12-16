import { MEDIA_LIBRARY_KINDS } from "@lsm/shared";
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();

export const mediaLibraryKindEnum = pgEnum("media_library_kind", [...MEDIA_LIBRARY_KINDS]);

export const mediaLibraryItems = pgTable(
  "media_library_items",
  {
    id: pk(),
    kind: mediaLibraryKindEnum("kind").notNull(),
    packName: text("pack_name").notNull().default("Корпоративный"),
    title: text("title").notNull(),
    s3Key: text("s3_key").notNull(),
    mimeType: text("mime_type").notNull(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    /** True while the original uploader keeps the item in their personal library (backwards-compatible default). */
    creatorSaved: boolean("creator_saved").notNull().default(true),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("media_library_items_created_idx").on(t.createdAt),
    index("media_library_items_creator_idx").on(t.createdById),
  ],
);

export const userMediaLibraryItems = pgTable(
  "user_media_library_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => mediaLibraryItems.id, { onDelete: "cascade" }),
    savedAt: tsNow("saved_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.itemId] }),
    index("user_media_library_items_user_saved_idx").on(t.userId, t.savedAt),
  ],
);
