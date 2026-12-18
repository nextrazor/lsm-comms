import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { pool } from "../src/db/index.js";
import type { GuestTokenPayload, UserTokenPayload } from "../src/services/auth.js";
import {
  DENY_ALL_WHITEBOARD_PERMS,
  evaluateWhiteboardPermissions,
  type WhiteboardRow,
} from "../src/services/whiteboard-access.js";
import {
  addWhiteboardCollaborator,
  applyWhiteboardDelta,
  clearWhiteboardRuntimeForTest,
  getLiveWhiteboardSnapshot,
  getWhiteboardFollowState,
  listWhiteboardCollaborators,
  refreshCollaboratorEditRights,
  removeWhiteboardCollaborator,
  setWhiteboardFollowState,
  stopWhiteboardTimers,
  updateWhiteboardFollowViewport,
} from "../src/services/whiteboard-state.js";
import { computeWhiteboardTrashCutoff } from "../src/services/whiteboard-trash.js";

function makeBoardRow(overrides: Partial<WhiteboardRow> = {}): WhiteboardRow {
  const now = new Date("2026-12-17T10:00:00.000Z");
  return {
    id: "wb-1",
    slug: "wb-slug-1",
    title: "Тестовая доска",
    scope: "standalone",
    ownerId: "user-owner",
    editPolicy: "all_participants",
    accessPolicy: "owner_only",
    elementsJson: [],
    appStateJson: {},
    revision: 0,
    elementCount: 0,
    lastEditedById: null,
    lastEditedByName: null,
    lastEditedAt: null,
    deletedAt: null,
    deletedById: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const ownerActor: UserTokenPayload = {
  kind: "user",
  sub: "user-owner",
  role: "employee",
  displayName: "Владелец",
};

const employeeActor: UserTokenPayload = {
  kind: "user",
  sub: "user-emp",
  role: "employee",
  displayName: "Коллега",
};

const adminActor: UserTokenPayload = {
  kind: "user",
  sub: "user-admin",
  role: "admin",
  displayName: "Админ",
};

const externalActor: UserTokenPayload = {
  kind: "user",
  sub: "user-ext",
  role: "guest",
  displayName: "Внешний пользователь",
};

const guestActor: GuestTokenPayload = {
  kind: "guest",
  sub: "guest-1",
  displayName: "Гость встречи",
  meetingId: "mtg-1",
  conversationId: "conv-1",
  readonly: false,
};

beforeEach(() => {
  clearWhiteboardRuntimeForTest();
});

after(async () => {
  clearWhiteboardRuntimeForTest();
  stopWhiteboardTimers();
  await pool.end().catch(() => {});
});

test("whiteboard/access: enforces standalone owner, admin, employee, external user, and direct-share policies", () => {
  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: ownerActor,
      board: {
        ownerId: "user-owner",
        scope: "standalone",
        editPolicy: "moderators_only",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: null,
    }),
    { canView: true, canEdit: true, canModerate: true, canDelete: true },
  );

  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: employeeActor,
      board: {
        ownerId: "user-owner",
        scope: "standalone",
        editPolicy: "all_participants",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: null,
    }),
    DENY_ALL_WHITEBOARD_PERMS,
  );

  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: employeeActor,
      board: {
        ownerId: "user-owner",
        scope: "standalone",
        editPolicy: "all_participants",
        accessPolicy: "owner_only",
      },
      directShare: { canEdit: true },
      meetingLink: null,
    }),
    { canView: true, canEdit: true, canModerate: false, canDelete: false },
  );

  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: externalActor,
      board: {
        ownerId: "user-owner",
        scope: "standalone",
        editPolicy: "all_participants",
        accessPolicy: "employees",
      },
      directShare: null,
      meetingLink: null,
    }),
    DENY_ALL_WHITEBOARD_PERMS,
  );

  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: adminActor,
      board: {
        ownerId: "user-owner",
        scope: "standalone",
        editPolicy: "moderators_only",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: null,
    }),
    { canView: true, canEdit: true, canModerate: true, canDelete: true },
  );
});

