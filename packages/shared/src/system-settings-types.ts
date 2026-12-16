export interface UpdateSystemSettingsInput {
  maxAttachmentMb?: number;
  defaultUserStorageQuotaMb?: number;
  globalStorageQuotaGb?: number;
  allowAudioVideoRecording?: boolean;
  maxRecordingDurationMinutes?: number;
  updateDownloadMaxMbps?: number;
  updateDownloadDuringCallsMaxMbps?: number;
  updateDownloadMaxConcurrent?: number;
  autoDeployBuildMaxCpus?: number;
  dockerBuildCacheKeepGb?: number;
}

export interface SystemSettingsDTO {
  maxAttachmentMb: number;
  defaultUserStorageQuotaMb: number;
  globalStorageQuotaGb: number;
  allowAudioVideoRecording: boolean;
  maxRecordingDurationMinutes: number;
  updateDownloadMaxMbps: number;
  updateDownloadDuringCallsMaxMbps: number;
  updateDownloadMaxConcurrent: number;
  autoDeployBuildMaxCpus: number;
  dockerBuildCacheKeepGb: number;
  updatedAt: string;
}

export interface DeploySettingsDTO {
  autoDeployBuildMaxCpus: number;
  dockerBuildCacheKeepGb: number;
}

export const SYSTEM_SETTINGS_DEFAULTS = {
  maxAttachmentMb: 50,
  defaultUserStorageQuotaMb: 2048,
  globalStorageQuotaGb: 25,
  allowAudioVideoRecording: true,
  maxRecordingDurationMinutes: 180,
  updateDownloadMaxMbps: 12,
  updateDownloadDuringCallsMaxMbps: 4,
  updateDownloadMaxConcurrent: 4,
  autoDeployBuildMaxCpus: 2,
  dockerBuildCacheKeepGb: 8,
} as const;
