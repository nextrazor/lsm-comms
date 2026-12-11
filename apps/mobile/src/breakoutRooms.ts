import type {
  BreakoutSessionPublicDTO,
} from "./types";

/**
 * Formats an estimated participant-per-room distribution hint for setup controls.
 */
export function computeEstimatedPerRoom(participantCount: number, roomCount: number): string {
  const safeRooms = Math.max(1, Math.floor(Number.isFinite(roomCount) ? roomCount : 1));
  const safeParticipants = Math.max(
    0,
    Math.floor(Number.isFinite(participantCount) ? participantCount : 0),
  );
  if (safeParticipants === 0) {
    return "Нет участников для распределения";
  }
  const low = Math.floor(safeParticipants / safeRooms);
  const high = Math.ceil(safeParticipants / safeRooms);
  if (low === high) {
    return `По ${low} уч. в зале`;
  }
  return `${low}–${high} уч. в зале`;
}

/**
 * Formats a target ISO timestamp into a countdown string ("MM:SS" or "H:MM:SS"),
 * returning null when targetIso is absent or invalid.
 */
export function formatBreakoutCountdown(
  targetIso: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return null;
  const totalSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Mirrors server breakout room access rules for entering a room or returning to main.
 */
export function canParticipantEnterRoom(params: {
  canManage: boolean;
  session: BreakoutSessionPublicDTO | null;
  myAssignedRoomId: string | null;
  targetRoomId: string | null;
}): boolean {
  const { canManage, session, myAssignedRoomId, targetRoomId } = params;
  if (targetRoomId === null) {
    if (canManage || !session) return true;
    if (session.status !== "open") return true;
    return session.allowReturnToMain || !myAssignedRoomId;
  }
  if (!session) return false;
  if (session.status !== "open" && session.status !== "closing") return false;
  if (!session.rooms.some((r) => r.id === targetRoomId)) return false;
  if (canManage) return true;
  if (session.allowSelfSelect) return true;
  return myAssignedRoomId === targetRoomId;
}

/**
 * Resolves what action the local client should take upon receiving a `meeting:breakout_move` event.
 */
export function resolveBreakoutMoveAction(params: {
  moves: Array<{ targetIdentity: string; targetRoomId: string | null; targetRoomName: string }>;
  autoMove: boolean;
  reason: "opened" | "reassigned" | "room_deleted" | "closed";
  myIdentity: string;
  activeBreakoutRoomId: string | null;
}):
  | { action: "none" }
  | { action: "switch"; targetRoomId: string | null; targetRoomName: string }
  | { action: "prompt"; targetRoomId: string; targetRoomName: string } {
  const { moves, autoMove, reason, myIdentity, activeBreakoutRoomId } = params;
  const myMove = moves.find((m) => m.targetIdentity === myIdentity);
  if (!myMove) {
    return { action: "none" };
  }
  if (myMove.targetRoomId === activeBreakoutRoomId) {
    return { action: "none" };
  }
  if (myMove.targetRoomId === null) {
    return {
      action: "switch",
      targetRoomId: null,
      targetRoomName: myMove.targetRoomName,
    };
  }
  if (autoMove || reason === "room_deleted" || reason === "closed") {
    return {
      action: "switch",
      targetRoomId: myMove.targetRoomId,
      targetRoomName: myMove.targetRoomName,
    };
  }
  return {
    action: "prompt",
    targetRoomId: myMove.targetRoomId,
    targetRoomName: myMove.targetRoomName,
  };
}

/**
 * Builds the meeting header title reflecting whether the participant is in a breakout room.
 */
export function getBreakoutDisplayTitle(meetingTitle: string, activeRoomName: string | null): string {
  const trimmedRoom = activeRoomName?.trim();
  if (!trimmedRoom) {
    return meetingTitle;
  }
  return `${trimmedRoom} · ${meetingTitle}`;
}