test("whiteboard/access: enforces meeting moderation lock, readonly guests, and strict breakout room isolation", () => {
  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: guestActor,
      board: {
        ownerId: "user-owner",
        scope: "meeting",
        editPolicy: "all_participants",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: {
        meetingId: "mtg-1",
        meetingStatus: "active",
        canViewMeeting: true,
        canModerateMeeting: false,
        breakoutRoomId: null,
        canAccessBreakout: false,
      },
    }),
    { canView: true, canEdit: true, canModerate: false, canDelete: false },
  );

  // Locked to moderators_only -> guest becomes read-only
  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: guestActor,
      board: {
        ownerId: "user-owner",
        scope: "meeting",
        editPolicy: "moderators_only",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: {
        meetingId: "mtg-1",
        meetingStatus: "active",
        canViewMeeting: true,
        canModerateMeeting: false,
        breakoutRoomId: null,
        canAccessBreakout: false,
      },
    }),
    { canView: true, canEdit: false, canModerate: false, canDelete: false },
  );

  // Breakout board accessed outside breakout room -> strictly denied for non-moderators & standalone
  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: employeeActor,
      board: {
        ownerId: "user-owner",
        scope: "breakout",
        editPolicy: "all_participants",
        accessPolicy: "employees",
      },
      directShare: null,
      meetingLink: {
        meetingId: "mtg-1",
        meetingStatus: "active",
        canViewMeeting: true,
        canModerateMeeting: false,
        breakoutRoomId: "room-1",
        canAccessBreakout: false,
      },
    }),
    DENY_ALL_WHITEBOARD_PERMS,
  );

  // Guest in main room trying to request breakout room scope -> denied
  assert.deepEqual(
    evaluateWhiteboardPermissions({
      actor: guestActor,
      board: {
        ownerId: "user-owner",
        scope: "breakout",
        editPolicy: "all_participants",
        accessPolicy: "owner_only",
      },
      directShare: null,
      meetingLink: {
        meetingId: "mtg-1",
        meetingStatus: "active",
        canViewMeeting: true,
        canModerateMeeting: false,
        breakoutRoomId: "room-1",
        canAccessBreakout: true,
      },
      requestedBreakoutRoomId: "room-other",
    }),
    DENY_ALL_WHITEBOARD_PERMS,
  );
});

test("whiteboard/state: manages LWW deltas, collaborators, edit-rights refresh, and follow-me lifecycle", () => {
  const row = makeBoardRow({ id: "wb-runtime-1", revision: 2 });

  const joined1 = addWhiteboardCollaborator(row, {
    socketId: "sock-1",
    userId: "user-owner",
    displayName: "Владелец",
    avatarUrl: null,
    isExternal: false,
    canEdit: true,
  });
  assert.equal(joined1.collaborators.length, 1);
  assert.ok(joined1.collaborators[0]!.color.startsWith("#"));

  addWhiteboardCollaborator(row, {
    socketId: "sock-2",
    userId: "guest-1",
    displayName: "Гость",
    avatarUrl: null,
    isExternal: true,
    canEdit: true,
  });
  assert.equal(listWhiteboardCollaborators("wb-runtime-1").length, 2);

  const delta1 = applyWhiteboardDelta(row, {
    actorUserId: "user-owner",
    actorName: "Владелец",
    elements: [
      {
        id: "rect-1",
        type: "rectangle",
        version: 1,
        versionNonce: 100,
        isDeleted: false,
        x: 10,
        y: 10,
        width: 100,
        height: 80,
      },
    ],
    appState: { viewBackgroundColor: "#111111" },
  });
  assert.equal(delta1.revision, 3);
  assert.equal(delta1.changedElements.length, 1);
  assert.equal(delta1.appStateChanged, true);
  assert.equal(getLiveWhiteboardSnapshot("wb-runtime-1")?.elements.length, 1);

  // Follow-me activation, viewport broadcast, and automatic cleanup on leader disconnect
  const follow = setWhiteboardFollowState("wb-runtime-1", {
    active: true,
    socketId: "sock-1",
    userId: "user-owner",
    displayName: "Владелец",
    viewport: { scrollX: 120, scrollY: -40, zoom: 1.25 },
  });
  assert.equal(follow.active, true);
  assert.equal(follow.leaderUserId, "user-owner");

  const ignoredViewport = updateWhiteboardFollowViewport("wb-runtime-1", "sock-2", {
    scrollX: 999,
    scrollY: 999,
    zoom: 2,
  });
  assert.equal(ignoredViewport, null);

  const updatedViewport = updateWhiteboardFollowViewport("wb-runtime-1", "sock-1", {
    scrollX: 240,
    scrollY: -80,
    zoom: 1.5,
  });
  assert.equal(updatedViewport?.viewport?.zoom, 1.5);
  assert.equal(getWhiteboardFollowState("wb-runtime-1").viewport?.scrollX, 240);

  const refreshed = refreshCollaboratorEditRights("wb-runtime-1", (c) => !c.isExternal);
  assert.equal(refreshed.find((c) => c.socketId === "sock-2")?.canEdit, false);
  assert.equal(refreshed.find((c) => c.socketId === "sock-1")?.canEdit, true);

  const leftLeader = removeWhiteboardCollaborator("wb-runtime-1", "sock-1");
  assert.equal(leftLeader.removed, true);
  assert.equal(leftLeader.followCleared, true);
  assert.equal(leftLeader.followState.active, false);
  assert.equal(leftLeader.collaborators.length, 1);
});

test("whiteboard/trash: computes exact 30-day auto-purge cutoff", () => {
  const now = new Date("2026-12-31T15:30:00.000Z");
  const cutoff = computeWhiteboardTrashCutoff(now);
  assert.equal(cutoff.toISOString(), "2026-12-01T15:30:00.000Z");
  assert.equal(now.getTime() - cutoff.getTime(), 30 * 24 * 60 * 60 * 1000);
});
