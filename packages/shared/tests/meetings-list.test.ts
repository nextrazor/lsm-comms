import assert from "node:assert/strict";
import test from "node:test";
import {
  formatCallDurationShort,
  formatMeetingCountdownLabel,
  formatMeetingRelativeDay,
  formatMeetingTimeHM,
  formatUpcomingMeetingsTitle,
  getPrimaryVisibleMeeting,
  hasMeetingArtifacts,
  isEmptyEndedInstantMeeting,
  isOneOnOneColleagueMeeting,
  type MeetingArtifactSummaryDTO,
  type MeetingSummary,
  organizeMeetingsList,
  shouldShowInMeetingsList,
} from "../src/index.js";

function makeArtifacts(
  partial: Partial<MeetingArtifactSummaryDTO> = {},
): MeetingArtifactSummaryDTO {
  const recordingCount = partial.recordingCount ?? 0;
  const transcriptCount = partial.transcriptCount ?? 0;
  const hasTranscript = partial.hasTranscript ?? transcriptCount > 0;
  const whiteboardCount = partial.whiteboardCount ?? 0;
  const chatMessageCount = partial.chatMessageCount ?? 0;
  const hasArtifacts =
    partial.hasArtifacts ??
    (recordingCount > 0 || hasTranscript || whiteboardCount > 0 || chatMessageCount > 0);
  return {
    recordingCount,
    hasTranscript,
    transcriptCount,
    whiteboardCount,
    chatMessageCount,
    hasArtifacts,
  };
}

function makeMeeting(overrides: Partial<MeetingSummary> = {}): MeetingSummary {
  return {
    id: overrides.id ?? "00000000-0000-0000-0000-000000000001",
    conversationId: overrides.conversationId ?? "00000000-0000-0000-0000-000000000101",
    title: overrides.title ?? "Плановая встреча",
    description: overrides.description ?? null,
    inviteSlug: overrides.inviteSlug ?? "abc-defg-hij",
    livekitRoomName: overrides.livekitRoomName ?? "lsm-room-1",
    callKind: overrides.callKind ?? "meeting",
    status: overrides.status ?? "active",
    scheduledAt: overrides.scheduledAt === undefined ? null : overrides.scheduledAt,
    endedAt: overrides.endedAt ?? null,
    durationMinutes: overrides.durationMinutes ?? 60,
    timezone: overrides.timezone ?? "Europe/Moscow",
    recurrence: overrides.recurrence ?? null,
    allowExternalGuests: overrides.allowExternalGuests ?? true,
    lobbyEnabled: overrides.lobbyEnabled ?? false,
    recordingMode: overrides.recordingMode ?? "audio_video",
    recordingAccess: overrides.recordingAccess ?? "participants",
    recordingAccessUserIds: overrides.recordingAccessUserIds ?? [],
    recordingAccessUsers: overrides.recordingAccessUsers ?? [],
    transcriptAccess: overrides.transcriptAccess ?? "participants",
    transcriptAccessUserIds: overrides.transcriptAccessUserIds ?? [],
    transcriptAccessUsers: overrides.transcriptAccessUsers ?? [],
    participants: overrides.participants ?? [
      {
        userId: "u1",
        displayName: "Алиса",
        email: "alice@example.com",
        avatarUrl: null,
        role: "organizer",
        rsvpStatus: "accepted",
        tags: [],
      },
      {
        userId: "u2",
        displayName: "Боб",
        email: "bob@example.com",
        avatarUrl: null,
        role: "participant",
        rsvpStatus: "accepted",
        tags: [],
      },
      {
        userId: "u3",
        displayName: "Карл",
        email: "carl@example.com",
        avatarUrl: null,
        role: "participant",
        rsvpStatus: "accepted",
        tags: [],
      },
    ],
    externalAttendeeEmails: overrides.externalAttendeeEmails ?? [],
    optionalExternalAttendeeEmails: overrides.optionalExternalAttendeeEmails ?? [],
    organizerName: overrides.organizerName ?? "Алиса",
    createdById: overrides.createdById ?? "u1",
    createdAt: overrides.createdAt ?? "2026-12-18T08:00:00.000Z",
    isOrganizer: overrides.isOrganizer ?? true,
    isParticipant: overrides.isParticipant ?? true,
    myRsvpStatus: overrides.myRsvpStatus ?? "accepted",
    canAccessRecordings: overrides.canAccessRecordings ?? true,
    canAccessTranscript: overrides.canAccessTranscript ?? true,
    activeRecordingId: overrides.activeRecordingId ?? null,
    activeAgentSession: overrides.activeAgentSession ?? null,
    isOneOnOne: overrides.isOneOnOne,
    artifactSummary: overrides.artifactSummary ?? makeArtifacts(),
    occurrenceOverrides: overrides.occurrenceOverrides,
  };
}

