import { pool } from "./index.js";

/** Idempotently creates system load telemetry tables and indexes on API startup. */
export async function ensureSystemMetricsTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_metric_samples (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sampled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      cpu_usage_pct REAL NOT NULL DEFAULT 0,
      cpu_peak_pct REAL NOT NULL DEFAULT 0,
      load_avg_1m REAL NOT NULL DEFAULT 0,
      load_avg_5m REAL NOT NULL DEFAULT 0,
      load_avg_15m REAL NOT NULL DEFAULT 0,
      ram_total_bytes BIGINT NOT NULL DEFAULT 0,
      ram_used_bytes BIGINT NOT NULL DEFAULT 0,
      ram_usage_pct REAL NOT NULL DEFAULT 0,
      swap_total_bytes BIGINT NOT NULL DEFAULT 0,
      swap_used_bytes BIGINT NOT NULL DEFAULT 0,
      disk_total_bytes BIGINT NOT NULL DEFAULT 0,
      disk_used_bytes BIGINT NOT NULL DEFAULT 0,
      disk_usage_pct REAL NOT NULL DEFAULT 0,
      net_rx_bytes_per_sec BIGINT NOT NULL DEFAULT 0,
      net_tx_bytes_per_sec BIGINT NOT NULL DEFAULT 0,
      net_total_bytes_per_sec BIGINT NOT NULL DEFAULT 0,
      net_peak_bytes_per_sec BIGINT NOT NULL DEFAULT 0,
      online_users INTEGER NOT NULL DEFAULT 0,
      active_sockets INTEGER NOT NULL DEFAULT 0,
      active_rooms INTEGER NOT NULL DEFAULT 0,
      active_participants INTEGER NOT NULL DEFAULT 0,
      active_video_tracks INTEGER NOT NULL DEFAULT 0,
      active_screen_shares INTEGER NOT NULL DEFAULT 0,
      active_recordings INTEGER NOT NULL DEFAULT 0,
      active_ai_sessions INTEGER NOT NULL DEFAULT 0,
      rooms_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
    );
    CREATE INDEX IF NOT EXISTS system_metric_samples_sampled_at_idx
      ON system_metric_samples (sampled_at);

    CREATE TABLE IF NOT EXISTS system_metric_hourly (
      bucket_hour TIMESTAMPTZ PRIMARY KEY,
      sample_count INTEGER NOT NULL DEFAULT 0,
      cpu_avg_pct REAL NOT NULL DEFAULT 0,
      cpu_max_pct REAL NOT NULL DEFAULT 0,
      load_avg_1m_max REAL NOT NULL DEFAULT 0,
      ram_total_bytes BIGINT NOT NULL DEFAULT 0,
      ram_avg_pct REAL NOT NULL DEFAULT 0,
      ram_max_pct REAL NOT NULL DEFAULT 0,
      ram_max_used_bytes BIGINT NOT NULL DEFAULT 0,
      disk_total_bytes BIGINT NOT NULL DEFAULT 0,
      disk_avg_pct REAL NOT NULL DEFAULT 0,
      disk_max_pct REAL NOT NULL DEFAULT 0,
      disk_max_used_bytes BIGINT NOT NULL DEFAULT 0,
      net_rx_avg_bps BIGINT NOT NULL DEFAULT 0,
      net_rx_max_bps BIGINT NOT NULL DEFAULT 0,
      net_tx_avg_bps BIGINT NOT NULL DEFAULT 0,
      net_tx_max_bps BIGINT NOT NULL DEFAULT 0,
      net_total_max_bps BIGINT NOT NULL DEFAULT 0,
      online_users_max INTEGER NOT NULL DEFAULT 0,
      active_rooms_max INTEGER NOT NULL DEFAULT 0,
      active_participants_max INTEGER NOT NULL DEFAULT 0,
      active_video_tracks_max INTEGER NOT NULL DEFAULT 0,
      active_screen_shares_max INTEGER NOT NULL DEFAULT 0,
      active_recordings_max INTEGER NOT NULL DEFAULT 0,
      active_ai_sessions_max INTEGER NOT NULL DEFAULT 0,
      peak_rooms JSONB NOT NULL DEFAULT '[]'::jsonb
    );

    CREATE TABLE IF NOT EXISTS system_load_peaks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      started_at TIMESTAMPTZ NOT NULL,
      ended_at TIMESTAMPTZ NOT NULL,
      peak_at TIMESTAMPTZ NOT NULL,
      metric TEXT NOT NULL,
      severity TEXT NOT NULL,
      peak_value REAL NOT NULL,
      threshold_value REAL NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 60,
      cpu_pct_at_peak REAL NOT NULL DEFAULT 0,
      ram_pct_at_peak REAL NOT NULL DEFAULT 0,
      disk_pct_at_peak REAL NOT NULL DEFAULT 0,
      net_total_bps_at_peak BIGINT NOT NULL DEFAULT 0,
      net_rx_bps_at_peak BIGINT NOT NULL DEFAULT 0,
      net_tx_bps_at_peak BIGINT NOT NULL DEFAULT 0,
      active_rooms_count INTEGER NOT NULL DEFAULT 0,
      active_participants_count INTEGER NOT NULL DEFAULT 0,
      active_video_tracks_count INTEGER NOT NULL DEFAULT 0,
      active_screen_shares_count INTEGER NOT NULL DEFAULT 0,
      active_recordings_count INTEGER NOT NULL DEFAULT 0,
      active_ai_sessions_count INTEGER NOT NULL DEFAULT 0,
      online_users_count INTEGER NOT NULL DEFAULT 0,
      cause_category TEXT NOT NULL,
      summary TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{"rooms":[],"factors":[],"recommendations":[]}'::jsonb
    );
    CREATE INDEX IF NOT EXISTS system_load_peaks_started_at_idx
      ON system_load_peaks (started_at);
    CREATE INDEX IF NOT EXISTS system_load_peaks_metric_ended_idx
      ON system_load_peaks (metric, ended_at);
  `);
}
