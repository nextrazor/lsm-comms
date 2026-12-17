import type {
  WhiteboardDetailDTO,
  WhiteboardFileDTO,
  WhiteboardPermissionsDTO,
  WhiteboardSummaryDTO,
} from "@lsm/shared";
import { and, asc, desc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  callSessions,
  conversationMembers,
  meetingParticipants,
  meetingWhiteboards,
  users,
  whiteboardFiles,
  whiteboardShares,
  whiteboards,
} from "../db/schema.js";
import { escapeLikePattern } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import type { AnyAuthToken, UserTokenPayload } from "./auth.js";
import {
  canActorAccessBreakoutRoom,
  DENY_ALL_WHITEBOARD_PERMS,
  resolveMeetingRightsForActor,
  type WhiteboardRow,
} from "./whiteboard-access.js";

export interface WhiteboardMeetingLinkMeta {
  meetingId: string;
  meetingTitle: string | null;
  breakoutRoomId: string | null;
  sortOrder: number;
  isActiveOnStage: boolean;
}

export async function serializeWhiteboardSummaries(
  rows: WhiteboardRow[],
  permissionsMap: Map<string, WhiteboardPermissionsDTO>,
  linkMetaByBoardId?: Map<string, WhiteboardMeetingLinkMeta>,
): Promise<WhiteboardSummaryDTO[]> {
  if (rows.length === 0) return [];
  const ownerIds = Array.from(
    new Set(rows.map((r) => r.ownerId).filter((id): id is string => Boolean(id))),
  );
  const ownerRows =
    ownerIds.length > 0
      ? await db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(inArray(users.id, ownerIds))
      : [];
  const ownerNames = new Map(ownerRows.map((u) => [u.id, u.displayName]));
  return rows.map((r) => {
    const link = linkMetaByBoardId?.get(r.id);
    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      scope: r.scope,
      ownerId: r.ownerId ?? null,
      ownerName: r.ownerId ? (ownerNames.get(r.ownerId) ?? null) : null,
      editPolicy: r.editPolicy,
      accessPolicy: r.accessPolicy,
      revision: r.revision,
      elementCount: r.elementCount,
      lastEditedById: r.lastEditedById ?? null,
      lastEditedByName: r.lastEditedByName ?? null,
      lastEditedAt: toIsoOrNull(r.lastEditedAt),
      createdAt: toIso(r.createdAt),
      updatedAt: toIso(r.updatedAt),
      ...(link
        ? {
            meetingId: link.meetingId,
            meetingTitle: link.meetingTitle,
            breakoutRoomId: link.breakoutRoomId,
            sortOrder: link.sortOrder,
            isActiveOnStage: link.isActiveOnStage,
          }
        : {}),
      permissions: permissionsMap.get(r.id) ?? DENY_ALL_WHITEBOARD_PERMS,
    };
  });
}

export async function buildWhiteboardDetailDto(
  row: WhiteboardRow,
  permissions: WhiteboardPermissionsDTO,
  overrideState?: {
    elements?: WhiteboardRow["elementsJson"];
    appState?: WhiteboardRow["appStateJson"];
    revision?: number;
  },
  linkMeta?: WhiteboardMeetingLinkMeta,
): Promise<WhiteboardDetailDTO> {
  const linkMap = linkMeta ? new Map([[row.id, linkMeta]]) : undefined;
  const [[summary], fileRows] = await Promise.all([
    serializeWhiteboardSummaries([row], new Map([[row.id, permissions]]), linkMap),
    db
      .select()
      .from(whiteboardFiles)
      .where(eq(whiteboardFiles.whiteboardId, row.id))
      .orderBy(asc(whiteboardFiles.createdAt)),
  ]);
  const files: WhiteboardFileDTO[] = fileRows.map((f) => ({
    id: f.id,
    whiteboardId: f.whiteboardId,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes,
    createdById: f.createdById ?? null,
    createdAt: toIso(f.createdAt),
  }));
  return {
    ...summary!,
    revision: overrideState?.revision ?? summary!.revision,
    elements: overrideState?.elements ?? row.elementsJson ?? [],
    appState: overrideState?.appState ?? row.appStateJson ?? {},
    files,
  };
}

