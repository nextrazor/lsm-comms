export type DeployBlockingReason =
  | "livekit_active_rooms"
  | "livekit_active_recordings"
  | "livekit_unreachable"
  | "db_active_recordings"
  | "ringing_calls"
  | "waiting_lobby"
  | "active_ai_sessions"
  | "in_memory_active_calls";

export interface DeployReadinessRoomDTO {
  name: string;
  numParticipants: number;
  activeRecording: boolean;
}

export interface DeployReadinessCountsDTO {
  livekitRooms: number;
  livekitParticipants: number;
  livekitRecordings: number;
  activeRecordings: number;
  ringingCalls: number;
  waitingLobby: number;
  activeAiSessions: number;
  inMemoryActiveCalls: number;
}

export interface DeployReadinessDTO {
  safeToDeploy: boolean;
  livekitReachable: boolean;
  blockingReasons: DeployBlockingReason[];
  summary: string;
  counts: DeployReadinessCountsDTO;
  rooms: DeployReadinessRoomDTO[];
  checkedAt: string;
}
