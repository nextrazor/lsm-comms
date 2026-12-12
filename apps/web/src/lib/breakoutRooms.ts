import { computeEstimatedPerRoom as sharedComputeEstimatedPerRoom } from "@lsm/shared/client";

export {
  canParticipantEnterRoom,
  formatBreakoutCountdown,
  getBreakoutDisplayTitle,
  resolveBreakoutMoveAction,
  type BreakoutMoveResolution,
} from "@lsm/shared/client";

export function computeEstimatedPerRoom(participantCount: number, roomCount: number): string {
  const safeP = Number.isFinite(participantCount) ? Math.max(0, Math.floor(participantCount)) : 0;
  const safeR = Number.isFinite(roomCount) ? Math.max(1, Math.floor(roomCount)) : 1;
  return sharedComputeEstimatedPerRoom(safeP, safeR, "web");
}
