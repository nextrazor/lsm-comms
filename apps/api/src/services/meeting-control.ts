import { randomBytes } from "node:crypto";
import type {
  ConnectorRoomEndInput,
  ConnectorRoomInviteInput,
  ConnectorRoomLobbyInput,
  ConnectorRoomModerateInput,
  ConnectorRoomRecordingInput,
  ConnectorRoomSettingsInput,
  RecordingMode,
} from "@lsm/shared";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  conversations,
  lobbyRequests,
  meetingParticipants,
  recordings,
  users,
} from "../db/schema.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "./audit.js";
import {
  type LivekitRoomParticipantDTO,
  listLivekitParticipants,
  muteAllLivekitAudio,
  muteLivekitParticipantAudio,
  muteLivekitParticipantVideo,
  removeLivekitParticipant,
  startMeetingRecording,
  updateLivekitParticipantPermissions,
} from "./livekit.js";
import { clearPausedRecordingState } from "./meeting-empty-lifecycle.js";
import {
  dispatchMeetingCallInvites,
  emitMeetingEventToUsers,
  endMeetingLifecycle,
  issueGuestJoinSession,
} from "./meeting-ops.js";
import {
  getOrganizerIdentitiesForMeeting,
  isProtectedMeetingTarget,
  type VerifiedMeetingActor,
} from "./meeting-security.js";
import { checkRecordingQuota } from "./quotas.js";
import {
  emitMeetingUpdatedForParticipants,
  findActiveLiveRecording,
  stopAndFinalizeRecording,
} from "./recording-control.js";
import { postSystemMessage } from "./system-message.js";

export type MeetingRow = typeof callSessions.$inferSelect;

export interface RoomControlResult {
  ok: boolean;
  statusCode?: number;
  summary: string;
  error?: string;
  [k: string]: unknown;
}

const normalizeNameForSearch = (v: string) =>
  v
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s*\(гость\)\s*$/i, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const deny = (statusCode: number, summary: string, error: string): RoomControlResult => ({
  ok: false,
  statusCode,
  summary,
  error,
});

const auditAgent = (
  actor: VerifiedMeetingActor,
  action: string,
  targetType: "meeting" | "recording",
  targetId: string,
  summary: string,
  metadata: Record<string, unknown>,
) =>
  void recordAuditLog({
    actorId: actor.userId,
    actorName: actor.displayName,
    actorRole: "ai_agent",
    action,
    targetType,
    targetId,
    summary,
    metadata,
  });

function resolveRoomParticipantTarget(
  participants: LivekitRoomParticipantDTO[],
  query: { targetIdentity?: string; targetName?: string },
): { ok: true; participant: LivekitRoomParticipantDTO } | { ok: false; error: string } {
  const humans = participants.filter((p) => !p.isAiAgent);
  if (query.targetIdentity) {
    const exact = humans.find((p) => p.identity === query.targetIdentity);
    return exact
      ? { ok: true, participant: exact }
      : { ok: false, error: `Участник (${query.targetIdentity}) сейчас не в комнате.` };
  }
  const rawName = query.targetName?.trim();
  const norm = rawName ? normalizeNameForSearch(rawName) : "";
  if (!rawName || !norm)
    return {
      ok: false,
      error: rawName ? "Не указано имя участника." : "Не указано имя или идентификатор участника.",
    };

  const exactMatches = humans.filter((p) => normalizeNameForSearch(p.name) === norm);
  if (exactMatches.length === 1) return { ok: true, participant: exactMatches[0]! };
  if (exactMatches.length > 1)
    return {
      ok: false,
      error: `Найдено несколько участников с именем ${rawName}: ${exactMatches.map((m) => m.name).join(", ")}.`,
    };

  const stem = norm.length >= 4 && /[аяуеюыи]$/.test(norm) ? norm.slice(0, -1) : norm;
  const partial = humans.filter((p) => {
    const n = normalizeNameForSearch(p.name);
    return n.includes(norm) || (stem.length >= 3 && n.split(" ").some((w) => w.startsWith(stem)));
  });
  if (partial.length === 1) return { ok: true, participant: partial[0]! };
  if (partial.length > 1)
    return {
      ok: false,
      error: `Уточните имя участника — подходят: ${partial.map((m) => m.name).join(", ")}.`,
    };
  return {
    ok: false,
    error: `Участник «${rawName}» сейчас не найден среди подключённых в комнате.`,
  };
}

