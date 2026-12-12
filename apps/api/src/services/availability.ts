import { and, eq, gt, inArray, isNotNull, lt, or } from "drizzle-orm";
import {
  expandMeetingOccurrences,
  getZonedParts,
  normalizeTimezone,
  type AttendeeAvailabilityDTO,
  type AvailabilityBlockDTO,
  type AvailabilityBusyType,
  type CalendarAvailabilityQueryInput,
  type CalendarAvailabilityResponseDTO,
  type MeetingOccurrenceOverrideDTO,
  type SuggestedTimeSlotDTO,
  type WorkingHoursDTO,
} from "@lsm/shared";
import { db } from "../db/index.js";
import {
  callSessions,
  exchangeAccounts,
  exchangeExternalEvents,
  meetingOccurrenceOverrides,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { toIso, toOverrideDto } from "../lib/serializers.js";
import type { UserTokenPayload } from "./auth.js";
import {
  defaultWorkingHours,
  evaluateAttendeeStatusForRange,
  intervalsOverlap,
  isNearDuplicateBlock,
  isWithinWorkingHours,
} from "./calendar-expansion.js";
import { ewsGetUserAvailability, type EwsMailboxAvailability } from "./ews.js";
import { accountRowToEwsConfig } from "./exchange-sync.js";

const EWS_AVAILABILITY_CACHE_TTL_MS = 20_000;
const ewsAvailabilityCache = new Map<string, { expiresAt: number; byEmail: Map<string, EwsMailboxAvailability> }>();

function pruneEwsCache(): void {
  const now = Date.now();
  for (const [k, v] of ewsAvailabilityCache.entries()) if (v.expiresAt <= now) ewsAvailabilityCache.delete(k);
}

function computeSuggestedSlots(params: {
  attendees: AttendeeAvailabilityDTO[]; fromMs: number; toMs: number; durationMinutes: number;
  slotStepMinutes: number; timezone: string; proposedStartMs: number | null;
}): SuggestedTimeSlotDTO[] {
  const { attendees, fromMs, toMs, durationMinutes, slotStepMinutes, timezone, proposedStartMs } = params;
  if (attendees.length === 0) return [];
  const durationMs = durationMinutes * 60_000;
  const stepMs = slotStepMinutes * 60_000;
  const nowMs = Date.now();
  const workingHoursList = attendees.map((a) => a.workingHours);
  const candidates: SuggestedTimeSlotDTO[] = [];

  for (let startMs = Math.ceil(fromMs / stepMs) * stepMs; startMs + durationMs <= toMs; startMs += stepMs) {
    const endMs = startMs + durationMs;
    const withinWh = isWithinWorkingHours(startMs, endMs, workingHoursList, timezone);
    const sp = getZonedParts(new Date(startMs), timezone);
    if (!withinWh && (sp.hour < 7 || sp.hour >= 22)) continue;

    const conflictAttendees: SuggestedTimeSlotDTO["conflictAttendees"] = [];
    let hard = 0, soft = 0, noData = 0;
    for (const att of attendees) {
      const status = evaluateAttendeeStatusForRange(att, startMs, endMs);
      if (status === "busy" || status === "oof") { hard++; conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: status }); }
      else if (status === "tentative") { soft++; conflictAttendees.push({ key: att.key, displayName: att.displayName, busyType: status }); }
      else if (status === "no_data") noData++;
    }

    const allFree = hard === 0 && soft === 0;
    let score = (allFree ? 1000 : 0) - hard * 300 - soft * 120 - noData * 20 + (withinWh ? 250 : 0);
    if (startMs < nowMs - 5 * 60_000) score -= 400;
    if (sp.minute === 0) score += 12; else if (sp.minute === 30) score += 6;
    if (proposedStartMs !== null) score += Math.max(0, 40 - (Math.abs(startMs - proposedStartMs) / 3_600_000) * 6);
    else if (sp.hour >= 10 && sp.hour <= 16) score += 15;

    candidates.push({
      startAt: new Date(startMs).toISOString(), endAt: new Date(endMs).toISOString(),
      availableCount: attendees.length - hard - soft, totalCount: attendees.length,
      conflictAttendees, allFree, withinWorkingHours: withinWh, score: Math.round(score),
    });
  }

  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : Date.parse(a.startAt) - Date.parse(b.startAt)));
  const top = candidates.slice(0, 12);
  top.sort((a, b) => {
    if (a.allFree !== b.allFree) return a.allFree ? -1 : 1;
    if (a.withinWorkingHours !== b.withinWorkingHours) return a.withinWorkingHours ? -1 : 1;
    if (a.conflictAttendees.length !== b.conflictAttendees.length) return a.conflictAttendees.length - b.conflictAttendees.length;
    return Date.parse(a.startAt) - Date.parse(b.startAt);
  });
  return top;
}

