import { type Readable, Transform, type TransformCallback } from "node:stream";
import { SYSTEM_SETTINGS_DEFAULTS, type SystemSettingsDTO } from "@lsm/shared";
import { getActiveCallSessionCount } from "../realtime/socket.js";
import { evaluateDeployReadiness } from "./deploy-readiness.js";
import { getSystemSettings } from "./quotas.js";

const DEFAULT_SLICE_BYTES = 32 * 1024;
const STATE_CACHE_TTL_MS = 5_000;

let activeUpdateDownloads = 0;
let cachedThrottleLimits: {
  maxMbps: number;
  duringCallsMaxMbps: number;
  fetchedAt: number;
} = {
  maxMbps: SYSTEM_SETTINGS_DEFAULTS.updateDownloadMaxMbps,
  duringCallsMaxMbps: SYSTEM_SETTINGS_DEFAULTS.updateDownloadDuringCallsMaxMbps,
  fetchedAt: 0,
};
let cachedActiveCalls = { active: false, fetchedAt: 0 };
let settingsRefreshInFlight = false;
let callsRefreshInFlight = false;

export function mbpsToBytesPerSec(mbps: number): number {
  if (!Number.isFinite(mbps) || mbps <= 0) return 0;
  return Math.max(1, Math.floor((mbps * 1_000_000) / 8));
}

export function resolveEffectiveDownloadBytesPerSec(input: {
  maxMbps: number;
  duringCallsMaxMbps: number;
  hasActiveCalls: boolean;
}): number {
  const baseMbps = Number.isFinite(input.maxMbps) && input.maxMbps > 0 ? input.maxMbps : 0;
  const callMbps =
    Number.isFinite(input.duringCallsMaxMbps) && input.duringCallsMaxMbps > 0
      ? input.duringCallsMaxMbps
      : 0;

  if (!input.hasActiveCalls) {
    return mbpsToBytesPerSec(baseMbps);
  }
  if (callMbps === 0) {
    return mbpsToBytesPerSec(baseMbps);
  }
  if (baseMbps === 0) {
    return mbpsToBytesPerSec(callMbps);
  }
  return mbpsToBytesPerSec(Math.min(baseMbps, callMbps));
}

export function getActiveUpdateDownloadsCount(): number {
  return activeUpdateDownloads;
}

/**
 * Reserves a concurrent update download slot. Returns an idempotent release function,
 * or `null` when `maxConcurrent > 0` and the server is already at capacity.
 */
export function acquireUpdateDownloadSlot(maxConcurrent: number): (() => void) | null {
  const limit = Number.isFinite(maxConcurrent) ? Math.floor(maxConcurrent) : 0;
  if (limit > 0 && activeUpdateDownloads >= limit) {
    return null;
  }
  activeUpdateDownloads += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeUpdateDownloads = Math.max(0, activeUpdateDownloads - 1);
  };
}

/**
 * Creates a Transform stream that paces throughput according to `getBytesPerSec()`.
 * Returning `0` disables throttling for subsequent chunks. Rate changes take effect mid-stream.
 */
export function createByteRateLimitStream(
  getBytesPerSec: () => number,
  options?: { chunkSizeBytes?: number; nowMs?: () => number },
): Transform {
  const sliceSize = Math.max(1024, Math.floor(options?.chunkSizeBytes ?? DEFAULT_SLICE_BYTES));
  const nowMs = options?.nowMs ?? (() => Date.now());
  let nextAllowedAt = nowMs();
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  return new Transform({
    transform(chunk: Buffer | string, encoding: BufferEncoding, callback: TransformCallback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
      if (buf.length === 0) {
        callback();
        return;
      }

      let offset = 0;
      const emitNextSlice = () => {
        if (this.destroyed) {
          callback();
          return;
        }
        const bps = getBytesPerSec();
        if (!Number.isFinite(bps) || bps <= 0) {
          this.push(offset === 0 ? buf : buf.subarray(offset));
          nextAllowedAt = nowMs();
          callback();
          return;
        }

        const end = Math.min(buf.length, offset + sliceSize);
        const slice = offset === 0 && end === buf.length ? buf : buf.subarray(offset, end);
        offset = end;

        const now = nowMs();
        const sliceDelayMs = (slice.length / bps) * 1000;
        const waitMs = Math.max(0, Math.round(nextAllowedAt - now));
        nextAllowedAt = Math.max(now, nextAllowedAt) + sliceDelayMs;

        const finishSlice = () => {
          pendingTimer = null;
          if (this.destroyed) return;
          this.push(slice);
          if (offset >= buf.length) {
            callback();
          } else {
            emitNextSlice();
          }
        };

        if (waitMs <= 1) {
          finishSlice();
        } else {
          pendingTimer = setTimeout(finishSlice, waitMs);
        }
      };

      emitNextSlice();
    },
    destroy(err, callback) {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      callback(err);
    },
  });
}