export async function getRoomLiveState(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам недоступно управление комнатой",
      "Forbidden for external guests",
    );
  const [participants, activeRecRows, waitingLobby] = await Promise.all([
    listLivekitParticipants(meeting.livekitRoomName),
    db
      .select({
        id: recordings.id,
        mode: recordings.mode,
        status: recordings.status,
        createdAt: recordings.createdAt,
      })
      .from(recordings)
      .where(
        and(
          eq(recordings.callSessionId, meeting.id),
          inArray(recordings.status, ["starting", "active"]),
        ),
      )
      .orderBy(desc(recordings.createdAt))
      .limit(1),
    db
      .select({
        id: lobbyRequests.id,
        displayName: lobbyRequests.displayName,
        createdAt: lobbyRequests.createdAt,
      })
      .from(lobbyRequests)
      .where(and(eq(lobbyRequests.callSessionId, meeting.id), eq(lobbyRequests.status, "waiting")))
      .orderBy(asc(lobbyRequests.createdAt)),
  ]);
  const humans = participants.filter((p) => !p.isAiAgent);
  const activeRec = activeRecRows[0] ?? null;
  return {
    ok: true,
    summary: `В комнате «${meeting.title}» сейчас участников: ${humans.length}${activeRec ? ", идёт запись" : ""}${waitingLobby.length > 0 ? `, в ожидании: ${waitingLobby.length}` : ""}`,
    meeting: {
      id: meeting.id,
      title: meeting.title,
      status: meeting.status,
      lobbyEnabled: meeting.lobbyEnabled,
      allowExternalGuests: meeting.allowExternalGuests,
      recordingMode: meeting.recordingMode,
    },
    activeRecording: activeRec
      ? {
          id: activeRec.id,
          mode: activeRec.mode,
          status: activeRec.status,
          startedAt: toIso(activeRec.createdAt),
        }
      : null,
    participants: humans,
    lobbyRequests: waitingLobby.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      createdAt: toIso(r.createdAt),
    })),
  };
}

