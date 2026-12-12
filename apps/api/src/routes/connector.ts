import { randomBytes } from "node:crypto";
import {
  type AgentHeartbeatEventDTO,
  type AgentSpeechEventDTO,
  type AgentToolProgressEventDTO,
  agentStatusUpdateSchema,
  agentToolExecutionSchema,
  agentToolProgressSchema,
  type ChatMessageDTO,
  type ConnectorScheduleItemDTO,
  connectorCalendarAvailabilitySchema,
  connectorCalendarScheduleQuerySchema,
  connectorChatMentionReplySchema,
  connectorCreateMeetingSchema,
  connectorHeartbeatSchema,
  connectorReportAiUsageSchema,
  connectorRoomEndSchema,
  connectorRoomInviteSchema,
  connectorRoomLobbySchema,
  connectorRoomModerateSchema,
  connectorRoomRecordingSchema,
  connectorRoomSettingsSchema,
  connectorSpeechSchema,
  expandMeetingOccurrences,
  type MeetingActionItemDTO,
  type MeetingOccurrenceOverrideDTO,
  normalizeTimezone,
  registerAgentSchema,
  upsertMeetingInsightsSchema,
} from "@lsm/shared";
import { and, asc, desc, eq, gt, gte, ilike, inArray, lt, ne, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import {
  aiAgentSessions,
  aiAgents,
  aiAgentToolLogs,
  breakoutRooms,
  breakoutSessions,
  callSessions,
  conversationMembers,
  conversations,
  exchangeExternalEvents,
  meetingAiInsights,
  meetingOccurrenceOverrides,
  meetingParticipants,
  meetingTranscriptSegments,
  messages,
  recordings,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import {
  assertUuid,
  escapeLikePattern,
  HttpError,
  isValidUuid,
  parseBody,
  requireAdmin,
  requireConnectorSession,
  requireUser,
} from "../lib/http.js";
import {
  toInsightsDto,
  toIso,
  toIsoOrNull,
  toOverrideDto,
  toSimpleMessageDto,
  toToolLogDto,
  toTranscriptDto,
} from "../lib/serializers.js";
import {
  getSocketServer,
  markUserInLivekitCall,
  unmarkUserInLivekitCall,
} from "../realtime/socket.js";
import {
  getRuntimeAiConfig,
  saveOAuthTokens,
  setLatestMeetingHeartbeat,
} from "../services/ai-config.js";
import { dispatchRecordingReadyWebhooks } from "../services/ai-connector.js";
import { recordAiUsage } from "../services/ai-usage.js";
import { recordAuditLog } from "../services/audit.js";
import {
  extractBearerToken,
  signConnectorToken,
  type UserTokenPayload,
  verifyRecordingDownloadToken,
} from "../services/auth.js";
import { getCalendarAvailability } from "../services/availability.js";
import {
  closeBreakoutsIfAllRoomsEmpty,
  handleBreakoutLivekitParticipantWebhook,
} from "../services/breakout-rooms.js";
import { clampCalendarRange } from "../services/calendar-expansion.js";
import { createLivekitParticipantToken, receiveLivekitWebhook } from "../services/livekit.js";
import {
  controlRoomEndMeeting,
  controlRoomInviteColleague,
  controlRoomLobby,
  controlRoomModeration,
  controlRoomRecording,
  controlRoomSettings,
  getRoomLiveState,
} from "../services/meeting-control.js";
import {
  endMeetingLifecycle,
  markMeetingDirectFollowUpWindow,
  markSessionSpeechStarted,
} from "../services/meeting-ops.js";
import { verifyRequesterTierFromDb } from "../services/meeting-security.js";
import { invalidateGlobalStorageUsageCache } from "../services/quotas.js";
import { cancelRecordingCompletionFallback } from "../services/recording-control.js";
import { headObjectSizeFromS3, streamS3ToFastifyReply } from "../services/s3.js";
import { postSystemMessage } from "../services/system-message.js";
import { validateOutboundUrl } from "../services/url-guard.js";
import {
  connectorMessageSchema,
  extractHeaderRequester,
  type RequesterBodyFields,
  requireAgent,
} from "./connector-helpers.js";
import { hydrateMessages } from "./conversations.js";
import {
  canAuthAccessMeetingTranscriptByConversation,
  emitToEligibleMeetingTranscriptUsers,
  listVisibleMeetingsForUser,
} from "./meetings.js";
import { markSenderReadAndNotifyNewMessage } from "./messenger.js";

async function emitConnectorChatMessage(
  conversationId: string,
  dto: ChatMessageDTO,
): Promise<void> {
  if (dto.type === "ai_summary") {
    const [meeting] = await db
      .select()
      .from(callSessions)
      .where(and(eq(callSessions.conversationId, conversationId), eq(callSessions.kind, "meeting")))
      .limit(1);
    if (meeting) return emitToEligibleMeetingTranscriptUsers(meeting, "message:new", dto);
  }
  getSocketServer()?.to(`conversation:${conversationId}`).emit("message:new", dto);
}

async function requireSessionCtx(
  request: FastifyRequest,
  sessionIdParam: string,
  opts?: { allowRecentDisconnectMs?: number; requiredCapability?: "room_control" },
) {
  const { auth, agent, session } = await requireConnectorSession(request, opts);
  const sessionId = assertUuid(sessionIdParam, 400, "Invalid session id");
  if (auth.scope !== "meeting" || auth.sessionId !== sessionId)
    throw new HttpError(403, "Session mismatch");
  if (!session) throw new HttpError(404, "Session not found");
  const [meeting] = await db
    .select()
    .from(callSessions)
    .where(eq(callSessions.id, session.callSessionId))
    .limit(1);
  if (!meeting) throw new HttpError(404, "Meeting not found");
  return { auth, agent, session, meeting };
}

async function resolveValidReplyTo(
  conversationId: string,
  replyToId?: string,
): Promise<string | null> {
  if (!replyToId || !isValidUuid(replyToId)) return null;
  const [p] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, replyToId), eq(messages.conversationId, conversationId)))
    .limit(1);
  return p?.id ?? null;
}

async function resolveConnectorCalendarRequester(
  request: FastifyRequest,
  sessionIdParam: string,
  bodyObj?: Record<string, unknown>,
) {
  const { meeting } = await requireSessionCtx(request, sessionIdParam);
  const actor = await verifyRequesterTierFromDb(meeting, extractHeaderRequester(request, bodyObj));
  if (actor.tier === "external" || !actor.userId || !actor.userRole || actor.userRole === "guest")
    throw new HttpError(
      403,
      "Внешним участникам недоступен корпоративный календарь и занятость сотрудников",
    );
  return {
    meeting,
    viewer: {
      kind: "user",
      sub: actor.userId,
      role: actor.userRole,
      displayName: actor.displayName,
    } satisfies UserTokenPayload,
  };
}

