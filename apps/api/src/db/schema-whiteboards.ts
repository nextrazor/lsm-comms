import type {
  WhiteboardAccessPolicy,
  WhiteboardAppStateSnapshot,
  WhiteboardEditPolicy,
  WhiteboardElementRecord,
  WhiteboardFolderColor,
  WhiteboardScope,
} from "@lsm/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { breakoutRooms, callSessions, users } from "./schema.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();

export const whiteboards = pgTable(
  "whiteboards",
  {
    id: pk(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    scope: text("scope").$type<WhiteboardScope>().notNull().default("standalone"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    editPolicy: text("edit_policy")
      .$type<WhiteboardEditPolicy>()
      .notNull()
      .default("all_participants"),
    accessPolicy: text("access_policy")
      .$type<WhiteboardAccessPolicy>()
      .notNull()
      .default("owner_only"),
    elementsJson: jsonb("elements_json").$type<WhiteboardElementRecord[]>().notNull().default([]),
    appStateJson: jsonb("app_state_json").$type<WhiteboardAppStateSnapshot>().notNull().default({}),
    revision: integer("revision").notNull().default(0),
    elementCount: integer("element_count").notNull().default(0),
    lastEditedById: uuid("last_edited_by_id").references(() => users.id, { onDelete: "set null" }),
    lastEditedByName: text("last_edited_by_name"),
    lastEditedAt: ts("last_edited_at"),
    deletedAt: ts("deleted_at"),
    deletedById: uuid("deleted_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("whiteboards_slug_unique").on(t.slug),
    index("whiteboards_owner_updated_idx").on(t.ownerId, t.updatedAt),
    index("whiteboards_scope_updated_idx").on(t.scope, t.updatedAt),
    index("whiteboards_deleted_at_idx").on(t.deletedAt).where(sql`${t.deletedAt} IS NOT NULL`),
  ],
);

export const whiteboardFolders = pgTable(
  "whiteboard_folders",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").$type<WhiteboardFolderColor>().notNull().default("sky"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [index("whiteboard_folders_user_order_idx").on(t.userId, t.sortOrder, t.createdAt)],
);

export const whiteboardFolderItems = pgTable(
  "whiteboard_folder_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    whiteboardId: uuid("whiteboard_id")
      .notNull()
      .references(() => whiteboards.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => whiteboardFolders.id, { onDelete: "cascade" }),
    addedAt: tsNow("added_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.whiteboardId] }),
    index("whiteboard_folder_items_folder_idx").on(t.folderId),
  ],
);

export const meetingWhiteboards = pgTable(
  "meeting_whiteboards",
  {
    id: pk(),
    callSessionId: uuid("call_session_id")
      .notNull()
      .references(() => callSessions.id, { onDelete: "cascade" }),
    breakoutRoomId: uuid("breakout_room_id").references(() => breakoutRooms.id, {
      onDelete: "cascade",
    }),
    whiteboardId: uuid("whiteboard_id")
      .notNull()
      .references(() => whiteboards.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    isActiveOnStage: boolean("is_active_on_stage").notNull().default(false),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("meeting_whiteboards_meeting_board_main_unique")
      .on(t.callSessionId, t.whiteboardId)
      .where(sql`${t.breakoutRoomId} IS NULL`),
    uniqueIndex("meeting_whiteboards_meeting_board_breakout_unique")
      .on(t.callSessionId, t.breakoutRoomId, t.whiteboardId)
      .where(sql`${t.breakoutRoomId} IS NOT NULL`),
    index("meeting_whiteboards_meeting_idx").on(t.callSessionId, t.breakoutRoomId, t.sortOrder),
    index("meeting_whiteboards_board_idx").on(t.whiteboardId),
  ],
);

export const whiteboardShares = pgTable(
  "whiteboard_shares",
  {
    id: pk(),
    whiteboardId: uuid("whiteboard_id")
      .notNull()
      .references(() => whiteboards.id, { onDelete: "cascade" }),
    targetType: text("target_type").$type<"user" | "conversation">().notNull(),
    targetId: uuid("target_id").notNull(),
    canEdit: boolean("can_edit").notNull().default(true),
    grantedById: uuid("granted_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("whiteboard_shares_board_target_unique").on(
      t.whiteboardId,
      t.targetType,
      t.targetId,
    ),
    index("whiteboard_shares_target_idx").on(t.targetType, t.targetId),
  ],
);

export const whiteboardFiles = pgTable(
  "whiteboard_files",
  {
    id: text("id").notNull(),
    whiteboardId: uuid("whiteboard_id")
      .notNull()
      .references(() => whiteboards.id, { onDelete: "cascade" }),
    s3Key: text("s3_key").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    primaryKey({ columns: [t.whiteboardId, t.id] }),
    index("whiteboard_files_board_idx").on(t.whiteboardId, t.createdAt),
  ],
);