test("hides empty ended instant meetings but keeps active instant and ended instant with artifacts", () => {
  const emptyEnded = makeMeeting({
    id: "m-empty-instant",
    title: "Встреча сейчас (10:15)",
    scheduledAt: null,
    status: "ended",
    artifactSummary: makeArtifacts(),
  });
  const activeInstant = makeMeeting({
    id: "m-live-instant",
    title: "Встреча сейчас (14:50)",
    scheduledAt: null,
    status: "active",
    artifactSummary: makeArtifacts(),
  });
  const endedWithRec = makeMeeting({
    id: "m-rec-instant",
    title: "Встреча сейчас (09:00)",
    scheduledAt: null,
    status: "ended",
    artifactSummary: makeArtifacts({ recordingCount: 1 }),
  });

  assert.equal(isEmptyEndedInstantMeeting(emptyEnded), true);
  assert.equal(shouldShowInMeetingsList(emptyEnded), false);
  assert.equal(shouldShowInMeetingsList(activeInstant), true);
  assert.equal(shouldShowInMeetingsList(endedWithRec), true);
});

test("hides 1-1 calls/meetings without artifacts from meetings history, promotes when artifacts appear", () => {
  const directNoArt = makeMeeting({
    id: "dc-1",
    callKind: "direct_call",
    isOneOnOne: true,
    status: "ended",
    title: "Звонок с Боб",
    artifactSummary: makeArtifacts(),
  });
  const directWithTranscript = makeMeeting({
    id: "dc-2",
    callKind: "direct_call",
    isOneOnOne: true,
    status: "ended",
    title: "Звонок с Боб",
    artifactSummary: makeArtifacts({ hasTranscript: true, transcriptCount: 1 }),
  });
  const oneOnOneEndedNoArt = makeMeeting({
    id: "m-1on1-past",
    status: "ended",
    scheduledAt: "2026-12-17T10:00:00.000Z",
    participants: [
      {
        userId: "u1",
        displayName: "Алиса",
        email: null,
        avatarUrl: null,
        role: "organizer",
        rsvpStatus: "accepted",
        tags: [],
      },
      {
        userId: "u2",
        displayName: "Боб",
        email: null,
        avatarUrl: null,
        role: "participant",
        rsvpStatus: "accepted",
        tags: [],
      },
    ],
    artifactSummary: makeArtifacts(),
  });
  const oneOnOneUpcoming = makeMeeting({
    ...oneOnOneEndedNoArt,
    id: "m-1on1-today",
    status: "active",
    scheduledAt: "2026-12-18T13:00:00.000Z",
  });

  assert.equal(isOneOnOneColleagueMeeting(oneOnOneEndedNoArt), true);
  assert.equal(shouldShowInMeetingsList(directNoArt), false);
  assert.equal(shouldShowInMeetingsList(directWithTranscript), true);
  assert.equal(shouldShowInMeetingsList(oneOnOneEndedNoArt), false);
  assert.equal(shouldShowInMeetingsList(oneOnOneUpcoming), true);
});