export async function getCalendarAvailability(
  viewer: UserTokenPayload,
  input: CalendarAvailabilityQueryInput,
): Promise<CalendarAvailabilityResponseDTO> {
  const fromDate = new Date(input.from);
  const toDate = new Date(input.to);
  const fromMs = fromDate.getTime();
  const toMs = toDate.getTime();
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    throw new Error("Некорректный диапазон дат для проверки занятости");
  }

  const clampedToMs = Math.min(toMs, fromMs + 7 * 86_400_000);
  const clampedToDate = new Date(clampedToMs);
  const timezone = normalizeTimezone(input.timezone);

  const requestedUserIds = new Set<string>(input.userIds);
  if (input.includeOrganizer) requestedUserIds.add(viewer.sub);
  const extraEmails = Array.from(new Set(input.emails.map((e) => e.trim().toLowerCase()).filter(Boolean)));

  const [usersById, usersByEmail, exchangeAccountsByEmail] = await Promise.all([
    requestedUserIds.size > 0
      ? db.select({ id: users.id, displayName: users.displayName, email: users.email, role: users.role })
          .from(users).where(and(inArray(users.id, Array.from(requestedUserIds)), inArray(users.role, ["admin", "employee"])))
      : Promise.resolve([]),
    extraEmails.length > 0
      ? db.select({ id: users.id, displayName: users.displayName, email: users.email, role: users.role })
          .from(users).where(and(inArray(users.email, extraEmails), inArray(users.role, ["admin", "employee"])))
      : Promise.resolve([]),
    extraEmails.length > 0
      ? db.select({ userId: exchangeAccounts.userId, email: exchangeAccounts.email })
          .from(exchangeAccounts).where(inArray(exchangeAccounts.email, extraEmails))
      : Promise.resolve([]),
  ]);

  const userMap = new Map([...usersById, ...usersByEmail].map((u) => [u.id, u]));
  const missingExUserIds = exchangeAccountsByEmail.map((a) => a.userId).filter((id) => !userMap.has(id));
  if (missingExUserIds.length > 0) {
    const extraUsers = await db.select({ id: users.id, displayName: users.displayName, email: users.email, role: users.role })
      .from(users).where(and(inArray(users.id, missingExUserIds), inArray(users.role, ["admin", "employee"])));
    for (const u of extraUsers) userMap.set(u.id, u);
  }

  const allTargetUserIds = Array.from(userMap.keys()).sort((a, b) =>
    a === viewer.sub ? -1 : b === viewer.sub ? 1 : (userMap.get(a)?.displayName ?? "").localeCompare(userMap.get(b)?.displayName ?? "", "ru"),
  );

  const lookupAccountIds = Array.from(new Set([viewer.sub, ...allTargetUserIds]));
  const exchangeAccountRows = lookupAccountIds.length > 0
    ? await db.select().from(exchangeAccounts).where(inArray(exchangeAccounts.userId, lookupAccountIds))
    : [];
  const exchangeAccountByUserId = new Map(exchangeAccountRows.map((a) => [a.userId, a]));
  const viewerExchangeAccount = exchangeAccountByUserId.get(viewer.sub) ?? null;
  const exchangeConnected = Boolean(viewerExchangeAccount && viewerExchangeAccount.status !== "disconnected");

  interface AttendeeWorkItem {
    key: string; userId: string | null; email: string | null; ewsLookupEmail: string | null;
    displayName: string; isOrganizer: boolean; isExternalMailbox: boolean;
    sourceFlags: { lsm: boolean; exchangeEws: boolean; exchangeCache: boolean };
    ewsError: string | null; workingHours: WorkingHoursDTO; blocks: AvailabilityBlockDTO[];
  }

  const roster: AttendeeWorkItem[] = [];
  const coveredEmails = new Set<string>();
  for (const uid of allTargetUserIds) {
    const u = userMap.get(uid);
    if (!u) continue;
    const acc = exchangeAccountByUserId.get(uid);
    const ewsEmail = (acc?.email || u.email || "").trim().toLowerCase() || null;
    const userEmailLower = u.email?.trim().toLowerCase() || null;
    if (ewsEmail) coveredEmails.add(ewsEmail);
    if (userEmailLower) coveredEmails.add(userEmailLower);
    roster.push({
      key: `user:${u.id}`, userId: u.id, email: ewsEmail || userEmailLower, ewsLookupEmail: ewsEmail,
      displayName: u.displayName, isOrganizer: u.id === viewer.sub, isExternalMailbox: false,
      sourceFlags: { lsm: true, exchangeEws: false, exchangeCache: false },
      ewsError: null, workingHours: defaultWorkingHours(timezone), blocks: [],
    });
  }
  for (const email of extraEmails) {
    if (coveredEmails.has(email)) continue;
    coveredEmails.add(email);
    roster.push({
      key: `email:${email}`, userId: null, email, ewsLookupEmail: email, displayName: email,
      isOrganizer: false, isExternalMailbox: true, sourceFlags: { lsm: false, exchangeEws: false, exchangeCache: false },
      ewsError: exchangeConnected ? null : "Подключите Exchange / Outlook для проверки внешних ящиков",
      workingHours: defaultWorkingHours(timezone), blocks: [],
    });
  }

  const rosterByUserId = new Map(roster.filter((r) => r.userId).map((r) => [r.userId!, r]));

  if (allTargetUserIds.length > 0) {
    const participantLinks = await db
      .select({ callSessionId: meetingParticipants.callSessionId, userId: meetingParticipants.userId, role: meetingParticipants.role, rsvpStatus: meetingParticipants.rsvpStatus })
      .from(meetingParticipants).where(inArray(meetingParticipants.userId, allTargetUserIds));

    const partMeetingIds = Array.from(new Set(participantLinks.map((p) => p.callSessionId)));
    const meetingWhere = partMeetingIds.length > 0
      ? and(eq(callSessions.kind, "meeting"), isNotNull(callSessions.scheduledAt), or(inArray(callSessions.createdById, allTargetUserIds), inArray(callSessions.id, partMeetingIds)))
      : and(eq(callSessions.kind, "meeting"), isNotNull(callSessions.scheduledAt), inArray(callSessions.createdById, allTargetUserIds));

    const meetingRows = await db.select().from(callSessions).where(meetingWhere);
    const meetingIds = meetingRows.map((m) => m.id);
    const [allMeetingOverrides, viewerParticipantRows] = await Promise.all([
      meetingIds.length > 0 ? db.select().from(meetingOccurrenceOverrides).where(inArray(meetingOccurrenceOverrides.callSessionId, meetingIds)) : Promise.resolve([]),
      meetingIds.length > 0 ? db.select({ callSessionId: meetingParticipants.callSessionId }).from(meetingParticipants).where(and(eq(meetingParticipants.userId, viewer.sub), inArray(meetingParticipants.callSessionId, meetingIds))) : Promise.resolve([]),
    ]);

    const viewerPartSet = new Set(viewerParticipantRows.map((r) => r.callSessionId));
    const overridesByMeeting = new Map<string, MeetingOccurrenceOverrideDTO[]>();
    for (const ov of allMeetingOverrides) {
      const list = overridesByMeeting.get(ov.callSessionId) ?? [];
      list.push(toOverrideDto(ov));
      overridesByMeeting.set(ov.callSessionId, list);
    }

    const partByMeeting = new Map<string, Map<string, { role: string; rsvpStatus: string }>>();
    for (const pl of participantLinks) {
      let map = partByMeeting.get(pl.callSessionId);
      if (!map) { map = new Map(); partByMeeting.set(pl.callSessionId, map); }
      map.set(pl.userId, { role: pl.role, rsvpStatus: pl.rsvpStatus });
    }

    const exclId = input.excludeMeetingId ?? null;
    const exclOccMs = input.excludeOccurrenceStartAt ? Date.parse(input.excludeOccurrenceStartAt) : null;
    for (const meeting of meetingRows) {
      if (exclId && meeting.id === exclId && exclOccMs === null) continue;
      const occurrences = expandMeetingOccurrences({
        meetingId: meeting.id, scheduledAt: meeting.scheduledAt ? toIso(meeting.scheduledAt) : null,
        createdAt: toIso(meeting.createdAt), durationMinutes: meeting.durationMinutes, timezone: meeting.timezone,
        recurrence: meeting.recurrence ?? null, overrides: overridesByMeeting.get(meeting.id),
        rangeStart: fromDate, rangeEnd: clampedToDate, includeUnscheduled: false,
      });
      if (occurrences.length === 0) continue;

      const viewerCanSee = viewer.role === "admin" || meeting.createdById === viewer.sub || viewerPartSet.has(meeting.id);
      const pMap = partByMeeting.get(meeting.id);
      for (const occ of occurrences) {
        if (exclId && meeting.id === exclId && exclOccMs !== null && Math.abs(Date.parse(occ.originalStartAt) - exclOccMs) <= 60_000) continue;
        if (!intervalsOverlap(fromMs, clampedToMs, Date.parse(occ.startAt), Date.parse(occ.endAt))) continue;
        const effectiveTitle = occ.overrideTitle ?? meeting.title;
        const involved = new Set<string>();
        if (meeting.createdById && rosterByUserId.has(meeting.createdById)) involved.add(meeting.createdById);
        if (pMap) for (const uid of pMap.keys()) if (rosterByUserId.has(uid)) involved.add(uid);

        for (const uid of involved) {
          const item = rosterByUserId.get(uid);
          const pInfo = pMap?.get(uid);
          if (!item || pInfo?.rsvpStatus === "declined") continue;
          const isOwner = meeting.createdById === uid || pInfo?.role === "organizer";
          item.blocks.push({
            startAt: occ.startAt, endAt: occ.endAt,
            busyType: isOwner || pInfo?.rsvpStatus === "accepted" ? "busy" : "tentative",
            source: "lsm", subject: viewerCanSee ? effectiveTitle : null, location: "LSM.Comms ВКС",
            isPrivate: !viewerCanSee, meetingId: meeting.id,
          });
        }
      }
    }
  }

  let ewsUsed = false;
  let ewsWarning: string | null = null;
  const ewsResultByEmail = new Map<string, EwsMailboxAvailability>();
  if (exchangeConnected && viewerExchangeAccount) {
    const ewsEmails = Array.from(new Set(roster.map((r) => r.ewsLookupEmail).filter((e): e is string => Boolean(e))));
    if (ewsEmails.length > 0) {
      const cacheKey = `${viewer.sub}|${fromDate.toISOString()}|${clampedToDate.toISOString()}|${input.slotStepMinutes}|${ewsEmails.join(",")}`;
      pruneEwsCache();
      const cached = !input.forceRefresh ? ewsAvailabilityCache.get(cacheKey) : undefined;
      if (cached && cached.expiresAt > Date.now()) {
        ewsUsed = true;
        for (const [email, res] of cached.byEmail.entries()) ewsResultByEmail.set(email, res);
      } else {
        try {
          const ewsResults = await ewsGetUserAvailability(
            accountRowToEwsConfig(viewerExchangeAccount), ewsEmails, fromDate.toISOString(), clampedToDate.toISOString(),
            { mergedIntervalMinutes: input.slotStepMinutes, fallbackTimezone: timezone },
          );
          ewsUsed = true;
          const fresh = new Map<string, EwsMailboxAvailability>();
          for (const res of ewsResults) {
            const k = res.email.toLowerCase();
            ewsResultByEmail.set(k, res);
            fresh.set(k, res);
          }
          ewsAvailabilityCache.set(cacheKey, { expiresAt: Date.now() + EWS_AVAILABILITY_CACHE_TTL_MS, byEmail: fresh });
        } catch (err) {
          ewsWarning = err instanceof Error ? err.message : "Не удалось получить данные Free/Busy из Exchange EWS";
        }
      }
    }
  }

  for (const item of roster) {
    const ewsRes = item.ewsLookupEmail ? ewsResultByEmail.get(item.ewsLookupEmail) : undefined;
    if (!ewsRes) continue;
    item.sourceFlags.exchangeEws = true;
    if (!ewsRes.ok) { item.ewsError = ewsRes.error; continue; }
    item.ewsError = null;
    if (ewsRes.workingHours) item.workingHours = ewsRes.workingHours;
    for (const ev of ewsRes.events) {
      const sMs = Date.parse(ev.startAt), eMs = Date.parse(ev.endAt);
      if (!intervalsOverlap(fromMs, clampedToMs, sMs, eMs) || isNearDuplicateBlock(item.blocks, sMs, eMs)) continue;
      item.blocks.push({
        startAt: ev.startAt, endAt: ev.endAt, busyType: ev.busyType, source: "exchange_ews",
        subject: ev.isPrivate ? null : ev.subject, location: ev.isPrivate ? null : ev.location,
        isPrivate: ev.isPrivate, meetingId: null,
      });
    }
  }

  const fallbackUserIds = roster.filter((r) => r.userId && (!r.sourceFlags.exchangeEws || Boolean(r.ewsError))).map((r) => r.userId!);
  if (fallbackUserIds.length > 0) {
    const extRows = await db.select().from(exchangeExternalEvents).where(
      and(inArray(exchangeExternalEvents.userId, fallbackUserIds), eq(exchangeExternalEvents.isCancelled, false), lt(exchangeExternalEvents.startAt, clampedToDate), gt(exchangeExternalEvents.endAt, fromDate)),
    );
    for (const ev of extRows) {
      const item = rosterByUserId.get(ev.userId);
      if (!item) continue;
      item.sourceFlags.exchangeCache = true;
      if (isNearDuplicateBlock(item.blocks, ev.startAt.getTime(), ev.endAt.getTime())) continue;
      const canSeeTitle = viewer.role === "admin" || ev.userId === viewer.sub;
      item.blocks.push({
        startAt: toIso(ev.startAt), endAt: toIso(ev.endAt),
        busyType: ev.myResponseType?.toLowerCase() === "tentative" ? "tentative" : "busy",
        source: "exchange_cache", subject: canSeeTitle ? ev.subject : null,
        location: canSeeTitle ? ev.location : null, isPrivate: !canSeeTitle, meetingId: null,
      });
    }
  }

  for (const item of roster) item.blocks.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));

  const proposedStartMs = input.proposedStartAt ? Date.parse(input.proposedStartAt) : null;
  const proposedEndMs = proposedStartMs !== null && Number.isFinite(proposedStartMs) ? proposedStartMs + input.durationMinutes * 60_000 : null;

  const attendees: AttendeeAvailabilityDTO[] = roster.map((item) => ({
    key: item.key, userId: item.userId, email: item.email, displayName: item.displayName,
    isOrganizer: item.isOrganizer, isExternalMailbox: item.isExternalMailbox, sourceFlags: item.sourceFlags,
    ewsError: item.ewsError, workingHours: item.workingHours, blocks: item.blocks,
    selectedSlotStatus: proposedStartMs !== null && proposedEndMs !== null ? evaluateAttendeeStatusForRange(item, proposedStartMs, proposedEndMs) : "free",
  }));

  let proposedSummary: CalendarAvailabilityResponseDTO["proposedSummary"] = null;
  if (proposedStartMs !== null && proposedEndMs !== null) {
    let freeCount = 0, conflictCount = 0, tentativeCount = 0, noDataCount = 0;
    for (const att of attendees) {
      if (att.selectedSlotStatus === "busy" || att.selectedSlotStatus === "oof") conflictCount++;
      else if (att.selectedSlotStatus === "tentative") tentativeCount++;
      else if (att.selectedSlotStatus === "no_data") noDataCount++;
      else freeCount++;
    }
    proposedSummary = {
      startAt: new Date(proposedStartMs).toISOString(), endAt: new Date(proposedEndMs).toISOString(),
      allFree: conflictCount === 0 && tentativeCount === 0,
      freeCount, conflictCount, tentativeCount, noDataCount, totalCount: attendees.length,
    };
  }

  return {
    from: fromDate.toISOString(), to: clampedToDate.toISOString(), timezone, exchangeConnected, ewsUsed, ewsWarning,
    fetchedAt: new Date().toISOString(), attendees, proposedSummary,
    suggestedSlots: computeSuggestedSlots({
      attendees, fromMs, toMs: clampedToMs, durationMinutes: input.durationMinutes,
      slotStepMinutes: input.slotStepMinutes, timezone,
      proposedStartMs: proposedStartMs !== null && Number.isFinite(proposedStartMs) ? proposedStartMs : null,
    }),
  };
}
