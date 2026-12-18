import { randomBytes } from "node:crypto";
import {
  buildWhiteboardShareUrl,
  countVisibleElements,
  createMeetingFromWhiteboardSchema,
  createWhiteboardSchema,
  createWhiteboardTemplateElements,
  shareWhiteboardToChatSchema,
  updateWhiteboardSchema,
  type WhiteboardEditPolicy,
} from "@lsm/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  conversations,
  meetingParticipants,
  meetingWhiteboards,
  messages,
  whiteboardFiles,
  whiteboardShares,
  whiteboards,
} from "../db/schema.js";
import { env } from "../env.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireEmployee } from "../lib/http.js";
import { getSocketServer } from "../realtime/socket.js";
import {
  assertTopicWritable,
  canModerateTopics,
  touchTopicLastMessage,
} from "../services/chat-topics.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { emitMeetingUpdatedByConversation } from "../services/meeting-artifacts-meta.js";
import { buildMeetingSummary, emitToRooms } from "../services/meeting-ops.js";
import { markSenderReadAndNotifyNewMessage } from "../services/message-events.js";
import { hydrateMessages } from "../services/message-hydration.js";
import { emitMeetingUpdatedForParticipants } from "../services/recording-control.js";
import { deleteObjectFromS3 } from "../services/s3.js";
import { postSystemMessage } from "../services/system-message.js";
import { resolveWhiteboardAccess, type WhiteboardRow } from "../services/whiteboard-access.js";
import {
  buildWhiteboardDetailDto,
  listAccessibleWhiteboardsForUser,
  listMeetingWhiteboardsForAuth,
  serializeWhiteboardSummaries,
} from "../services/whiteboard-queries.js";
import {
  evictWhiteboardCache,
  flushWhiteboardNow,
  getLiveWhiteboardSnapshot,
  refreshCollaboratorEditRights,
} from "../services/whiteboard-state.js";

const generateBoardSlug = () => `wb-${randomBytes(5).toString("hex")}`;
const generateInviteSlug = () => {
  const r = randomBytes(5).toString("hex");
  return `${r.slice(0, 3)}-${r.slice(3, 7)}-${r.slice(7, 10)}`;
};

function canCollabEditAfterPolicyChange(
  isExternal: boolean,
  userId: string,
  boardOwnerId: string | null,
  policy: WhiteboardEditPolicy,
): boolean {
  if (boardOwnerId && userId === boardOwnerId) return true;
  if (isExternal) return policy === "all_participants";
  return policy === "all_participants";
}

async function loadBoardOrThrow(rawId: string): Promise<WhiteboardRow> {
  const id = assertUuid(rawId, 404, "Доска не найдена");
  const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, id)).limit(1);
  if (!board) throw new HttpError(404, "Доска не найдена");
  return board;
}

