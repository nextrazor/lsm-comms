import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  aiMeetingDraftRequestSchema,
  applyGlossaryToTranscript,
  calendarAvailabilityQuerySchema,
  cancelMeetingOccurrenceSchema,
  createJiraFromActionItemSchema,
  createMeetingSchema,
  detectWakeWord,
  type ExchangeNotifyMode,
  exchangeNotifyModeSchema,
  formatRecurrenceSummary,
  inviteAgentSchema,
  type JoinMeetingResponse,
  joinGuestSchema,
  type LobbyRequestDTO,
  type LobbyWaitingResponse,
  type MeetingActionItemDTO,
  type MeetingCatchUpResponseDTO,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  moderateMeetingSchema,
  normalizeTimezone,
  type RecordingLayout,
  type RecordingMode,
  roomFloorUpdateSchema,
  type ServerToClientEvents,
  shouldShowInMeetingsList,
  startRecordingSchema,
  submitTranscriptAudioChunkSchema,
  submitTranscriptUtteranceSchema,
  switchAgentModeSchema,
  type TranscriptSource,
  type TranscriptUtteranceDTO,
  transcriptExportFormatSchema,
  updateMeetingActionItemSchema,
  updateMeetingOccurrenceSchema,
  updateMeetingParticipantRoleSchema,
  updateMeetingRsvpSchema,
  updateMeetingSchema,
  updateRecordingLayoutSchema,
} from "@lsm/shared";
import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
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
  exchangeAccounts,
  exchangeMeetingLinks,
  lobbyRequests,
  meetingAiInsights,
  meetingOccurrenceOverrides,
  meetingParticipants,
  meetingTranscriptSegments,
  recordings,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireEmployee } from "../lib/http.js";
import {
  toInsightsDto,
  toIso,
  toOverrideDto,
  toRecordingDto,
  toToolLogDto,
  toTranscriptDto,
} from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { getLatestMeetingHeartbeat, getPublicAiConfig } from "../services/ai-config.js";
import { enqueueAndDispatchAgentWebhook, sendAgentWebhook } from "../services/ai-connector.js";
import { generateAiMeetingDraft } from "../services/ai-meeting-draft.js";
import { recordAuditLog } from "../services/audit.js";
import {
  type AnyAuthToken,
  extractBearerToken,
  signConnectorToken,
  type UserTokenPayload,
  verifyAuthToken,
} from "../services/auth.js";
import { getCalendarAvailability } from "../services/availability.js";
import {
  clampCalendarRange,
  expandMeetingsToCalendarEvents,
  fetchUserExternalEvents,
} from "../services/calendar-expansion.js";
import { ensureMeetingJoinMembershipAndAcceptInvites } from "../services/call-lifecycle-helpers.js";
import {
  pushMeetingToExchangeForUser,
  pushMeetingToExchangeWithGrace,
  pushOccurrenceCancelToExchange,
  pushOccurrenceUpdateToExchange,
  resolveAntiSpamUpdateMode,
} from "../services/exchange-sync.js";
import {
  createLivekitParticipantToken,
  listLivekitParticipants,
  muteAllLivekitAudio,
  muteLivekitParticipantAudio,
  muteLivekitParticipantVideo,
  removeLivekitParticipant,
  startMeetingRecording,
  updateMeetingRecordingLayout,
} from "../services/livekit.js";
import {
  listScopedMeetingTranscriptMessages,
  listVisibleDirectCallsWithArtifactsForUser,
  notifyFirstTranscriptArtifact,
} from "../services/meeting-artifacts-meta.js";
import { clearPausedRecordingState } from "../services/meeting-empty-lifecycle.js";
import {
  attachUnseenFlagToMeetings,
  notifyNewInternalMeetingInvite,
} from "../services/meeting-invite-notify.js";
import {
  assertMeetingJoinable,
  loadPublicMeetingBySlug,
  shouldReactivateRescheduledMeeting,
} from "../services/meeting-join.js";
import {
  canGuestAccessEndedMeetingArtifact,
  computeSpeakerTalkTime,
} from "../services/meeting-link-artifacts.js";
import {
  buildCallSummariesBatch as buildMeetingSummariesBatch,
  buildMeetingSummary,
  canManageCallAgent,
  dispatchMeetingCallInvites,
  drainPendingNormalBatch,
  emitMeetingEventToUsers,
  endMeetingLifecycle,
  enqueueNormalUtteranceForBatch,
  evaluateArtifactAccess,
  flushPendingNormalBatch,
  isMeetingCurrentlyLive,
  isMeetingHostOrAdmin,
  isMeetingInDirectFollowUpWindow,
  isSessionPastBargeInGraceWindow,
  issueGuestJoinSession,
  listMeetingParticipantsDto,
  markMeetingDirectFollowUpWindow,
} from "../services/meeting-ops.js";
import {
  computeMeetingParticipantPatch,
  deduplicateOptionalExternalEmails,
  haveEmailListsChanged,
  resolveCreateMeetingParticipants,
} from "../services/meeting-participants-helper.js";
import {
  clearUnseenMeetingForAllUsers,
  clearUnseenMeetingForUsers,
} from "../services/meeting-reminders.js";
import {
  extractUserIdFromIdentity,
  getCallModerationRights,
  getOrganizerIdentitiesForMeeting,
  isModeratorTarget,
  isProtectedMeetingTarget,
  resolveSpeakerTierForMeeting,
} from "../services/meeting-security.js";
import { emitToEligibleMeetingTranscriptUsers } from "../services/meeting-transcript-events.js";
import { checkRecordingQuota } from "../services/quotas.js";
import {
  emitMeetingUpdatedForParticipants,
  findActiveLiveRecording,
  hasOtherActiveRecording,
  stopAndFinalizeRecording,
} from "../services/recording-control.js";
import { streamS3ToFastifyReply } from "../services/s3.js";
import { postSystemMessage } from "../services/system-message.js";
import { ensureSignedAvatarUrl } from "../services/user-profile.js";
import { callPlushkinControl } from "./ai-config.js";

export { canManageCallAgent };

const generateInviteSlug = () => {
  const r = randomBytes(5).toString("hex");
  return `${r.slice(0, 3)}-${r.slice(3, 7)}-${r.slice(7, 10)}`;
};
const hashWaitingToken = (raw: string) => createHash("sha256").update(raw).digest("hex");
const verifyWaitingTokenHash = (raw: string, expected: string) => {
  const a = Buffer.from(hashWaitingToken(raw), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};
const fmtRuDateTime = (d: Date, timeZone: string) =>
  d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });

function sanitizeRecurrence(
  rule: MeetingRecurrenceRule | null | undefined,
): MeetingRecurrenceRule | null {
  if (!rule || rule.frequency === "none") return null;
  const byWeekday =
    rule.frequency === "weekly" && rule.byWeekday?.length
      ? Array.from(new Set(rule.byWeekday.filter((d) => d >= 1 && d <= 7))).sort((a, b) => a - b)
      : undefined;
  return {
    frequency: rule.frequency,
    interval: Math.max(1, Math.min(52, rule.interval || 1)),
    ...(byWeekday ? { byWeekday } : {}),
    endType: rule.endType ?? "never",
    until: rule.endType === "until" ? (rule.until ?? null) : null,
    count: rule.endType === "count" ? (rule.count ?? null) : null,
  };
}

async function resolveValidEmployeeIds(rawIds: string[] | undefined): Promise<string[]> {
  if (!rawIds?.length) return [];
  const uniq = Array.from(new Set(rawIds));
  const validSet = new Set(
    (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, uniq), inArray(users.role, ["admin", "employee"])))
    ).map((r) => r.id),
  );
  return uniq.filter((id) => validSet.has(id));
}

async function splitExternalAttendeeEmails(
  rawEmails: string[] | undefined,
  organizerId: string | null,
) {
  if (!rawEmails?.length) return { matchedUserIds: [] as string[], externalEmails: [] as string[] };
  const normalized = Array.from(
    new Set(rawEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
  ).slice(0, 100);
  if (normalized.length === 0) return { matchedUserIds: [], externalEmails: [] };
  const [matchedUsers, matchedExch, orgRows] = await Promise.all([
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(inArray(users.email, normalized), inArray(users.role, ["admin", "employee"]))),
    db
      .select({ userId: exchangeAccounts.userId, email: exchangeAccounts.email })
      .from(exchangeAccounts)
      .where(inArray(exchangeAccounts.email, normalized)),
    organizerId
      ? db.select({ email: users.email }).from(users).where(eq(users.id, organizerId)).limit(1)
      : Promise.resolve([]),
  ]);
  const matchedIds = new Set<string>();
  const matchedEmails = new Set<string>();
  if (orgRows[0]?.email) matchedEmails.add(orgRows[0].email.toLowerCase());
  matchedUsers.forEach((u) => {
    if (u.id !== organizerId) matchedIds.add(u.id);
    if (u.email) matchedEmails.add(u.email.toLowerCase());
  });
  matchedExch.forEach((a) => {
    if (a.userId !== organizerId) matchedIds.add(a.userId);
    if (a.email) matchedEmails.add(a.email.toLowerCase());
  });
  return {
    matchedUserIds:
      matchedIds.size > 0 ? await resolveValidEmployeeIds(Array.from(matchedIds)) : [],
    externalEmails: normalized.filter((e) => !matchedEmails.has(e)),
  };
}

type ArtifactAccessMeeting = Pick<
  typeof callSessions.$inferSelect,
  | "id"
  | "conversationId"
  | "createdById"
  | "recordingAccess"
  | "recordingAccessUserIds"
  | "transcriptAccess"
  | "transcriptAccessUserIds"
>;
const loadMeetingMembership = (meeting: { id: string; conversationId: string }, userId: string) =>
  Promise.all([
    db
      .select({ userId: meetingParticipants.userId })
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.userId, userId),
        ),
      )
      .limit(1),
    db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, meeting.conversationId),
          eq(conversationMembers.userId, userId),
        ),
      )
      .limit(1),
  ]);

export async function canUserAccessMeetingArtifact(
  viewer: UserTokenPayload,
  meeting: ArtifactAccessMeeting,
  kind: "recording" | "transcript",
): Promise<boolean> {
  if (viewer.role === "guest") return false;
  if (viewer.role === "admin" || (meeting.createdById && meeting.createdById === viewer.sub))
    return true;
  const policy = kind === "recording" ? meeting.recordingAccess : meeting.transcriptAccess;
  const rawIds =
    kind === "recording" ? meeting.recordingAccessUserIds : meeting.transcriptAccessUserIds;
  const selectedUserIds = Array.isArray(rawIds) ? rawIds : [];
  if (policy === "organizer_only") return false;
  if (policy === "all_employees") return true;
  if (policy === "selected_users") return selectedUserIds.includes(viewer.sub);
  const [[part], [mem]] = await loadMeetingMembership(meeting, viewer.sub);
  return evaluateArtifactAccess({
    viewer,
    meeting,
    policy,
    selectedUserIds,
    participantUserIds: new Set(part ? [part.userId] : []),
    conversationMemberIds: new Set(mem ? [mem.userId] : []),
  });
}

export async function canAuthAccessMeetingTranscriptByConversation(
  auth: AnyAuthToken,
  conversationId: string,
): Promise<boolean> {
  if (auth.kind === "connector") return true;
  if (auth.kind === "user" && auth.role === "guest") return false;
  const [meeting] = await db
    .select({
      id: callSessions.id,
      conversationId: callSessions.conversationId,
      createdById: callSessions.createdById,
      status: callSessions.status,
      allowExternalGuests: callSessions.allowExternalGuests,
      recordingAccess: callSessions.recordingAccess,
      recordingAccessUserIds: callSessions.recordingAccessUserIds,
      transcriptAccess: callSessions.transcriptAccess,
      transcriptAccessUserIds: callSessions.transcriptAccessUserIds,
    })
    .from(callSessions)
    .where(and(eq(callSessions.conversationId, conversationId), eq(callSessions.kind, "meeting")))
    .limit(1);
  if (!meeting) return auth.kind !== "guest";
  if (auth.kind === "guest") return canGuestAccessEndedMeetingArtifact(auth, meeting, "transcript");
  return canUserAccessMeetingArtifact(auth, meeting, "transcript");
}

export async function listVisibleMeetingsForUser(
  userId: string,
  limit = 200,
): Promise<Array<typeof callSessions.$inferSelect>> {
  const [parts, mems] = await Promise.all([
    db
      .select({ callSessionId: meetingParticipants.callSessionId })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.userId, userId)),
    db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(and(eq(conversationMembers.userId, userId), eq(conversations.type, "meeting"))),
  ]);
  const conds = [eq(callSessions.createdById, userId)];
  if (parts.length > 0)
    conds.push(
      inArray(
        callSessions.id,
        parts.map((r) => r.callSessionId),
      ),
    );
  if (mems.length > 0)
    conds.push(
      inArray(
        callSessions.conversationId,
        mems.map((r) => r.conversationId),
      ),
    );
  return db
    .select()
    .from(callSessions)
    .where(and(eq(callSessions.kind, "meeting"), or(...conds)))
    .orderBy(
      sql`CASE WHEN ${callSessions.status} <> 'ended' OR ${callSessions.recurrence} IS NOT NULL THEN 0 ELSE 1 END`,
      desc(callSessions.createdAt),
    )
    .limit(limit);
}

export async function canUserViewMeeting(
  viewer: UserTokenPayload,
  meeting: { id: string; conversationId: string; createdById: string | null },
  opts?: { allowAdminOverride?: boolean },
): Promise<boolean> {
  if (viewer.role === "guest") return false;
  if (
    (opts?.allowAdminOverride && viewer.role === "admin") ||
    (meeting.createdById && meeting.createdById === viewer.sub)
  )
    return true;
  const [[p], [m]] = await loadMeetingMembership(meeting, viewer.sub);
  return Boolean(p || m);
}

const isMeetingOrganizedByUser = (s: MeetingSummary, uid: string) =>
  s.createdById === uid || s.participants.some((p) => p.userId === uid && p.role === "organizer");

export async function findMeetingOrThrow(
  rawId: string,
  onlyMeetingKind = true,
  notFoundMsg = "Встреча не найдена",
) {
  const id = assertUuid(rawId, 404, notFoundMsg);
  const [m] = await db
    .select()
    .from(callSessions)
    .where(
      onlyMeetingKind
        ? and(eq(callSessions.id, id), eq(callSessions.kind, "meeting"))
        : eq(callSessions.id, id),
    )
    .limit(1);
  if (!m) throw new HttpError(404, notFoundMsg);
  return m;
}

