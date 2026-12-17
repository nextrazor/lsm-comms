import type { RecordingLayout, RecordingMode } from "@lsm/shared";
import { boolean, integer, jsonb, text, timestamp } from "drizzle-orm/pg-core";

export interface PausedRecordingState {
  mode: RecordingMode;
  layout: RecordingLayout;
  startedById: string | null;
  pausedAt: string;
}

export const pushPrefColumns = () => ({
  notifyMessages: boolean("notify_messages").notNull().default(true),
  notifyCalls: boolean("notify_calls").notNull().default(true),
  notifyMail: boolean("notify_mail").notNull().default(true),
  notifyMeetings: boolean("notify_meetings").notNull().default(true),
  privacyHideContent: boolean("privacy_hide_content").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
});

export const meetingAutomationColumns = () => ({
  autoStartRecording: boolean("auto_start_recording").notNull().default(false),
  autoGenerateSummary: boolean("auto_generate_summary").notNull().default(false),
  sendSummaryByEmail: boolean("send_summary_by_email").notNull().default(false),
  emptyRoomSince: timestamp("empty_room_since", { withTimezone: true }),
  pausedRecordingState: jsonb("paused_recording_state").$type<PausedRecordingState | null>(),
});

export const userAccountStateColumns = () => ({
  isBlocked: boolean("is_blocked").notNull().default(false),
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  blockedReason: text("blocked_reason"),
  firstLoginAt: timestamp("first_login_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

export const systemQuotaAndTagColumns = () => ({
  maxAttachmentMb: integer("max_attachment_mb").notNull().default(50),
  defaultUserStorageQuotaMb: integer("default_user_storage_quota_mb").notNull().default(2048),
  globalStorageQuotaGb: integer("global_storage_quota_gb").notNull().default(25),
  allowAudioVideoRecording: boolean("allow_audio_video_recording").notNull().default(true),
  maxRecordingDurationMinutes: integer("max_recording_duration_minutes").notNull().default(180),
  updateDownloadMaxMbps: integer("update_download_max_mbps").notNull().default(12),
  updateDownloadDuringCallsMaxMbps: integer("update_download_during_calls_max_mbps")
    .notNull()
    .default(4),
  updateDownloadMaxConcurrent: integer("update_download_max_concurrent").notNull().default(4),
  autoDeployBuildMaxCpus: integer("auto_deploy_build_max_cpus").notNull().default(2),
  dockerBuildCacheKeepGb: integer("docker_build_cache_keep_gb").notNull().default(8),
  contactQuickTags: jsonb("contact_quick_tags").$type<string[]>().notNull().default([]),
});