export async function controlRoomRecording(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomRecordingInput,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам запрещено управлять записью встречи",
      "Forbidden for external guests",
    );
  if (meeting.status === "ended")
    return deny(409, "Встреча уже завершена", "Meeting already ended");

  if (input.action === "start") {
    const existing = await findActiveLiveRecording(meeting.id);
    if (existing)
      return {
        ok: true,
        alreadyActive: true,
        recordingId: existing.id,
        mode: existing.mode,
        summary: "Запись этой встречи уже запущена",
      };
    const mode: RecordingMode = input.mode ?? meeting.recordingMode ?? "audio_video";
    const layout = input.layout ?? (meeting.recordingLayout === "speaker" ? "speaker" : "smart");
    if (actor.userId) {
      const qc = await checkRecordingQuota({ userId: actor.userId, mode });
      if (!qc.ok) return deny(qc.status, qc.error, qc.error);
    }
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
          startedById: actor.userId ?? meeting.createdById,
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
        `Запись встречи (${modeLabel}) запущена по запросу ${actor.displayName} через Плюшкина.`,
      );
      auditAgent(
        actor,
        "ai_agent.room.recording_started",
        "recording",
        rec!.id,
        `Плюшкин запустил запись (${modeLabel}) по запросу ${actor.displayName}`,
        {
          meetingId: meeting.id,
          tier: actor.tier,
          mode,
          layout,
          s3Key,
          reason: input.reason ?? null,
        },
      );
      return {
        ok: true,
        recordingId: rec!.id,
        mode,
        summary: `Запись встречи (${modeLabel}) запущена`,
      };
    } catch (err) {
      return deny(
        502,
        "Не удалось запустить сервер записи LiveKit Egress",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  const activeRec = await findActiveLiveRecording(meeting.id);
  if (!activeRec) return deny(404, "Активная запись встречи не найдена", "No active recording");
  await clearPausedRecordingState(meeting.id);
  const finalized = await stopAndFinalizeRecording({
    meeting,
    recording: activeRec,
    immediateSystemMessage: `Запись остановлена по запросу ${actor.displayName} через Плюшкина. Файл сохранён в S3.`,
    stoppingSystemMessage: `Остановка записи по запросу ${actor.displayName} через Плюшкина. Запись сохраняется в S3…`,
  });
  auditAgent(
    actor,
    "ai_agent.room.recording_stopped",
    "recording",
    activeRec.id,
    `Плюшкин остановил запись по запросу ${actor.displayName}`,
    {
      meetingId: meeting.id,
      tier: actor.tier,
      durationSec: finalized.durationSec,
      recordingStatus: finalized.status,
      reason: input.reason ?? null,
    },
  );
  return {
    ok: true,
    recordingId: activeRec.id,
    status: finalized.status,
    durationSec: finalized.durationSec,
    summary:
      finalized.status === "stopping"
        ? `Останавливаю запись встречи (${finalized.durationSec} сек), файл сохраняется в S3`
        : `Запись встречи остановлена (${finalized.durationSec} сек)`,
  };
}

export async function controlRoomModeration(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomModerateInput,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам запрещена модерация комнаты",
      "Forbidden for external guests",
    );
  const participants = await listLivekitParticipants(meeting.livekitRoomName);

  if (input.action === "mute_all") {
    const exceptList = actor.identity ? [actor.identity] : [];
    if (actor.tier === "internal")
      exceptList.push(
        ...(await getOrganizerIdentitiesForMeeting(
          meeting,
          participants.map((p) => p.identity),
        )),
      );
    const mutedCount = await muteAllLivekitAudio(meeting.livekitRoomName, exceptList);
    await postSystemMessage(
      meeting.conversationId,
      `Плюшкин выключил микрофоны участникам (${mutedCount}) по запросу ${actor.displayName}.`,
    );
    auditAgent(
      actor,
      "ai_agent.room.mute_all",
      "meeting",
      meeting.id,
      `Плюшкин выключил микрофоны всем (${mutedCount}) по запросу ${actor.displayName}`,
      { tier: actor.tier, mutedCount, reason: input.reason ?? null },
    );
    return {
      ok: true,
      mutedCount,
      summary:
        mutedCount > 0
          ? `Выключил микрофоны у ${mutedCount} участников`
          : "Активные микрофоны в комнате не обнаружены",
    };
  }

  const resolved = resolveRoomParticipantTarget(participants, {
    targetIdentity: input.targetIdentity,
    targetName: input.targetName,
  });
  if (!resolved.ok) return deny(404, resolved.error, resolved.error);
  const target = resolved.participant;
  if (input.action === "kick" && actor.identity && target.identity === actor.identity)
    return deny(400, "Нельзя удалить самого себя из комнаты через агента", "Cannot self-kick");
  const protection = await isProtectedMeetingTarget(meeting, target.identity);
  if (protection.isAgent)
    return deny(403, "Нельзя применить модерацию к ИИ-агенту", "Cannot moderate AI agent");
  if (actor.tier === "internal" && protection.isProtected)
    return deny(
      403,
      `Недостаточно прав: нельзя применить «${input.action}» к организатору или администратору`,
      "Internal user cannot moderate organizer or admin",
    );

  const room = meeting.livekitRoomName;
  const actions: Record<
    Exclude<ConnectorRoomModerateInput["action"], "mute_all">,
    () => Promise<string>
  > = {
    mute_audio: async () => {
      await muteLivekitParticipantAudio(room, target.identity);
      return `Выключил микрофон участнику ${target.name}`;
    },
    mute_video: async () => {
      await muteLivekitParticipantVideo(room, target.identity);
      return `Выключил камеру и демонстрацию участнику ${target.name}`;
    },
    kick: async () => {
      await removeLivekitParticipant(room, target.identity);
      return `Удалил участника ${target.name} из комнаты`;
    },
    restrict_publish: async () => {
      await muteLivekitParticipantAudio(room, target.identity);
      await muteLivekitParticipantVideo(room, target.identity);
      await updateLivekitParticipantPermissions(room, target.identity, { canPublish: false });
      return `Запретил публикацию аудио и видео участнику ${target.name}`;
    },
    allow_publish: async () => {
      await updateLivekitParticipantPermissions(room, target.identity, { canPublish: true });
      return `Разрешил публикацию аудио и видео участнику ${target.name}`;
    },
  };
  const summary = await actions[input.action]();
  await postSystemMessage(
    meeting.conversationId,
    `Плюшкин: ${summary} (по запросу ${actor.displayName}).`,
  );
  auditAgent(
    actor,
    `ai_agent.room.${input.action}`,
    "meeting",
    meeting.id,
    `Плюшкин: ${summary} (${actor.displayName})`,
    {
      tier: actor.tier,
      targetIdentity: target.identity,
      targetName: target.name,
      reason: input.reason ?? null,
    },
  );
  return {
    ok: true,
    targetIdentity: target.identity,
    targetName: target.name,
    action: input.action,
    summary,
  };
}