function triggerBackgroundRefresh(now: number): void {
  if (!settingsRefreshInFlight && now - cachedThrottleLimits.fetchedAt >= STATE_CACHE_TTL_MS) {
    settingsRefreshInFlight = true;
    void getSystemSettings()
      .then((s) => {
        cachedThrottleLimits = {
          maxMbps: s.updateDownloadMaxMbps,
          duringCallsMaxMbps: s.updateDownloadDuringCallsMaxMbps,
          fetchedAt: Date.now(),
        };
      })
      .catch(() => {
        cachedThrottleLimits.fetchedAt = Date.now();
      })
      .finally(() => {
        settingsRefreshInFlight = false;
      });
  }

  if (!callsRefreshInFlight && now - cachedActiveCalls.fetchedAt >= STATE_CACHE_TTL_MS) {
    callsRefreshInFlight = true;
    void evaluateDeployReadiness()
      .then((res) => {
        cachedActiveCalls = {
          active: !res.safeToDeploy && res.livekitReachable,
          fetchedAt: Date.now(),
        };
      })
      .catch(() => {
        cachedActiveCalls = {
          active: getActiveCallSessionCount() > 0,
          fetchedAt: Date.now(),
        };
      })
      .finally(() => {
        callsRefreshInFlight = false;
      });
  }
}

export function primeUpdateThrottleSettings(
  settings: Pick<SystemSettingsDTO, "updateDownloadMaxMbps" | "updateDownloadDuringCallsMaxMbps">,
): void {
  cachedThrottleLimits = {
    maxMbps: settings.updateDownloadMaxMbps,
    duringCallsMaxMbps: settings.updateDownloadDuringCallsMaxMbps,
    fetchedAt: Date.now(),
  };
  triggerBackgroundRefresh(Date.now());
}

/**
 * Loads update download throttling settings from DB (via 5s cache) and falls back to the
 * last known / default limits if the DB is transiently unreachable.
 */
export async function loadUpdateDownloadPolicy(): Promise<
  Pick<
    SystemSettingsDTO,
    "updateDownloadMaxMbps" | "updateDownloadDuringCallsMaxMbps" | "updateDownloadMaxConcurrent"
  >
> {
  try {
    const settings = await getSystemSettings();
    primeUpdateThrottleSettings(settings);
    return {
      updateDownloadMaxMbps: settings.updateDownloadMaxMbps,
      updateDownloadDuringCallsMaxMbps: settings.updateDownloadDuringCallsMaxMbps,
      updateDownloadMaxConcurrent: settings.updateDownloadMaxConcurrent,
    };
  } catch {
    return {
      updateDownloadMaxMbps: cachedThrottleLimits.maxMbps,
      updateDownloadDuringCallsMaxMbps: cachedThrottleLimits.duringCallsMaxMbps,
      updateDownloadMaxConcurrent: SYSTEM_SETTINGS_DEFAULTS.updateDownloadMaxConcurrent,
    };
  }
}

/**
 * Wraps an S3 Readable body in a live-throttled stream whose speed follows
 * `system_settings` and automatically drops further whenever calls/meetings are active.
 */
export function wrapWithUpdateDownloadThrottle(body: Readable): Readable {
  const throttled = createByteRateLimitStream(() => {
    const now = Date.now();
    triggerBackgroundRefresh(now);
    const hasActiveCalls = getActiveCallSessionCount() > 0 || cachedActiveCalls.active;
    return resolveEffectiveDownloadBytesPerSec({
      maxMbps: cachedThrottleLimits.maxMbps,
      duringCallsMaxMbps: cachedThrottleLimits.duringCallsMaxMbps,
      hasActiveCalls,
    });
  });

  body.on("error", (err) => {
    if (!throttled.destroyed) throttled.destroy(err);
  });
  throttled.on("close", () => {
    if (!body.destroyed) body.destroy();
  });

  return body.pipe(throttled);
}

export function resetUpdateDownloadLimiterForTest(): void {
  activeUpdateDownloads = 0;
  cachedThrottleLimits = {
    maxMbps: SYSTEM_SETTINGS_DEFAULTS.updateDownloadMaxMbps,
    duringCallsMaxMbps: SYSTEM_SETTINGS_DEFAULTS.updateDownloadDuringCallsMaxMbps,
    fetchedAt: 0,
  };
  cachedActiveCalls = { active: false, fetchedAt: 0 };
}
