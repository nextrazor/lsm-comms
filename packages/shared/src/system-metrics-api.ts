import type {
  SystemAnalyticsDTO,
  SystemLiveSnapshotDTO,
  SystemMetricsRange,
} from "./system-metrics-types.js";

export interface SystemMetricsApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function createSystemMetricsApiMethods(t: SystemMetricsApiTransport) {
  return {
    getAdminSystemAnalytics: (token: string, range: SystemMetricsRange = "24h") =>
      t.get<{ analytics: SystemAnalyticsDTO }>(
        `/api/v1/admin/system-metrics?range=${encodeURIComponent(range)}`,
        token,
      ),
    sampleAdminSystemMetricsNow: (token: string) =>
      t.post<{ ok: boolean; snapshot: SystemLiveSnapshotDTO }>(
        "/api/v1/admin/system-metrics/sample",
        {},
        token,
      ),
    clearAdminSystemMetrics: (token: string) =>
      t.del<{
        ok: boolean;
        deletedSamples: number;
        deletedHourly: number;
        deletedPeaks: number;
      }>("/api/v1/admin/system-metrics", token),
  };
}
