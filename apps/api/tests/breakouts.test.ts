import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { db, pool } from "../src/db/index.js";
import { breakoutSessions } from "../src/db/schema.js";
import {
  computeAutoDistribution,
  hasActiveBreakoutSession,
} from "../src/services/breakout-rooms.js";

after(async () => {
  await pool.end().catch(() => {});
});

function countByRoom(items: Array<{ roomId: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.roomId] = (counts[item.roomId] ?? 0) + 1;
  return counts;
}

test("computeAutoDistribution: evenly distributes 5 participants across 2 rooms (3 and 2) and 6 across 3 rooms (2, 2, 2)", () => {
  const fiveInTwo = computeAutoDistribution(["u1", "u2", "u3", "u4", "u5"], ["room-1", "room-2"]);
  assert.equal(fiveInTwo.length, 5);
  assert.deepEqual(fiveInTwo, [
    { identity: "u1", roomId: "room-1" },
    { identity: "u2", roomId: "room-2" },
    { identity: "u3", roomId: "room-1" },
    { identity: "u4", roomId: "room-2" },
    { identity: "u5", roomId: "room-1" },
  ]);
  assert.deepEqual(countByRoom(fiveInTwo), { "room-1": 3, "room-2": 2 });

  const sixInThree = computeAutoDistribution(
    ["u1", "u2", "u3", "u4", "u5", "u6"],
    ["room-a", "room-b", "room-c"],
  );
  assert.equal(sixInThree.length, 6);
  assert.deepEqual(sixInThree, [
    { identity: "u1", roomId: "room-a" },
    { identity: "u2", roomId: "room-b" },
    { identity: "u3", roomId: "room-c" },
    { identity: "u4", roomId: "room-a" },
    { identity: "u5", roomId: "room-b" },
    { identity: "u6", roomId: "room-c" },
  ]);
  assert.deepEqual(countByRoom(sixInThree), { "room-a": 2, "room-b": 2, "room-c": 2 });
});

test("computeAutoDistribution: balances around existingCounts before assigning to fuller rooms", () => {
  const existing = new Map<string, number>([
    ["room-a", 3],
    ["room-b", 0],
  ]);
  assert.deepEqual(computeAutoDistribution(["p1", "p2", "p3"], ["room-a", "room-b"], existing), [
    { identity: "p1", roomId: "room-b" },
    { identity: "p2", roomId: "room-b" },
    { identity: "p3", roomId: "room-b" },
  ]);
  assert.deepEqual(
    computeAutoDistribution(["p1", "p2", "p3", "p4", "p5"], ["room-a", "room-b"], existing),
    [
      { identity: "p1", roomId: "room-b" },
      { identity: "p2", roomId: "room-b" },
      { identity: "p3", roomId: "room-b" },
      { identity: "p4", roomId: "room-a" },
      { identity: "p5", roomId: "room-b" },
    ],
  );
  assert.deepEqual(
    computeAutoDistribution(["x1", "x2"], ["room-a", "room-b"], new Map([["room-a", -5]])),
    [
      { identity: "x1", roomId: "room-a" },
      { identity: "x2", roomId: "room-b" },
    ],
  );
});

test("computeAutoDistribution: returns empty array when participants or rooms are empty", () => {
  assert.deepEqual(computeAutoDistribution([], ["room-1", "room-2"]), []);
  assert.deepEqual(computeAutoDistribution(["u1", "u2"], []), []);
  assert.deepEqual(computeAutoDistribution([], []), []);
});

test("hasActiveBreakoutSession: queries breakoutSessions and returns boolean based on row presence", async (t) => {
  let nextRows: Array<{ id: string }> = [];
  let queriedTable: unknown = null;
  let queriedLimit: number | null = null;
  const selectMock = mock.method(
    db,
    "select",
    () =>
      ({
        from(table: unknown) {
          queriedTable = table;
          let rows = nextRows;
          const chain: Record<string, unknown> = {
            where: () => chain,
            limit(n: number) {
              queriedLimit = n;
              rows = rows.slice(0, n);
              return chain;
            },
            then: (onF: (v: unknown[]) => unknown, onR?: (e: unknown) => unknown) =>
              Promise.resolve(rows).then(onF, onR),
          };
          return chain;
        },
      }) as unknown as typeof db.select,
  );
  t.after(() => selectMock.mock.restore());

  for (const [rows, sid, expected] of [
    [[{ id: "bo-session-1" }], "call-session-1", true],
    [[], "call-session-2", false],
  ] as const) {
    queriedTable = null;
    queriedLimit = null;
    nextRows = [...rows];
    assert.equal(await hasActiveBreakoutSession(sid), expected);
    assert.equal(queriedTable, breakoutSessions);
    assert.equal(queriedLimit, 1);
  }
  assert.equal(selectMock.mock.callCount(), 2);
});