async function verifyEmployeeHeadersIfPresent(
  request: FastifyRequest,
  errorMsg: string,
): Promise<{
  userId: string;
  role: NonNullable<UserTokenPayload["role"]>;
  displayName: string;
} | null> {
  const meta = extractHeaderRequester(request);
  if (!meta.requesterUserId && !meta.requesterIdentity && !meta.requesterTier) return null;
  const actor = await verifyRequesterTierFromDb({ id: "", createdById: null }, meta);
  if (actor.tier === "external" || !actor.userId || !actor.userRole || actor.userRole === "guest")
    throw new HttpError(403, errorMsg);
  return { userId: actor.userId, role: actor.userRole, displayName: actor.displayName };
}

async function collectSourceMeetingUsers(
  source: { id: string; kind: string; conversationId: string; createdById: string | null },
  out: Set<string>,
) {
  if (source.createdById) out.add(source.createdById);
  (
    await db
      .select({ userId: meetingParticipants.userId })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.callSessionId, source.id))
  ).forEach((p) => {
    out.add(p.userId);
  });
  if (source.kind === "direct_call") {
    (
      await db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, source.conversationId))
    ).forEach((m) => {
      out.add(m.userId);
    });
  }
}

async function findCallSessionByAnyRoom(roomName: string) {
  const [direct] = await db
    .select()
    .from(callSessions)
    .where(eq(callSessions.livekitRoomName, roomName))
    .limit(1);
  if (direct) return { direct, target: direct };
  const [bo] = await db
    .select({ cs: callSessions })
    .from(breakoutRooms)
    .innerJoin(breakoutSessions, eq(breakoutRooms.breakoutSessionId, breakoutSessions.id))
    .innerJoin(callSessions, eq(breakoutSessions.callSessionId, callSessions.id))
    .where(eq(breakoutRooms.livekitRoomName, roomName))
    .limit(1);
  return { direct: null, target: bo?.cs ?? null };
}

