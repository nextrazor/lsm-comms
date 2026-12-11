import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { db, pool } from "../src/db/index.js";
import { breakoutSessions } from "../src/db/schema.js";
import { computeAutoDistribution, hasActiveBreakoutSession } from "../src/services/breakout-rooms.js";

after(async () => {
  await pool.end().catch(() => {});
});

test("computeAutoDistribution: evenly distributes 5 participants across 2 rooms (3 and 2) and 6 across 3 rooms (2, 2, 2)", () => {
  const fiveInTwo = computeAutoDistribution(
    ["u1", "u2", "u3", "u4", "u5"],
    ["room-1", "room-2"],
  );
  assert.equal(fiveInTwo.length, 5);
  assert.deepEqual(fiveInTwo, [
    { identity: "u1", roomId: "room-1" },
    { identity: "u2", roomId: "room-2" },
    { identity: "u3", roomId: "room-1" },
    { identity: "u4", roomId: "room-2" },
    { identity: "u5", roomId: "room-1" },
  ]);

  const countsTwo = new Map<string, number>();
  for (const item of fiveInTwo) {
    countsTwo.set(item.roomId, (countsTwo.get(item.roomId) ?? 0) + 1);
  }
  assert.equal(countsTwo.get("room-1"), 3);
  assert.equal(countsTwo.get("room-2"), 2);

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

  const countsThree = new Map<string, number>();
  for (const item of sixInThree) {
    countsThree.set(item.roomId, (countsThree.get(item.roomId) ?? 0) + 1);
  }
  assert.equal(countsThree.get("room-a"), 2);
  assert.equal(countsThree.get("room-b"), 2);
  assert.equal(countsThree.get("room-c"), 2);
});

test("computeAutoDistribution: balances around existingCounts before assigning to fuller rooms", () => {
  const existingCounts = new Map<string, number>([
    ["room-a", 3],
    ["room-b", 0],
  ]);

  const nextThree = computeAutoDistribution(["p1", "p2", "p3"], ["room-a", "room-b"], existingCounts);
  assert.deepEqual(nextThree, [
    { identity: "p1", roomId: "room-b" },
    { identity: "p2", roomId: "room-b" },
    { identity: "p3", roomId: "room-b" },
  ]);

  // Once both rooms reach 3, subsequent participants alternate starting from room-a
  const nextFive = computeAutoDistribution(
    ["p1", "p2", "p3", "p4", "p5"],
    ["room-a", "room-b"],
    existingCounts,
  );
  assert.deepEqual(nextFive, [
    { identity: "p1", roomId: "room-b" },
    { identity: "p2", roomId: "room-b" },
    { identity: "p3", roomId: "room-b" },
    { identity: "p4", roomId: "room-a" },
    { identity: "p5", roomId: "room-b" },
  ]);

  // Negative counts are clamped to 0 and missing keys default to 0
  const clamped = computeAutoDistribution(
    ["x1", "x2"],
    ["room-a", "room-b"],
    new Map([["room-a", -5]]),
  );
  assert.deepEqual(clamped, [
    { identity: "x1", roomId: "room-a" },
    { identity: "x2", roomId: "room-b" },
  ]);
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

  const selectMock = mock.method(db, "select", () => ({
    from(table: unknown) {
      queriedTable = table;
      let rows = nextRows;
      const chain: Record<string, unknown> = {
        where() {
          return chain;
        },
        limit(n: number) {
          queriedLimit = n;
          rows = rows.slice(0, n);
          return chain;
        },
        then(onFulfilled: (val: unknown[]) => unknown, onRejected?: (err: unknown) => unknown) {
          return Promise.resolve(rows).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
  }) as unknown as typeof db.select);
  t.after(() => selectMock.mock.restore());

  nextRows = [{ id: "bo-session-1" }];
  const activeResult = await hasActiveBreakoutSession("call-session-1");
  assert.equal(activeResult, true);
  assert.equal(queriedTable, breakoutSessions);
  assert.equal(queriedLimit, 1);

  queriedTable = null;
  queriedLimit = null;
  nextRows = [];
  const inactiveResult = await hasActiveBreakoutSession("call-session-2");
  assert.equal(inactiveResult, false);
  assert.equal(queriedTable, breakoutSessions);
  assert.equal(queriedLimit, 1);
  assert.equal(selectMock.mock.callCount(), 2);
});