export async function registerWhiteboardRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { scope?: string; q?: string } }>(
    "/api/v1/whiteboards",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind !== "user") {
        throw new HttpError(403, "Список досок доступен авторизованным пользователям");
      }
      const scope =
        request.query.scope === "standalone" || request.query.scope === "meeting"
          ? request.query.scope
          : "all";
      return {
        whiteboards: await listAccessibleWhiteboardsForUser(auth, {
          scope,
          q: request.query.q,
        }),
      };
    },
  );

  app.post("/api/v1/whiteboards", async (request, reply) => {
    const auth = await requireEmployee(request);
    const data = parseBody(createWhiteboardSchema, request.body ?? {});
    const templateElements = createWhiteboardTemplateElements(data.templateId ?? "blank");
    const [created] = await db
      .insert(whiteboards)
      .values({
        slug: generateBoardSlug(),
        title: data.title?.trim() || "Новая доска",
        scope: "standalone",
        ownerId: auth.sub,
        editPolicy: data.editPolicy ?? "all_participants",
        accessPolicy: data.accessPolicy ?? "owner_only",
        elementsJson: templateElements,
        appStateJson: {},
        revision: templateElements.length > 0 ? 1 : 0,
        elementCount: countVisibleElements(templateElements),
        lastEditedById: auth.sub,
        lastEditedByName: auth.displayName,
        lastEditedAt: new Date(),
      })
      .returning();
    const detail = await buildWhiteboardDetailDto(created!, {
      canView: true,
      canEdit: true,
      canModerate: true,
      canDelete: true,
    });
    return reply.code(201).send({ whiteboard: detail });
  });

  app.get<{ Params: { slug: string } }>("/api/v1/whiteboards/slug/:slug", async (request) => {
    const auth = await requireAnyAuth(request);
    if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
    const slug = request.params.slug.trim();
    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.slug, slug)).limit(1);
    if (!board) throw new HttpError(404, "Доска не найдена");
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canView) throw new HttpError(403, "Нет доступа к этой доске");
    await flushWhiteboardNow(board.id);
    const live = getLiveWhiteboardSnapshot(board.id);
    return { whiteboard: await buildWhiteboardDetailDto(board, permissions, live ?? undefined) };
  });

  app.get<{ Params: { id: string }; Querystring: { meetingId?: string } }>(
    "/api/v1/whiteboards/:id",
    async (request) => {
      const auth = await requireAnyAuth(request);
      if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
      const board = await loadBoardOrThrow(request.params.id);
      const meetingId = request.query.meetingId
        ? assertUuid(request.query.meetingId, 400)
        : undefined;
      const { permissions } = await resolveWhiteboardAccess(auth, board, {
        ...(meetingId ? { meetingId } : {}),
      });
      if (!permissions.canView) throw new HttpError(403, "Нет доступа к этой доске");
      const live = getLiveWhiteboardSnapshot(board.id);
      return { whiteboard: await buildWhiteboardDetailDto(board, permissions, live ?? undefined) };
    },
  );

  app.patch<{ Params: { id: string } }>("/api/v1/whiteboards/:id", async (request) => {
    const auth = await requireAnyAuth(request);
    if (auth.kind === "connector") throw new HttpError(403, "Forbidden");
    const board = await loadBoardOrThrow(request.params.id);
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canModerate) {
      throw new HttpError(403, "Изменять настройки доски могут только владелец или ведущий");
    }
    const data = parseBody(updateWhiteboardSchema, request.body);
    const now = new Date();
    const [updated] = await db
      .update(whiteboards)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.editPolicy !== undefined ? { editPolicy: data.editPolicy } : {}),
        ...(data.accessPolicy !== undefined ? { accessPolicy: data.accessPolicy } : {}),
        updatedAt: now,
      })
      .where(eq(whiteboards.id, board.id))
      .returning();
    const [summary] = await serializeWhiteboardSummaries(
      [updated!],
      new Map([[updated!.id, permissions]]),
    );
    const io = getSocketServer();
    if (io) {
      io.to(`wb:${board.id}`).emit("whiteboard:meta_updated", { board: summary! });
      if (data.editPolicy !== undefined) {
        const nextPolicy = data.editPolicy;
        const collabs = refreshCollaboratorEditRights(board.id, (c) =>
          canCollabEditAfterPolicyChange(
            c.isExternal,
            c.userId,
            updated!.ownerId ?? null,
            nextPolicy,
          ),
        );
        io.to(`wb:${board.id}`).emit("whiteboard:presence", {
          boardId: board.id,
          collaborators: collabs,
        });
      }
      const linkedMeetings = await db
        .select({
          callSessionId: meetingWhiteboards.callSessionId,
          breakoutRoomId: meetingWhiteboards.breakoutRoomId,
        })
        .from(meetingWhiteboards)
        .where(eq(meetingWhiteboards.whiteboardId, board.id));
      for (const link of linkedMeetings) {
        const listRes = await listMeetingWhiteboardsForAuth(
          auth,
          link.callSessionId,
          link.breakoutRoomId ?? null,
        );
        emitToRooms([`meeting:${link.callSessionId}`], "whiteboard:list_updated", {
          meetingId: link.callSessionId,
          breakoutRoomId: link.breakoutRoomId ?? null,
          boards: listRes.whiteboards,
          activeWhiteboardId: listRes.activeWhiteboardId,
        });
      }
    }
    return { whiteboard: summary! };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/whiteboards/:id", async (request) => {
    const auth = await requireEmployee(request);
    const board = await loadBoardOrThrow(request.params.id);
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canDelete) {
      throw new HttpError(403, "Удалить доску могут только владелец или администратор");
    }
    const [links, files] = await Promise.all([
      db
        .select({
          callSessionId: meetingWhiteboards.callSessionId,
          breakoutRoomId: meetingWhiteboards.breakoutRoomId,
          createdById: callSessions.createdById,
          conversationId: callSessions.conversationId,
        })
        .from(meetingWhiteboards)
        .innerJoin(callSessions, eq(meetingWhiteboards.callSessionId, callSessions.id))
        .where(eq(meetingWhiteboards.whiteboardId, board.id)),
      db
        .select({ s3Key: whiteboardFiles.s3Key })
        .from(whiteboardFiles)
        .where(eq(whiteboardFiles.whiteboardId, board.id)),
    ]);

    evictWhiteboardCache(board.id);
    await db.delete(whiteboards).where(eq(whiteboards.id, board.id));
    for (const f of files) {
      void deleteObjectFromS3(f.s3Key).catch(() => {});
    }
    getSocketServer()?.to(`wb:${board.id}`).emit("whiteboard:deleted", { boardId: board.id });
    for (const link of links) {
      const listRes = await listMeetingWhiteboardsForAuth(
        auth,
        link.callSessionId,
        link.breakoutRoomId ?? null,
      );
      emitToRooms([`meeting:${link.callSessionId}`], "whiteboard:list_updated", {
        meetingId: link.callSessionId,
        breakoutRoomId: link.breakoutRoomId ?? null,
        boards: listRes.whiteboards,
        activeWhiteboardId: listRes.activeWhiteboardId,
      });
      void emitMeetingUpdatedForParticipants({
        id: link.callSessionId,
        createdById: link.createdById,
        conversationId: link.conversationId,
      }).catch(() => {});
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/v1/whiteboards/:id/share-to-chat", async (request) => {
    const auth = await requireEmployee(request);
    const board = await loadBoardOrThrow(request.params.id);
    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canView) throw new HttpError(403, "Нет доступа к доске");
    const data = parseBody(shareWhiteboardToChatSchema, request.body);
    const access = await assertConversationAccess(auth, data.conversationId, "post");
    if (!access.ok) throw new HttpError(access.status, access.error);

    await db
      .insert(whiteboardShares)
      .values({
        whiteboardId: board.id,
        targetType: "conversation",
        targetId: data.conversationId,
        canEdit: data.canEdit ?? true,
        grantedById: auth.sub,
      })
      .onConflictDoUpdate({
        target: [
          whiteboardShares.whiteboardId,
          whiteboardShares.targetType,
          whiteboardShares.targetId,
        ],
        set: { canEdit: data.canEdit ?? true, grantedById: auth.sub },
      });

    const shareUrl = buildWhiteboardShareUrl(env.WEB_URL, board.slug);
    const note = data.message?.trim();
    const content = note
      ? `${note}\n🎨 Доска «${board.title}»: ${shareUrl}`
      : `🎨 Поделился доской «${board.title}»: ${shareUrl}`;
    const resolvedTopicId = await assertTopicWritable(data.conversationId, undefined, {
      canModerate: canModerateTopics(auth, access.memberRole),
    });

    const inserted = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(messages)
        .values({
          conversationId: data.conversationId,
          senderId: auth.sub,
          senderName: auth.displayName,
          senderRole: auth.role,
          type: "text",
          content,
          topicId: resolvedTopicId,
        })
        .returning();
      if (resolvedTopicId)
        await touchTopicLastMessage(resolvedTopicId, row!.createdAt, row!.id, tx);
      return row!;
    });

    const [dto] = await hydrateMessages([inserted], auth.sub, { includeThreadSummaries: false });
    getSocketServer()?.to(`conversation:${data.conversationId}`).emit("message:new", dto!);
    fireAndForget(
      markSenderReadAndNotifyNewMessage(data.conversationId, dto!),
      app.log,
      "markSenderReadAndNotifyWhiteboardShare",
      { conversationId: data.conversationId },
    );
    void emitMeetingUpdatedByConversation(data.conversationId).catch(() => {});
    const memberRows = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, data.conversationId));

    return { ok: true, messageId: inserted.id, shareUrl, sharedCount: memberRows.length };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/whiteboards/:id/create-meeting",
    async (request, reply) => {
      const auth = await requireEmployee(request);
      const board = await loadBoardOrThrow(request.params.id);
      const { permissions } = await resolveWhiteboardAccess(auth, board);
      if (!permissions.canView) throw new HttpError(403, "Нет доступа к доске");
      const data = parseBody(createMeetingFromWhiteboardSchema, request.body ?? {});
      const meetingTitle = data.title?.trim() || `Обсуждение: ${board.title}`;
      const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
      const participantIds = Array.from(
        new Set((data.participantIds ?? []).filter((uid) => uid !== auth.sub)),
      );

      const created = await db.transaction(async (tx) => {
        const [conv] = await tx
          .insert(conversations)
          .values({
            type: "meeting",
            title: meetingTitle,
            isExternalAllowed: data.allowExternalGuests ?? true,
            createdById: auth.sub,
          })
          .returning();
        await tx
          .insert(conversationMembers)
          .values([
            { conversationId: conv!.id, userId: auth.sub, role: "owner" as const },
            ...participantIds.map((uid) => ({
              conversationId: conv!.id,
              userId: uid,
              role: "member" as const,
            })),
          ])
          .onConflictDoNothing();

        const inviteSlug = generateInviteSlug();
        const [meeting] = await tx
          .insert(callSessions)
          .values({
            conversationId: conv!.id,
            kind: "meeting",
            title: meetingTitle,
            inviteSlug,
            livekitRoomName: `lsm-${inviteSlug}`,
            status: "active",
            scheduledAt,
            durationMinutes: data.durationMinutes ?? 60,
            timezone: "Europe/Moscow",
            allowExternalGuests: data.allowExternalGuests ?? true,
            lobbyEnabled: (data.allowExternalGuests ?? true) && Boolean(data.lobbyEnabled),
            createdById: auth.sub,
          })
          .returning();

        await tx
          .insert(meetingParticipants)
          .values([
            {
              callSessionId: meeting!.id,
              userId: auth.sub,
              role: "organizer" as const,
              rsvpStatus: "accepted" as const,
              isOptional: false,
            },
            ...participantIds.map((uid) => ({
              callSessionId: meeting!.id,
              userId: uid,
              role: "participant" as const,
              rsvpStatus: "pending" as const,
              isOptional: false,
            })),
          ])
          .onConflictDoNothing();

        await tx.insert(meetingWhiteboards).values({
          callSessionId: meeting!.id,
          breakoutRoomId: null,
          whiteboardId: board.id,
          sortOrder: 0,
          isActiveOnStage: true,
          createdById: auth.sub,
        });

        return { conv: conv!, meeting: meeting! };
      });

      await postSystemMessage(
        created.conv.id,
        `Встреча «${meetingTitle}» создана с доской «${board.title}» пользователем ${auth.displayName}.`,
      );
      const io = getSocketServer();
      for (const uid of [auth.sub, ...participantIds]) {
        io?.to(`user:${uid}`).emit("meeting:updated", { meetingId: created.meeting.id });
      }
      const meetingSummary = await buildMeetingSummary(created.meeting, auth);
      const [wbSummary] = await serializeWhiteboardSummaries(
        [board],
        new Map([[board.id, permissions]]),
        new Map([
          [
            board.id,
            {
              meetingId: created.meeting.id,
              meetingTitle: created.meeting.title,
              breakoutRoomId: null,
              sortOrder: 0,
              isActiveOnStage: true,
            },
          ],
        ]),
      );
      return reply.code(201).send({ meeting: meetingSummary, whiteboard: wbSummary! });
    },
  );
}