test("organizes meetings into activeNow, plannedToday, upcoming, recurringPool (duplicated), and recentPast", () => {
  // 2026-12-18 11:00 UTC = 14:00 Europe/Moscow (Friday)
  const nowMs = Date.parse("2026-12-18T11:00:00.000Z");

  const instantLive = makeMeeting({
    id: "instant-live",
    title: "Встреча сейчас (13:55)",
    scheduledAt: null,
    status: "active",
    createdAt: "2026-12-18T10:55:00.000Z",
  });
  const instantEmptyEnded = makeMeeting({
    id: "instant-empty-ended",
    title: "Встреча сейчас (09:00)",
    scheduledAt: null,
    status: "ended",
    createdAt: "2026-12-18T06:00:00.000Z",
    endedAt: "2026-12-18T06:05:00.000Z",
  });
  const todayLater = makeMeeting({
    id: "today-later",
    title: "Ревью архитектуры",
    scheduledAt: "2026-12-18T13:00:00.000Z",
    durationMinutes: 45,
    status: "active",
  });
  const dailyStandupToday = makeMeeting({
    id: "recurring-daily",
    title: "Ежедневный синк",
    scheduledAt: "2026-12-14T11:15:00.000Z",
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "weekdays", interval: 1, endType: "never" },
  });
  const weeklyMondayOnly = makeMeeting({
    id: "recurring-monday",
    title: "Планирование недели",
    scheduledAt: "2026-12-14T07:00:00.000Z",
    durationMinutes: 60,
    status: "active",
    recurrence: { frequency: "weekly", interval: 1, byWeekday: [1], endType: "never" },
  });
  const tomorrowOneOff = makeMeeting({
    id: "tomorrow-oneoff",
    title: "Демо клиенту",
    scheduledAt: "2026-12-19T09:00:00.000Z",
    durationMinutes: 60,
    status: "active",
  });
  const pastWithBoard = makeMeeting({
    id: "past-1on1-board",
    callKind: "direct_call",
    isOneOnOne: true,
    title: "Звонок с Боб",
    status: "ended",
    createdAt: "2026-12-17T12:00:00.000Z",
    endedAt: "2026-12-17T12:35:00.000Z",
    artifactSummary: makeArtifacts({ whiteboardCount: 1 }),
  });
  const pastGroupEnded = makeMeeting({
    id: "past-group",
    title: "Ретроспектива",
    scheduledAt: "2026-12-16T10:00:00.000Z",
    status: "ended",
    endedAt: "2026-12-16T11:00:00.000Z",
  });

  const org = organizeMeetingsList(
    [
      instantLive,
      instantEmptyEnded,
      todayLater,
      dailyStandupToday,
      weeklyMondayOnly,
      tomorrowOneOff,
      pastWithBoard,
      pastGroupEnded,
    ],
    { nowMs, timezone: "Europe/Moscow" },
  );

  assert.deepEqual(
    org.activeNow.map((e) => e.meeting.id),
    ["instant-live"],
  );
  assert.deepEqual(
    org.plannedToday.map((e) => e.meeting.id),
    ["recurring-daily", "today-later"],
  );
  assert.equal(org.plannedToday[0]?.minutesUntilStart, 15);
  assert.equal(org.plannedToday[0]?.isOpenForJoin, true);
  assert.deepEqual(
    org.upcoming.map((e) => e.meeting.id),
    ["tomorrow-oneoff"],
  );
  assert.equal(org.upcomingDayIso, "2026-12-19T09:00:00.000Z");
  assert.deepEqual(
    org.recurringPool.map((e) => e.meeting.id),
    ["recurring-daily", "recurring-monday"],
  );
  assert.deepEqual(
    org.recentPast.map((e) => e.meeting.id),
    ["past-1on1-board", "past-group"],
  );
  assert.equal(org.totalVisibleCount, 7);
  assert.equal(getPrimaryVisibleMeeting(org)?.id, "instant-live");
});