export async function controlRoomLobby(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomLobbyInput,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам недоступно управление комнатой ожидания",
      "Forbidden for external guests",
    );
  const waiting = await db
    .select()
    .from(lobbyRequests)
    .where(and(eq(lobbyRequests.callSessionId, meeting.id), eq(lobbyRequests.status, "waiting")))
    .orderBy(asc(lobbyRequests.createdAt));
  if (input.action === "list") {
    return {
      ok: true,
      requests: waiting.map((r) => ({
        id: r.id,
        displayName: r.displayName,
        createdAt: toIso(r.createdAt),
      })),
      summary:
        waiting.length > 0
          ? `В комнате ожидания: ${waiting.map((w) => w.displayName).join(", ")}`
          : "Комната ожидания пуста",
    };
  }
  if (waiting.length === 0)
    return { ok: true, processed: 0, summary: "В комнате ожидания сейчас никого нет" };

  const io = getSocketServer();
  const resolveOne = async (row: (typeof waiting)[number], status: "admitted" | "rejected") => {
    const guestIdentity =
      status === "admitted"
        ? (row.guestIdentity ?? `guest:${randomBytes(6).toString("hex")}`)
        : row.guestIdentity;
    const [updated] = await db
      .update(lobbyRequests)
      .set({ status, ...(status === "admitted" ? { guestIdentity } : {}), resolvedAt: new Date() })
      .where(and(eq(lobbyRequests.id, row.id), eq(lobbyRequests.status, "waiting")))
      .returning();
    if (!updated) return false;
    if (status === "admitted")
      io?.to(`lobby:${row.id}`).emit(
        "lobby:admitted",
        await issueGuestJoinSession(meeting, row.displayName, guestIdentity!),
      );
    else
      io?.to(`lobby:${row.id}`).emit("lobby:rejected", {
        requestId: row.id,
        reason: "Запрос отклонён модератором встречи",
      });
    io?.to(`meeting-host:${meeting.id}`).emit("meeting:lobby_resolved", {
      meetingId: meeting.id,
      requestId: row.id,
      status,
    });
    return true;
  };

  if (input.action === "admit_all") {
    const admittedNames: string[] = [];
    for (const row of waiting)
      if (await resolveOne(row, "admitted")) admittedNames.push(row.displayName);
    if (admittedNames.length > 0) {
      await postSystemMessage(
        meeting.conversationId,
        `Плюшкин допустил(а) гостей из комнаты ожидания (${admittedNames.join(", ")}) по запросу ${actor.displayName}.`,
      );
      auditAgent(
        actor,
        "ai_agent.room.lobby_admit_all",
        "meeting",
        meeting.id,
        `Плюшкин допустил из лобби: ${admittedNames.join(", ")}`,
        { tier: actor.tier, admittedNames, reason: input.reason ?? null },
      );
    }
    return {
      ok: true,
      processed: admittedNames.length,
      admittedNames,
      summary: `Впустил из комнаты ожидания: ${admittedNames.join(", ")}`,
    };
  }

  let target = input.requestId ? waiting.find((w) => w.id === input.requestId) : undefined;
  if (!target && input.guestName)
    target = waiting.find((w) =>
      normalizeNameForSearch(w.displayName).includes(normalizeNameForSearch(input.guestName!)),
    );
  if (!target && waiting.length === 1 && !input.guestName && !input.requestId) target = waiting[0];
  if (!target)
    return deny(404, "Подходящий запрос в комнате ожидания не найден", "Lobby request not found");

  const status = input.action === "admit" ? "admitted" : "rejected";
  if (!(await resolveOne(target, status)))
    return deny(404, "Запрос в комнате ожидания уже обработан", "Already resolved");
  await postSystemMessage(
    meeting.conversationId,
    status === "admitted"
      ? `Плюшкин допустил(а) гостя «${target.displayName}» из комнаты ожидания (по запросу ${actor.displayName}).`
      : `Плюшкин отклонил(а) вход гостя «${target.displayName}» (по запросу ${actor.displayName}).`,
  );
  auditAgent(
    actor,
    `ai_agent.room.lobby_${input.action}`,
    "meeting",
    meeting.id,
    `Плюшкин ${status === "admitted" ? "допустил" : "отклонил"} гостя «${target.displayName}» в лобби`,
    { tier: actor.tier, requestId: target.id, reason: input.reason ?? null },
  );
  return {
    ok: true,
    requestId: target.id,
    guestName: target.displayName,
    summary:
      status === "admitted"
        ? `Впустил гостя ${target.displayName} во встречу`
        : `Отклонил запрос на вход от ${target.displayName}`,
  };
}

