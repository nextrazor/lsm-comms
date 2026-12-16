import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();

export const emojiPacks = pgTable(
  "emoji_packs",
  {
    id: pk(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("emoji_packs_slug_unique").on(t.slug),
    index("emoji_packs_creator_idx").on(t.createdById),
  ],
);

export const emojiPackItems = pgTable(
  "emoji_pack_items",
  {
    id: pk(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => emojiPacks.id, { onDelete: "cascade" }),
    shortcode: text("shortcode").notNull(),
    fallbackEmoji: text("fallback_emoji").notNull().default("🙂"),
    s3Key: text("s3_key").notNull(),
    mimeType: text("mime_type").notNull(),
    isAnimated: boolean("is_animated").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("emoji_pack_items_pack_order_idx").on(t.packId, t.sortOrder, t.createdAt)],
);

export const userEmojiPacks = pgTable(
  "user_emoji_packs",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    packId: uuid("pack_id")
      .notNull()
      .references(() => emojiPacks.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    installedAt: tsNow("installed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.packId] }),
    index("user_emoji_packs_user_pos_idx").on(t.userId, t.position, t.installedAt),
  ],
);