test("handles malformed scheduledAt, occurrence overrides, expired recurring, and live overruns safely", () => {
  const nowMs = Date.parse("2026-12-18T11:00:00.000Z"); // 14:00 MSK (Friday)

  const malformed = makeMeeting({
    id: "malformed",
    title: "Битая дата",
    scheduledAt: "not-a-date",
    status: "active",
  });
  const expiredSeries = makeMeeting({
    id: "expired-series",
    title: "Завершившаяся серия",
    scheduledAt: "2026-11-01T08:00:00.000Z",
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "daily", interval: 1, endType: "count", count: 3 },
  });
  const cancelledTodaySeries = makeMeeting({
    id: "cancelled-today",
    title: "Отменённый сегодня синк",
    scheduledAt: "2026-12-14T12:00:00.000Z", // 15:00 MSK
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "daily", interval: 1, endType: "never" },
    occurrenceOverrides: [
      {
        id: "ov-1",
        callSessionId: "cancelled-today",
        originalStartAt: "2026-12-18T12:00:00.000Z",
        occurrenceIndex: 4,
        isCancelled: true,
        overrideStartAt: null,
        overrideDurationMinutes: null,
        overrideTitle: null,
        overrideDescription: null,
      },
    ],
  });
  const renamedTodaySeries = makeMeeting({
    id: "renamed-today",
    title: "Синк команды",
    scheduledAt: "2026-12-14T12:30:00.000Z", // 15:30 MSK
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "daily", interval: 1, endType: "never" },
    occurrenceOverrides: [
      {
        id: "ov-2",
        callSessionId: "renamed-today",
        originalStartAt: "2026-12-18T12:30:00.000Z",
        occurrenceIndex: 4,
        isCancelled: false,
        overrideStartAt: null,
        overrideDurationMinutes: 45,
        overrideTitle: "Релизный синк",
        overrideDescription: null,
      },
    ],
  });
  const yesterdayOverrunRecording = makeMeeting({
    id: "overrun-rec",
    title: "Затянувшийся созвон",
    scheduledAt: "2026-12-17T19:00:00.000Z",
    durationMinutes: 60,
    status: "active",
    activeRecordingId: "rec-live-1",
  });
  const staleUnendedOneOnOne = makeMeeting({
    id: "stale-1on1",
    title: "Старый 1-на-1",
    isOneOnOne: true,
    scheduledAt: "2026-12-15T09:00:00.000Z",
    durationMinutes: 30,
    status: "active",
    artifactSummary: makeArtifacts(),
  });

  const org = organizeMeetingsList(
    [
      malformed,
      expiredSeries,
      cancelledTodaySeries,
      renamedTodaySeries,
      yesterdayOverrunRecording,
      staleUnendedOneOnOne,
    ],
    { nowMs, timezone: "Europe/Moscow" },
  );

  // Malformed date must not throw and falls cleanly to recentPast
  assert.ok(org.recentPast.some((e) => e.meeting.id === "malformed"));
  // Expired recurring series must NOT pollute recurringPool
  assert.ok(!org.recurringPool.some((e) => e.meeting.id === "expired-series"));
  assert.ok(org.recentPast.some((e) => e.meeting.id === "expired-series"));
  // Cancelled today occurrence moves to upcoming (tomorrow), not plannedToday
  assert.ok(!org.plannedToday.some((e) => e.meeting.id === "cancelled-today"));
  assert.ok(org.upcoming.some((e) => e.meeting.id === "cancelled-today"));
  assert.ok(org.recurringPool.some((e) => e.meeting.id === "cancelled-today"));
  // Override title & duration are preserved on today's entry
  const renamed = org.plannedToday.find((e) => e.meeting.id === "renamed-today");
  assert.equal(renamed?.effectiveTitle, "Релизный синк");
  assert.equal(renamed?.effectiveDurationMinutes, 45);
  // Active recording overrun stays in plannedToday (never dropped into recentPast)
  assert.ok(org.plannedToday.some((e) => e.meeting.id === "overrun-rec"));
  // Stale un-ended 1-1 without artifacts is hidden completely
  assert.ok(!org.recentPast.some((e) => e.meeting.id === "stale-1on1"));
  assert.equal(org.totalVisibleCount, 5);

  // Search matches override title too
  const searchOrg = organizeMeetingsList([renamedTodaySeries, cancelledTodaySeries], {
    nowMs,
    timezone: "Europe/Moscow",
    searchQuery: "релизный",
  });
  assert.deepEqual(
    searchOrg.plannedToday.map((e) => e.meeting.id),
    ["renamed-today"],
  );
});

