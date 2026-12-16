import type { ServerToClientEvents } from "@lsm/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  type callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { getSocketServer } from "../realtime/socket.js";

/** Emits a meeting event only to users allowed to see the meeting transcript/insights. */
export async function emitToEligibleMeetingTranscriptUsers<E extends keyof ServerToClientEvents>(
  meeting: typeof callSessions.$inferSelect,
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  if (meeting.transcriptAccess === "all_employees") {
    io.to("employees").emit(event, ...args);
    return;
  }
  const allowed = new Set<string>();
  if (meeting.createdById) allowed.add(meeting.createdById);
  (await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"))).forEach((a) => {
    allowed.add(a.id);
  });
  if (meeting.transcriptAccess === "participants") {
    const [parts, mems] = await Promise.all([
      db
        .select({ userId: meetingParticipants.userId })
        .from(meetingParticipants)
        .where(eq(meetingParticipants.callSessionId, meeting.id)),
      db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, meeting.conversationId)),
    ]);
    parts.forEach((p) => {
      allowed.add(p.userId);
    });
    mems.forEach((m) => {
      allowed.add(m.userId);
    });
  } else if (meeting.transcriptAccess === "selected_users") {
    (meeting.transcriptAccessUserIds ?? []).forEach((u) => {
      allowed.add(u);
    });
  }
  const rooms = Array.from(allowed).map((u) => `user:${u}`);
  if (rooms.length > 0) io.to(rooms).emit(event, ...args);
}