export async function controlRoomSettings(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomSettingsInput,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам запрещено менять настройки комнаты",
      "Forbidden for external guests",
    );
  const updates: Partial<typeof callSessions.$inferInsert> = {};
  const convUpdates: Partial<typeof conversations.$inferInsert> = {};
  if (input.title !== undefined) {
    updates.title = input.title;
    convUpdates.title = input.title;
  }
  if (input.allowExternalGuests !== undefined) {
    updates.allowExternalGuests = input.allowExternalGuests;
    convUpdates.isExternalAllowed = input.allowExternalGuests;
    if (!input.allowExternalGuests) updates.lobbyEnabled = false;
  }
  if (input.lobbyEnabled !== undefined) {
    const effectiveExt = input.allowExternalGuests ?? meeting.allowExternalGuests;
    updates.lobbyEnabled = effectiveExt ? input.lobbyEnabled : false;
  }
  if (Object.keys(updates).length === 0)
    return deny(400, "Не переданы параметры для обновления комнаты", "No settings provided");

  const [updated] = await db
    .update(callSessions)
    .set(updates)
    .where(eq(callSessions.id, meeting.id))
    .returning();
  if (Object.keys(convUpdates).length > 0)
    await db
      .update(conversations)
      .set(convUpdates)
      .where(eq(conversations.id, meeting.conversationId));
  const next = updated ?? meeting;

  getSocketServer()?.to(`conversation:${meeting.conversationId}`).emit("meeting:room_updated", {
    meetingId: meeting.id,
    title: next.title,
    lobbyEnabled: next.lobbyEnabled,
    allowExternalGuests: next.allowExternalGuests,
    breakoutRoomsEnabled: next.breakoutRoomsEnabled,
    status: next.status,
  });
  const parts = await db
    .select({ userId: meetingParticipants.userId })
    .from(meetingParticipants)
    .where(eq(meetingParticipants.callSessionId, meeting.id));
  emitMeetingEventToUsers(
    [...parts.map((p) => p.userId), meeting.createdById ?? "", actor.userId ?? ""].filter(Boolean),
    "meeting:updated",
    meeting.id,
  );

  const changes: string[] = [];
  if (input.title !== undefined) changes.push(`название «${next.title}»`);
  if (input.lobbyEnabled !== undefined)
    changes.push(next.lobbyEnabled ? "комната ожидания включена" : "комната ожидания выключена");
  if (input.allowExternalGuests !== undefined)
    changes.push(next.allowExternalGuests ? "гости разрешены" : "гости отключены");
  const summary = `Обновил настройки комнаты: ${changes.join(", ")}`;
  await postSystemMessage(
    meeting.conversationId,
    `Плюшкин: ${summary} (по запросу ${actor.displayName}).`,
  );
  auditAgent(
    actor,
    "ai_agent.room.settings_updated",
    "meeting",
    meeting.id,
    `Плюшкин: ${summary}`,
    {
      tier: actor.tier,
      title: next.title,
      lobbyEnabled: next.lobbyEnabled,
      allowExternalGuests: next.allowExternalGuests,
      reason: input.reason ?? null,
    },
  );
  return {
    ok: true,
    meeting: {
      id: next.id,
      title: next.title,
      lobbyEnabled: next.lobbyEnabled,
      allowExternalGuests: next.allowExternalGuests,
    },
    summary,
  };
}