test("formatting helpers produce crisp Russian time, day, countdown, and duration labels", () => {
  const nowMs = Date.parse("2026-12-18T11:00:00.000Z"); // 14:00 MSK
  assert.equal(formatMeetingTimeHM("2026-12-18T11:30:00.000Z", "Europe/Moscow"), "14:30");
  assert.equal(
    formatMeetingRelativeDay("2026-12-18T13:00:00.000Z", nowMs, "Europe/Moscow"),
    "Сегодня",
  );
  assert.equal(
    formatMeetingRelativeDay("2026-12-19T09:00:00.000Z", nowMs, "Europe/Moscow"),
    "Завтра",
  );
  assert.equal(
    formatMeetingRelativeDay("2026-12-17T09:00:00.000Z", nowMs, "Europe/Moscow"),
    "Вчера",
  );
  assert.equal(
    formatMeetingCountdownLabel({ isLiveNow: true, isOpenForJoin: true, minutesUntilStart: -5 }),
    "Идёт",
  );
  assert.equal(
    formatMeetingCountdownLabel({ isLiveNow: false, isOpenForJoin: true, minutesUntilStart: -70 }),
    null,
  );
  assert.equal(
    formatMeetingCountdownLabel({ isLiveNow: false, isOpenForJoin: true, minutesUntilStart: 12 }),
    "Через 12 мин",
  );
  assert.equal(
    formatUpcomingMeetingsTitle("2026-12-19T09:00:00.000Z", nowMs, "Europe/Moscow"),
    "Предстоящие · завтра, 19 дек",
  );
  assert.equal(
    formatUpcomingMeetingsTitle("2026-12-21T07:00:00.000Z", nowMs, "Europe/Moscow"),
    "Предстоящие · пн, 21 дек",
  );
  assert.equal(
    formatUpcomingMeetingsTitle("2027-01-05T09:00:00.000Z", nowMs, "Europe/Moscow"),
    "Предстоящие · вт, 5 янв 2027",
  );
  assert.equal(formatUpcomingMeetingsTitle(null, nowMs, "Europe/Moscow"), "Предстоящие");
  assert.equal(formatCallDurationShort(42), "42 сек");
  assert.equal(formatCallDurationShort(780), "13 мин");
  assert.equal(formatCallDurationShort(3900), "1 ч 5 мин");
});

test("rescheduled overrides, all-cancelled future series, external attendees, and masked artifactSummary precedence", () => {
  const nowMs = Date.parse("2026-12-18T11:00:00.000Z"); // 14:00 MSK (Friday)

  // Rescheduled override moving tomorrow's occurrence into today
  const pulledIntoToday = makeMeeting({
    id: "pulled-into-today",
    title: "Субботний синк",
    scheduledAt: "2026-12-19T12:00:00.000Z", // Saturday 15:00 MSK
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "weekly", interval: 1, byWeekday: [6], endType: "never" },
    occurrenceOverrides: [
      {
        id: "ov-pull",
        callSessionId: "pulled-into-today",
        originalStartAt: "2026-12-19T12:00:00.000Z",
        occurrenceIndex: 0,
        isCancelled: false,
        overrideStartAt: "2026-12-18T13:00:00.000Z", // Friday 16:00 MSK (today!)
        overrideDurationMinutes: 45,
        overrideTitle: "Перенесённый на пятницу синк",
        overrideDescription: null,
      },
    ],
  });

  // Finite future recurring series whose single occurrence is cancelled must NOT resurrect into upcoming or recurringPool
  const allCancelledFuture = makeMeeting({
    id: "all-cancelled-future",
    title: "Отменённая будущая серия",
    scheduledAt: "2026-12-20T10:00:00.000Z",
    durationMinutes: 30,
    status: "active",
    recurrence: { frequency: "daily", interval: 1, endType: "count", count: 1 },
    occurrenceOverrides: [
      {
        id: "ov-cancel-only",
        callSessionId: "all-cancelled-future",
        originalStartAt: "2026-12-20T10:00:00.000Z",
        occurrenceIndex: 0,
        isCancelled: true,
        overrideStartAt: null,
        overrideDurationMinutes: null,
        overrideTitle: null,
        overrideDescription: null,
      },
    ],
  });

  // 2-person meeting with external email is NOT a colleague 1-on-1 call
  const twoWithExternal = makeMeeting({
    id: "two-with-external",
    title: "Демо клиенту",
    scheduledAt: "2026-12-17T10:00:00.000Z",
    status: "ended",
    participants: [
      {
        userId: "u-1",
        displayName: "Алиса",
        email: "alice@example.com",
        avatarUrl: null,
        role: "organizer",
        rsvpStatus: "accepted",
        tags: [],
      },
      {
        userId: "u-2",
        displayName: "Боб",
        email: "bob@example.com",
        avatarUrl: null,
        role: "participant",
        rsvpStatus: "accepted",
        tags: [],
      },
    ],
    externalAttendeeEmails: ["client@partner.example"],
  });
  assert.equal(isOneOnOneColleagueMeeting(twoWithExternal), false);

  // Masked artifactSummary (hasArtifacts: false) takes precedence over activeRecordingId
  const maskedRecordingDirect = makeMeeting({
    id: "masked-rec-direct",
    callKind: "direct_call",
    isOneOnOne: true,
    status: "ended",
    activeRecordingId: "rec-hidden",
    artifactSummary: makeArtifacts({ hasArtifacts: false, recordingCount: 0 }),
  });
  assert.equal(hasMeetingArtifacts(maskedRecordingDirect), false);
  assert.equal(shouldShowInMeetingsList(maskedRecordingDirect), false);

  const org = organizeMeetingsList([pulledIntoToday, allCancelledFuture, maskedRecordingDirect], {
    nowMs,
    timezone: "Europe/Moscow",
  });
  assert.deepEqual(
    org.plannedToday.map((e) => e.meeting.id),
    ["pulled-into-today"],
  );
  assert.equal(org.plannedToday[0]?.effectiveTitle, "Перенесённый на пятницу синк");
  assert.equal(org.plannedToday[0]?.effectiveDurationMinutes, 45);
  assert.ok(!org.recurringPool.some((e) => e.meeting.id === "all-cancelled-future"));
  assert.ok(!org.upcoming.some((e) => e.meeting.id === "all-cancelled-future"));
});

