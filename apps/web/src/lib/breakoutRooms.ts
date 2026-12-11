import type { BreakoutSessionPublicDTO } from "@lsm/shared";

/**
 * Formats an approximate per-room headcount hint for breakout room setup.
 */
export function computeEstimatedPerRoom(participantCount: number, roomCount: number): string {
  const safeParticipants = Number.isFinite(participantCount)
    ? Math.max(0, Math.floor(participantCount))
    : 0;
  const safeRooms = Number.isFinite(roomCount) ? Math.max(1, Math.floor(roomCount)) : 1;

  if (safeParticipants === 0) {
    return "0 чел.";
  }

  const minPerRoom = Math.floor(safeParticipants / safeRooms);
  const maxPerRoom = Math.ceil(safeParticipants / safeRooms);

  if (minPerRoom === maxPerRoom) {
    return `~${minPerRoom} чел. на зал`;
  }

  return `~${minPerRoom}–${maxPerRoom} чел. на зал`;
}

/**
 * Formats remaining time until `targetIso` as "MM:SS", clamped at "00:00".
 */
export function formatBreakoutCountdown(
  targetIso: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return null;

  const remainingSeconds = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Checks whether the current user is allowed to enter a target breakout room (or main room when `targetRoomId` is null).
 */
export function canParticipantEnterRoom(params: {
  canManage: boolean;
  session: BreakoutSessionPublicDTO | null;
  myAssignedRoomId: string | null;
  targetRoomId: string | null;
}): boolean {
  const { canManage, session, myAssignedRoomId, targetRoomId } = params;

  if (targetRoomId === null) {
    if (!session || session.status === "draft" || session.status === "closed") {
      return true;
    }
    return canManage || session.allowReturnToMain || session.status === "closing";
  }

  if (!session || (session.status !== "open" && session.status !== "closing")) {
    return false;
  }

  const roomExists = session.rooms.some((room) => room.id === targetRoomId);
  if (!roomExists) {
    return false;
  }

  if (canManage || session.allowSelfSelect) {
    return true;
  }

  return myAssignedRoomId === targetRoomId;
}

export type BreakoutMoveResolution =
  | { action: "none" }
  | { action: "switch"; targetRoomId: string | null; targetRoomName: string }
  | { action: "prompt"; targetRoomId: string; targetRoomName: string };

/**
 * Resolves what action the local client should take upon receiving a `meeting:breakout_move` event.
 */
export function resolveBreakoutMoveAction(params: {
  moves: Array<{ targetIdentity: string; targetRoomId: string | null; targetRoomName: string }>;
  autoMove: boolean;
  reason: "opened" | "reassigned" | "room_deleted" | "closed";
  myIdentity: string;
  activeBreakoutRoomId: string | null;
  canManage: boolean;
}): BreakoutMoveResolution {
  const move = params.moves.find((item) => item.targetIdentity === params.myIdentity);
  if (!move) {
    return { action: "none" };
  }

  if (move.targetRoomId === params.activeBreakoutRoomId) {
    return { action: "none" };
  }

  if (move.targetRoomId === null) {
    if (params.activeBreakoutRoomId === null) {
      return { action: "none" };
    }
    return {
      action: "switch",
      targetRoomId: null,
      targetRoomName: move.targetRoomName || "Общий зал",
    };
  }

  if (params.autoMove) {
    return {
      action: "switch",
      targetRoomId: move.targetRoomId,
      targetRoomName: move.targetRoomName,
    };
  }

  return {
    action: "prompt",
    targetRoomId: move.targetRoomId,
    targetRoomName: move.targetRoomName,
  };
}

/**
 * Builds the display title shown in call headers/PiP when inside a breakout room.
 */
export function getBreakoutDisplayTitle(
  meetingTitle: string,
  activeRoomName: string | null,
): string {
  const trimmed = activeRoomName?.trim();
  if (!trimmed) {
    return meetingTitle;
  }
  return `${meetingTitle} · ${trimmed}`;
}