export async function controlRoomInviteColleague(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomInviteInput,
): Promise<RoomControlResult> {
  if (actor.tier === "external")
    return deny(
      403,
      "Внешним участникам запрещено приглашать сотрудников",
      "Forbidden for external guests",
    );
  if (meeting.status === "ended")
    return deny(409, "Встреча уже завершена", "Meeting already ended");

  let targetUser: { id: string; displayName: string; email: string | null } | undefined;
  if (input.userId) {
    [targetUser] = await db
      .select({ id: users.id, displayName: users.displayName, email: users.email })
      .from(users)
      .where(and(eq(users.id, input.userId), ne(users.role, "guest"), eq(users.isBlocked, false)))
      .limit(1);
  } else if (input.query?.trim()) {
    const q = normalizeNameForSearch(input.query);
    const stem = q.length >= 4 && /[аяуеюыи]$/.test(q) ? q.slice(0, -1) : q;
    const rows = await db
      .select({ id: users.id, displayName: users.displayName, email: users.email })
      .from(users)
      .where(and(ne(users.role, "guest"), eq(users.isBlocked, false)))
      .limit(200);
    const exact = rows.filter((u) => normalizeNameForSearch(u.displayName) === q);
    const matches =
      exact.length > 0
        ? exact
        : rows.filter((u) => {
            const n = normalizeNameForSearch(u.displayName);
            return (
              n.includes(q) ||
              (u.email ?? "").toLowerCase().includes(q) ||
              (stem.length >= 3 && n.split(" ").some((w) => w.startsWith(stem)))
            );
          });
    if (matches.length > 1)
      return deny(
        400,
        `Найдено несколько сотрудников: ${matches
          .slice(0, 5)
          .map((m) => m.displayName)
          .join(", ")}. Уточните имя.`,
        "Ambiguous user query",
      );
    targetUser = matches[0];
  }
  if (!targetUser) return deny(404, "Сотрудник не найден для приглашения", "Employee not found");

  const invId = actor.userId ?? meeting.createdById;
  const [inviter] = invId
    ? await db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, invId))
        .limit(1)
    : [];
  if (!inviter) return deny(400, "Не удалось определить инициатора вызова", "Missing inviter user");

  const invites = await dispatchMeetingCallInvites({
    call: meeting,
    inviterId: inviter.id,
    inviterName: `${inviter.displayName} (через Плюшкина)`,
    targetUsers: [{ id: targetUser.id }],
    withVideo: input.withVideo ?? true,
  });
  await postSystemMessage(
    meeting.conversationId,
    `Плюшкин отправил(а) входящий вызов сотруднику ${targetUser.displayName} (по запросу ${actor.displayName}).`,
  );
  auditAgent(
    actor,
    "ai_agent.room.invite_colleague",
    "meeting",
    meeting.id,
    `Плюшкин пригласил ${targetUser.displayName} на встречу`,
    {
      tier: actor.tier,
      inviteeId: targetUser.id,
      inviteeName: targetUser.displayName,
      reason: input.reason ?? null,
    },
  );
  return {
    ok: true,
    inviteId: invites[0]?.id ?? null,
    inviteeName: targetUser.displayName,
    summary: `Отправил входящий вызов сотруднику ${targetUser.displayName}`,
  };
}

export async function controlRoomEndMeeting(
  meeting: MeetingRow,
  actor: VerifiedMeetingActor,
  input: ConnectorRoomEndInput,
): Promise<RoomControlResult> {
  if (actor.tier !== "organizer")
    return deny(
      403,
      "Завершить встречу для всех может только организатор или администратор",
      "Only organizer can end the meeting",
    );
  if (meeting.status === "ended")
    return { ok: true, alreadyEnded: true, summary: "Встреча уже завершена" };
  const res = await endMeetingLifecycle({
    session: meeting,
    reason: "host_ended",
    deleteRoom: true,
    systemMessage: `Встреча завершена по команде ${actor.displayName} через Плюшкина.`,
  });
  auditAgent(
    actor,
    "ai_agent.room.meeting_ended",
    "meeting",
    meeting.id,
    `Плюшкин завершил встречу «${meeting.title}» по команде организатора ${actor.displayName}`,
    { webhooksDispatched: res.webhooksDispatched, reason: input.reason ?? null },
  );
  return {
    ok: true,
    status: "ended",
    endedAt: toIso(res.endedAt),
    summary: `Встреча «${meeting.title}» завершена для всех участников`,
  };
}