export async function listMeetingWhiteboardsForAuth(
  auth: AnyAuthToken,
  meetingId: string,
  breakoutRoomId: string | null = null,
): Promise<{
  whiteboards: WhiteboardSummaryDTO[];
  activeWhiteboardId: string | null;
  canModerateMeeting: boolean;
}> {
  if (auth.kind === "connector") {
    return { whiteboards: [], activeWhiteboardId: null, canModerateMeeting: false };
  }
  const rights = await resolveMeetingRightsForActor(auth, meetingId);
  if (!rights.meeting || !rights.canViewMeeting) {
    return { whiteboards: [], activeWhiteboardId: null, canModerateMeeting: false };
  }
  if (breakoutRoomId !== null) {
    const canEnter = await canActorAccessBreakoutRoom(
      auth,
      rights.meeting,
      breakoutRoomId,
      rights.canModerateMeeting,
    );
    if (!canEnter) {
      return { whiteboards: [], activeWhiteboardId: null, canModerateMeeting: false };
    }
  }
  const linkRows = await db
    .select({ link: meetingWhiteboards, board: whiteboards })
    .from(meetingWhiteboards)
    .innerJoin(whiteboards, eq(meetingWhiteboards.whiteboardId, whiteboards.id))
    .where(
      and(
        eq(meetingWhiteboards.callSessionId, meetingId),
        breakoutRoomId === null
          ? isNull(meetingWhiteboards.breakoutRoomId)
          : eq(meetingWhiteboards.breakoutRoomId, breakoutRoomId),
      ),
    )
    .orderBy(asc(meetingWhiteboards.sortOrder), asc(meetingWhiteboards.createdAt));

  const permsMap = new Map<string, WhiteboardPermissionsDTO>();
  const linkMeta = new Map<string, WhiteboardMeetingLinkMeta>();
  let activeWhiteboardId: string | null = null;

  for (const entry of linkRows) {
    if (entry.link.isActiveOnStage) activeWhiteboardId = entry.board.id;
    const isAdminOrOwner =
      auth.kind === "user" && (auth.role === "admin" || entry.board.ownerId === auth.sub);
    const canModerate = isAdminOrOwner || rights.canModerateMeeting;
    const canEdit =
      auth.kind === "guest"
        ? !auth.readonly && entry.board.editPolicy === "all_participants"
        : canModerate || entry.board.editPolicy === "all_participants";
    permsMap.set(entry.board.id, {
      canView: true,
      canEdit,
      canModerate,
      canDelete: canModerate,
    });
    linkMeta.set(entry.board.id, {
      meetingId: rights.meeting.id,
      meetingTitle: rights.meeting.title,
      breakoutRoomId: entry.link.breakoutRoomId ?? null,
      sortOrder: entry.link.sortOrder,
      isActiveOnStage: entry.link.isActiveOnStage,
    });
  }

  const summaries = await serializeWhiteboardSummaries(
    linkRows.map((e) => e.board),
    permsMap,
    linkMeta,
  );
  return {
    whiteboards: summaries,
    activeWhiteboardId,
    canModerateMeeting: rights.canModerateMeeting,
  };
}

