import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { updateSystemSettingsSchema } from "@lsm/shared";
import {
  acquireUpdateDownloadSlot,
  createByteRateLimitStream,
  getActiveUpdateDownloadsCount,
  mbpsToBytesPerSec,
  resetUpdateDownloadLimiterForTest,
  resolveEffectiveDownloadBytesPerSec,
} from "../src/services/update-download-limiter.js";

test("mbpsToBytesPerSec converts Mbit/s accurately and clamps invalid/zero values", () => {
  assert.equal(mbpsToBytesPerSec(0), 0);
  assert.equal(mbpsToBytesPerSec(-5), 0);
  assert.equal(mbpsToBytesPerSec(Number.NaN), 0);
  assert.equal(mbpsToBytesPerSec(12), 1_500_000);
  assert.equal(mbpsToBytesPerSec(4), 500_000);
});

test("resolveEffectiveDownloadBytesPerSec enforces stricter limit during active calls", () => {
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 12,
      duringCallsMaxMbps: 4,
      hasActiveCalls: false,
    }),
    1_500_000,
  );
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 12,
      duringCallsMaxMbps: 4,
      hasActiveCalls: true,
    }),
    500_000,
  );
  // Active calls limit = 0 falls back to base limit
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 12,
      duringCallsMaxMbps: 0,
      hasActiveCalls: true,
    }),
    1_500_000,
  );
  // Base limit = 0 (unlimited) still enforces active calls cap during meetings
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 0,
      duringCallsMaxMbps: 4,
      hasActiveCalls: true,
    }),
    500_000,
  );
  // Active calls limit cannot exceed base limit
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 8,
      duringCallsMaxMbps: 20,
      hasActiveCalls: true,
    }),
    1_000_000,
  );
  // Both 0 => unlimited
  assert.equal(
    resolveEffectiveDownloadBytesPerSec({
      maxMbps: 0,
      duringCallsMaxMbps: 0,
      hasActiveCalls: true,
    }),
    0,
  );
});

test("acquireUpdateDownloadSlot enforces concurrency limit and releases idempotently", () => {
  resetUpdateDownloadLimiterForTest();
  assert.equal(getActiveUpdateDownloadsCount(), 0);

  const r1 = acquireUpdateDownloadSlot(2);
  const r2 = acquireUpdateDownloadSlot(2);
  const r3 = acquireUpdateDownloadSlot(2);
  assert.ok(r1);
  assert.ok(r2);
  assert.equal(r3, null);
  assert.equal(getActiveUpdateDownloadsCount(), 2);

  // Double release must not decrement twice
  r1();
  r1();
  assert.equal(getActiveUpdateDownloadsCount(), 1);

  const r4 = acquireUpdateDownloadSlot(2);
  assert.ok(r4);
  assert.equal(getActiveUpdateDownloadsCount(), 2);

  r2();
  r4();
  assert.equal(getActiveUpdateDownloadsCount(), 0);

  // Limit = 0 disables cap
  const unlim1 = acquireUpdateDownloadSlot(0);
  const unlim2 = acquireUpdateDownloadSlot(0);
  assert.ok(unlim1);
  assert.ok(unlim2);
  assert.equal(getActiveUpdateDownloadsCount(), 2);
  unlim1();
  unlim2();
  assert.equal(getActiveUpdateDownloadsCount(), 0);
});

test("createByteRateLimitStream paces throughput and preserves exact payload bytes", async () => {
  const payload = Buffer.alloc(48 * 1024, 0x5a);
  // 256 KB/s => 48 KB across 8 KB slices (6 slices; first immediate, 5 intervals of ~31.25ms => ~156ms)
  const throttle = createByteRateLimitStream(() => 256 * 1024, { chunkSizeBytes: 8 * 1024 });
  const started = Date.now();
  const chunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    const src = Readable.from([payload]);
    src.pipe(throttle);
    throttle.on("data", (c: Buffer) => chunks.push(c));
    throttle.on("error", reject);
    throttle.on("end", resolve);
  });

  const elapsedMs = Date.now() - started;
  const received = Buffer.concat(chunks);
  assert.equal(received.length, payload.length);
  assert.ok(received.equals(payload));
  assert.ok(elapsedMs >= 110, `expected throttled stream >= 110ms, got ${elapsedMs}ms`);
});

test("createByteRateLimitStream passes through immediately when limit is 0", async () => {
  const payload = Buffer.alloc(64 * 1024, 0x33);
  const throttle = createByteRateLimitStream(() => 0, { chunkSizeBytes: 8 * 1024 });
  const started = Date.now();
  const chunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    Readable.from([payload])
      .pipe(throttle)
      .on("data", (c: Buffer) => chunks.push(c))
      .on("error", reject)
      .on("end", resolve);
  });

  const elapsedMs = Date.now() - started;
  assert.equal(Buffer.concat(chunks).length, payload.length);
  assert.ok(elapsedMs < 100, `expected unlimited stream < 100ms, got ${elapsedMs}ms`);
});

test("createByteRateLimitStream cancels pending timer cleanly when destroyed mid-stream", async () => {
  const payload = Buffer.alloc(32 * 1024, 0x77);
  // Very slow rate (8 KB/s => 1s per 8 KB slice)
  const throttle = createByteRateLimitStream(() => 8 * 1024, { chunkSizeBytes: 8 * 1024 });
  let gotFirstChunk = false;

  await new Promise<void>((resolve) => {
    throttle.on("data", () => {
      if (!gotFirstChunk) {
        gotFirstChunk = true;
        throttle.destroy();
      }
    });
    throttle.on("close", () => resolve());
    throttle.write(payload);
  });

  assert.equal(gotFirstChunk, true);
  assert.equal(throttle.destroyed, true);
});

test("updateSystemSettingsSchema validates new update throttling and deploy limits", () => {
  const valid = updateSystemSettingsSchema.safeParse({
    updateDownloadMaxMbps: 12,
    updateDownloadDuringCallsMaxMbps: 4,
    updateDownloadMaxConcurrent: 4,
    autoDeployBuildMaxCpus: 2,
    dockerBuildCacheKeepGb: 8,
  });
  assert.equal(valid.success, true);

  const unlimitedValid = updateSystemSettingsSchema.safeParse({
    updateDownloadMaxMbps: 0,
    updateDownloadDuringCallsMaxMbps: 0,
    updateDownloadMaxConcurrent: 0,
  });
  assert.equal(unlimitedValid.success, true);

  const invalidCpus = updateSystemSettingsSchema.safeParse({ autoDeployBuildMaxCpus: 0 });
  assert.equal(invalidCpus.success, false);

  const invalidCache = updateSystemSettingsSchema.safeParse({ dockerBuildCacheKeepGb: 150 });
  assert.equal(invalidCache.success, false);

  const invalidMbps = updateSystemSettingsSchema.safeParse({ updateDownloadMaxMbps: -1 });
  assert.equal(invalidMbps.success, false);
});
