import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWebPathForAppLink,
  buildWhiteboardShareUrl,
  parseAppLink,
} from "../src/deep-links.js";
import {
  buildElementVersionMap,
  compactDeletedElements,
  countVisibleElements,
  diffChangedElements,
  mergeWhiteboardElements,
  shouldIncomingElementWin,
} from "../src/whiteboard-reconcile.js";
import {
  createWhiteboardFolderSchema,
  createWhiteboardSchema,
  moveWhiteboardToFolderSchema,
  shareWhiteboardToChatSchema,
  updateWhiteboardFolderSchema,
  updateWhiteboardSchema,
  whiteboardDeltaPayloadSchema,
} from "../src/whiteboard-schemas.js";
import {
  createStickyNoteElements,
  createWhiteboardTemplateElements,
  WHITEBOARD_TEMPLATES_META,
} from "../src/whiteboard-templates.js";
import {
  computeWhiteboardTrashRetention,
  formatWhiteboardTrashCountdown,
} from "../src/whiteboard-trash.js";
import {
  STICKY_NOTE_COLORS,
  WHITEBOARD_TRASH_RETENTION_DAYS,
  type WhiteboardElementRecord,
} from "../src/whiteboard-types.js";

function makeEl(
  overrides: Partial<WhiteboardElementRecord> & { id: string },
): WhiteboardElementRecord {
  return {
    type: "rectangle",
    version: 1,
    versionNonce: 100,
    isDeleted: false,
    x: 10,
    y: 20,
    width: 120,
    height: 80,
    updated: 1_700_000_000_000,
    ...overrides,
  };
}

test("whiteboard/reconcile: LWW resolution prefers higher version then lower versionNonce", () => {
  const local = makeEl({ id: "a", version: 3, versionNonce: 500 });
  assert.equal(shouldIncomingElementWin(undefined, local), true);
  assert.equal(shouldIncomingElementWin(local, { version: 4, versionNonce: 999 }), true);
  assert.equal(shouldIncomingElementWin(local, { version: 2, versionNonce: 1 }), false);
  assert.equal(shouldIncomingElementWin(local, { version: 3, versionNonce: 200 }), true);
  assert.equal(shouldIncomingElementWin(local, { version: 3, versionNonce: 500 }), false);
  assert.equal(shouldIncomingElementWin(local, { version: 3, versionNonce: 900 }), false);
});

test("whiteboard/reconcile: mergeWhiteboardElements, diff, countVisible, and tombstone compaction", () => {
  const base: WhiteboardElementRecord[] = [
    makeEl({ id: "e1", version: 1, versionNonce: 200, updated: 1_000 }),
    makeEl({ id: "e2", version: 2, versionNonce: 300, isDeleted: true, updated: 1_000 }),
    makeEl({ id: "e3", version: 1, versionNonce: 100, isDeleted: true, updated: 99_900 }),
  ];
  const incoming: WhiteboardElementRecord[] = [
    makeEl({ id: "e1", version: 2, versionNonce: 10, updated: 99_500 }),
    makeEl({ id: "e2", version: 1, versionNonce: 5 }), // stale
    makeEl({ id: "e4", version: 1, versionNonce: 42 }),
  ];

  const { merged, changed } = mergeWhiteboardElements(base, incoming);
  assert.equal(merged.length, 4);
  assert.equal(changed.map((c) => c.id).join(","), "e1,e4");
  assert.equal(merged[0]!.version, 2);
  assert.equal(merged[1]!.isDeleted, true);
  assert.equal(countVisibleElements(merged), 2);

  const versionMap = buildElementVersionMap(base);
  const delta = diffChangedElements(versionMap, merged);
  assert.deepEqual(
    delta.map((d) => d.id),
    ["e1", "e4"],
  );

  const compacted = compactDeletedElements(merged, 100_000, 5_000);
  assert.deepEqual(
    compacted.map((c) => c.id),
    ["e1", "e3", "e4"],
  );
});

test("whiteboard/templates: generates valid elements for sticky notes and all 5 templates", () => {
  assert.ok(STICKY_NOTE_COLORS.length >= 4);
  const sticky = createStickyNoteElements({
    x: 120,
    y: 160,
    text: "Идея",
    idPrefix: "test-sticky",
    now: 1_700_000_000_000,
  });
  assert.equal(sticky.length, 2);
  assert.equal(sticky[0]!.type, "rectangle");
  assert.equal(sticky[1]!.type, "text");

  const metaIds = WHITEBOARD_TEMPLATES_META.map((m) => m.id);
  assert.deepEqual(metaIds, ["blank", "kanban", "retro", "flowchart", "mindmap"]);
  for (const tplId of metaIds) {
    const els = createWhiteboardTemplateElements(tplId, {
      originX: 50,
      originY: 60,
      idPrefix: `tpl-${tplId}`,
      now: 1_700_000_000_000,
    });
    if (tplId === "blank") {
      assert.equal(els.length, 0);
    } else {
      assert.ok(els.length >= 6, `Expected >= 6 elements for ${tplId}`);
      const ids = new Set(els.map((e) => e.id));
      assert.equal(ids.size, els.length, `Duplicate element IDs in template ${tplId}`);
      for (const el of els) {
        assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y));
        assert.equal(el.isDeleted, false);
      }
    }
  }
});