export async function listAccessibleWhiteboardsForUser(
  auth: UserTokenPayload,
  opts?: { scope?: "all" | "standalone" | "meeting"; q?: string },
): Promise<WhiteboardSummaryDTO[]> {
  const [convRows, meetingPartRows] = await Promise.all([
    db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, auth.sub)),
    db
      .select({ callSessionId: meetingParticipants.callSessionId })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.userId, auth.sub)),
  ]);
  const convIds = convRows.map((r) => r.conversationId);
  const directSharedIds = new Set<string>();
  const shareRows = await db
    .select({ whiteboardId: whiteboardShares.whiteboardId })
    .from(whiteboardShares)
    .where(
      convIds.length > 0
        ? or(
            and(eq(whiteboardShares.targetType, "user"), eq(whiteboardShares.targetId, auth.sub)),
            and(
              eq(whiteboardShares.targetType, "conversation"),
              inArray(whiteboardShares.targetId, convIds),
            ),
          )
        : and(eq(whiteboardShares.targetType, "user"), eq(whiteboardShares.targetId, auth.sub)),
    );
  for (const s of shareRows) directSharedIds.add(s.whiteboardId);

  const visibleMeetings =
    convIds.length > 0 || meetingPartRows.length > 0
      ? await db
          .select({ id: callSessions.id, title: callSessions.title })
          .from(callSessions)
          .where(
            or(
              eq(callSessions.createdById, auth.sub),
              ...(convIds.length > 0 ? [inArray(callSessions.conversationId, convIds)] : []),
              ...(meetingPartRows.length > 0
                ? [
                    inArray(
                      callSessions.id,
                      meetingPartRows.map((p) => p.callSessionId),
                    ),
                  ]
                : []),
            ),
          )
      : await db
          .select({ id: callSessions.id, title: callSessions.title })
          .from(callSessions)
          .where(eq(callSessions.createdById, auth.sub));
  const meetingTitleById = new Map(visibleMeetings.map((m) => [m.id, m.title]));
  const visibleMeetingIds = visibleMeetings.map((m) => m.id);

  const mainLinks =
    visibleMeetingIds.length > 0
      ? await db
          .select()
          .from(meetingWhiteboards)
          .where(
            and(
              inArray(meetingWhiteboards.callSessionId, visibleMeetingIds),
              isNull(meetingWhiteboards.breakoutRoomId),
            ),
          )
          .orderBy(desc(meetingWhiteboards.createdAt))
      : [];
  const linkMeta = new Map<string, WhiteboardMeetingLinkMeta>();
  for (const l of mainLinks) {
    if (!linkMeta.has(l.whiteboardId)) {
      linkMeta.set(l.whiteboardId, {
        meetingId: l.callSessionId,
        meetingTitle: meetingTitleById.get(l.callSessionId) ?? null,
        breakoutRoomId: null,
        sortOrder: l.sortOrder,
        isActiveOnStage: l.isActiveOnStage,
      });
    }
  }
  const linkedBoardIds = Array.from(linkMeta.keys());
  const scopeFilter =
    opts?.scope === "standalone"
      ? eq(whiteboards.scope, "standalone")
      : opts?.scope === "meeting"
        ? eq(whiteboards.scope, "meeting")
        : inArray(whiteboards.scope, ["standalone", "meeting"]);
  const searchPat = opts?.q?.trim() ? `%${escapeLikePattern(opts.q.trim())}%` : null;

  const accessOr = [
    eq(whiteboards.ownerId, auth.sub),
    ...(auth.role === "admin" ? [inArray(whiteboards.scope, ["standalone", "meeting"])] : []),
    ...(auth.role !== "guest" ? [eq(whiteboards.accessPolicy, "employees")] : []),
    ...(directSharedIds.size > 0 ? [inArray(whiteboards.id, Array.from(directSharedIds))] : []),
    ...(linkedBoardIds.length > 0 ? [inArray(whiteboards.id, linkedBoardIds)] : []),
  ];

  const rows = await db
    .select()
    .from(whiteboards)
    .where(
      and(
        scopeFilter,
        or(...accessOr),
        ...(searchPat ? [ilike(whiteboards.title, searchPat)] : []),
      ),
    )
    .orderBy(desc(whiteboards.updatedAt))
    .limit(120);

  const permsMap = new Map<string, WhiteboardPermissionsDTO>();
  for (const b of rows) {
    const isAdminOrOwner = auth.role === "admin" || b.ownerId === auth.sub;
    const isLinked = linkMeta.has(b.id);
    const canEdit =
      isAdminOrOwner ||
      (b.editPolicy === "all_participants" &&
        (isLinked || b.accessPolicy === "employees" || directSharedIds.has(b.id)));
    permsMap.set(b.id, {
      canView: true,
      canEdit,
      canModerate: isAdminOrOwner,
      canDelete: isAdminOrOwner,
    });
  }
  return serializeWhiteboardSummaries(rows, permsMap, linkMeta);
}
