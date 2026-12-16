import assert from "node:assert/strict";
import test from "node:test";
import {
  createWebAutoUpdater,
  isChunkLoadError,
  type WebAutoUpdaterStorage,
  type WebUpdateState,
} from "../src/lib/webAutoUpdater.js";

function createMemoryStorage(): WebAutoUpdaterStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}
const makeJsonResponse = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("webAutoUpdater: no-op when remote buildId matches currentBuildId", async () => {
  const states: WebUpdateState[] = [];
  let clearCount = 0;
  let reloadCount = 0;
  const updater = createWebAutoUpdater({
    currentBuildId: "0.1.0-abc-1",
    reloadDelayMs: 0,
    storageImpl: createMemoryStorage(),
    fetchImpl: async () =>
      makeJsonResponse({
        buildId: "0.1.0-abc-1",
        version: "0.1.0",
        builtAt: "2026-12-11T10:00:00.000Z",
      }),
    clearCachesImpl: async () => {
      clearCount += 1;
      return 1;
    },
    reloadImpl: () => {
      reloadCount += 1;
    },
    onStateChange: (s) => states.push(s),
  });
  assert.equal(await updater.checkForUpdate({ force: true }), false);
  assert.equal(clearCount, 0);
  assert.equal(reloadCount, 0);
  assert.equal(updater.getState().status, "idle");
  assert.ok(states.some((s) => s.status === "checking"));
});

test("webAutoUpdater: clears caches and reloads automatically when new buildId is detected while idle", async () => {
  const events: string[] = [];
  let fetchedUrl = "";
  const updater = createWebAutoUpdater({
    currentBuildId: "0.1.0-old-1",
    reloadDelayMs: 0,
    storageImpl: createMemoryStorage(),
    fetchImpl: async (input) => {
      fetchedUrl = String(input);
      return makeJsonResponse({
        buildId: "0.1.0-new-2",
        version: "0.1.1",
        builtAt: "2026-12-11T11:00:00.000Z",
      });
    },
    clearCachesImpl: async () => {
      events.push("clearCaches");
      return 2;
    },
    reloadImpl: () => {
      events.push("reload");
    },
  });
  const found = await updater.checkForUpdate({ force: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(found, true);
  assert.match(fetchedUrl, /^\/version\.json\?t=\d+$/);
  assert.deepEqual(events, ["clearCaches", "reload"]);
  assert.equal(updater.getState().status, "updating");
  assert.equal(updater.getState().latestBuildId, "0.1.0-new-2");
});

test("webAutoUpdater: defers reload during active call and applies automatically when call ends", async () => {
  let busy = true;
  const events: string[] = [];
  const updater = createWebAutoUpdater({
    currentBuildId: "0.1.0-old-1",
    reloadDelayMs: 0,
    isBusy: () => busy,
    storageImpl: createMemoryStorage(),
    fetchImpl: async () =>
      makeJsonResponse({
        buildId: "0.1.0-new-3",
        version: "0.1.2",
        builtAt: "2026-12-11T12:00:00.000Z",
      }),
    clearCachesImpl: async () => {
      events.push("clearCaches");
      return 1;
    },
    reloadImpl: () => {
      events.push("reload");
    },
  });
  assert.equal(await updater.checkForUpdate({ force: true }), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(updater.getState().status, "deferred");
  assert.deepEqual(events, []);
  busy = false;
  updater.notifyBusyChanged(false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(updater.getState().status, "updating");
  assert.deepEqual(events, ["clearCaches", "reload"]);
});

test("webAutoUpdater: prevents infinite reload loops for the same target buildId within cooldown", async () => {
  let now = 1_000_000;
  let reloads = 0;
  const storage = createMemoryStorage();
  const makeInst = () =>
    createWebAutoUpdater({
      currentBuildId: "build-1",
      reloadDelayMs: 0,
      reloadLoopCooldownMs: 60_000,
      storageImpl: storage,
      nowImpl: () => now,
      fetchImpl: async () =>
        makeJsonResponse({ buildId: "build-2", version: "0.1.0", builtAt: "2026-12-11T12:00:00Z" }),
      clearCachesImpl: async () => 1,
      reloadImpl: () => {
        reloads += 1;
      },
    });
  await makeInst().checkForUpdate({ force: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reloads, 1);

  now += 5_000;
  const second = makeInst();
  await second.checkForUpdate({ force: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reloads, 1);
  assert.equal(second.getState().status, "loop_blocked");
  await second.applyUpdateNow({ immediate: true, bypassLoopGuard: true });
  assert.equal(reloads, 2);
});

test("webAutoUpdater: throttles non-forced checks within minCheckGapMs", async () => {
  let now = 500_000;
  let fetchCalls = 0;
  const updater = createWebAutoUpdater({
    currentBuildId: "build-1",
    minCheckGapMs: 15_000,
    storageImpl: createMemoryStorage(),
    nowImpl: () => now,
    fetchImpl: async () => {
      fetchCalls += 1;
      return makeJsonResponse({ buildId: "build-1", version: "0.1.0", builtAt: "" });
    },
  });
  await updater.checkForUpdate();
  assert.equal(fetchCalls, 1);
  now += 5_000;
  await updater.checkForUpdate();
  assert.equal(fetchCalls, 1);
  now += 11_000;
  await updater.checkForUpdate();
  assert.equal(fetchCalls, 2);
});

test("isChunkLoadError: classifies Vite and browser dynamic import failures", () => {
  assert.equal(
    isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/Foo.js")),
    true,
  );
  assert.equal(isChunkLoadError("Importing a module script failed."), true);
  assert.equal(isChunkLoadError(new Error("Loading chunk 42 failed")), true);
  assert.equal(isChunkLoadError(new Error("Network timeout on /api/v1/chats")), false);
  assert.equal(isChunkLoadError(null), false);
});

test("webAutoUpdater: cancels scheduled reload timer if call starts before reload fires and resumes after call ends", async () => {
  let busy = false;
  let reloads = 0;
  let scheduledFn: (() => void) | null = null;
  let clearedCount = 0;

  const updater = createWebAutoUpdater({
    currentBuildId: "build-old",
    reloadDelayMs: 1_200,
    isBusy: () => busy,
    storageImpl: createMemoryStorage(),
    fetchImpl: async () =>
      makeJsonResponse({ buildId: "build-new", version: "0.2.0", builtAt: "" }),
    clearCachesImpl: async () => 1,
    reloadImpl: () => {
      reloads += 1;
    },
    setTimeoutImpl: (cb) => {
      scheduledFn = cb;
      return 42 as unknown as ReturnType<typeof globalThis.setTimeout>;
    },
    clearTimeoutImpl: () => {
      clearedCount += 1;
      scheduledFn = null;
    },
  });

  assert.equal(await updater.checkForUpdate({ force: true }), true);
  assert.equal(updater.getState().status, "updating");
  assert.ok(scheduledFn !== null);

  // User joins a call before the 1200ms reload timer fires
  busy = true;
  updater.notifyBusyChanged(true);
  assert.equal(clearedCount, 1);
  assert.equal(updater.getState().status, "deferred");
  assert.equal(reloads, 0);

  // applyUpdateNow without bypassBusy stays deferred during active call
  await updater.applyUpdateNow({ immediate: true });
  assert.equal(reloads, 0);
  assert.equal(updater.getState().status, "deferred");

  // Call ends -> timer is re-scheduled and executes reload cleanly
  busy = false;
  updater.notifyBusyChanged(false);
  assert.equal(updater.getState().status, "updating");
  assert.ok(scheduledFn !== null);
  (scheduledFn as () => void)();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(reloads, 1);
});
