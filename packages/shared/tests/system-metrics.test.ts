import assert from "node:assert/strict";
import test from "node:test";
import {
  bytesPerSecToMbps,
  createSystemMetricsApiMethods,
  formatNetworkRate,
  formatPeakMetricValue,
  formatSystemBytes,
  formatSystemUptime,
  systemMetricsRangeSchema,
} from "../src/index.js";

test("system-metrics shared formatters handle units and edge cases", () => {
  assert.equal(bytesPerSecToMbps(0), 0);
  assert.equal(bytesPerSecToMbps(1_250_000), 10);
  assert.equal(formatNetworkRate(0), "0 Кбит/с");
  assert.equal(formatNetworkRate(64_000), "512 Кбит/с");
  assert.equal(formatNetworkRate(6_250_000), "50.0 Мбит/с");
  assert.equal(formatNetworkRate(250_000_000), "2.00 Гбит/с");

  assert.equal(formatSystemBytes(0), "0 Б");
  assert.equal(formatSystemBytes(1024 * 1024 * 512), "512 МБ");
  assert.equal(formatSystemBytes(1024 * 1024 * 1024 * 16), "16.0 ГБ");

  assert.equal(formatSystemUptime(45), "1м");
  assert.equal(formatSystemUptime(3600 * 3 + 60 * 15), "3ч 15м");
  assert.equal(formatSystemUptime(86_400 * 5 + 3600 * 2), "5д 2ч");

  assert.equal(formatPeakMetricValue("cpu", 87.46), "87.5%");
  assert.equal(formatPeakMetricValue("network", 48.24), "48.2 Мбит/с");
  assert.equal(formatPeakMetricValue("network", 1250), "1.25 Гбит/с");
});

test("systemMetricsRangeSchema validates supported periods and rejects unknown values", () => {
  for (const valid of ["1h", "24h", "7d", "30d", "90d", "all"] as const) {
    assert.equal(systemMetricsRangeSchema.parse(valid), valid);
  }
  assert.throws(() => systemMetricsRangeSchema.parse("5y"));
  assert.throws(() => systemMetricsRangeSchema.parse(""));
});

test("createSystemMetricsApiMethods sends expected paths and auth tokens", async () => {
  const calls: Array<{ method: string; path: string; token?: string | null }> = [];
  const methods = createSystemMetricsApiMethods({
    get: async <R>(path: string, token?: string | null) => {
      calls.push({ method: "GET", path, token });
      return { analytics: null } as R;
    },
    post: async <R>(path: string, _body?: unknown, token?: string | null) => {
      calls.push({ method: "POST", path, token });
      return { ok: true } as R;
    },
    del: async <R>(path: string, token?: string | null) => {
      calls.push({ method: "DELETE", path, token });
      return { ok: true } as R;
    },
  });

  await methods.getAdminSystemAnalytics("tok-1", "all");
  await methods.sampleAdminSystemMetricsNow("tok-2");
  await methods.clearAdminSystemMetrics("tok-3");

  assert.deepEqual(calls, [
    { method: "GET", path: "/api/v1/admin/system-metrics?range=all", token: "tok-1" },
    { method: "POST", path: "/api/v1/admin/system-metrics/sample", token: "tok-2" },
    { method: "DELETE", path: "/api/v1/admin/system-metrics", token: "tok-3" },
  ]);
});
