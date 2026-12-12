import type { BreakoutSessionPublicDTO } from "./types.js";

export type BreakoutMoveResolution =
  | { action: "none" }
  | { action: "switch"; targetRoomId: string | null; targetRoomName: string }
  | { action: "prompt"; targetRoomId: string; targetRoomName: string };

export function computeEstimatedPerRoom(
  participantCount: number,
  roomCount: number,
  style: "web" | "mobile" = "web",
): string {
  if (roomCount <= 0 || participantCount <= 0)
    return style === "mobile" ? "Нет участников для распределения" : "0 чел.";
  const min = Math.floor(participantCount / roomCount);
  const max = Math.ceil(participantCount / roomCount);
  if (min === max) return style === "mobile" ? `По ${min} уч. в зале` : `~${min} чел. на зал`;
  return style === "mobile" ? `${min}–${max} уч. в зале` : `~${min}–${max} чел. на зал`;
}

export function formatBreakoutCountdown(
  targetIso: string | null | undefined,
  nowMs = Date.now(),
  options?: { allowHours?: boolean },
): string | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return null;
  const remainingMs = Math.max(0, targetMs - nowMs);
  const totalSec = remainingMs === 0 ? 0 : Math.ceil(remainingMs / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (options?.allowHours) {
    const hrs = Math.floor(totalSec / 3600);
    if (hrs > 0) return `${hrs}:${pad(Math.floor((totalSec % 3600) / 60))}:${pad(totalSec % 60)}`;
  }
  return `${pad(Math.floor(totalSec / 60))}:${pad(totalSec % 60)}`;
}

export function canParticipantEnterRoom(params: {
  canManage: boolean;
  session: BreakoutSessionPublicDTO | null;
  myAssignedRoomId: string | null;
  targetRoomId: string | null;
}): boolean {
  const { canManage, session, myAssignedRoomId, targetRoomId } = params;
  if (targetRoomId === null) {
    if (!session || session.status === "draft" || session.status === "closed") return true;
    return (
      canManage || session.allowReturnToMain || session.status === "closing" || !myAssignedRoomId
    );
  }
  if (!session || (session.status !== "open" && session.status !== "closing")) return false;
  if (!session.rooms.some((r) => r.id === targetRoomId)) return false;
  return canManage || session.allowSelfSelect || myAssignedRoomId === targetRoomId;
}

export function resolveBreakoutMoveAction(params: {
  moves: Array<{ targetIdentity: string; targetRoomId: string | null; targetRoomName: string }>;
  autoMove: boolean;
  reason: "opened" | "reassigned" | "room_deleted" | "closed";
  myIdentity: string;
  activeBreakoutRoomId: string | null;
  canManage?: boolean;
}): BreakoutMoveResolution {
  const move = params.moves.find((m) => m.targetIdentity === params.myIdentity);
  if (!move || move.targetRoomId === params.activeBreakoutRoomId) return { action: "none" };
  if (move.targetRoomId === null)
    return {
      action: "switch",
      targetRoomId: null,
      targetRoomName: move.targetRoomName || "Общий зал",
    };
  return {
    action:
      params.autoMove || params.reason === "room_deleted" || params.reason === "closed"
        ? "switch"
        : "prompt",
    targetRoomId: move.targetRoomId,
    targetRoomName: move.targetRoomName,
  };
}

export function getBreakoutDisplayTitle(
  meetingTitle: string,
  activeRoomName: string | null,
  order: "meeting-first" | "room-first" = "meeting-first",
): string {
  const title = meetingTitle.trim();
  const room = activeRoomName?.trim() || "";
  if (!room || !title) return room || title;
  return order === "room-first" ? `${room} · ${title}` : `${title} · ${room}`;
}