export async function registerConnectorRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/agents", async (request) => {
    await requireUser(request);
    return {
      agents: await db
        .select({
          id: aiAgents.id,
          slug: aiAgents.slug,
          displayName: aiAgents.displayName,
          avatarUrl: aiAgents.avatarUrl,
          capabilities: aiAgents.capabilities,
          defaultMode: aiAgents.defaultMode,
          enabled: aiAgents.enabled,
        })
        .from(aiAgents)
        .where(eq(aiAgents.enabled, true)),
    };
  });

  app.post("/api/v1/agents", async (request, reply) => {
    const auth = await requireAdmin(request, "Admin role required");
    const data = parseBody(registerAgentSchema, request.body);
    const urlCheck = await validateOutboundUrl(data.webhookUrl, {
      requireHttps: false,
      allowPrivateNetwork: true,
    });
    if (!urlCheck.ok) throw new HttpError(400, `Недопустимый webhookUrl: ${urlCheck.error}`);
    const [created] = await db
      .insert(aiAgents)
      .values({
        slug: data.slug,
        displayName: data.displayName,
        avatarUrl: data.avatarUrl ?? null,
        webhookUrl: data.webhookUrl,
        webhookSecret: data.webhookSecret,
        capabilities: data.capabilities,
        defaultMode: data.defaultMode,
      })
      .returning();
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.agent_created",
      targetType: "ai_agent",
      targetId: created!.id,
      summary: `Зарегистрирован ИИ-агент «${created!.displayName}» (${created!.slug})`,
      metadata: {
        slug: created!.slug,
        webhookUrl: created!.webhookUrl,
        capabilities: created!.capabilities,
      },
      ipAddress: request.ip,
    });
    return reply.code(201).send({
      agent: {
        id: created!.id,
        slug: created!.slug,
        displayName: created!.displayName,
        capabilities: created!.capabilities,
        defaultMode: created!.defaultMode,
      },
    });
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/connector/conversations/:id/messages",
    async (request) => {
      const { auth } = await requireConnectorSession(request, { allowChatMention: true });
      const convId = assertUuid(request.params.id, 400, "Invalid conversation id");
      if (auth.conversationId !== convId || !auth.capabilities.includes("chat_read"))
        throw new HttpError(403, "Forbidden for this agent session");
      const actorUser = await verifyEmployeeHeadersIfPresent(
        request,
        "Внешним участникам недоступна история чата",
      );
      const hideAiSummary = actorUser
        ? !(await canAuthAccessMeetingTranscriptByConversation(
            {
              kind: "user",
              sub: actorUser.userId,
              role: actorUser.role,
              displayName: actorUser.displayName,
            },
            convId,
          ))
        : false;
      const rows = await db
        .select({
          id: messages.id,
          senderName: messages.senderName,
          senderRole: messages.senderRole,
          type: messages.type,
          content: messages.content,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(eq(messages.conversationId, convId))
        .orderBy(asc(messages.createdAt))
        .limit(200);
      return {
        messages: rows
          .filter((r) => !(hideAiSummary && r.type === "ai_summary"))
          .map((r) => ({
            id: r.id,
            senderName: r.senderName,
            senderRole: r.senderRole,
            type: r.type,
            content: r.content,
            createdAt: toIso(r.createdAt),
          })),
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/connector/conversations/:id/messages",
    async (request, reply) => {
      const body = request.body as { type?: unknown } | null | undefined;
      const { auth } = await requireConnectorSession(request, {
        allowRecentDisconnectMs: body?.type === "ai_summary" ? 10_000 : 5_000,
      });
      const data = parseBody(connectorMessageSchema, request.body);
      const convId = assertUuid(request.params.id, 400, "Invalid conversation id");
      if (auth.conversationId !== convId || !auth.capabilities.includes("chat_write"))
        throw new HttpError(403, "Forbidden for this agent session");
      const [inserted] = await db
        .insert(messages)
        .values({
          conversationId: convId,
          senderId: null,
          senderName: auth.agentName,
          senderRole: "ai_agent",
          type: data.type,
          content: data.content,
          replyToId: await resolveValidReplyTo(convId, data.replyToId),
        })
        .returning();
      const dto = toSimpleMessageDto(inserted!);
      await emitConnectorChatMessage(convId, dto);
      return reply.code(201).send({ message: dto });
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/status",
    async (request) => {
      const { auth } = await requireConnectorSession(request, { allowRecentDisconnectMs: 5_000 });
      const sessionId = assertUuid(request.params.sessionId, 400, "Invalid session id");
      if (auth.sessionId !== sessionId) throw new HttpError(403, "Session mismatch");
      const data = parseBody(agentStatusUpdateSchema, request.body);
      const [updated] = await db
        .update(aiAgentSessions)
        .set({ status: data.status, endedAt: data.status === "disconnected" ? new Date() : null })
        .where(eq(aiAgentSessions.id, sessionId))
        .returning();
      if (!updated) throw new HttpError(404, "Session not found");
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, updated.callSessionId))
        .limit(1);
      if (meeting)
        getSocketServer()
          ?.to(`conversation:${meeting.conversationId}`)
          .emit("meeting:agent_status", {
            meetingId: meeting.id,
            sessionId: updated.id,
            agentId: updated.agentId,
            displayName: auth.agentName,
            mode: updated.mode,
            status: updated.status,
            detail: data.detail ?? null,
          });
      return { ok: true, status: updated.status };
    },
  );

  app.get("/api/v1/connector/config", async (request) => {
    await requireAgent(request);
    return { config: await getRuntimeAiConfig() };
  });

  app.post("/api/v1/connector/oauth/tokens", async (request) => {
    await requireAgent(request);
    const d = parseBody(
      z.object({
        accessToken: z.string().min(4).max(4000),
        refreshToken: z.string().max(4000).nullable().optional(),
        expiresAt: z.string().datetime().nullable().optional(),
      }),
      request.body ?? {},
      "Invalid token payload",
    );
    await saveOAuthTokens({
      accessToken: d.accessToken,
      refreshToken: d.refreshToken,
      expiresAt: d.expiresAt ? new Date(d.expiresAt) : null,
    });
    return { ok: true };
  });

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/speech",
    async (request, reply) => {
      const { auth, session, meeting } = await requireSessionCtx(
        request,
        request.params.sessionId,
        { allowRecentDisconnectMs: 5_000 },
      );
      const data = parseBody(connectorSpeechSchema, request.body ?? {});
      if (!auth.capabilities.includes("voice_speak"))
        throw new HttpError(403, "Agent lacks voice_speak capability");
      let chatMessageId: string | null = null;
      if (data.alsoPostToChat && auth.capabilities.includes("chat_write")) {
        const [inserted] = await db
          .insert(messages)
          .values({
            conversationId: meeting.conversationId,
            senderId: null,
            senderName: auth.agentName,
            senderRole: "ai_agent",
            type: "text",
            content: data.chatText ?? data.text,
          })
          .returning();
        if (inserted) {
          chatMessageId = inserted.id;
          getSocketServer()
            ?.to(`conversation:${meeting.conversationId}`)
            .emit("message:new", toSimpleMessageDto(inserted));
        }
      }
      const speech: AgentSpeechEventDTO = {
        meetingId: meeting.id,
        sessionId: session.id,
        speechId: data.speechId || `sp_${randomBytes(6).toString("hex")}`,
        agentName: auth.agentName,
        text: data.text,
        chatMessageId,
        priority: data.priority,
        ttsEngine: data.ttsEngine,
        deliveredViaLivekit: Boolean(data.deliveredViaLivekit),
        audioBase64: data.audioBase64 ?? null,
        audioMimeType: data.audioMimeType ?? null,
        replyToSpeaker: data.replyToSpeaker ?? null,
        createdAt: new Date().toISOString(),
      };
      markSessionSpeechStarted(session.id, data.priority);
      getSocketServer()
        ?.to(`conversation:${meeting.conversationId}`)
        .emit("meeting:agent_speech", speech);
      const trimmed = data.text.trim();
      if (trimmed.endsWith("?") || /^да,\s*слушаю/i.test(trimmed))
        markMeetingDirectFollowUpWindow(meeting.id, 11_000);
      return reply.code(201).send({ ok: true, speech });
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/heartbeat",
    async (request) => {
      const { auth, session, meeting } = await requireSessionCtx(request, request.params.sessionId);
      const data = parseBody(connectorHeartbeatSchema, request.body ?? {});
      const heartbeat: AgentHeartbeatEventDTO = {
        meetingId: meeting.id,
        sessionId: session.id,
        agentName: auth.agentName,
        tickNumber: data.tickNumber,
        summary: data.summary,
        decision: data.decision,
        confidence: data.confidence,
        reason: data.reason,
        activeSpeakers: data.activeSpeakers,
        utteranceCount: data.utteranceCount,
        toolCallsCount: data.toolCallsCount,
        timestamp: new Date().toISOString(),
      };
      setLatestMeetingHeartbeat(heartbeat);
      getSocketServer()
        ?.to(`conversation:${meeting.conversationId}`)
        .emit("meeting:agent_heartbeat", heartbeat);
      return { ok: true, heartbeat };
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/tool-log",
    async (request, reply) => {
      const { auth, session, meeting } = await requireSessionCtx(
        request,
        request.params.sessionId,
        { allowRecentDisconnectMs: 120_000 },
      );
      const data = parseBody(agentToolExecutionSchema, request.body ?? {});
      const [inserted] = await db
        .insert(aiAgentToolLogs)
        .values({
          callSessionId: session.callSessionId,
          agentSessionId: session.id,
          agentId: auth.agentId,
          toolName: data.toolName,
          provider: data.provider,
          status: data.status,
          summary: data.summary,
          url: data.url ?? null,
          inputJson: data.input ?? {},
          outputJson: data.output ?? {},
        })
        .returning();
      const log = toToolLogDto(inserted!);
      getSocketServer()
        ?.to(`conversation:${meeting.conversationId}`)
        .emit("meeting:agent_tool_log", log);
      void recordAuditLog({
        actorName: auth.agentName,
        actorRole: "ai_agent",
        action: `ai_agent.tool.${data.provider}`,
        targetType: "meeting",
        targetId: session.callSessionId,
        summary: `${auth.agentName}: ${data.summary}`,
        metadata: {
          toolName: data.toolName,
          provider: data.provider,
          status: data.status,
          url: data.url ?? null,
        },
      });
      return reply.code(201).send({ log });
    },
  );

  app.put<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/insights",
    async (request) => {
      const sessionId = assertUuid(request.params.sessionId, 400, "Invalid session id");
      let session: typeof aiAgentSessions.$inferSelect | null = null;
      if (extractBearerToken(request.headers.authorization)) {
        const ctx = await requireConnectorSession(request, { allowRecentDisconnectMs: 600_000 });
        if (ctx.auth.sessionId !== sessionId) throw new HttpError(403, "Session mismatch");
        session = ctx.session;
      } else {
        const agent = await requireAgent(request);
        const [owned] = await db
          .select()
          .from(aiAgentSessions)
          .where(and(eq(aiAgentSessions.id, sessionId), eq(aiAgentSessions.agentId, agent.id)))
          .limit(1);
        if (!owned) throw new HttpError(404, "Session not found");
        session = owned;
      }
      const data = parseBody(upsertMeetingInsightsSchema, request.body ?? {});
      if (!session) throw new HttpError(404, "Session not found");
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, session.callSessionId))
        .limit(1);
      if (!meeting) throw new HttpError(404, "Meeting not found");
      const [existing] = await db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1);
      const prevById = new Map<string, MeetingActionItemDTO>(
        (existing?.actionItems ?? []).map((i) => [i.id, i]),
      );
      const values = {
        summary: data.summary.trim(),
        decisions: data.decisions.map((d) => d.trim()).filter(Boolean),
        actionItems: data.actionItems.map((item): MeetingActionItemDTO => {
          const id = item.id?.trim() || `ai-${randomBytes(5).toString("hex")}`;
          const prev = prevById.get(id);
          return {
            id,
            text: item.text.trim(),
            assigneeName:
              item.assigneeName !== undefined ? item.assigneeName : (prev?.assigneeName ?? null),
            dueDate: item.dueDate !== undefined ? item.dueDate : (prev?.dueDate ?? null),
            status: item.status ?? prev?.status ?? "open",
            jiraKey: item.jiraKey !== undefined ? item.jiraKey : (prev?.jiraKey ?? null),
            jiraUrl: item.jiraUrl !== undefined ? item.jiraUrl : (prev?.jiraUrl ?? null),
          };
        }),
        openQuestions: data.openQuestions.map((q) => q.trim()).filter(Boolean),
        updatedAt: new Date(),
      };
      const [saved] = await db
        .insert(meetingAiInsights)
        .values({ callSessionId: meeting.id, ...values })
        .onConflictDoUpdate({ target: meetingAiInsights.callSessionId, set: values })
        .returning();
      const insights = toInsightsDto(saved!);
      await emitToEligibleMeetingTranscriptUsers(meeting, "meeting:agent_insights", {
        meetingId: meeting.id,
        insights,
      });
      return { ok: true, insights };
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/tool-progress",
    async (request) => {
      const { session, meeting } = await requireSessionCtx(request, request.params.sessionId, {
        allowRecentDisconnectMs: 10_000,
      });
      const data = parseBody(agentToolProgressSchema, request.body ?? {});
      const progress: AgentToolProgressEventDTO = {
        callSessionId: session.callSessionId,
        toolName: data.toolName,
        provider: data.provider,
        label: data.label,
        status: data.status,
      };
      getSocketServer()
        ?.to(`meeting:${session.callSessionId}`)
        .to(`call:${session.callSessionId}`)
        .to(`conversation:${meeting.conversationId}`)
        .emit("meeting:agent_tool_progress", progress);
      return { ok: true, progress };
    },
  );

  app.get<{ Params: { meetingId: string } }>(
    "/api/v1/connector/meetings/:meetingId/transcript",
    async (request) => {
      const meetingId = assertUuid(request.params.meetingId, 400, "Invalid meeting id");
      if (request.headers["x-lsm-agent-secret"]) await requireAgent(request);
      else {
        const { auth } = await requireConnectorSession(request, {
          allowRecentDisconnectMs: 600_000,
        });
        const [s] = await db
          .select({ callSessionId: aiAgentSessions.callSessionId })
          .from(aiAgentSessions)
          .where(eq(aiAgentSessions.id, auth.sessionId))
          .limit(1);
        if (!s || s.callSessionId !== meetingId) throw new HttpError(403, "Meeting scope mismatch");
      }
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, meetingId))
        .limit(1);
      if (!meeting) throw new HttpError(404, "Meeting not found");
      const rows = await db
        .select()
        .from(meetingTranscriptSegments)
        .where(eq(meetingTranscriptSegments.callSessionId, meeting.id))
        .orderBy(asc(meetingTranscriptSegments.createdAt))
        .limit(2000);
      return {
        meeting: {
          id: meeting.id,
          title: meeting.title,
          description: meeting.description,
          conversationId: meeting.conversationId,
          status: meeting.status,
          createdAt: toIso(meeting.createdAt),
        },
        segments: rows.map((r) => toTranscriptDto(r, meeting.conversationId)),
      };
    },
  );

  app.post<{ Params: { meetingId: string } }>(
    "/api/v1/connector/meetings/:meetingId/summary",
    async (request, reply) => {
      const agent = await requireAgent(request);
      const meetingId = assertUuid(request.params.meetingId, 400, "Invalid meeting id");
      const data = parseBody(
        z.object({
          content: z.string().trim().min(1).max(16000),
          transcriptText: z.string().max(100_000).optional(),
          source: z
            .enum(["recording_postprocess", "transcript_summary"])
            .default("recording_postprocess"),
        }),
        request.body ?? {},
        "Invalid summary payload",
      );
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, meetingId))
        .limit(1);
      if (!meeting) throw new HttpError(404, "Meeting not found");
      if (data.transcriptText?.trim()) {
        await db.insert(meetingTranscriptSegments).values({
          callSessionId: meeting.id,
          speakerUserId: null,
          speakerIdentity: "server:whisper",
          speakerName: "Транскрипт записи (локальный STT)",
          text: data.transcriptText.trim().slice(0, 12000),
          source: "server_whisper",
          language: "ru",
          isFinal: true,
          wakeWordDetected: false,
        });
      }
      const [inserted] = await db
        .insert(messages)
        .values({
          conversationId: meeting.conversationId,
          senderId: null,
          senderName: agent.displayName,
          senderRole: "ai_agent",
          type: "ai_summary",
          content: data.content,
        })
        .returning();
      const dto = toSimpleMessageDto(inserted!);
      await emitConnectorChatMessage(meeting.conversationId, dto);
      return reply.code(201).send({ message: dto });
    },
  );

  app.get<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/bootstrap",
    async (request) => {
      const agent = await requireAgent(request);
      const sessionId = assertUuid(request.params.sessionId, 400, "Invalid session id");
      const [row] = await db
        .select({ session: aiAgentSessions, meeting: callSessions })
        .from(aiAgentSessions)
        .innerJoin(callSessions, eq(aiAgentSessions.callSessionId, callSessions.id))
        .where(and(eq(aiAgentSessions.id, sessionId), eq(aiAgentSessions.agentId, agent.id)))
        .limit(1);
      if (
        !row ||
        row.session.status === "disconnected" ||
        row.session.status === "error" ||
        row.meeting.status === "ended"
      )
        throw new HttpError(404, "Active agent session not found");
      const canPublish =
        row.session.mode === "active_voice" && agent.capabilities.includes("voice_speak");
      const [bearerToken, lkToken, segRows, [insightsRow]] = await Promise.all([
        signConnectorToken({
          sessionId: row.session.id,
          agentId: agent.id,
          agentName: agent.displayName,
          conversationId: row.meeting.conversationId,
          capabilities: agent.capabilities,
        }),
        createLivekitParticipantToken({
          roomName: row.meeting.livekitRoomName,
          identity: row.session.livekitIdentity,
          name: agent.displayName,
          isExternal: false,
          isAiAgent: true,
          avatarUrl: agent.avatarUrl ?? null,
          canSubscribe: agent.capabilities.includes("voice_listen"),
          canPublish,
        }),
        db
          .select()
          .from(meetingTranscriptSegments)
          .where(eq(meetingTranscriptSegments.callSessionId, row.meeting.id))
          .orderBy(desc(meetingTranscriptSegments.createdAt))
          .limit(40),
        db
          .select()
          .from(meetingAiInsights)
          .where(eq(meetingAiInsights.callSessionId, row.meeting.id))
          .limit(1),
      ]);
      return {
        sessionId: row.session.id,
        meetingId: row.meeting.id,
        conversationId: row.meeting.conversationId,
        mode: row.session.mode,
        livekitRoomName: row.meeting.livekitRoomName,
        bearerToken,
        livekit: {
          url: env.LIVEKIT_PUBLIC_URL,
          roomName: row.meeting.livekitRoomName,
          token: lkToken,
          identity: row.session.livekitIdentity,
          canPublish,
        },
        recentUtterances: segRows
          .reverse()
          .map((s) => toTranscriptDto(s, row.meeting.conversationId)),
        insights: insightsRow ? toInsightsDto(insightsRow) : null,
      };
    },
  );

  type RoomControlMeeting = typeof callSessions.$inferSelect;
  type RoomControlAuth = Awaited<ReturnType<typeof verifyRequesterTierFromDb>>;
  type RoomControlResult = { ok: boolean; statusCode?: number } & Record<string, unknown>;
  const registerRoomControl = <TBody extends RequesterBodyFields>(
    ctl:
      | {
          method: "get";
          suffix: string;
          run: (m: RoomControlMeeting, a: RoomControlAuth) => Promise<RoomControlResult>;
        }
      | {
          method: "post";
          suffix: string;
          schema: z.ZodType<TBody, z.ZodTypeDef, unknown>;
          run: (m: RoomControlMeeting, a: RoomControlAuth, d: TBody) => Promise<RoomControlResult>;
        },
  ) => {
    app.route<{ Params: { sessionId: string } }>({
      method: ctl.method,
      url: `/api/v1/connector/sessions/:sessionId/room/${ctl.suffix}`,
      handler: async (request, reply) => {
        const ctx = await requireSessionCtx(request, request.params.sessionId, {
          requiredCapability: "room_control",
        });
        const result =
          ctl.method === "post"
            ? await (async () => {
                const body = parseBody(ctl.schema, request.body ?? {});
                const auth = await verifyRequesterTierFromDb(
                  ctx.meeting,
                  extractHeaderRequester(request, body),
                );
                return ctl.run(ctx.meeting, auth, body);
              })()
            : await ctl.run(
                ctx.meeting,
                await verifyRequesterTierFromDb(ctx.meeting, extractHeaderRequester(request)),
              );
        return reply.code(result.statusCode ?? (result.ok ? 200 : 400)).send(result);
      },
    });
  };
  registerRoomControl({ method: "get", suffix: "state", run: (m, a) => getRoomLiveState(m, a) });
  registerRoomControl({
    method: "post",
    suffix: "recording",
    schema: connectorRoomRecordingSchema,
    run: controlRoomRecording,
  });
  registerRoomControl({
    method: "post",
    suffix: "moderate",
    schema: connectorRoomModerateSchema,
    run: controlRoomModeration,
  });
  registerRoomControl({
    method: "post",
    suffix: "lobby",
    schema: connectorRoomLobbySchema,
    run: controlRoomLobby,
  });
  registerRoomControl({
    method: "post",
    suffix: "settings",
    schema: connectorRoomSettingsSchema,
    run: controlRoomSettings,
  });
  registerRoomControl({
    method: "post",
    suffix: "invite",
    schema: connectorRoomInviteSchema,
    run: controlRoomInviteColleague,
  });
  registerRoomControl({
    method: "post",
    suffix: "end",
    schema: connectorRoomEndSchema,
    run: controlRoomEndMeeting,
  });

  app.get<{ Querystring: { q?: string } }>("/api/v1/connector/comms/users", async (request) => {
    await requireConnectorSession(request, { allowChatMention: true });
    await verifyEmployeeHeadersIfPresent(
      request,
      "Внешним участникам недоступен корпоративный каталог сотрудников",
    );
    const q = (request.query.q ?? "").trim();
    const conds = [ne(users.role, "guest"), eq(users.isBlocked, false)];
    if (q) {
      const p = `%${escapeLikePattern(q)}%`;
      conds.push(
        or(
          ilike(users.displayName, p),
          ilike(users.email, p),
          sql`exists (select 1 from jsonb_array_elements_text(${users.tags}) t where t ilike ${p} escape '\\')`,
        )!,
      );
    }
    return {
      users: await db
        .select({
          id: users.id,
          displayName: users.displayName,
          email: users.email,
          role: users.role,
          tags: users.tags,
        })
        .from(users)
        .where(and(...conds))
        .limit(50),
    };
  });

  app.get("/api/v1/connector/comms/meetings", async (request) => {
    const { auth, session } = await requireConnectorSession(request, { allowChatMention: true });
    const verifiedReq = await verifyEmployeeHeadersIfPresent(
      request,
      "Внешним участникам недоступен список корпоративных встреч",
    );
    const allowedUserIds = new Set<string>();
    const allowedMeetingIds = new Set<string>();
    if (auth.scope === "chat_mention") {
      if (verifiedReq) allowedUserIds.add(verifiedReq.userId);
      else {
        (
          await db
            .select({ userId: conversationMembers.userId })
            .from(conversationMembers)
            .where(eq(conversationMembers.conversationId, auth.conversationId))
        ).forEach((m) => {
          allowedUserIds.add(m.userId);
        });
      }
    } else {
      if (!session) throw new HttpError(404, "Session not found");
      const [src] = await db
        .select({
          id: callSessions.id,
          kind: callSessions.kind,
          conversationId: callSessions.conversationId,
          createdById: callSessions.createdById,
        })
        .from(callSessions)
        .where(eq(callSessions.id, session.callSessionId))
        .limit(1);
      if (src) {
        allowedMeetingIds.add(src.id);
        await collectSourceMeetingUsers(src, allowedUserIds);
      }
    }
    if (allowedUserIds.size > 0) {
      const uids = Array.from(allowedUserIds);
      const [mp, cm] = await Promise.all([
        db
          .select({ callSessionId: meetingParticipants.callSessionId })
          .from(meetingParticipants)
          .where(inArray(meetingParticipants.userId, uids)),
        db
          .select({ id: callSessions.id })
          .from(callSessions)
          .where(and(eq(callSessions.kind, "meeting"), inArray(callSessions.createdById, uids))),
      ]);
      mp.forEach((m) => {
        allowedMeetingIds.add(m.callSessionId);
      });
      cm.forEach((c) => {
        allowedMeetingIds.add(c.id);
      });
    }
    if (allowedMeetingIds.size === 0) return { meetings: [] };
    const rows = await db
      .select({
        id: callSessions.id,
        title: callSessions.title,
        inviteSlug: callSessions.inviteSlug,
        status: callSessions.status,
        scheduledAt: callSessions.scheduledAt,
        durationMinutes: callSessions.durationMinutes,
      })
      .from(callSessions)
      .where(
        and(
          eq(callSessions.kind, "meeting"),
          inArray(callSessions.id, Array.from(allowedMeetingIds)),
          or(
            eq(callSessions.status, "active"),
            gte(callSessions.scheduledAt, new Date(Date.now() - 3_600_000)),
          ),
        ),
      )
      .orderBy(asc(callSessions.scheduledAt), desc(callSessions.createdAt))
      .limit(30);
    const webBase = env.WEB_URL.replace(/\/+$/, "");
    return {
      meetings: rows.map((m) => ({
        ...m,
        scheduledAt: toIsoOrNull(m.scheduledAt),
        url: `${webBase}/m/${m.inviteSlug}`,
      })),
    };
  });

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/connector/sessions/:sessionId/calendar/availability",
    async (request) => {
      const data = parseBody(
        connectorCalendarAvailabilitySchema,
        request.body ?? {},
        "Некорректные параметры запроса занятости",
      );
      const { meeting, viewer } = await resolveConnectorCalendarRequester(
        request,
        request.params.sessionId,
        data as Record<string, unknown>,
      );
      const fromDate = data.from ? new Date(data.from) : new Date();
      const toDate = data.to ? new Date(data.to) : new Date(fromDate.getTime() + 2 * 86_400_000);
      const resolvedUserIds = new Set<string>(data.userIds);
      const resolvedEmails = new Set<string>(data.emails.map((e) => e.trim().toLowerCase()));
      if (data.queries && data.queries.length > 0) {
        const cleanQueries = Array.from(
          new Set(data.queries.map((q) => q.trim().toLowerCase()).filter(Boolean)),
        );
        for (const q of cleanQueries) if (q.includes("@")) resolvedEmails.add(q);
        if (cleanQueries.length > 0) {
          const matchCond = or(
            ...cleanQueries.flatMap((q) => [
              ilike(users.displayName, `%${escapeLikePattern(q)}%`),
              ilike(users.email, escapeLikePattern(q)),
            ]),
          )!;
          const empRows = await db
            .select({ id: users.id, displayName: users.displayName, email: users.email })
            .from(users)
            .where(and(ne(users.role, "guest"), eq(users.isBlocked, false), matchCond))
            .limit(100);
          for (const q of cleanQueries) {
            const matched = empRows.filter(
              (u) => u.displayName.toLowerCase().includes(q) || (u.email ?? "").toLowerCase() === q,
            );
            const pick =
              matched.length === 1
                ? matched[0]
                : matched.find((u) => u.displayName.toLowerCase() === q);
            if (pick) resolvedUserIds.add(pick.id);
          }
        }
      }
      try {
        return await getCalendarAvailability(viewer, {
          from: fromDate.toISOString(),
          to: toDate.toISOString(),
          userIds: Array.from(resolvedUserIds),
          emails: Array.from(resolvedEmails),
          includeOrganizer: data.includeOrganizer,
          durationMinutes: data.durationMinutes,
          slotStepMinutes: data.slotStepMinutes,
          timezone: normalizeTimezone(data.timezone || meeting.timezone || "UTC"),
          proposedStartAt: data.proposedStartAt ?? null,
          excludeMeetingId: data.excludeMeetingId ?? null,
          excludeOccurrenceStartAt: data.excludeOccurrenceStartAt ?? null,
          forceRefresh: data.forceRefresh,
        });
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : "Не удалось проверить занятость",
        );
      }
    },
  );

  app.get<{
    Params: { sessionId: string };
    Querystring: {
      from?: string;
      to?: string;
      timezone?: string;
      includeCancelled?: string;
      requesterUserId?: string;
      requesterIdentity?: string;
    };
  }>("/api/v1/connector/sessions/:sessionId/calendar/schedule", async (request) => {
    const { meeting, viewer } = await resolveConnectorCalendarRequester(
      request,
      request.params.sessionId,
      {
        ...(request.query.requesterUserId
          ? { requesterUserId: request.query.requesterUserId }
          : {}),
        ...(request.query.requesterIdentity
          ? { requesterIdentity: request.query.requesterIdentity }
          : {}),
      },
    );
    const q = parseBody(
      connectorCalendarScheduleQuerySchema,
      request.query ?? {},
      "Некорректные параметры расписания",
    );
    const { from, to: maxTo } = clampCalendarRange(q.from, q.to);
    const to =
      maxTo.getTime() - from.getTime() > 60 * 86_400_000
        ? new Date(from.getTime() + 60 * 86_400_000)
        : maxTo;
    const timezone = normalizeTimezone(q.timezone || meeting.timezone || "UTC");
    const visibleMeetings = await listVisibleMeetingsForUser(viewer.sub, 200);
    const meetingIds = visibleMeetings.map((m) => m.id);
    const orgIds = Array.from(
      new Set(visibleMeetings.map((m) => m.createdById).filter((id): id is string => Boolean(id))),
    );
    const [overrideRows, organizerRows, extRows] = await Promise.all([
      meetingIds.length > 0
        ? db
            .select()
            .from(meetingOccurrenceOverrides)
            .where(inArray(meetingOccurrenceOverrides.callSessionId, meetingIds))
        : Promise.resolve([]),
      orgIds.length > 0
        ? db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, orgIds))
        : Promise.resolve([]),
      db
        .select()
        .from(exchangeExternalEvents)
        .where(
          and(
            eq(exchangeExternalEvents.userId, viewer.sub),
            lt(exchangeExternalEvents.startAt, to),
            gt(exchangeExternalEvents.endAt, from),
            ...(q.includeCancelled ? [] : [eq(exchangeExternalEvents.isCancelled, false)]),
          ),
        )
        .orderBy(asc(exchangeExternalEvents.startAt)),
    ]);
    const orgName = new Map(organizerRows.map((u) => [u.id, u.displayName]));
    const ovByMtg = new Map<string, MeetingOccurrenceOverrideDTO[]>();
    for (const ov of overrideRows)
      (
        ovByMtg.get(ov.callSessionId) ?? ovByMtg.set(ov.callSessionId, []).get(ov.callSessionId)!
      ).push(toOverrideDto(ov));
    const webBase = env.WEB_URL.replace(/\/+$/, "");
    const lsmItems: ConnectorScheduleItemDTO[] = [];
    for (const m of visibleMeetings) {
      for (const occ of expandMeetingOccurrences({
        meetingId: m.id,
        scheduledAt: toIsoOrNull(m.scheduledAt),
        createdAt: toIso(m.createdAt),
        durationMinutes: m.durationMinutes,
        timezone: m.timezone,
        recurrence: m.recurrence ?? null,
        overrides: ovByMtg.get(m.id),
        rangeStart: from,
        rangeEnd: to,
        includeUnscheduled: false,
      })) {
        lsmItems.push({
          id: occ.occurrenceId,
          source: "lsm",
          title: occ.overrideTitle ?? m.title,
          startAt: occ.startAt,
          endAt: occ.endAt,
          isAllDay: false,
          isRecurring: occ.isRecurring,
          location: "LSM.Comms ВКС",
          organizerName: m.createdById ? (orgName.get(m.createdById) ?? null) : null,
          status: m.status,
          meetingId: m.id,
          inviteSlug: m.inviteSlug,
          url: `${webBase}/m/${m.inviteSlug}`,
        });
      }
    }
    const exchangeItems: ConnectorScheduleItemDTO[] = extRows
      .filter(
        (ev) =>
          !lsmItems.some(
            (item) =>
              Math.abs(Date.parse(item.startAt) - ev.startAt.getTime()) <= 60_000 &&
              Math.abs(Date.parse(item.endAt) - ev.endAt.getTime()) <= 60_000,
          ),
      )
      .map((ev) => ({
        id: ev.id,
        source: "exchange",
        title: ev.subject,
        startAt: toIso(ev.startAt),
        endAt: toIso(ev.endAt),
        isAllDay: ev.isAllDay,
        isRecurring: ev.isRecurring,
        location: ev.location ?? null,
        organizerName: ev.organizerName ?? null,
        status: ev.isCancelled ? "cancelled" : (ev.myResponseType ?? "busy"),
        meetingId: null,
        inviteSlug: null,
        url: null,
      }));
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      timezone,
      userId: viewer.sub,
      userName: viewer.displayName,
      items: [...lsmItems, ...exchangeItems].sort(
        (a, b) => Date.parse(a.startAt) - Date.parse(b.startAt),
      ),
      lsmEventsCount: lsmItems.length,
      exchangeEventsCount: exchangeItems.length,
    };
  });

  app.post("/api/v1/connector/chat-mention/reply", async (request, reply) => {
    const data = parseBody(connectorChatMentionReplySchema, request.body ?? {});
    if (extractBearerToken(request.headers.authorization)) {
      const { auth } = await requireConnectorSession(request, {
        allowChatMention: true,
        allowRecentDisconnectMs: 60_000,
      });
      if (auth.conversationId !== data.conversationId || !auth.capabilities.includes("chat_write"))
        throw new HttpError(403, "Forbidden for this conversation");
    } else {
      const agent = await requireAgent(request);
      if (!agent.capabilities.includes("chat_write"))
        throw new HttpError(403, "Agent lacks chat_write capability");
    }
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, data.conversationId))
      .limit(1);
    if (!conv) throw new HttpError(404, "Чат не найден");
    const [inserted] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        senderId: null,
        senderName: data.senderName || "Плюшкин (ИИ)",
        senderRole: "ai_agent",
        type: data.type,
        content: data.content,
        replyToId: await resolveValidReplyTo(conv.id, data.replyToId ?? undefined),
      })
      .returning();
    const [dto] = await hydrateMessages([inserted!], null, { includeThreadSummaries: false });
    await emitConnectorChatMessage(conv.id, dto!);
    void markSenderReadAndNotifyNewMessage(conv.id, dto!);
    return reply.code(201).send({ ok: true, message: dto });
  });

  app.post("/api/v1/connector/comms/meetings", async (request, reply) => {
    const { auth, session: agentSession } = await requireConnectorSession(request, {
      allowChatMention: true,
    });
    const verifiedRequester = await verifyEmployeeHeadersIfPresent(
      request,
      "Внешним участникам запрещено создавать встречи",
    );
    const data = parseBody(
      connectorCreateMeetingSchema,
      request.body ?? {},
      "Invalid meeting payload",
    );
    let sourceMeeting: typeof callSessions.$inferSelect | null = null;
    if (auth.scope !== "chat_mention") {
      if (!agentSession) throw new HttpError(404, "Session not found");
      sourceMeeting =
        (
          await db
            .select()
            .from(callSessions)
            .where(eq(callSessions.id, agentSession.callSessionId))
            .limit(1)
        )[0] ?? null;
    }
    const organizerId = sourceMeeting?.createdById ?? verifiedRequester?.userId ?? null;
    if (!organizerId)
      throw new HttpError(
        403,
        "Не удалось определить внутреннего организатора для создания встречи",
      );
    const candidateSet = new Set<string>([...data.participantIds, organizerId]);
    if (candidateSet.size <= 1) {
      if (sourceMeeting) await collectSourceMeetingUsers(sourceMeeting, candidateSet);
      else if (auth.conversationId) {
        (
          await db
            .select({ userId: conversationMembers.userId })
            .from(conversationMembers)
            .where(eq(conversationMembers.conversationId, auth.conversationId))
        ).forEach((m) => {
          candidateSet.add(m.userId);
        });
      }
    }
    const candidateIds = Array.from(candidateSet);
    const participantIds =
      candidateIds.length > 0
        ? (
            await db.select({ id: users.id }).from(users).where(inArray(users.id, candidateIds))
          ).map((u) => u.id)
        : [];
    const created = await db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(conversations)
        .values({
          type: "meeting",
          title: data.title,
          isExternalAllowed: false,
          createdById: organizerId,
        })
        .returning();
      const [session] = await tx
        .insert(callSessions)
        .values({
          conversationId: conv!.id,
          kind: "meeting",
          title: data.title,
          description:
            data.description ||
            `Встреча создана ИИ-агентом «${auth.agentName}» по итогам обсуждения.`,
          inviteSlug: randomBytes(6).toString("base64url"),
          livekitRoomName: `lsm-meet-${randomBytes(5).toString("hex")}`,
          status: "active",
          scheduledAt: new Date(data.scheduledAt),
          durationMinutes: data.durationMinutes,
          timezone: sourceMeeting?.timezone || "UTC",
          allowExternalGuests: false,
          createdById: organizerId,
        })
        .returning();
      if (participantIds.length > 0) {
        await tx
          .insert(meetingParticipants)
          .values(
            participantIds.map((u) => ({
              callSessionId: session!.id,
              userId: u,
              role: (u === organizerId ? "organizer" : "participant") as
                | "organizer"
                | "participant",
              rsvpStatus: (u === organizerId ? "accepted" : "pending") as "accepted" | "pending",
            })),
          )
          .onConflictDoNothing();
        await tx
          .insert(conversationMembers)
          .values(
            participantIds.map((u) => ({
              conversationId: conv!.id,
              userId: u,
              role: (u === organizerId ? "owner" : "member") as "owner" | "member",
            })),
          )
          .onConflictDoNothing();
      }
      return session!;
    });
    const io = getSocketServer();
    participantIds.forEach((uid) => {
      io?.to(`user:${uid}`).emit("meeting:updated", { meetingId: created.id });
    });
    return reply.code(201).send({
      meeting: {
        id: created.id,
        title: created.title,
        inviteSlug: created.inviteSlug,
        scheduledAt: toIsoOrNull(created.scheduledAt),
        durationMinutes: created.durationMinutes,
        participantCount: participantIds.length,
        url: `${env.WEB_URL.replace(/\/+$/, "")}/m/${created.inviteSlug}`,
      },
    });
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    "/api/v1/connector/recordings/:id/download",
    async (request, reply) => {
      const rawToken =
        extractBearerToken(request.headers.authorization) ??
        (typeof request.query.token === "string" ? request.query.token.trim() : null);
      if (!rawToken) throw new HttpError(401, "Missing recording download token");
      const recId = assertUuid(request.params.id, 400, "Invalid recording id");
      const payload = await verifyRecordingDownloadToken(rawToken);
      if (!payload || payload.recordingId !== recId)
        throw new HttpError(401, "Invalid or expired recording download token");
      const [agent] = await db
        .select({ id: aiAgents.id, enabled: aiAgents.enabled, capabilities: aiAgents.capabilities })
        .from(aiAgents)
        .where(eq(aiAgents.id, payload.agentId))
        .limit(1);
      if (!agent?.enabled || !agent.capabilities.includes("recording_read"))
        throw new HttpError(403, "Agent is not permitted to download recordings");
      const [rec] = await db.select().from(recordings).where(eq(recordings.id, recId)).limit(1);
      if (!rec) throw new HttpError(404, "Запись не найдена");
      const ext = rec.s3Key.endsWith(".ogg")
        ? "ogg"
        : rec.mode === "audio_only" || rec.s3Key.endsWith(".mp3")
          ? "mp3"
          : "mp4";
      return streamS3ToFastifyReply({
        key: rec.s3Key,
        request,
        reply,
        fileName: `recording-${rec.id}.${ext}`,
        download: true,
        fallbackContentType:
          ext === "ogg" ? "audio/ogg" : ext === "mp3" ? "audio/mpeg" : "video/mp4",
      });
    },
  );

  app.addContentTypeParser("application/webhook+json", { parseAs: "string" }, (_req, body, done) =>
    done(null, body),
  );

  app.post("/api/v1/webhooks/livekit", async (request) => {
    let event: Awaited<ReturnType<typeof receiveLivekitWebhook>>;
    try {
      event = await receiveLivekitWebhook(
        typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {}),
        request.headers.authorization,
      );
    } catch (err) {
      app.log.warn({ err }, "Invalid LiveKit webhook");
      throw new HttpError(400, "Invalid LiveKit webhook");
    }

    if (event.event === "egress_ended" && event.egressInfo?.egressId) {
      const hasError =
        Boolean(event.egressInfo.error) ||
        event.egressInfo.status === 4 ||
        event.egressInfo.status === 5;
      const nextStatus = hasError ? "failed" : "completed";
      const completedAt = new Date();
      const [existingRec] = await db
        .select()
        .from(recordings)
        .where(eq(recordings.egressId, event.egressInfo.egressId))
        .limit(1);
      const durationSec = existingRec
        ? Math.max(0, Math.round((completedAt.getTime() - existingRec.createdAt.getTime()) / 1000))
        : null;
      const sizeBytes =
        !hasError && existingRec ? await headObjectSizeFromS3(existingRec.s3Key) : null;
      const [rec] = await db
        .update(recordings)
        .set({
          status: nextStatus,
          completedAt,
          ...(durationSec !== null ? { durationSec } : {}),
          ...(sizeBytes !== null ? { sizeBytes } : {}),
        })
        .where(
          and(
            eq(recordings.egressId, event.egressInfo.egressId),
            ne(recordings.status, "completed"),
            ne(recordings.status, "failed"),
          ),
        )
        .returning();
      if (rec && sizeBytes !== null) invalidateGlobalStorageUsageCache();
      const targetRec = rec ?? existingRec ?? null;
      if (targetRec) {
        cancelRecordingCompletionFallback(targetRec.id);
        const [meeting] = await db
          .select()
          .from(callSessions)
          .where(eq(callSessions.id, targetRec.callSessionId))
          .limit(1);
        if (meeting && rec) {
          getSocketServer()
            ?.to(`conversation:${meeting.conversationId}`)
            .emit("meeting:recording", {
              meetingId: meeting.id,
              recordingId: null,
              mode: null,
              layout: null,
              status: nextStatus,
            });
          await postSystemMessage(
            meeting.conversationId,
            hasError
              ? `Запись встречи завершилась с ошибкой (${event.egressInfo.error || "Egress error"}).`
              : `Запись встречи готова и сохранена в S3: ${rec.s3Key}`,
          );
        }
        if (meeting && !hasError)
          void dispatchRecordingReadyWebhooks(meeting, targetRec).catch((err) =>
            app.log.error({ err }, "Failed recording.ready webhook"),
          );
      }
    }
    if (event.event === "room_finished" && event.room?.name) {
      const { direct, target } = await findCallSessionByAnyRoom(event.room.name);
      if (target) {
        const bo = await closeBreakoutsIfAllRoomsEmpty(target.id, event.room.name);
        if (bo.uncertain)
          app.log.warn(
            { meetingId: target.id, roomName: event.room.name },
            "Skipping room_finished due to LiveKit error",
          );
        else if (direct && bo.hadActiveSession && !bo.closedSession)
          app.log.info(
            { meetingId: target.id, roomName: event.room.name },
            "Ignoring room_finished while breakout rooms active",
          );
        else if (direct || (bo.hadActiveSession && bo.closedSession && bo.mainRoomEmpty)) {
          await endMeetingLifecycle({
            session: target,
            reason: "room_finished",
            mode: "end",
            actor: { id: null, name: "LiveKit", role: "system" },
            auditAction: "meeting.ended",
            auditSummary: `Комната встречи «${target.title}» завершена (room_finished)`,
          });
        }
      }
    }
    if (
      (event.event === "participant_joined" || event.event === "participant_left") &&
      event.room?.name
    ) {
      const roomName = event.room.name;
      const identity = event.participant?.identity;
      if (identity?.startsWith("user:") && isValidUuid(identity.slice(5))) {
        const { target } = await findCallSessionByAnyRoom(roomName);
        if (target) {
          if (event.event === "participant_joined" && target.status !== "ended")
            markUserInLivekitCall(identity.slice(5), target.id, roomName, event.participant?.sid);
          else if (event.event === "participant_left")
            unmarkUserInLivekitCall(identity.slice(5), target.id, roomName, event.participant?.sid);
        }
      }
      void handleBreakoutLivekitParticipantWebhook(roomName).catch(() => {});
    }
    return { ok: true };
  });

  app.post("/api/v1/connector/usage", async (request, reply) => {
    const agent = await requireAgent(request);
    const data = parseBody(
      connectorReportAiUsageSchema,
      request.body ?? {},
      "Invalid AI usage payload",
    );
    return reply
      .code(201)
      .send({ ok: true, id: await recordAiUsage({ ...data, agentId: agent.id }) });
  });
}