const getActiveAgentSessions = (meetingId: string) =>
  db
    .select({ session: aiAgentSessions, agent: aiAgents })
    .from(aiAgentSessions)
    .innerJoin(aiAgents, eq(aiAgentSessions.agentId, aiAgents.id))
    .where(
      and(
        eq(aiAgentSessions.callSessionId, meetingId),
        ne(aiAgentSessions.status, "disconnected"),
        ne(aiAgentSessions.status, "error"),
      ),
    );

const getActiveRecordingOrThrow = async (meetingId: string) => {
  const rec = await findActiveLiveRecording(meetingId);
  if (!rec) throw new HttpError(404, "Активная запись не найдена");
  return rec;
};

async function loadMeetingNotifySet(
  meeting: { id: string; createdById: string | null },
  extraUserId?: string,
): Promise<Set<string>> {
  const partRows = await db
    .select({ userId: meetingParticipants.userId })
    .from(meetingParticipants)
    .where(eq(meetingParticipants.callSessionId, meeting.id));
  return new Set<string>([
    ...partRows.map((p) => p.userId),
    ...(extraUserId ? [extraUserId] : []),
    ...(meeting.createdById ? [meeting.createdById] : []),
  ]);
}

async function authorizeTranscript(
  request: FastifyRequest,
  meetingId: string,
  enforcePolicy = false,
) {
  const auth = await requireAnyAuth(request);
  if (auth.kind === "connector") throw new HttpError(401, "Unauthorized");
  const meeting = await findMeetingOrThrow(meetingId, false);
  if (enforcePolicy) {
    if (auth.kind === "guest") {
      if (!canGuestAccessEndedMeetingArtifact(auth, meeting, "transcript"))
        throw new HttpError(403, "Доступ ограничен политикой transcriptAccess");
      return { auth, meeting };
    }
    if (auth.role === "guest")
      throw new HttpError(403, "Внешним участникам недоступны итоги и экспорт встречи");
    if (!(await canUserAccessMeetingArtifact(auth, meeting, "transcript")))
      throw new HttpError(403, "Доступ ограничен политикой transcriptAccess");
    return { auth, meeting };
  }
  if (auth.kind === "guest") {
    if (
      auth.meetingId !== meeting.id ||
      meeting.status === "ended" ||
      (meeting.transcriptAccess !== "participants" && meeting.transcriptAccess !== "all_employees")
    ) {
      throw new HttpError(403, "Доступ к транскрипту ограничен");
    }
  } else if (!(await canUserAccessMeetingArtifact(auth, meeting, "transcript")))
    throw new HttpError(403, "Нет прав на просмотр транскрипта встречи");
  return { auth, meeting };
}

async function requireParticipantOrGuest(request: FastifyRequest, meetingId: string) {
  const auth = await requireAnyAuth(request);
  if (auth.kind === "connector") throw new HttpError(401, "Unauthorized");
  const meeting = await findMeetingOrThrow(meetingId, false);
  if (auth.kind === "guest") {
    if (auth.meetingId !== meeting.id) throw new HttpError(403, "Нет доступа к этой встрече");
  } else if (!(await canUserViewMeeting(auth, meeting, { allowAdminOverride: true })))
    throw new HttpError(403, "Нет доступа к этой встрече");
  return { auth, meeting };
}

async function authorizeInsightsMutation(request: FastifyRequest, meetingId: string) {
  const auth = await requireEmployee(
    request,
    "Внешним участникам недоступно управление задачами встречи",
  );
  const meeting = await findMeetingOrThrow(meetingId, false);
  if (!(await canUserAccessMeetingArtifact(auth, meeting, "transcript")))
    throw new HttpError(403, "Нет прав доступа к итогам встречи");
  const tier = await resolveSpeakerTierForMeeting(auth, meeting);
  if (tier !== "internal" && tier !== "organizer")
    throw new HttpError(403, "Внешним участникам недоступно управление задачами встречи");
  return { auth, meeting };
}

const AUDIO_RATE_WINDOW_MS = 60_000;
const AUDIO_RATE_MAX = 45;
const AUDIO_RATE_CAP = 5_000;
const audioChunkRateMap = new Map<string, { count: number; windowStart: number }>();
function checkAudioRate(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const rec = audioChunkRateMap.get(key);
  if (!rec || now - rec.windowStart >= AUDIO_RATE_WINDOW_MS) {
    audioChunkRateMap.delete(key);
    audioChunkRateMap.set(key, { count: 1, windowStart: now });
    if (audioChunkRateMap.size > AUDIO_RATE_CAP) {
      for (const [k, v] of audioChunkRateMap)
        if (now - v.windowStart >= AUDIO_RATE_WINDOW_MS || audioChunkRateMap.size > AUDIO_RATE_CAP)
          audioChunkRateMap.delete(k);
    }
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.count >= AUDIO_RATE_MAX)
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((rec.windowStart + AUDIO_RATE_WINDOW_MS - now) / 1000)),
    };
  rec.count++;
  return { allowed: true, retryAfterSec: 0 };
}

const estimateSegSec = (s: { startedAt: Date; endedAt: Date; text: string }) => {
  const raw = Math.max(0, (s.endedAt.getTime() - s.startedAt.getTime()) / 1000);
  return raw >= 0.8 && raw <= 180
    ? raw
    : Math.max(1, s.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
};

const fmtSrtTs = (msInput: number) => {
  const s = Math.max(0, Math.round(msInput));
  return `${String(Math.floor(s / 3_600_000)).padStart(2, "0")}:${String(Math.floor((s % 3_600_000) / 60_000)).padStart(2, "0")}:${String(Math.floor((s % 60_000) / 1000)).padStart(2, "0")},${String(s % 1000).padStart(3, "0")}`;
};

type TranscriptExportSeg = Pick<
  typeof meetingTranscriptSegments.$inferSelect,
  "startedAt" | "endedAt" | "speakerName" | "text"
>;
function formatTranscriptExport(p: {
  meeting: typeof callSessions.$inferSelect;
  segments: TranscriptExportSeg[];
  insights: typeof meetingAiInsights.$inferSelect | null;
  format: "md" | "txt" | "srt";
  query: string;
}): string {
  const { meeting, segments, insights, format, query } = p;
  if (format === "srt") {
    if (segments.length === 0) return "";
    const anchor = segments[0]!.startedAt.getTime();
    return `${segments
      .map((seg, i) => {
        const start = Math.max(0, seg.startedAt.getTime() - anchor);
        let end =
          seg.endedAt.getTime() - anchor >= start + 500
            ? seg.endedAt.getTime() - anchor
            : start + Math.max(1500, Math.round(estimateSegSec(seg) * 1000));
        const next = segments[i + 1];
        if (next) {
          const ns = Math.max(0, next.startedAt.getTime() - anchor);
          if (ns > start + 500 && end > ns) end = ns;
        }
        return `${i + 1}\n${fmtSrtTs(start)} --> ${fmtSrtTs(Math.max(end, start + 1000))}\n${seg.speakerName}: ${seg.text.trim()}`;
      })
      .join("\n\n")}\n`;
  }
  const dateLabel = toIso(meeting.scheduledAt ?? meeting.createdAt);
  if (format === "txt") {
    return `${[`Встреча: ${meeting.title}`, `Дата (UTC): ${dateLabel}`, ...(query ? [`Фильтр: ${query}`] : []), "", ...(segments.length ? segments.map((s) => `[${s.startedAt.toISOString().slice(11, 19)}] ${s.speakerName}: ${s.text.trim()}`) : ["(Нет подходящих реплик)"])].join("\n")}\n`;
  }
  const lines = [
    `# Транскрипт встречи: ${meeting.title}`,
    "",
    `- **Дата (UTC):** ${dateLabel}`,
    `- **Сегментов:** ${segments.length}`,
    ...(query ? [`- **Фильтр:** \`${query.replace(/`/g, "'")}\``] : []),
    "",
  ];
  if (!query && insights) {
    if (insights.summary.trim()) lines.push("## ИИ-резюме", "", insights.summary.trim(), "");
    if (insights.decisions.length > 0)
      lines.push("## Решения", "", ...insights.decisions.map((d) => `- ${d}`), "");
    if (insights.actionItems.length > 0) {
      lines.push(
        "## Задачи (Action Items)",
        "",
        ...insights.actionItems.map((item) => {
          const url = item.jiraUrl && /^https?:\/\//i.test(item.jiraUrl) ? item.jiraUrl : null;
          const meta = [
            item.assigneeName ? `@${item.assigneeName}` : null,
            item.dueDate ? `срок: ${item.dueDate}` : null,
            item.jiraKey ? (url ? `[${item.jiraKey}](${url})` : item.jiraKey) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return `- [${item.status === "done" ? "x" : " "}] ${item.text}${meta ? ` (${meta})` : ""}`;
        }),
        "",
      );
    }
  }
  lines.push(
    "## Стенограмма",
    "",
    ...(segments.length
      ? segments.map(
          (s) =>
            `- **[${s.startedAt.toISOString().slice(11, 19)}] ${s.speakerName}:** ${s.text.trim()}`,
        )
      : ["_Нет подходящих реплик._"]),
    "",
  );
  return lines.join("\n");
}

async function notifyInvitedMeetingUsers(
  meeting: typeof callSessions.$inferSelect,
  auth: UserTokenPayload,
  userIds: string[],
  ring: boolean,
) {
  if (userIds.length === 0) return;
  if (ring && meeting.status !== "ended")
    return dispatchMeetingCallInvites({
      io: getSocketServer(),
      call: meeting,
      inviterId: auth.sub,
      inviterName: auth.displayName,
      targetUserIds: userIds,
      addToMeeting: false,
    });
  await notifyNewInternalMeetingInvite(meeting, auth, userIds);
}