test("whiteboard/schemas & deep-links: validates payloads and parses /b/:slug + section links", () => {
  const validCreate = createWhiteboardSchema.safeParse({
    title: "Спринт 12",
    templateId: "kanban",
    editPolicy: "all_participants",
  });
  assert.equal(validCreate.success, true);

  const badUpdate = updateWhiteboardSchema.safeParse({ title: "   " });
  assert.equal(badUpdate.success, false);

  const badShare = shareWhiteboardToChatSchema.safeParse({ conversationId: "not-a-uuid" });
  assert.equal(badShare.success, false);

  const goodDelta = whiteboardDeltaPayloadSchema.safeParse({
    boardId: "11111111-1111-4111-8111-111111111111",
    elements: [makeEl({ id: "shape-1" })],
  });
  assert.equal(goodDelta.success, true);

  assert.equal(
    buildWhiteboardShareUrl("https://comms.local/", "board-alpha-1"),
    "https://comms.local/b/board-alpha-1",
  );
  const webLink = parseAppLink("https://comms.local/b/board-alpha-1", ["https://comms.local"]);
  assert.deepEqual(webLink, { kind: "whiteboard", slug: "board-alpha-1" });
  assert.equal(buildWebPathForAppLink(webLink!), "/b/board-alpha-1");

  const customLink = parseAppLink("lsmcomms://b/board-alpha-2");
  assert.deepEqual(customLink, { kind: "whiteboard", slug: "board-alpha-2" });

  const sectionLink = parseAppLink("https://comms.local/?openSection=whiteboards", [
    "https://comms.local",
  ]);
  assert.deepEqual(sectionLink, { kind: "section", section: "whiteboards" });
  assert.equal(buildWebPathForAppLink(sectionLink!), "/?openSection=whiteboards");
});

test("whiteboard/trash & folders: validates folder schemas and 30-day trash countdown math", () => {
  assert.equal(WHITEBOARD_TRASH_RETENTION_DAYS, 30);

  const deletedAt = new Date("2026-12-01T12:00:00.000Z");
  const rightNow = computeWhiteboardTrashRetention(deletedAt, new Date("2026-12-01T12:00:01.000Z"));
  assert.equal(rightNow.isExpired, false);
  assert.equal(rightNow.daysRemaining, 30);
  assert.equal(rightNow.purgeAt, "2026-12-31T12:00:00.000Z");

  const oneDayLeft = computeWhiteboardTrashRetention(
    deletedAt,
    new Date("2026-12-31T00:00:00.000Z"),
  );
  assert.equal(oneDayLeft.isExpired, false);
  assert.equal(oneDayLeft.daysRemaining, 1);

  const expiredExact = computeWhiteboardTrashRetention(
    deletedAt,
    new Date("2026-12-31T12:00:00.000Z"),
  );
  assert.equal(expiredExact.isExpired, true);
  assert.equal(expiredExact.daysRemaining, 0);

  const expiredLate = computeWhiteboardTrashRetention(
    deletedAt,
    new Date("2027-01-10T00:00:00.000Z"),
  );
  assert.equal(expiredLate.isExpired, true);
  assert.equal(expiredLate.daysRemaining, 0);

  assert.equal(formatWhiteboardTrashCountdown(0), "Удаление сегодня");
  assert.equal(formatWhiteboardTrashCountdown(1), "Удаление через 1 день");
  assert.equal(formatWhiteboardTrashCountdown(2), "Удаление через 2 дня");
  assert.equal(formatWhiteboardTrashCountdown(4), "Удаление через 4 дня");
  assert.equal(formatWhiteboardTrashCountdown(5), "Удаление через 5 дней");
  assert.equal(formatWhiteboardTrashCountdown(11), "Удаление через 11 дней");
  assert.equal(formatWhiteboardTrashCountdown(21), "Удаление через 21 день");
  assert.equal(formatWhiteboardTrashCountdown(22), "Удаление через 22 дня");
  assert.equal(formatWhiteboardTrashCountdown(30), "Удаление через 30 дней");

  assert.equal(
    createWhiteboardFolderSchema.safeParse({ name: "Проекты Q4", color: "emerald" }).success,
    true,
  );
  assert.equal(createWhiteboardFolderSchema.safeParse({ name: "   " }).success, false);
  assert.equal(
    createWhiteboardFolderSchema.safeParse({ name: "Ок", color: "neon" }).success,
    false,
  );
  assert.equal(
    updateWhiteboardFolderSchema.safeParse({ name: "Архив", sortOrder: 3 }).success,
    true,
  );
  assert.equal(
    moveWhiteboardToFolderSchema.safeParse({
      folderId: "11111111-1111-4111-8111-111111111111",
    }).success,
    true,
  );
  assert.equal(moveWhiteboardToFolderSchema.safeParse({ folderId: null }).success, true);
  assert.equal(moveWhiteboardToFolderSchema.safeParse({ folderId: "bad-id" }).success, false);
});