test("caps upcoming to next day with meetings outside search, and searches across all future days", () => {
  // 2026-12-18 11:00 UTC = 14:00 MSK (Friday); weekend has no meetings
  const nowMs = Date.parse("2026-12-18T11:00:00.000Z");
  const monMorning = makeMeeting({
    id: "mon-1",
    title: "Синк понедельника",
    scheduledAt: "2026-12-21T07:00:00.000Z", // Mon 10:00 MSK
  });
  const monEvening = makeMeeting({
    id: "mon-2",
    title: "Синк архитектуры",
    scheduledAt: "2026-12-21T16:30:00.000Z", // Mon 19:30 MSK
  });
  const wedLater = makeMeeting({
    id: "wed-1",
    title: "Синк среды",
    scheduledAt: "2026-12-23T09:00:00.000Z", // Wed 12:00 MSK
  });

  const browse = organizeMeetingsList([wedLater, monEvening, monMorning], {
    nowMs,
    timezone: "Europe/Moscow",
  });
  assert.deepEqual(
    browse.upcoming.map((e) => e.meeting.id),
    ["mon-1", "mon-2"],
  );
  assert.equal(browse.upcomingDayIso, "2026-12-21T07:00:00.000Z");
  assert.equal(browse.totalVisibleCount, 2);

  // Search spans all future days and drops single-day header date when multi-day
  const multiDaySearch = organizeMeetingsList([wedLater, monEvening, monMorning], {
    nowMs,
    timezone: "Europe/Moscow",
    searchQuery: "синк",
  });
  assert.deepEqual(
    multiDaySearch.upcoming.map((e) => e.meeting.id),
    ["mon-1", "mon-2", "wed-1"],
  );
  assert.equal(multiDaySearch.upcomingDayIso, null);

  // Search matching a single future day preserves that day's ISO
  const singleDaySearch = organizeMeetingsList([wedLater, monEvening, monMorning], {
    nowMs,
    timezone: "Europe/Moscow",
    searchQuery: "среды",
  });
  assert.deepEqual(
    singleDaySearch.upcoming.map((e) => e.meeting.id),
    ["wed-1"],
  );
  assert.equal(singleDaySearch.upcomingDayIso, "2026-12-23T09:00:00.000Z");
});