export async function registerMeetingRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { scope?: string; scheduledOnly?: string; includeEmpty?: string } }>(
    "/api/v1/meetings",
    async (request) => {
      const auth = await requireEmployee(request);
      const [meetingRows, directWithArtifacts] = await Promise.all([
        listVisibleMeetingsForUser(auth.sub, 200),
        request.query.scheduledOnly === "true"
          ? Promise.resolve([])
          : listVisibleDirectCallsWithArtifactsForUser(auth.sub, 80),
      ]);
      const combined = [...meetingRows, ...directWithArtifacts].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      let summaries = await attachUnseenFlagToMeetings(
        await buildMeetingSummariesBatch(combined, auth),
        auth.sub,
      );
      if (request.query.includeEmpty !== "true")
        summaries = summaries.filter((m) => shouldShowInMeetingsList(m));
      if (request.query.scope === "organized")
        summaries = summaries.filter((m) => isMeetingOrganizedByUser(m, auth.sub));
      if (request.query.scheduledOnly === "true")
        summaries = summaries.filter((m) => m.scheduledAt !== null);
      return { meetings: summaries };
    },
  );

  app.get<{ Querystring: { from?: string; to?: string; scope?: string; includeInstant?: string } }>(
    "/api/v1/calendar/events",
    async (request) => {
      const auth = await requireEmployee(request);
      const { from, to } = clampCalendarRange(request.query.from, request.query.to);
      let meetings = await attachUnseenFlagToMeetings(
        await buildMeetingSummariesBatch(await listVisibleMeetingsForUser(auth.sub, 300), auth),
        auth.sub,
      );
      if ((request.query.scope ?? "mine") === "organized")
        meetings = meetings.filter((m) => isMeetingOrganizedByUser(m, auth.sub));
      const [events, externalEvents] = await Promise.all([
        expandMeetingsToCalendarEvents({
          meetings,
          rangeStart: from,
          rangeEnd: to,
          includeUnscheduled: request.query.includeInstant !== "false",
        }),
        fetchUserExternalEvents(auth.sub, from, to),
      ]);
      return { from: from.toISOString(), to: to.toISOString(), events, externalEvents, meetings };
    },
  );

  app.post("/api/v1/calendar/availability", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(
      calendarAvailabilityQuerySchema,
      request.body,
      "Некорректные параметры запроса занятости",
    );
    try {
      return await getCalendarAvailability(auth, data);
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : "Не удалось получить расписание участников",
      );
    }
  });

  app.post("/api/v1/calendar/ai-draft", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(
      aiMeetingDraftRequestSchema,
      request.body,
      "Опишите встречу чуть подробнее (минимум 2 символа)",
    );
    try {
      return await generateAiMeetingDraft(auth, data);
    } catch (err) {
      throw new HttpError(
        500,
        err instanceof Error ? err.message : "Не удалось сформировать черновик встречи",
      );
    }
  });

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id, false);
    if (!(await canUserViewMeeting(auth, meeting, { allowAdminOverride: true })))
      throw new HttpError(403, "Нет доступа к этой встрече");
    return { meeting: await buildMeetingSummary(meeting, auth) };
  });

  app.post("/api/v1/meetings", async (request, reply) => {
    const auth = await requireEmployee(request);
    const data = parseBody(createMeetingSchema, request.body);
    const description = data.description?.trim() || null;
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    if (scheduledAt && !Number.isFinite(scheduledAt.getTime()))
      throw new HttpError(400, "Некорректная дата и время встречи");
    const timezone = normalizeTimezone(data.timezone);
    const recurrence = scheduledAt ? sanitizeRecurrence(data.recurrence) : null;
    const [pIds, optPIds, mIds, recIds, trIds, splitExt, splitOptExt] = await Promise.all([
      resolveValidEmployeeIds(data.participantIds),
      resolveValidEmployeeIds(data.optionalParticipantIds),
      resolveValidEmployeeIds(data.moderatorUserIds),
      resolveValidEmployeeIds(data.recordingAccessUserIds),
      resolveValidEmployeeIds(data.transcriptAccessUserIds),
      splitExternalAttendeeEmails(data.externalAttendeeEmails, auth.sub),
      splitExternalAttendeeEmails(data.optionalExternalAttendeeEmails, auth.sub),
    ]);
    const optExternalEmails = deduplicateOptionalExternalEmails(
      splitExt.externalEmails,
      splitOptExt.externalEmails,
    );
    const { invitedIds, modSet, optSet } = resolveCreateMeetingParticipants({
      organizerId: auth.sub,
      participantIds: pIds,
      optionalParticipantIds: optPIds,
      moderatorUserIds: mIds,
      matchedRequiredIds: splitExt.matchedUserIds,
      matchedOptionalIds: splitOptExt.matchedUserIds,
    });
    const { conv, meeting } = await db.transaction(async (tx) => {
      const [c] = await tx
        .insert(conversations)
        .values({
          type: "meeting",
          title: data.title,
          description,
          isExternalAllowed: data.allowExternalGuests,
          createdById: auth.sub,
        })
        .returning();
      await tx
        .insert(conversationMembers)
        .values([
          { conversationId: c!.id, userId: auth.sub, role: "owner" as const },
          ...invitedIds.map((u) => ({ conversationId: c!.id, userId: u, role: "member" as const })),
        ])
        .onConflictDoNothing();
      const inviteSlug = generateInviteSlug();
      const [m] = await tx
        .insert(callSessions)
        .values({
          conversationId: c!.id,
          kind: "meeting",
          title: data.title,
          description,
          inviteSlug,
          livekitRoomName: `lsm-${inviteSlug}`,
          status: "active",
          scheduledAt,
          durationMinutes: data.durationMinutes,
          timezone,
          recurrence,
          allowExternalGuests: data.allowExternalGuests,
          lobbyEnabled: data.allowExternalGuests ? data.lobbyEnabled : false,
          breakoutRoomsEnabled: data.breakoutRoomsEnabled,
          recordingMode: data.recordingMode,
          recordingLayout: data.recordingLayout,
          autoStartRecording: data.autoStartRecording,
          autoGenerateSummary: data.autoGenerateSummary,
          sendSummaryByEmail: data.sendSummaryByEmail,
          recordingAccess: data.recordingAccess,
          recordingAccessUserIds: data.recordingAccess === "selected_users" ? recIds : [],
          transcriptAccess: data.transcriptAccess,
          transcriptAccessUserIds: data.transcriptAccess === "selected_users" ? trIds : [],
          externalAttendeeEmails: splitExt.externalEmails,
          optionalExternalAttendeeEmails: optExternalEmails,
          createdById: auth.sub,
        })
        .returning();
      await tx
        .insert(meetingParticipants)
        .values([
          {
            callSessionId: m!.id,
            userId: auth.sub,
            role: "organizer" as const,
            rsvpStatus: "accepted" as const,
            isOptional: false,
          },
          ...invitedIds.map((u) => ({
            callSessionId: m!.id,
            userId: u,
            role: (modSet.has(u) ? "moderator" : "participant") as "moderator" | "participant",
            rsvpStatus: "pending" as const,
            isOptional: optSet.has(u),
          })),
        ])
        .onConflictDoNothing();
      return { conv: c!, meeting: m! };
    });
    const scheduleNote = scheduledAt
      ? ` Запланирована на ${fmtRuDateTime(scheduledAt, timezone)} (${data.durationMinutes} мин${recurrence ? `, ${formatRecurrenceSummary(recurrence, scheduledAt.toISOString(), timezone)}` : ""}).`
      : "";
    await postSystemMessage(
      conv.id,
      `Встреча «${data.title}» создана пользователем ${auth.displayName}.${scheduleNote} Чат сохраняется после завершения звонка.`,
    );
    emitMeetingEventToUsers([auth.sub, ...invitedIds], "meeting:updated", meeting.id);
    await notifyInvitedMeetingUsers(meeting, auth, invitedIds, data.ringParticipants === true);
    if (scheduledAt && data.syncToExchange !== false)
      await pushMeetingToExchangeWithGrace(auth.sub, meeting.id, {
        force: data.syncToExchange === true,
      });
    return reply.code(201).send({ meeting: await buildMeetingSummary(meeting, auth) });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/meetings/:id", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(updateMeetingSchema, request.body);
    const meeting = await findMeetingOrThrow(request.params.id);
    const onlyMods =
      (data.breakoutRoomsEnabled !== undefined || data.lobbyEnabled !== undefined) &&
      Object.entries(data).every(
        ([k, v]) => v === undefined || k === "breakoutRoomsEnabled" || k === "lobbyEnabled",
      );
    if (onlyMods) {
      if (!(await getCallModerationRights(auth, meeting)).canModerate)
        throw new HttpError(
          403,
          "Действие доступно только организатору, модератору или администратору",
        );
    } else if (!isMeetingHostOrAdmin(auth, meeting))
      throw new HttpError(403, "Действие доступно только организатору встречи или администратору");

    const updates: Partial<typeof callSessions.$inferInsert> = {};
    const convUpdates: Partial<typeof conversations.$inferInsert> = {};
    if (data.title !== undefined) {
      updates.title = data.title;
      convUpdates.title = data.title;
    }
    if (data.description !== undefined) {
      const c = data.description?.trim() || null;
      updates.description = c;
      convUpdates.description = c;
    }
    if (data.scheduledAt !== undefined) {
      if (data.scheduledAt === null) {
        updates.scheduledAt = null;
        updates.recurrence = null;
      } else {
        const dt = new Date(data.scheduledAt);
        if (!Number.isFinite(dt.getTime()))
          throw new HttpError(400, "Некорректная дата и время встречи");
        updates.scheduledAt = dt;
        if (
          shouldReactivateRescheduledMeeting(
            meeting.status,
            dt,
            data.durationMinutes ?? meeting.durationMinutes ?? 60,
          )
        ) {
          updates.status = "active";
          updates.endedAt = null;
        }
      }
    }
    if (data.durationMinutes !== undefined) updates.durationMinutes = data.durationMinutes;
    if (data.timezone !== undefined) updates.timezone = normalizeTimezone(data.timezone);
    if (data.recurrence !== undefined)
      updates.recurrence = (
        data.scheduledAt !== undefined
          ? updates.scheduledAt
          : meeting.scheduledAt
      )
        ? sanitizeRecurrence(data.recurrence)
        : null;
    if (data.allowExternalGuests !== undefined) {
      updates.allowExternalGuests = data.allowExternalGuests;
      convUpdates.isExternalAllowed = data.allowExternalGuests;
      if (!data.allowExternalGuests) updates.lobbyEnabled = false;
    }
    if (data.lobbyEnabled !== undefined)
      updates.lobbyEnabled =
        (data.allowExternalGuests ?? meeting.allowExternalGuests) ? data.lobbyEnabled : false;
    if (data.breakoutRoomsEnabled !== undefined)
      updates.breakoutRoomsEnabled = data.breakoutRoomsEnabled;
    if (data.recordingMode !== undefined) updates.recordingMode = data.recordingMode;
    if (data.recordingLayout !== undefined) updates.recordingLayout = data.recordingLayout;
    if (data.autoStartRecording !== undefined) updates.autoStartRecording = data.autoStartRecording;
    if (data.autoGenerateSummary !== undefined)
      updates.autoGenerateSummary = data.autoGenerateSummary;
    if (data.sendSummaryByEmail !== undefined) updates.sendSummaryByEmail = data.sendSummaryByEmail;
    if (data.recordingAccess !== undefined) {
      updates.recordingAccess = data.recordingAccess;
      if (data.recordingAccess !== "selected_users") updates.recordingAccessUserIds = [];
    }
    if (data.recordingAccessUserIds !== undefined)
      updates.recordingAccessUserIds =
        (data.recordingAccess ?? meeting.recordingAccess) === "selected_users"
          ? await resolveValidEmployeeIds(data.recordingAccessUserIds)
          : [];
    if (data.transcriptAccess !== undefined) {
      updates.transcriptAccess = data.transcriptAccess;
      if (data.transcriptAccess !== "selected_users") updates.transcriptAccessUserIds = [];
    }
    if (data.transcriptAccessUserIds !== undefined)
      updates.transcriptAccessUserIds =
        (data.transcriptAccess ?? meeting.transcriptAccess) === "selected_users"
          ? await resolveValidEmployeeIds(data.transcriptAccessUserIds)
          : [];

    let extraMatchedIds: string[] = [];
    let extraOptMatchedIds: string[] = [];
    let externalEmailsChanged = false;
    const ownerForExt = meeting.createdById ?? auth.sub;
    if (
      data.externalAttendeeEmails !== undefined ||
      data.optionalExternalAttendeeEmails !== undefined
    ) {
      const nextReqRaw = data.externalAttendeeEmails ?? meeting.externalAttendeeEmails ?? [];
      const nextOptRaw =
        data.optionalExternalAttendeeEmails ?? meeting.optionalExternalAttendeeEmails ?? [];
      const [splitExt, splitOptExt] = await Promise.all([
        splitExternalAttendeeEmails(nextReqRaw, ownerForExt),
        splitExternalAttendeeEmails(nextOptRaw, ownerForExt),
      ]);
      const optEmails = deduplicateOptionalExternalEmails(
        splitExt.externalEmails,
        splitOptExt.externalEmails,
      );
      extraMatchedIds = splitExt.matchedUserIds;
      extraOptMatchedIds = splitOptExt.matchedUserIds;
      externalEmailsChanged =
        haveEmailListsChanged(meeting.externalAttendeeEmails, splitExt.externalEmails) ||
        haveEmailListsChanged(meeting.optionalExternalAttendeeEmails, optEmails);
      updates.externalAttendeeEmails = splitExt.externalEmails;
      updates.optionalExternalAttendeeEmails = optEmails;
    }
    const needPartSync =
      data.participantIds !== undefined ||
      data.optionalParticipantIds !== undefined ||
      extraMatchedIds.length > 0 ||
      extraOptMatchedIds.length > 0 ||
      data.moderatorUserIds !== undefined;
    const [validModIds, validBaseIds, validOptIds] = await Promise.all([
      data.moderatorUserIds !== undefined ? resolveValidEmployeeIds(data.moderatorUserIds) : null,
      data.participantIds !== undefined ? resolveValidEmployeeIds(data.participantIds) : null,
      data.optionalParticipantIds !== undefined
        ? resolveValidEmployeeIds(data.optionalParticipantIds)
        : null,
    ]);

    const txRes = await db.transaction(async (tx) => {
      const updatedMeeting =
        Object.keys(updates).length > 0
          ? ((
              await tx
                .update(callSessions)
                .set(updates)
                .where(eq(callSessions.id, meeting.id))
                .returning()
            )[0] ?? meeting)
          : meeting;
      if (Object.keys(convUpdates).length > 0)
        await tx
          .update(conversations)
          .set(convUpdates)
          .where(eq(conversations.id, meeting.conversationId));
      const existingParts = await tx
        .select()
        .from(meetingParticipants)
        .where(eq(meetingParticipants.callSessionId, meeting.id));
      const affectedUserIds = new Set<string>([
        ...existingParts.map((p) => p.userId),
        auth.sub,
        ...(meeting.createdById ? [meeting.createdById] : []),
      ]);
      const finalParticipantIds = new Set<string>(existingParts.map((p) => p.userId));
      let participantsChanged = externalEmailsChanged;
      let removedUserIds: string[] = [];
      let newlyAddedUserIds: string[] = [];
      if (needPartSync) {
        const patch = computeMeetingParticipantPatch({
          organizerId: meeting.createdById ?? null,
          existingParts,
          validBaseIds,
          validOptIds,
          validModIds,
          extraMatchedIds,
          extraOptMatchedIds,
          hasModUpdate: data.moderatorUserIds !== undefined,
          hasOptUpdate: data.optionalParticipantIds !== undefined,
        });
        if (patch.changed) participantsChanged = true;
        removedUserIds = patch.removedUserIds;
        if (removedUserIds.length > 0) {
          await tx
            .delete(meetingParticipants)
            .where(
              and(
                eq(meetingParticipants.callSessionId, meeting.id),
                inArray(meetingParticipants.userId, removedUserIds),
              ),
            );
          await tx
            .delete(conversationMembers)
            .where(
              and(
                eq(conversationMembers.conversationId, meeting.conversationId),
                inArray(conversationMembers.userId, removedUserIds),
              ),
            );
          removedUserIds.forEach((u) => {
            finalParticipantIds.delete(u);
          });
        }
        newlyAddedUserIds = patch.newlyAdded.map((p) => p.userId);
        if (patch.newlyAdded.length > 0) {
          await tx
            .insert(meetingParticipants)
            .values(
              patch.newlyAdded.map((p) => ({
                callSessionId: meeting.id,
                userId: p.userId,
                role: p.role,
                rsvpStatus: "pending" as const,
                isOptional: p.isOptional,
              })),
            )
            .onConflictDoNothing();
          await tx
            .insert(conversationMembers)
            .values(
              newlyAddedUserIds.map((u) => ({
                conversationId: meeting.conversationId,
                userId: u,
                role: "member" as const,
              })),
            )
            .onConflictDoNothing();
          newlyAddedUserIds.forEach((u) => {
            affectedUserIds.add(u);
            finalParticipantIds.add(u);
          });
        }
        if (patch.toModeratorIds.length > 0)
          await tx
            .update(meetingParticipants)
            .set({ role: "moderator" })
            .where(inArray(meetingParticipants.id, patch.toModeratorIds));
        if (patch.toParticipantIds.length > 0)
          await tx
            .update(meetingParticipants)
            .set({ role: "participant" })
            .where(inArray(meetingParticipants.id, patch.toParticipantIds));
        if (patch.toOptionalIds.length > 0)
          await tx
            .update(meetingParticipants)
            .set({ isOptional: true })
            .where(inArray(meetingParticipants.id, patch.toOptionalIds));
        if (patch.toRequiredIds.length > 0)
          await tx
            .update(meetingParticipants)
            .set({ isOptional: false })
            .where(inArray(meetingParticipants.id, patch.toRequiredIds));
      }
      const oldMs = meeting.scheduledAt?.getTime() ?? null;
      const newMs = updatedMeeting.scheduledAt?.getTime() ?? null;
      const recurrenceChanged =
        JSON.stringify(meeting.recurrence ?? null) !==
        JSON.stringify(updatedMeeting.recurrence ?? null);
      if (
        !updatedMeeting.recurrence ||
        recurrenceChanged ||
        (meeting.recurrence && oldMs !== newMs)
      )
        await tx
          .delete(meetingOccurrenceOverrides)
          .where(eq(meetingOccurrenceOverrides.callSessionId, meeting.id));
      return {
        updatedMeeting,
        affectedUserIds,
        finalParticipantIds,
        participantsChanged,
        removedUserIds,
        newlyAddedUserIds,
        scheduleChanged:
          oldMs !== newMs ||
          meeting.durationMinutes !== updatedMeeting.durationMinutes ||
          meeting.timezone !== updatedMeeting.timezone ||
          recurrenceChanged,
        contentChanged:
          meeting.title !== updatedMeeting.title ||
          (meeting.description ?? null) !== (updatedMeeting.description ?? null),
      };
    });

    const {
      updatedMeeting,
      affectedUserIds,
      finalParticipantIds,
      participantsChanged,
      removedUserIds,
      newlyAddedUserIds,
      scheduleChanged,
      contentChanged,
    } = txRes;
    const io = getSocketServer();
    removedUserIds.forEach((u) => {
      io?.in(`user:${u}`).socketsLeave(`conversation:${meeting.conversationId}`);
    });
    if (removedUserIds.length > 0)
      void clearUnseenMeetingForUsers("lsm", meeting.id, removedUserIds);
    if (scheduleChanged) {
      const tz = normalizeTimezone(updatedMeeting.timezone);
      const when = updatedMeeting.scheduledAt
        ? `${fmtRuDateTime(updatedMeeting.scheduledAt, tz)} (${updatedMeeting.durationMinutes} мин${updatedMeeting.recurrence ? `, ${formatRecurrenceSummary(updatedMeeting.recurrence, updatedMeeting.scheduledAt.toISOString(), tz)}` : ""})`
        : "без привязки к дате";
      await postSystemMessage(
        meeting.conversationId,
        `Расписание встречи изменено пользователем ${auth.displayName}: ${when}.`,
      );
    }
    emitMeetingEventToUsers(affectedUserIds, "meeting:updated", meeting.id);
    if (participantsChanged)
      io?.to(`meeting:${meeting.id}`)
        .to(`conversation:${meeting.conversationId}`)
        .emit("meeting:participants_updated", {
          meetingId: meeting.id,
          participants: await listMeetingParticipantsDto(meeting.id),
        });
    const addedToNotify = newlyAddedUserIds.filter((u) => u !== auth.sub);
    if (addedToNotify.length > 0)
      await notifyInvitedMeetingUsers(
        updatedMeeting,
        auth,
        addedToNotify,
        (await isMeetingCurrentlyLive(updatedMeeting.id, updatedMeeting.livekitRoomName)) &&
          data.ringAdded !== false,
      );
    if (
      meeting.title !== updatedMeeting.title ||
      meeting.lobbyEnabled !== updatedMeeting.lobbyEnabled ||
      meeting.allowExternalGuests !== updatedMeeting.allowExternalGuests ||
      meeting.breakoutRoomsEnabled !== updatedMeeting.breakoutRoomsEnabled
    ) {
      io?.to(`conversation:${meeting.conversationId}`).emit("meeting:room_updated", {
        meetingId: meeting.id,
        title: updatedMeeting.title,
        lobbyEnabled: updatedMeeting.lobbyEnabled,
        allowExternalGuests: updatedMeeting.allowExternalGuests,
        breakoutRoomsEnabled: updatedMeeting.breakoutRoomsEnabled,
        status: updatedMeeting.status,
      });
    }
    let exchangeSync: { synced: boolean; skipped?: boolean; sendMode?: string; error?: string } = {
      synced: false,
      skipped: true,
    };
    const syncUserId = meeting.createdById ?? auth.sub;
    if (
      (
        await db
          .select({ id: exchangeMeetingLinks.id })
          .from(exchangeMeetingLinks)
          .where(
            and(
              eq(exchangeMeetingLinks.callSessionId, meeting.id),
              eq(exchangeMeetingLinks.userId, syncUserId),
            ),
          )
          .limit(1)
      )[0]
    ) {
      const hasAttendees =
        Array.from(finalParticipantIds).some((u) => u !== syncUserId) ||
        (updatedMeeting.externalAttendeeEmails ?? []).length > 0 ||
        (updatedMeeting.optionalExternalAttendeeEmails ?? []).length > 0;
      const sendMode = resolveAntiSpamUpdateMode({
        notifyMode: data.notifyAttendees ?? "auto",
        scheduleChanged,
        contentChanged,
        participantsChanged,
        hasAttendees,
      });
      exchangeSync =
        sendMode === "SKIP"
          ? { synced: true, skipped: true, sendMode: "SKIP" }
          : await pushMeetingToExchangeForUser(syncUserId, meeting.id, {
              force: true,
              sendMode,
            }).catch((e) => ({ synced: false, error: e instanceof Error ? e.message : String(e) }));
    }
    return { meeting: await buildMeetingSummary(updatedMeeting, auth), exchangeSync };
  });

  app.patch<{ Params: { id: string } }>("/api/v1/meetings/:id/occurrences", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(updateMeetingOccurrenceSchema, request.body);
    const meeting = await findMeetingOrThrow(request.params.id);
    if (!isMeetingHostOrAdmin(auth, meeting))
      throw new HttpError(
        403,
        "Переносить экземпляры серии может только организатор или администратор",
      );
    if (!meeting.scheduledAt || !meeting.recurrence || meeting.recurrence.frequency === "none")
      throw new HttpError(
        400,
        "Встреча не является повторяющейся серией. Используйте общий перенос встречи.",
      );
    const origDate = new Date(data.originalStartAt);
    const newStart = data.newStartAt ? new Date(data.newStartAt) : null;
    if (!Number.isFinite(origDate.getTime()))
      throw new HttpError(400, "Некорректная исходная дата экземпляра");
    if (newStart && !Number.isFinite(newStart.getTime()))
      throw new HttpError(400, "Некорректная новая дата и время встречи");
    const [ex] = await db
      .select()
      .from(meetingOccurrenceOverrides)
      .where(
        and(
          eq(meetingOccurrenceOverrides.callSessionId, meeting.id),
          eq(meetingOccurrenceOverrides.originalStartAt, origDate),
        ),
      )
      .limit(1);
    const effStart = newStart ?? ex?.overrideStartAt ?? origDate;
    const effDur = data.durationMinutes ?? ex?.overrideDurationMinutes ?? meeting.durationMinutes;
    const effTitle = data.title !== undefined ? data.title : (ex?.overrideTitle ?? null);
    const effDesc =
      data.description !== undefined
        ? data.description?.trim() || null
        : (ex?.overrideDescription ?? null);
    const vals = {
      callSessionId: meeting.id,
      originalStartAt: origDate,
      occurrenceIndex: data.occurrenceIndex,
      isCancelled: false,
      overrideStartAt: effStart,
      overrideDurationMinutes: effDur,
      overrideTitle: effTitle,
      overrideDescription: effDesc,
      updatedAt: new Date(),
    };
    const [saved] = ex
      ? await db
          .update(meetingOccurrenceOverrides)
          .set(vals)
          .where(eq(meetingOccurrenceOverrides.id, ex.id))
          .returning()
      : await db.insert(meetingOccurrenceOverrides).values(vals).returning();
    const tz = normalizeTimezone(meeting.timezone);
    if (effStart.getTime() !== origDate.getTime() || effDur !== meeting.durationMinutes) {
      await postSystemMessage(
        meeting.conversationId,
        `Одна встреча серии от ${fmtRuDateTime(origDate, tz)} перенесена на ${fmtRuDateTime(effStart, tz)} (${effDur} мин) пользователем ${auth.displayName}.`,
      );
    }
    const affectedIds = await loadMeetingNotifySet(meeting, auth.sub);
    const syncUid = meeting.createdById ?? auth.sub;
    const notifyMode: ExchangeNotifyMode = Array.from(affectedIds).some((u) => u !== syncUid)
      ? data.notifyAttendees
      : "none";
    const exchangeSync = await pushOccurrenceUpdateToExchange(
      syncUid,
      meeting,
      data.occurrenceIndex,
      {
        startIso: effStart.toISOString(),
        endIso: new Date(effStart.getTime() + Math.max(5, effDur) * 60_000).toISOString(),
        ...(effTitle !== null ? { title: effTitle } : {}),
        ...(data.description !== undefined ? { description: effDesc } : {}),
      },
      notifyMode,
    ).catch((e) => ({ synced: false, error: e instanceof Error ? e.message : String(e) }));
    emitMeetingEventToUsers(affectedIds, "meeting:updated", meeting.id);
    return { ok: true, override: toOverrideDto(saved!), exchangeSync };
  });

  app.delete<{
    Params: { id: string };
    Querystring: { originalStartAt?: string; occurrenceIndex?: string; notifyAttendees?: string };
  }>("/api/v1/meetings/:id/occurrences", async (request) => {
    const auth = await requireEmployee(request);
    const raw =
      request.body && typeof request.body === "object"
        ? (request.body as Record<string, unknown>)
        : {};
    const data = parseBody(cancelMeetingOccurrenceSchema, {
      originalStartAt: raw.originalStartAt ?? request.query.originalStartAt,
      occurrenceIndex:
        raw.occurrenceIndex !== undefined
          ? Number(raw.occurrenceIndex)
          : request.query.occurrenceIndex !== undefined
            ? Number(request.query.occurrenceIndex)
            : undefined,
      notifyAttendees: raw.notifyAttendees ?? request.query.notifyAttendees ?? "auto",
    });
    const meeting = await findMeetingOrThrow(request.params.id);
    if (!isMeetingHostOrAdmin(auth, meeting))
      throw new HttpError(403, "Отменить встречу может только организатор или администратор");
    if (!meeting.scheduledAt || !meeting.recurrence || meeting.recurrence.frequency === "none")
      throw new HttpError(400, "Встреча не является повторяющейся серией.");
    const origDate = new Date(data.originalStartAt);
    if (!Number.isFinite(origDate.getTime()))
      throw new HttpError(400, "Некорректная исходная дата экземпляра");
    const [ex] = await db
      .select()
      .from(meetingOccurrenceOverrides)
      .where(
        and(
          eq(meetingOccurrenceOverrides.callSessionId, meeting.id),
          eq(meetingOccurrenceOverrides.originalStartAt, origDate),
        ),
      )
      .limit(1);
    if (ex)
      await db
        .update(meetingOccurrenceOverrides)
        .set({ occurrenceIndex: data.occurrenceIndex, isCancelled: true, updatedAt: new Date() })
        .where(eq(meetingOccurrenceOverrides.id, ex.id));
    else
      await db.insert(meetingOccurrenceOverrides).values({
        callSessionId: meeting.id,
        originalStartAt: origDate,
        occurrenceIndex: data.occurrenceIndex,
        isCancelled: true,
      });
    await postSystemMessage(
      meeting.conversationId,
      `Встреча серии от ${fmtRuDateTime(origDate, normalizeTimezone(meeting.timezone))} отменена пользователем ${auth.displayName}.`,
    );
    const notifyIds = await loadMeetingNotifySet(meeting, auth.sub);
    const syncUid = meeting.createdById ?? auth.sub;
    const exchangeSync = await pushOccurrenceCancelToExchange(
      syncUid,
      meeting.id,
      data.occurrenceIndex,
      Array.from(notifyIds).some((u) => u !== syncUid) ? data.notifyAttendees : "none",
    ).catch((e) => ({ synced: false, error: e instanceof Error ? e.message : String(e) }));
    emitMeetingEventToUsers(notifyIds, "meeting:updated", meeting.id);
    return { ok: true, exchangeSync };
  });

  app.delete<{ Params: { id: string }; Querystring: { notify?: string } }>(
    "/api/v1/meetings/:id",
    async (request) => {
      const auth = await requireEmployee(request);
      const meeting = await findMeetingOrThrow(request.params.id);
      if (!isMeetingHostOrAdmin(auth, meeting))
        throw new HttpError(403, "Удалить встречу может только организатор или администратор");
      const notifyIds = await loadMeetingNotifySet(meeting, auth.sub);
      const parsedNotify = exchangeNotifyModeSchema.safeParse(request.query.notify);
      const notifyMode: ExchangeNotifyMode = Array.from(notifyIds).some((u) => u !== auth.sub)
        ? parsedNotify.success
          ? parsedNotify.data
          : "auto"
        : "none";
      await endMeetingLifecycle({
        session: meeting,
        reason: "host_ended",
        mode: "delete",
        actor: { id: auth.sub, name: auth.displayName, role: auth.role, ipAddress: request.ip },
        notifyMode,
        deleteNotifyUserIds: notifyIds,
        auditAction: "meeting.deleted",
        auditSummary: `Удалена встреча «${meeting.title}»`,
      });
      await clearUnseenMeetingForAllUsers("lsm", meeting.id);
      return { ok: true, id: meeting.id };
    },
  );

  app.patch<{ Params: { id: string } }>("/api/v1/meetings/:id/rsvp", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(updateMeetingRsvpSchema, request.body);
    const meeting = await findMeetingOrThrow(request.params.id);
    const [existing] = await db
      .select()
      .from(meetingParticipants)
      .where(
        and(
          eq(meetingParticipants.callSessionId, meeting.id),
          eq(meetingParticipants.userId, auth.sub),
        ),
      )
      .limit(1);
    if (existing)
      await db
        .update(meetingParticipants)
        .set({ rsvpStatus: data.status })
        .where(eq(meetingParticipants.id, existing.id));
    else if (meeting.createdById === auth.sub || auth.role === "admin") {
      await Promise.all([
        db
          .insert(meetingParticipants)
          .values({
            callSessionId: meeting.id,
            userId: auth.sub,
            role: meeting.createdById === auth.sub ? "organizer" : "participant",
            rsvpStatus: data.status,
          })
          .onConflictDoNothing(),
        db
          .insert(conversationMembers)
          .values({ conversationId: meeting.conversationId, userId: auth.sub, role: "member" })
          .onConflictDoNothing(),
      ]);
    } else throw new HttpError(403, "Вы не приглашены на эту встречу");
    void clearUnseenMeetingForUsers("lsm", meeting.id, [auth.sub]);
    emitMeetingEventToUsers(await loadMeetingNotifySet(meeting), "meeting:updated", meeting.id);
    return { meeting: await buildMeetingSummary(meeting, auth) };
  });

  app.get<{ Params: { slug: string } }>("/api/v1/meetings/slug/:slug", async (request) => ({
    meeting: await loadPublicMeetingBySlug(request.params.slug),
  }));

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/join", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id);
    await assertMeetingJoinable(meeting);
    await ensureMeetingJoinMembershipAndAcceptInvites(meeting, auth.sub);
    emitMeetingEventToUsers([auth.sub], "meeting:updated", meeting.id);
    const [uRow] = await db
      .select({ avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, auth.sub))
      .limit(1);
    const identity = `user:${auth.sub}`;
    const [lkToken, summary] = await Promise.all([
      createLivekitParticipantToken({
        roomName: meeting.livekitRoomName,
        identity,
        name: auth.displayName,
        isExternal: false,
        avatarUrl: ensureSignedAvatarUrl("user", auth.sub, uRow?.avatarUrl),
      }),
      buildMeetingSummary(meeting, auth),
    ]);
    return {
      meeting: summary,
      livekit: { url: env.LIVEKIT_PUBLIC_URL, roomName: meeting.livekitRoomName, token: lkToken },
      chatToken: extractBearerToken(request.headers.authorization)!,
      participant: { identity, displayName: auth.displayName, isExternal: false },
    } satisfies JoinMeetingResponse;
  });

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/rejoin-guest", async (request) => {
    const meetingId = assertUuid(request.params.id, 404, "Встреча не найдена");
    const rawToken = extractBearerToken(request.headers.authorization);
    if (!rawToken) throw new HttpError(401, "Требуется токен гостя");
    const auth = await verifyAuthToken(rawToken);
    if (auth?.kind !== "guest" || auth.readonly)
      throw new HttpError(401, "Недействительный токен гостя");
    if (auth.meetingId !== meetingId) throw new HttpError(403, "Нет доступа к этой встрече");
    const meeting = await findMeetingOrThrow(meetingId);
    if (meeting.conversationId !== auth.conversationId)
      throw new HttpError(403, "Нет доступа к этой встрече");
    await assertMeetingJoinable(meeting);
    return issueGuestJoinSession(meeting, auth.displayName, auth.sub);
  });

  app.post<{ Params: { slug: string } }>(
    "/api/v1/meetings/slug/:slug/join-guest",
    async (request, reply) => {
      const { displayName } = parseBody(
        joinGuestSchema,
        request.body,
        "Укажите имя для входа во встречу",
      );
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(
          and(eq(callSessions.inviteSlug, request.params.slug), eq(callSessions.kind, "meeting")),
        )
        .limit(1);
      if (!meeting) throw new HttpError(404, "Встреча не найдена");
      if (meeting.status === "ended") throw new HttpError(409, "Встреча уже завершена");
      if (!meeting.allowExternalGuests)
        throw new HttpError(403, "Подключение внешних участников отключено организатором встречи");
      await assertMeetingJoinable(meeting);
      if (!meeting.lobbyEnabled) return issueGuestJoinSession(meeting, displayName);
      const waitingToken = randomBytes(24).toString("hex");
      const [reqRow] = await db
        .insert(lobbyRequests)
        .values({
          callSessionId: meeting.id,
          displayName,
          waitingTokenHash: hashWaitingToken(waitingToken),
          status: "waiting",
        })
        .returning();
      getSocketServer()
        ?.to(`meeting-host:${meeting.id}`)
        .emit("meeting:lobby_request", {
          id: reqRow!.id,
          meetingId: meeting.id,
          displayName: reqRow!.displayName,
          status: "waiting",
          createdAt: toIso(reqRow!.createdAt),
        });
      return reply.code(202).send({
        waiting: true,
        requestId: reqRow!.id,
        waitingToken,
        meeting: {
          id: meeting.id,
          title: meeting.title,
          inviteSlug: meeting.inviteSlug,
          lobbyEnabled: true,
        },
      } satisfies LobbyWaitingResponse);
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id/lobby", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id);
    if (!isMeetingHostOrAdmin(auth, meeting))
      throw new HttpError(403, "Управление комнатой ожидания доступно только организатору");
    const rows = await db
      .select({
        id: lobbyRequests.id,
        displayName: lobbyRequests.displayName,
        status: lobbyRequests.status,
        createdAt: lobbyRequests.createdAt,
      })
      .from(lobbyRequests)
      .where(and(eq(lobbyRequests.callSessionId, meeting.id), eq(lobbyRequests.status, "waiting")))
      .orderBy(asc(lobbyRequests.createdAt));
    return {
      requests: rows.map(
        (r): LobbyRequestDTO => ({
          id: r.id,
          meetingId: meeting.id,
          displayName: r.displayName,
          status: r.status,
          createdAt: toIso(r.createdAt),
        }),
      ),
    };
  });

  for (const decision of ["admit", "reject"] as const) {
    app.post<{ Params: { id: string; requestId: string } }>(
      `/api/v1/meetings/:id/lobby/:requestId/${decision}`,
      async (request) => {
        const auth = await requireEmployee(request);
        const meetingId = assertUuid(request.params.id, 404, "Запрос или встреча не найдены");
        const reqId = assertUuid(request.params.requestId, 404, "Запрос или встреча не найдены");
        const meeting = await findMeetingOrThrow(meetingId);
        if (!isMeetingHostOrAdmin(auth, meeting))
          throw new HttpError(403, "Управление комнатой ожидания доступно только организатору");
        const guestIdentity = `guest:${randomBytes(6).toString("hex")}`;
        const status = decision === "admit" ? "admitted" : "rejected";
        const [row] = await db
          .update(lobbyRequests)
          .set({
            status,
            resolvedAt: new Date(),
            ...(decision === "admit" ? { guestIdentity } : {}),
          })
          .where(
            and(
              eq(lobbyRequests.id, reqId),
              eq(lobbyRequests.callSessionId, meeting.id),
              eq(lobbyRequests.status, "waiting"),
            ),
          )
          .returning();
        if (!row) throw new HttpError(404, "Запрос в комнате ожидания не найден или уже обработан");
        const io = getSocketServer();
        if (decision === "admit") {
          io?.to(`lobby:${row.id}`).emit(
            "lobby:admitted",
            await issueGuestJoinSession(
              meeting,
              row.displayName,
              row.guestIdentity ?? guestIdentity,
            ),
          );
          await postSystemMessage(
            meeting.conversationId,
            `${auth.displayName} допустил(а) гостя «${row.displayName}» из комнаты ожидания.`,
          );
        } else
          io?.to(`lobby:${row.id}`).emit("lobby:rejected", {
            requestId: row.id,
            reason: "Организатор отклонил запрос на вход во встречу",
          });
        io?.to(`meeting-host:${meeting.id}`).emit("meeting:lobby_resolved", {
          meetingId: meeting.id,
          requestId: row.id,
          status,
        });
        return decision === "admit" ? { ok: true, requestId: row.id } : { ok: true };
      },
    );
  }

  app.get<{ Params: { slug: string; requestId: string }; Querystring: { waitingToken?: string } }>(
    "/api/v1/meetings/slug/:slug/lobby/:requestId/status",
    async (request) => {
      const wt = request.query.waitingToken;
      if (!wt || !z.string().uuid().safeParse(request.params.requestId).success)
        throw new HttpError(401, "Неверный токен ожидания");
      const [meeting] = await db
        .select()
        .from(callSessions)
        .where(
          and(eq(callSessions.inviteSlug, request.params.slug), eq(callSessions.kind, "meeting")),
        )
        .limit(1);
      if (!meeting) throw new HttpError(401, "Неверный токен ожидания");
      const [row] = await db
        .select({
          id: lobbyRequests.id,
          displayName: lobbyRequests.displayName,
          status: lobbyRequests.status,
          waitingTokenHash: lobbyRequests.waitingTokenHash,
          guestIdentity: lobbyRequests.guestIdentity,
          resolvedAt: lobbyRequests.resolvedAt,
        })
        .from(lobbyRequests)
        .where(
          and(
            eq(lobbyRequests.id, request.params.requestId),
            eq(lobbyRequests.callSessionId, meeting.id),
          ),
        )
        .limit(1);
      if (!row || !verifyWaitingTokenHash(wt, row.waitingTokenHash))
        throw new HttpError(401, "Неверный токен ожидания");
      if (row.status === "waiting")
        return !meeting.allowExternalGuests || meeting.status === "ended"
          ? { status: "rejected", reason: "Вход внешних гостей в эту встречу закрыт" }
          : { status: "waiting" };
      if (row.status === "rejected" || !meeting.allowExternalGuests || meeting.status === "ended")
        return {
          status: "rejected",
          reason: "Организатор отклонил запрос или вход во встречу закрыт",
        };
      if (row.resolvedAt && Date.now() - row.resolvedAt.getTime() > 600_000)
        return {
          status: "rejected",
          reason: "Срок действия приглашения в комнату ожидания истёк. Запросите вход заново.",
        };
      return {
        status: "admitted",
        session: await issueGuestJoinSession(
          meeting,
          row.displayName,
          row.guestIdentity ?? undefined,
        ),
      };
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id/recordings", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id, false);
    if (!(await canUserAccessMeetingArtifact(auth, meeting, "recording")))
      throw new HttpError(403, "Доступ к записям этой встречи ограничен настройками организатора");
    return {
      recordings: (
        await db
          .select()
          .from(recordings)
          .where(eq(recordings.callSessionId, meeting.id))
          .orderBy(desc(recordings.createdAt))
      ).map(toRecordingDto),
    };
  });

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id/transcripts", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id, false);
    if (!(await canUserAccessMeetingArtifact(auth, meeting, "transcript")))
      throw new HttpError(
        403,
        "Доступ к транскрибации этой встречи ограничен настройками организатора",
      );
    return { transcripts: await listScopedMeetingTranscriptMessages(meeting) };
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string; download?: string } }>(
    "/api/v1/recordings/:id/stream",
    async (request, reply) => {
      const rawToken =
        extractBearerToken(request.headers.authorization) ??
        (typeof request.query.token === "string" ? request.query.token : null);
      if (!rawToken) throw new HttpError(401, "Unauthorized");
      const auth = await verifyAuthToken(rawToken);
      if (!auth) throw new HttpError(401, "Invalid token");
      if (auth.kind === "connector" || (auth.kind === "user" && auth.role === "guest"))
        throw new HttpError(403, "Доступ к записям разрешен только сотрудникам");
      const [rec] = await db
        .select({
          id: recordings.id,
          callSessionId: recordings.callSessionId,
          s3Key: recordings.s3Key,
          mode: recordings.mode,
        })
        .from(recordings)
        .where(eq(recordings.id, assertUuid(request.params.id, 404, "Запись не найдена")))
        .limit(1);
      if (!rec) throw new HttpError(404, "Запись не найдена");
      const meeting = await findMeetingOrThrow(rec.callSessionId, false, "Запись не найдена");
      const canStream =
        auth.kind === "guest"
          ? canGuestAccessEndedMeetingArtifact(auth, meeting, "recording")
          : await canUserAccessMeetingArtifact(auth, meeting, "recording");
      if (!canStream)
        throw new HttpError(
          403,
          "Доступ к записям этой встречи ограничен настройками организатора",
        );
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
        download: request.query.download === "1",
        fallbackContentType:
          ext === "ogg" ? "audio/ogg" : ext === "mp3" ? "audio/mpeg" : "video/mp4",
      });
    },
  );

  app.patch<{ Params: { id: string; userId: string } }>(
    "/api/v1/meetings/:id/participants/:userId/role",
    async (request) => {
      const auth = await requireEmployee(request);
      const sessionId = assertUuid(request.params.id, 404, "Созвон или участник не найдены");
      const targetUid = assertUuid(request.params.userId, 404, "Созвон или участник не найдены");
      const session = await findMeetingOrThrow(sessionId, false, "Встреча или звонок не найдены");
      if (!(await getCallModerationRights(auth, session)).canAssignModerators)
        throw new HttpError(
          403,
          "Назначать модераторов может только организатор или администратор",
        );
      const data = parseBody(updateMeetingParticipantRoleSchema, request.body);
      const [targetUser] = await db
        .select({ id: users.id, role: users.role, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, targetUid))
        .limit(1);
      if (!targetUser) throw new HttpError(404, "Пользователь не найден");
      if (targetUser.role === "guest" || targetUser.role === "ai_agent")
        throw new HttpError(403, "Роль модератора доступна только для сотрудников");
      if (session.createdById === targetUser.id)
        throw new HttpError(403, "Нельзя изменить роль создателя созвона");
      const [exPart] = await db
        .select({ role: meetingParticipants.role })
        .from(meetingParticipants)
        .where(
          and(
            eq(meetingParticipants.callSessionId, session.id),
            eq(meetingParticipants.userId, targetUser.id),
          ),
        )
        .limit(1);
      if (exPart?.role === "organizer")
        throw new HttpError(403, "Нельзя изменить роль организатора");
      await db
        .insert(meetingParticipants)
        .values({
          callSessionId: session.id,
          userId: targetUser.id,
          role: data.role,
          rsvpStatus: "accepted",
        })
        .onConflictDoUpdate({
          target: [meetingParticipants.callSessionId, meetingParticipants.userId],
          set: { role: data.role },
        });
      const participants = await listMeetingParticipantsDto(session.id);
      const io = getSocketServer();
      io?.to(`meeting:${session.id}`)
        .to(`conversation:${session.conversationId}`)
        .emit("meeting:participants_updated", { meetingId: session.id, participants });
      io?.to(`meeting:${session.id}`)
        .to(`conversation:${session.conversationId}`)
        .emit("meeting:moderated", {
          meetingId: session.id,
          action: "role_changed",
          actorName: auth.displayName,
          targetIdentity: `user:${targetUser.id}`,
          targetUserId: targetUser.id,
          newRole: data.role,
        });
      emitMeetingEventToUsers(
        [
          ...participants.map((p) => p.userId),
          auth.sub,
          ...(session.createdById ? [session.createdById] : []),
        ],
        "meeting:updated",
        session.id,
      );
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "meeting.participant_role_changed",
        targetType: session.kind === "meeting" ? "meeting" : "call",
        targetId: session.id,
        summary: `Роль участника ${targetUser.displayName} изменена на «${data.role}»`,
        metadata: { targetUserId: targetUser.id, role: data.role, kind: session.kind },
        ipAddress: request.ip,
      });
      return { ok: true, participants };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/moderate", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(moderateMeetingSchema, request.body);
    const session = await findMeetingOrThrow(
      request.params.id,
      false,
      "Встреча или звонок не найдены",
    );
    const rights = await getCallModerationRights(auth, session);
    if (!rights.canModerate)
      throw new HttpError(403, "Модерация доступна только организатору или модератору");
    const activeBo = await db
      .select({ livekitRoomName: breakoutRooms.livekitRoomName })
      .from(breakoutRooms)
      .innerJoin(breakoutSessions, eq(breakoutRooms.breakoutSessionId, breakoutSessions.id))
      .where(
        and(
          eq(breakoutSessions.callSessionId, session.id),
          inArray(breakoutSessions.status, ["open", "closing"]),
        ),
      );
    const roomNames = [session.livekitRoomName, ...activeBo.map((r) => r.livekitRoomName)];
    const emitMod = (p: Parameters<ServerToClientEvents["meeting:moderated"]>[0]) =>
      getSocketServer()
        ?.to(`meeting:${session.id}`)
        .to(`conversation:${session.conversationId}`)
        .emit("meeting:moderated", p);
    const auditMod = (action: string, summary: string, meta: Record<string, unknown>) =>
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: `meeting.moderate.${action}`,
        targetType: session.kind === "meeting" ? "meeting" : "call",
        targetId: session.id,
        summary,
        metadata: { ...meta, kind: session.kind },
        ipAddress: request.ip,
      });

    if (data.action === "mute_all" || data.action === "set_all_mic_volume") {
      if (data.action === "set_all_mic_volume" && typeof data.volumePercent !== "number")
        throw new HttpError(400, "Не указана громкость микрофона (10–150%)");
      const allIds = Array.from(
        new Set(
          (await Promise.all(roomNames.map((rn) => listLivekitParticipants(rn)))).flatMap((l) =>
            l.map((p) => p.identity),
          ),
        ),
      );
      const excludeIdentities = Array.from(
        new Set([...(await getOrganizerIdentitiesForMeeting(session, allIds)), `user:${auth.sub}`]),
      );
      if (data.action === "mute_all") {
        const mutedCount = (
          await Promise.all(roomNames.map((rn) => muteAllLivekitAudio(rn, excludeIdentities)))
        ).reduce((s, n) => s + n, 0);
        emitMod({ meetingId: session.id, action: "mute_all", actorName: auth.displayName });
        auditMod("mute_all", `Выключен звук всем участникам в «${session.title}» (${mutedCount})`, {
          mutedCount,
        });
        return { ok: true, mutedCount };
      }
      emitMod({
        meetingId: session.id,
        action: "set_all_mic_volume",
        actorName: auth.displayName,
        actorIdentity: `user:${auth.sub}`,
        volumePercent: data.volumePercent,
        excludeIdentities,
      });
      auditMod(
        "set_all_mic_volume",
        `Установлена громкость микрофона всем участникам (${data.volumePercent}%) в «${session.title}»`,
        { volumePercent: data.volumePercent },
      );
      return { ok: true, volumePercent: data.volumePercent };
    }
    const targetIdentity = data.identity?.trim();
    if (!targetIdentity) throw new HttpError(400, "Не указан identity участника");
    if (data.action === "set_participant_mic_volume") {
      if (typeof data.volumePercent !== "number")
        throw new HttpError(400, "Не указана громкость микрофона (10–150%)");
      if (targetIdentity.startsWith("agent:"))
        throw new HttpError(400, "Громкость микрофона нельзя задать для ИИ-агента");
      if (
        !rights.isOrganizer &&
        (await isProtectedMeetingTarget(session, targetIdentity)).isProtected
      )
        throw new HttpError(
          403,
          "Нельзя менять громкость микрофона организатору, администратору или ИИ-агенту",
        );
      emitMod({
        meetingId: session.id,
        action: "set_participant_mic_volume",
        actorName: auth.displayName,
        actorIdentity: `user:${auth.sub}`,
        targetIdentity,
        targetUserId: extractUserIdFromIdentity(targetIdentity),
        volumePercent: data.volumePercent,
      });
      auditMod(
        "set_participant_mic_volume",
        `Установлена громкость микрофона (${data.volumePercent}%) участнику ${targetIdentity} в «${session.title}»`,
        { targetIdentity, volumePercent: data.volumePercent },
      );
      return { ok: true, targetIdentity, volumePercent: data.volumePercent };
    }
    if (data.action === "set_participant_noise_suppression") {
      if (!data.noiseSuppressionMode)
        throw new HttpError(400, "Не указан режим шумоподавления (off/standard/enhanced)");
      if (targetIdentity.startsWith("agent:"))
        throw new HttpError(400, "Шумоподавление нельзя задать для ИИ-агента");
      if (
        !rights.isOrganizer &&
        (await isProtectedMeetingTarget(session, targetIdentity)).isProtected
      )
        throw new HttpError(
          403,
          "Нельзя менять шумоподавление организатору, администратору или ИИ-агенту",
        );
      const nsStrength =
        typeof data.noiseSuppressionStrength === "number" ? data.noiseSuppressionStrength : null;
      emitMod({
        meetingId: session.id,
        action: "set_participant_noise_suppression",
        actorName: auth.displayName,
        actorIdentity: `user:${auth.sub}`,
        targetIdentity,
        targetUserId: extractUserIdFromIdentity(targetIdentity),
        noiseSuppressionMode: data.noiseSuppressionMode,
        noiseSuppressionStrength: nsStrength,
      });
      auditMod(
        "set_participant_noise_suppression",
        `Установлен режим шумоподавления (${data.noiseSuppressionMode}${nsStrength !== null ? ` ${nsStrength}%` : ""}) участнику ${targetIdentity} в «${session.title}»`,
        {
          targetIdentity,
          noiseSuppressionMode: data.noiseSuppressionMode,
          noiseSuppressionStrength: nsStrength,
        },
      );
      return {
        ok: true,
        targetIdentity,
        noiseSuppressionMode: data.noiseSuppressionMode,
        noiseSuppressionStrength: nsStrength,
      };
    }
    if (data.action === "mute_participant" || data.action === "mute_video") {
      const isAudio = data.action === "mute_participant";
      if (
        !rights.isOrganizer &&
        (await isProtectedMeetingTarget(session, targetIdentity)).isProtected
      )
        throw new HttpError(
          403,
          isAudio
            ? "Нельзя отключить микрофон организатору, администратору или ИИ-агенту"
            : "Нельзя отключить видео организатору, администратору или ИИ-агенту",
        );
      await Promise.all(
        roomNames.map((rn) =>
          isAudio
            ? muteLivekitParticipantAudio(rn, targetIdentity)
            : muteLivekitParticipantVideo(rn, targetIdentity),
        ),
      );
    } else if (data.action === "kick_participant") {
      if ((await isProtectedMeetingTarget(session, targetIdentity)).isProtected)
        throw new HttpError(
          403,
          "Нельзя удалить из комнаты организатора, администратора или ИИ-агенту",
        );
      if (
        !rights.isOrganizer &&
        (await isModeratorTarget(session.id, targetIdentity, {
          conversationId: session.conversationId,
          kind: session.kind,
        }))
      )
        throw new HttpError(403, "Модератор не может удалить другого модератора");
      await Promise.all(roomNames.map((rn) => removeLivekitParticipant(rn, targetIdentity)));
    }
    emitMod({
      meetingId: session.id,
      action: data.action,
      actorName: auth.displayName,
      targetIdentity,
      targetUserId: extractUserIdFromIdentity(targetIdentity),
    });
    auditMod(
      data.action,
      `Модерация (${data.action}) участника ${targetIdentity} в «${session.title}»`,
      { targetIdentity, action: data.action },
    );
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/recording/start",
    async (request, reply) => {
      const auth = await requireEmployee(request);
      const meeting = await findMeetingOrThrow(request.params.id, false);
      if (!(await canManageCallAgent(auth, meeting)))
        throw new HttpError(
          403,
          "Запуск записи доступен только участникам созвона или организатору",
        );
      if (meeting.status === "ended") throw new HttpError(409, "Встреча или звонок уже завершены");
      if (await hasOtherActiveRecording(meeting.id))
        throw new HttpError(409, "Запись этой встречи уже идёт");
      const data = parseBody(startRecordingSchema, request.body ?? {}, "Некорректный режим записи");
      const mode: RecordingMode = data.mode ?? meeting.recordingMode ?? "audio_video";
      const layout: RecordingLayout =
        data.layout ?? (meeting.recordingLayout === "speaker" ? "speaker" : "smart");
      const quota = await checkRecordingQuota({ userId: auth.sub, mode });
      if (!quota.ok) throw new HttpError(quota.status, quota.error);
      const s3Key = `recordings/${meeting.id}/${Date.now()}.${mode === "audio_only" ? "mp3" : "mp4"}`;
      try {
        const { egressId } = await startMeetingRecording({
          roomName: meeting.livekitRoomName,
          s3Key,
          mode,
          layout,
        });
        await clearPausedRecordingState(meeting.id);
        const [rec] = await db
          .insert(recordings)
          .values({
            callSessionId: meeting.id,
            egressId,
            mode,
            layout,
            status: "active",
            s3Key,
            startedById: auth.sub,
          })
          .returning();
        getSocketServer()
          ?.to(`conversation:${meeting.conversationId}`)
          .to(`meeting:${meeting.id}`)
          .emit("meeting:recording", {
            meetingId: meeting.id,
            recordingId: rec!.id,
            mode,
            layout: mode === "audio_only" ? null : layout,
            status: "active",
          });
        void emitMeetingUpdatedForParticipants(meeting);
        const modeLabel =
          mode === "audio_only"
            ? "только звук"
            : layout === "speaker"
              ? "видео + звук (активный докладчик)"
              : "видео + звук (сетка + экран)";
        await postSystemMessage(
          meeting.conversationId,
          `Запись встречи (${modeLabel}) запущена (${auth.displayName}).`,
        );
        void recordAuditLog({
          actorId: auth.sub,
          actorName: auth.displayName,
          actorRole: auth.role,
          action: "meeting.recording_started",
          targetType: "recording",
          targetId: rec!.id,
          summary: `Запущена запись (${modeLabel}) встречи «${meeting.title}»`,
          metadata: { meetingId: meeting.id, mode, layout, s3Key },
          ipAddress: request.ip,
        });
        return reply.code(201).send({ recording: rec });
      } catch (err) {
        request.log.error(
          { err, meetingId: meeting.id, roomName: meeting.livekitRoomName, mode, layout },
          "Failed to start LiveKit Egress recording",
        );
        throw new HttpError(
          502,
          "Не удалось запустить LiveKit Egress. Убедитесь, что профиль записи запущен (pnpm infra:up:recording).",
          undefined,
          { detail: err instanceof Error ? err.message : String(err) },
        );
      }
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/recording/layout",
    async (request) => {
      const auth = await requireEmployee(request);
      const data = parseBody(
        updateRecordingLayoutSchema,
        request.body ?? {},
        "Некорректная раскладка записи",
      );
      const meeting = await findMeetingOrThrow(request.params.id, false);
      if (!(await canManageCallAgent(auth, meeting)))
        throw new HttpError(
          403,
          "Управление записью доступно только участникам созвона или организатору",
        );
      const activeRec = await getActiveRecordingOrThrow(meeting.id);
      if (activeRec.mode !== "audio_video")
        throw new HttpError(400, "Смена раскладки доступна только для видеозаписи");
      try {
        await updateMeetingRecordingLayout(activeRec.egressId, data.layout);
      } catch (err) {
        throw new HttpError(502, "Не удалось переключить раскладку LiveKit Egress", undefined, {
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      await db
        .update(recordings)
        .set({ layout: data.layout })
        .where(eq(recordings.id, activeRec.id));
      getSocketServer()?.to(`conversation:${meeting.conversationId}`).emit("meeting:recording", {
        meetingId: meeting.id,
        recordingId: activeRec.id,
        mode: activeRec.mode,
        layout: data.layout,
        status: activeRec.status,
      });
      return { ok: true, recordingId: activeRec.id, layout: data.layout };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/recording/stop", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id, false);
    if (!(await canManageCallAgent(auth, meeting)))
      throw new HttpError(
        403,
        "Остановка записи доступна только участникам созвона или организатору",
      );
    const activeRec = await getActiveRecordingOrThrow(meeting.id);
    await clearPausedRecordingState(meeting.id);
    const finalized = await stopAndFinalizeRecording({
      meeting,
      recording: activeRec,
      immediateSystemMessage: `Запись остановлена (${auth.displayName}). Файл сохранен в S3: ${activeRec.s3Key}`,
      stoppingSystemMessage: `Остановка записи (${auth.displayName}). Файл сохраняется в S3…`,
    });
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "meeting.recording_stopped",
      targetType: "recording",
      targetId: activeRec.id,
      summary: `Остановлена запись встречи «${meeting.title}»`,
      metadata: {
        meetingId: meeting.id,
        durationSec: finalized.durationSec,
        sizeBytes: finalized.sizeBytes,
        recordingStatus: finalized.status,
        s3Key: activeRec.s3Key,
      },
      ipAddress: request.ip,
    });
    return { ok: true, recordingId: activeRec.id, status: finalized.status };
  });

  app.post<{ Params: { id: string; agentId: string } }>(
    "/api/v1/meetings/:id/agents/:agentId/invite",
    async (request, reply) => {
      const auth = await requireEmployee(request);
      const meetingId = assertUuid(request.params.id, 404, "Встреча или агент не найдены");
      const agentId = assertUuid(request.params.agentId, 404, "Встреча или агент не найдены");
      const data = parseBody(inviteAgentSchema, request.body ?? {}, "Invalid invite options");
      const meeting = await findMeetingOrThrow(meetingId, false);
      if (!(await canManageCallAgent(auth, meeting)))
        throw new HttpError(
          403,
          "Подключение ИИ-агента доступно только участникам созвона или организатору",
        );
      if (meeting.status === "ended") throw new HttpError(409, "Встреча или звонок уже завершены");
      const [agent] = await db.select().from(aiAgents).where(eq(aiAgents.id, agentId)).limit(1);
      if (!agent?.enabled) throw new HttpError(404, "ИИ-агент не найден или отключен");
      const mode = data.mode ?? agent.defaultMode;
      const livekitIdentity = `agent:${agent.slug}:${randomBytes(3).toString("hex")}`;
      const [session] = await db
        .insert(aiAgentSessions)
        .values({
          agentId: agent.id,
          callSessionId: meeting.id,
          mode,
          status: "requested",
          livekitIdentity,
        })
        .returning();
      const [lkToken, connectorToken] = await Promise.all([
        createLivekitParticipantToken({
          roomName: meeting.livekitRoomName,
          identity: livekitIdentity,
          name: agent.displayName,
          isExternal: false,
          isAiAgent: true,
          avatarUrl: agent.avatarUrl ?? null,
          canSubscribe: agent.capabilities.includes("voice_listen"),
          canPublish: mode === "active_voice" && agent.capabilities.includes("voice_speak"),
        }),
        signConnectorToken({
          sessionId: session!.id,
          agentId: agent.id,
          agentName: agent.displayName,
          conversationId: meeting.conversationId,
          capabilities: agent.capabilities,
        }),
      ]);
      const dispatch = await enqueueAndDispatchAgentWebhook({
        agentId: agent.id,
        callSessionId: meeting.id,
        pathSuffix: "/sessions",
        maxAttempts: 2,
        payload: {
          event: "agent.session.requested",
          timestamp: new Date().toISOString(),
          sessionId: session!.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          mode,
          livekit: {
            url: env.LIVEKIT_PUBLIC_URL,
            roomName: meeting.livekitRoomName,
            token: lkToken,
            identity: livekitIdentity,
          },
          api: { baseUrl: `${env.API_PUBLIC_URL}/api/v1/connector`, bearerToken: connectorToken },
        },
      });
      if (!dispatch.ok) {
        await db
          .update(aiAgentSessions)
          .set({ status: "error", endedAt: new Date() })
          .where(eq(aiAgentSessions.id, session!.id));
        throw new HttpError(
          502,
          `Внешний сервис ИИ-агента недоступен (${dispatch.error ?? dispatch.status})`,
        );
      }
      getSocketServer()?.to(`conversation:${meeting.conversationId}`).emit("meeting:agent_status", {
        meetingId: meeting.id,
        sessionId: session!.id,
        agentId: agent.id,
        displayName: agent.displayName,
        mode,
        status: "requested",
      });
      await postSystemMessage(
        meeting.conversationId,
        `${auth.displayName} подключил(а) ИИ-агента «${agent.displayName}» (режим: ${mode}).`,
      );
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "meeting.agent_invited",
        targetType: "meeting",
        targetId: meeting.id,
        summary: `Подключен ИИ-агента «${agent.displayName}» к встрече «${meeting.title}»`,
        metadata: { agentId: agent.id, sessionId: session!.id, mode },
        ipAddress: request.ip,
      });
      return reply.code(201).send({ session });
    },
  );

  app.delete<{ Params: { id: string; sessionId: string } }>(
    "/api/v1/meetings/:id/agents/:sessionId",
    async (request) => {
      const auth = await requireEmployee(request);
      const meeting = await findMeetingOrThrow(
        assertUuid(request.params.id, 404, "Сессия ИИ-агента не найдена"),
        false,
      );
      const sessionId = assertUuid(request.params.sessionId, 404, "Сессия ИИ-агента не найдена");
      if (!(await canManageCallAgent(auth, meeting)))
        throw new HttpError(
          403,
          "Отключение ИИ-агента доступно только участникам созвона или организатору",
        );
      const [row] = await db
        .select({ session: aiAgentSessions, agent: aiAgents })
        .from(aiAgentSessions)
        .innerJoin(aiAgents, eq(aiAgentSessions.agentId, aiAgents.id))
        .where(
          and(eq(aiAgentSessions.id, sessionId), eq(aiAgentSessions.callSessionId, meeting.id)),
        )
        .limit(1);
      if (!row) throw new HttpError(404, "Сессия ИИ-агента не найдена");
      drainPendingNormalBatch(row.session.id);
      await removeLivekitParticipant(meeting.livekitRoomName, row.session.livekitIdentity);
      await db
        .update(aiAgentSessions)
        .set({ status: "disconnected", endedAt: new Date() })
        .where(eq(aiAgentSessions.id, row.session.id));
      await enqueueAndDispatchAgentWebhook({
        agentId: row.agent.id,
        callSessionId: meeting.id,
        pathSuffix: "/events",
        dedupeKey: `agent.session.terminated:${row.session.id}`,
        payload: {
          event: "agent.session.terminated",
          timestamp: new Date().toISOString(),
          sessionId: row.session.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          reason: "host_removed",
        },
      });
      getSocketServer()?.to(`conversation:${meeting.conversationId}`).emit("meeting:agent_status", {
        meetingId: meeting.id,
        sessionId: row.session.id,
        agentId: row.agent.id,
        displayName: row.agent.displayName,
        mode: row.session.mode,
        status: "disconnected",
      });
      await postSystemMessage(
        meeting.conversationId,
        `${auth.displayName} отключил(а) ИИ-агента «${row.agent.displayName}».`,
      );
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "meeting.agent_removed",
        targetType: "meeting",
        targetId: meeting.id,
        summary: `Отключен ИИ-агент «${row.agent.displayName}» от встречи «${meeting.title}»`,
        metadata: { agentId: row.agent.id, sessionId: row.session.id },
        ipAddress: request.ip,
      });
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/end", async (request) => {
    const auth = await requireEmployee(request);
    const meeting = await findMeetingOrThrow(request.params.id);
    if (!isMeetingHostOrAdmin(auth, meeting))
      throw new HttpError(403, "Завершить встречу может только организатор или администратор");
    const res = await endMeetingLifecycle({
      session: meeting,
      reason: "host_ended",
      mode: "end",
      actor: { id: auth.sub, name: auth.displayName, role: auth.role, ipAddress: request.ip },
      systemMessage: `Встреча завершена (${auth.displayName}).`,
      auditAction: "meeting.ended",
      auditSummary: `Завершена встреча «${meeting.title}»`,
    });
    return {
      ok: true,
      status: "ended",
      endedAt: res.endedAt.toISOString(),
      webhooksDispatched: res.webhooksDispatched,
    };
  });

  async function persistAndDispatchUtterance(p: {
    auth: Extract<AnyAuthToken, { kind: "user" | "guest" }>;
    meeting: typeof callSessions.$inferSelect;
    text: string;
    source: TranscriptSource;
    language: string;
    isFinal: boolean;
    confidence: number | null;
    startedAt: Date;
    endedAt: Date;
    forceDirect?: boolean;
  }): Promise<TranscriptUtteranceDTO> {
    const { auth, meeting } = p;
    const aiCfg = await getPublicAiConfig();
    const corrected = applyGlossaryToTranscript(p.text, aiCfg.glossary);
    const wakeMatch = detectWakeWord(corrected, aiCfg.wakeWords);
    const wakeWordDetected = Boolean(p.forceDirect || wakeMatch.matched);
    const wakeCommand = wakeMatch.matched
      ? wakeMatch.command
      : p.forceDirect
        ? corrected.trim()
        : null;
    const speakerTier = await resolveSpeakerTierForMeeting(auth, meeting);
    const [inserted] = await db
      .insert(meetingTranscriptSegments)
      .values({
        callSessionId: meeting.id,
        speakerUserId: auth.kind === "user" ? auth.sub : null,
        speakerIdentity: auth.kind === "user" ? `user:${auth.sub}` : auth.sub,
        speakerName: auth.displayName,
        text: corrected,
        source: p.source,
        language: p.language,
        isFinal: p.isFinal,
        confidence: typeof p.confidence === "number" ? Math.round(p.confidence * 10000) : null,
        wakeWordDetected,
        wakeCommand,
        startedAt: p.startedAt,
        endedAt: p.endedAt,
      })
      .returning();
    const dto = toTranscriptDto(inserted!, meeting.conversationId, speakerTier);
    getSocketServer()
      ?.to(`conversation:${meeting.conversationId}`)
      .emit("meeting:transcript_segment", dto);
    notifyFirstTranscriptArtifact(meeting);
    const activeSessions = await getActiveAgentSessions(meeting.id);
    if (wakeWordDetected) markMeetingDirectFollowUpWindow(meeting.id, 11_000);
    const isDirect = wakeWordDetected || isMeetingInDirectFollowUpWindow(meeting.id);
    for (const row of activeSessions) {
      if (row.agent.slug === "plushkin" && !isDirect) {
        enqueueNormalUtteranceForBatch({
          webhookUrl: row.agent.webhookUrl,
          webhookSecret: row.agent.webhookSecret,
          sessionId: row.session.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          utterance: dto,
        });
        continue;
      }
      const ctx = drainPendingNormalBatch(row.session.id);
      void sendAgentWebhook({
        webhookUrl: row.agent.webhookUrl,
        webhookSecret: row.agent.webhookSecret,
        pathSuffix: "/events",
        payload: {
          event: "transcript.utterance",
          timestamp: new Date().toISOString(),
          sessionId: row.session.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          priority: isDirect ? "direct" : "normal",
          speakerTier,
          utterance: dto,
          ...(ctx.length > 0 ? { contextUtterances: ctx } : {}),
        },
      }).catch(() => {});
    }
    return dto;
  }

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/transcript/utterances",
    async (request, reply) => {
      const data = parseBody(submitTranscriptUtteranceSchema, request.body ?? {});
      const { auth, meeting } = await requireParticipantOrGuest(request, request.params.id);
      return reply.code(201).send({
        utterance: await persistAndDispatchUtterance({
          auth,
          meeting,
          text: data.text,
          source: data.source,
          language: data.language,
          isFinal: data.isFinal,
          confidence: data.confidence ?? null,
          startedAt: data.startedAt ? new Date(data.startedAt) : new Date(),
          endedAt: data.endedAt ? new Date(data.endedAt) : new Date(),
          forceDirect: data.forceDirect,
        }),
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/transcript/audio-chunk",
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const data = parseBody(submitTranscriptAudioChunkSchema, request.body ?? {});
      const { auth, meeting } = await requireParticipantOrGuest(request, request.params.id);
      const rate = checkAudioRate(auth.kind === "user" ? `user:${auth.sub}` : `guest:${auth.sub}`);
      if (!rate.allowed)
        return reply.header("Retry-After", String(rate.retryAfterSec)).code(429).send({
          error: "Слишком много аудиофрагментов. Повторите через несколько секунд.",
          retryAfterSec: rate.retryAfterSec,
        });
      let sttRes: {
        ok?: boolean;
        text?: string | null;
        engine?: string;
        model?: string;
        latencyMs?: number;
        confidence?: number | null;
        error?: string;
      };
      try {
        const res = await callPlushkinControl<typeof sttRes>("/stt/transcribe", {
          timeoutMs: 65_000,
          missingMsg: "Сервис серверного STT («Плюшкин») не зарегистрирован",
          body: { audioBase64: data.audioBase64, mimeType: data.mimeType, language: data.language },
        });
        sttRes = res.data;
        if (!res.ok || sttRes.ok === false)
          return reply.code(502).send({
            error: sttRes.error || `Серверный STT вернул HTTP ${res.status}`,
            engine: sttRes.engine ?? "unknown",
            latencyMs: sttRes.latencyMs ?? 0,
          });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(
          502,
          err instanceof Error ? err.message : "Не удалось связаться с серверным обработчиком STT",
        );
      }
      const text = (sttRes.text ?? "").trim();
      if (text.length < 2)
        return {
          utterance: null,
          ignored: true,
          engine: sttRes.engine ?? "server_stt",
          model: sttRes.model ?? "",
          latencyMs: sttRes.latencyMs ?? 0,
        };
      const utterance = await persistAndDispatchUtterance({
        auth,
        meeting,
        text,
        source: data.source,
        language: data.language,
        isFinal: true,
        confidence: sttRes.confidence ?? 0.94,
        startedAt: data.startedAt ? new Date(data.startedAt) : new Date(),
        endedAt: data.endedAt ? new Date(data.endedAt) : new Date(),
        forceDirect: data.forceDirect,
      });
      return reply.code(201).send({
        utterance,
        engine: sttRes.engine ?? "server_stt",
        model: sttRes.model ?? "",
        latencyMs: sttRes.latencyMs ?? 0,
      });
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id/transcript", async (request) => {
    const { meeting } = await authorizeTranscript(request, request.params.id, true);
    const [segRows, toolRows] = await Promise.all([
      db
        .select()
        .from(meetingTranscriptSegments)
        .where(eq(meetingTranscriptSegments.callSessionId, meeting.id))
        .orderBy(asc(meetingTranscriptSegments.createdAt))
        .limit(500),
      db
        .select()
        .from(aiAgentToolLogs)
        .where(eq(aiAgentToolLogs.callSessionId, meeting.id))
        .orderBy(desc(aiAgentToolLogs.createdAt))
        .limit(50),
    ]);
    return {
      segments: segRows.map((r) => toTranscriptDto(r, meeting.conversationId)),
      latestHeartbeat: getLatestMeetingHeartbeat(meeting.id),
      toolLogs: toolRows.map(toToolLogDto),
    };
  });

  app.get<{ Params: { id: string }; Querystring: { format?: string; q?: string } }>(
    "/api/v1/meetings/:id/transcript/export",
    async (request, reply) => {
      const { meeting } = await authorizeTranscript(request, request.params.id, true);
      const format = parseBody(
        transcriptExportFormatSchema,
        request.query.format ?? "md",
        "Поддерживаются форматы: md, txt, srt",
      );
      const q = (request.query.q ?? "").trim();
      const qLower = q.toLowerCase();
      const [segRows, [insightsRow]] = await Promise.all([
        db
          .select({
            startedAt: meetingTranscriptSegments.startedAt,
            endedAt: meetingTranscriptSegments.endedAt,
            speakerName: meetingTranscriptSegments.speakerName,
            text: meetingTranscriptSegments.text,
          })
          .from(meetingTranscriptSegments)
          .where(eq(meetingTranscriptSegments.callSessionId, meeting.id))
          .orderBy(
            asc(meetingTranscriptSegments.startedAt),
            asc(meetingTranscriptSegments.createdAt),
          )
          .limit(5000),
        db
          .select()
          .from(meetingAiInsights)
          .where(eq(meetingAiInsights.callSessionId, meeting.id))
          .limit(1),
      ]);
      const filtered = qLower
        ? segRows.filter(
            (s) =>
              s.text.toLowerCase().includes(qLower) || s.speakerName.toLowerCase().includes(qLower),
          )
        : segRows;
      const safeSlug =
        (meeting.inviteSlug || meeting.id).replace(/[^a-zA-Z0-9_-]/g, "_") || "meeting";
      const fileName = `${
        meeting.title
          .replace(/[\\/:*?"<>|\r\n]+/g, " ")
          .trim()
          .slice(0, 64) || `transcript-${safeSlug}`
      }.${format}`;
      const ascii = `transcript-${safeSlug}.${format}`.replace(/[^\x20-\x7E]|["\\]/g, "_");
      return reply
        .header(
          "Content-Type",
          format === "md"
            ? "text/markdown; charset=utf-8"
            : format === "srt"
              ? "application/x-subrip; charset=utf-8"
              : "text/plain; charset=utf-8",
        )
        .header(
          "Content-Disposition",
          `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, no-store")
        .send(
          formatTranscriptExport({
            meeting,
            segments: filtered,
            insights: insightsRow ?? null,
            format,
            query: q,
          }),
        );
    },
  );

  app.get<{ Params: { id: string } }>("/api/v1/meetings/:id/insights", async (request) => {
    const { meeting } = await authorizeTranscript(request, request.params.id, true);
    const [[insightsRow], talkTime] = await Promise.all([
      db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1),
      computeSpeakerTalkTime(meeting.id, meeting.createdById),
    ]);
    return { insights: insightsRow ? toInsightsDto(insightsRow) : null, talkTime };
  });

  app.patch<{ Params: { id: string; itemId: string } }>(
    "/api/v1/meetings/:id/insights/action-items/:itemId",
    async (request) => {
      const { meeting } = await authorizeInsightsMutation(request, request.params.id);
      const data = parseBody(updateMeetingActionItemSchema, request.body ?? {});
      const [existing] = await db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1);
      if (!existing) throw new HttpError(404, "Инсайты встречи ещё не сформированы");
      const items = Array.isArray(existing.actionItems) ? [...existing.actionItems] : [];
      const idx = items.findIndex((i) => i.id === request.params.itemId);
      if (idx === -1) throw new HttpError(404, "Пункт действий не найден");
      const actionItem: MeetingActionItemDTO = { ...items[idx]!, status: data.status };
      items[idx] = actionItem;
      const [saved] = await db
        .update(meetingAiInsights)
        .set({ actionItems: items, updatedAt: new Date() })
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .returning();
      const insights = toInsightsDto(saved!);
      await emitToEligibleMeetingTranscriptUsers(meeting, "meeting:agent_insights", {
        meetingId: meeting.id,
        insights,
      });
      return { ok: true, actionItem, insights };
    },
  );

  app.post<{ Params: { id: string; itemId: string } }>(
    "/api/v1/meetings/:id/insights/action-items/:itemId/jira",
    async (request, reply) => {
      const { auth, meeting } = await authorizeInsightsMutation(request, request.params.id);
      const data = parseBody(createJiraFromActionItemSchema, request.body ?? {});
      const [existing] = await db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1);
      if (!existing) throw new HttpError(404, "Инсайты встречи ещё не сформированы");
      const items = Array.isArray(existing.actionItems) ? [...existing.actionItems] : [];
      const targetItem = items.find((i) => i.id === request.params.itemId);
      if (!targetItem) throw new HttpError(404, "Пункт действий не найден");
      if (targetItem.jiraKey)
        return {
          ok: true,
          alreadyCreated: true,
          jiraKey: targetItem.jiraKey,
          jiraUrl: targetItem.jiraUrl ?? null,
          actionItem: targetItem,
          insights: toInsightsDto(existing),
        };
      const description =
        data.description?.trim() ||
        [
          `Задача из итогов встречи «${meeting.title}» (LSM.Comms).`,
          targetItem.assigneeName ? `Ответственный: ${targetItem.assigneeName}` : null,
          targetItem.dueDate ? `Срок: ${targetItem.dueDate}` : null,
          `Инициатор: ${auth.displayName}`,
        ]
          .filter(Boolean)
          .join("\n");
      let jiraRes: {
        ok?: boolean;
        key?: string;
        jiraKey?: string;
        url?: string;
        jiraUrl?: string;
        summary?: string;
        error?: string;
      };
      try {
        const res = await callPlushkinControl<typeof jiraRes>("/tools/create-jira", {
          timeoutMs: 20_000,
          missingMsg: "Сервис агента «Плюшкин» недоступен",
          body: {
            meetingId: meeting.id,
            actionItemId: targetItem.id,
            summary: data.summary?.trim() || targetItem.text.slice(0, 200),
            description,
            ...(data.projectKey?.trim() ? { projectKey: data.projectKey.trim() } : {}),
            ...(data.issueType?.trim() ? { issueType: data.issueType.trim() } : {}),
          },
        });
        jiraRes = res.data;
        if (!res.ok || jiraRes.ok === false)
          return reply.code(502).send({
            ok: false,
            error: jiraRes.error || jiraRes.summary || `Jira tool HTTP ${res.status}`,
          });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        return reply.code(502).send({
          ok: false,
          error: err instanceof Error ? err.message : "Ошибка соединения с сервисом Плюшкина",
        });
      }
      const jiraKey = (jiraRes.jiraKey ?? jiraRes.key ?? "").trim() || null;
      const jiraUrl = (jiraRes.jiraUrl ?? jiraRes.url ?? "").trim() || null;
      const [latest] = await db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1);
      const latestItems = Array.isArray(latest?.actionItems) ? [...latest.actionItems] : [...items];
      const latestIdx = latestItems.findIndex((i) => i.id === targetItem.id);
      const actionItem: MeetingActionItemDTO = {
        ...(latestIdx >= 0 ? latestItems[latestIdx]! : targetItem),
        jiraKey,
        jiraUrl,
      };
      if (latestIdx >= 0) latestItems[latestIdx] = actionItem;
      else latestItems.push(actionItem);
      const [saved] = await db
        .update(meetingAiInsights)
        .set({ actionItems: latestItems, updatedAt: new Date() })
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .returning();
      const insights = toInsightsDto(saved!);
      await emitToEligibleMeetingTranscriptUsers(meeting, "meeting:agent_insights", {
        meetingId: meeting.id,
        insights,
      });
      void recordAuditLog({
        actorId: auth.sub,
        actorName: auth.displayName,
        actorRole: auth.role,
        action: "meeting.action_item_jira_created",
        targetType: "meeting",
        targetId: meeting.id,
        summary: `Создана задача Jira ${jiraKey ?? ""} из пункта встречи «${meeting.title}»`,
        metadata: { itemId: targetItem.id, jiraKey, jiraUrl },
        ipAddress: request.ip,
      });
      return reply.code(201).send({ ok: true, jiraKey, jiraUrl, actionItem, insights });
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/agent/catch-up", async (request) => {
    const { auth, meeting } = await authorizeTranscript(request, request.params.id, true);
    const parsedBody = z
      .object({ sinceMinutes: z.number().int().min(1).max(480).optional() })
      .safeParse(request.body ?? {});
    const sinceMinutes = parsedBody.success ? parsedBody.data.sinceMinutes : undefined;
    const [activeSession] = await getActiveAgentSessions(meeting.id)
      .orderBy(desc(aiAgentSessions.createdAt))
      .limit(1);
    if (activeSession) {
      try {
        const res = await callPlushkinControl<Partial<MeetingCatchUpResponseDTO>>(
          `/sessions/${encodeURIComponent(activeSession.session.id)}/catch-up`,
          {
            timeoutMs: 20_000,
            body: {
              meetingId: meeting.id,
              requesterName: auth.displayName,
              ...(sinceMinutes ? { sinceMinutes } : {}),
            },
          },
        );
        if (res.ok && typeof res.data.summary === "string") {
          return {
            summary: res.data.summary,
            keyPoints: Array.isArray(res.data.keyPoints) ? res.data.keyPoints : [],
            decisions: Array.isArray(res.data.decisions) ? res.data.decisions : [],
            actionItems: Array.isArray(res.data.actionItems) ? res.data.actionItems : [],
            generatedAt: res.data.generatedAt || new Date().toISOString(),
          } satisfies MeetingCatchUpResponseDTO;
        }
      } catch {
        /* fallback below */
      }
    }
    const [[insightsRow], recentDesc] = await Promise.all([
      db
        .select()
        .from(meetingAiInsights)
        .where(eq(meetingAiInsights.callSessionId, meeting.id))
        .limit(1),
      db
        .select({
          createdAt: meetingTranscriptSegments.createdAt,
          speakerName: meetingTranscriptSegments.speakerName,
          text: meetingTranscriptSegments.text,
        })
        .from(meetingTranscriptSegments)
        .where(eq(meetingTranscriptSegments.callSessionId, meeting.id))
        .orderBy(desc(meetingTranscriptSegments.createdAt))
        .limit(40),
    ]);
    const recent = recentDesc.reverse();
    const filtered = sinceMinutes
      ? recent.filter((s) => s.createdAt.getTime() >= Date.now() - sinceMinutes * 60_000)
      : recent;
    const src = filtered.length > 0 ? filtered : recent;
    return {
      summary:
        insightsRow?.summary?.trim() ||
        getLatestMeetingHeartbeat(meeting.id)?.summary?.trim() ||
        (src.length > 0
          ? src
              .slice(-8)
              .map((s) => `${s.speakerName}: ${s.text.trim()}`)
              .join("\n")
          : "Пока нет распознанных реплик или инсайтов для сводки."),
      keyPoints: src.slice(-5).map((s) => `${s.speakerName}: ${s.text.trim().slice(0, 180)}`),
      decisions: Array.isArray(insightsRow?.decisions) ? insightsRow.decisions : [],
      actionItems: Array.isArray(insightsRow?.actionItems) ? insightsRow.actionItems : [],
      generatedAt: new Date().toISOString(),
    } satisfies MeetingCatchUpResponseDTO;
  });

  const sendFloorUpdate = (
    sessions: Awaited<ReturnType<typeof getActiveAgentSessions>>,
    meeting: typeof callSessions.$inferSelect,
    speakingIdentities: string[],
    bargeIn: boolean,
    bargeInBy: string | null,
    force: boolean,
  ) => {
    for (const row of sessions) {
      void sendAgentWebhook({
        webhookUrl: row.agent.webhookUrl,
        webhookSecret: row.agent.webhookSecret,
        pathSuffix: "/events",
        payload: {
          event: "room.floor_updated",
          timestamp: new Date().toISOString(),
          sessionId: row.session.id,
          meetingId: meeting.id,
          conversationId: meeting.conversationId,
          speakingIdentities,
          bargeIn,
          bargeInBy,
          force,
        },
      }).catch(() => {});
    }
  };

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/agent/floor", async (request) => {
    const { auth, meeting } = await requireParticipantOrGuest(request, request.params.id);
    const data = parseBody(roomFloorUpdateSchema, request.body ?? {});
    const activeSessions = await getActiveAgentSessions(meeting.id);
    const nowMs = Date.now();
    const effectiveBargeIn =
      data.bargeIn &&
      activeSessions.some(
        (r) =>
          r.session.status === "speaking" && isSessionPastBargeInGraceWindow(r.session.id, nowMs),
      );
    if (effectiveBargeIn && activeSessions.length > 0)
      getSocketServer()
        ?.to(`conversation:${meeting.conversationId}`)
        .emit("meeting:agent_speech_cancel", {
          meetingId: meeting.id,
          sessionId: activeSessions[0]!.session.id,
          reason: "barge_in",
          interruptedBy: auth.displayName,
        });
    sendFloorUpdate(
      activeSessions,
      meeting,
      data.speakingIdentities,
      effectiveBargeIn,
      effectiveBargeIn ? auth.displayName : null,
      false,
    );
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/meetings/:id/agent/stop-speech",
    async (request) => {
      const { auth, meeting } = await requireParticipantOrGuest(request, request.params.id);
      const activeSessions = await getActiveAgentSessions(meeting.id);
      for (const row of activeSessions)
        getSocketServer()
          ?.to(`conversation:${meeting.conversationId}`)
          .emit("meeting:agent_speech_cancel", {
            meetingId: meeting.id,
            sessionId: row.session.id,
            reason: "host_stopped",
            interruptedBy: auth.displayName,
          });
      sendFloorUpdate(activeSessions, meeting, [], true, auth.displayName, true);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>("/api/v1/meetings/:id/agent/mode", async (request) => {
    const auth = await requireEmployee(request);
    const data = parseBody(switchAgentModeSchema, request.body ?? {}, "Invalid agent mode");
    const meeting = await findMeetingOrThrow(request.params.id, false);
    if (!(await canManageCallAgent(auth, meeting)))
      throw new HttpError(
        403,
        "Переключение режима ИИ-агента доступно только участникам созвона или организатору",
      );
    const [row] = await getActiveAgentSessions(meeting.id)
      .orderBy(desc(aiAgentSessions.createdAt))
      .limit(1);
    if (!row) throw new HttpError(404, "В этой встрече нет активного ИИ-агента");
    const [updated] = await db
      .update(aiAgentSessions)
      .set({ mode: data.mode })
      .where(eq(aiAgentSessions.id, row.session.id))
      .returning();
    flushPendingNormalBatch(row.session.id);
    void sendAgentWebhook({
      webhookUrl: row.agent.webhookUrl,
      webhookSecret: row.agent.webhookSecret,
      pathSuffix: "/events",
      payload: {
        event: "agent.mode.changed",
        timestamp: new Date().toISOString(),
        sessionId: row.session.id,
        meetingId: meeting.id,
        conversationId: meeting.conversationId,
        mode: data.mode,
      },
    }).catch(() => {});
    getSocketServer()
      ?.to(`conversation:${meeting.conversationId}`)
      .emit("meeting:agent_status", {
        meetingId: meeting.id,
        sessionId: row.session.id,
        agentId: row.agent.id,
        displayName: row.agent.displayName,
        mode: data.mode,
        status: updated?.status ?? row.session.status,
      });
    await postSystemMessage(
      meeting.conversationId,
      `${auth.displayName} переключил(а) ИИ-агента «${row.agent.displayName}» в режим: ${data.mode === "active_voice" ? "Активный режим (риалтайм + голос + действия)" : "Постобработка (транскрибация и саммари по итогам)"}.`,
    );
    return { ok: true, mode: data.mode };
  });
}
