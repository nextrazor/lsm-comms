import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { EventEmitter } from "node:events";
import http from "node:http";
import test, { after, mock } from "node:test";
import { db, pool } from "../src/db/index.js";
import {
  callSessions,
  conversationMembers,
  exchangeAccounts,
  exchangeExternalEvents,
  meetingOccurrenceOverrides,
  meetingParticipants,
  users,
} from "../src/db/schema.js";
import { getRuntimeAiConfig } from "../src/services/ai-config.js";
import {
  matchEmployeesFromPrompt,
  parseMeetingPromptHeuristic,
  scanCandidateSlotsInAvailability,
} from "../src/services/ai-meeting-draft.js";
import { getCalendarAvailability } from "../src/services/availability.js";
import { stopEwsAgents, testEwsConnection } from "../src/services/ews.js";
import { encryptExchangePassword } from "../src/services/exchange-sync.js";
import {
  buildRruleString,
  generateCalendarFeedIcs,
  generateMeetingIcs,
} from "../src/services/ical.js";
import { isLivekitRoomNotFoundError } from "../src/services/livekit.js";
import { invokeLlmCompletion } from "../src/services/llm-client.js";
import {
  extractUserIdFromIdentity,
  getCallModerationRights,
  getOrganizerIdentitiesForMeeting,
  isModeratorTarget,
  isProtectedMeetingTarget,
  resolveSpeakerTierForMeeting,
  verifyRequesterTierFromDb,
} from "../src/services/meeting-security.js";
import { pinnedOutboundRequest, validateOutboundUrl } from "../src/services/url-guard.js";

after(async () => {
  await pool.end().catch(() => {});
});

function installDbSelectMock(
  resolver: (table: unknown, fields: Record<string, unknown> | undefined) => unknown[],
) {
  return mock.method(
    db,
    "select",
    (fields?: Record<string, unknown>) =>
      ({
        from(table: unknown) {
          let rows = resolver(table, fields);
          const chain: Record<string, unknown> = {
            where: () => chain,
            limit(n: number) {
              rows = rows.slice(0, n);
              return chain;
            },
            orderBy: () => chain,
            then: (onF: (v: unknown[]) => unknown, onR?: (e: unknown) => unknown) =>
              Promise.resolve(rows).then(onF, onR),
          };
          return chain;
        },
      }) as unknown as typeof db.select,
  );
}

const uid = (d: number) =>
  `${String(d).repeat(8)}-${String(d).repeat(4)}-4${String(d).repeat(3)}-8${String(d).repeat(3)}-${String(d).repeat(12)}`;

test("url-guard: rejects SSRF targets, private IPs, non-http schemes and accepts valid public HTTPS URLs", async (t) => {
  for (const rawUrl of [
    "http://127.0.0.1:4000/hook",
    "https://127.0.0.1/hook",
    "https://localhost/hook",
    "https://api.localhost/hook",
    "https://printer.local/hook",
    "https://169.254.169.254/latest/meta-data/",
    "http://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/internal",
    "https://192.168.1.1/admin",
    "https://172.16.0.5/api",
    "https://100.64.1.2/cgnat",
    "https://[::1]/loopback",
    "https://[::ffff:127.0.0.1]/mapped",
    "https://[::ffff:169.254.169.254]/mapped-meta",
    "https://metadata.google.internal/computeMetadata/v1/",
    "file:///etc/passwd",
    "ftp://files.example.com/archive.zip",
    "javascript:alert(1)",
    "http://93.184.216.34/no-tls",
    "not-a-url",
  ]) {
    assert.equal(
      (await validateOutboundUrl(rawUrl, { requireHttps: true, allowPrivateNetwork: false })).ok,
      false,
      `Expected rejection for ${rawUrl}`,
    );
  }

  for (const [u, ok] of [
    ["http://10.0.0.1:8080/webhook", true],
    ["http://127.0.0.1:4150/webhook", true],
    ["http://169.254.169.254/latest/meta-data", false],
  ] as const) {
    assert.equal(
      (await validateOutboundUrl(u, { requireHttps: false, allowPrivateNetwork: true })).ok,
      ok,
    );
  }

  const lookupMock = mock.method(dns, "lookup", async (hostname: string) => {
    if (hostname === "push.example.com") return [{ address: "93.184.216.34", family: 4 }];
    if (hostname === "rebind-v4.example.com") return [{ address: "10.0.0.1", family: 4 }];
    if (hostname === "rebind-v6.example.com") return [{ address: "::1", family: 6 }];
    throw new Error("ENOTFOUND");
  });
  t.after(() => lookupMock.mock.restore());

  const valid = await validateOutboundUrl("https://push.example.com/v1/send?token=abc", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) assert.equal(valid.url.hostname, "push.example.com");

  for (const u of [
    "https://rebind-v4.example.com/hook",
    "https://rebind-v6.example.com/hook",
    "https://missing-dns.example.com/hook",
  ]) {
    assert.equal(
      (await validateOutboundUrl(u, { requireHttps: true, allowPrivateNetwork: false })).ok,
      false,
    );
  }
});

test("meeting-security: 3-tier organizer/internal/external checks & protected target guards", async (t) => {
  const [creatorId, adminId, coOrgId, employeeId, blockedId, guestUserId] = [
    uid(1),
    uid(2),
    uid(3),
    uid(4),
    uid(5),
    uid(6),
  ] as const;
  const meeting = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", createdById: creatorId };

  for (const [id, exp] of [
    [`user:${creatorId}`, creatorId],
    [creatorId, creatorId],
    ["guest:abc", null],
    ["agent:plushkin", null],
    ["user:not-a-uuid", null],
  ] as const)
    assert.equal(extractUserIdFromIdentity(id), exp);

  let nextUsersRows: unknown[] = [];
  let nextParticipantRows: unknown[] = [];
  const selectMock = installDbSelectMock((table) =>
    table === users ? nextUsersRows : table === meetingParticipants ? nextParticipantRows : [],
  );
  t.after(() => selectMock.mock.restore());

  assert.equal(
    await resolveSpeakerTierForMeeting(
      {
        kind: "guest",
        sub: "g-1",
        meetingId: meeting.id,
        conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        displayName: "Гость",
      },
      meeting,
    ),
    "external",
  );
  assert.equal(
    await resolveSpeakerTierForMeeting(
      {
        kind: "connector",
        sub: "agent-1",
        sessionId: "s-1",
        agentId: "agent-1",
        agentName: "Плюшкин",
        conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        capabilities: [],
      },
      meeting,
    ),
    "internal",
  );
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "user", sub: creatorId, role: "employee", displayName: "Орг" },
      meeting,
    ),
    "organizer",
  );
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "user", sub: adminId, role: "admin", displayName: "Админ" },
      meeting,
    ),
    "organizer",
  );
  nextParticipantRows = [{ role: "organizer" }];
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "user", sub: coOrgId, role: "employee", displayName: "Со-орг" },
      meeting,
    ),
    "organizer",
  );
  nextParticipantRows = [{ role: "participant" }];
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "user", sub: employeeId, role: "employee", displayName: "Сотрудник" },
      meeting,
    ),
    "internal",
  );

  const guestVerified = await verifyRequesterTierFromDb(meeting, {
    requesterIdentity: "guest:123",
    requesterName: "Внешний",
    requesterTier: "organizer",
  });
  assert.equal(guestVerified.tier, "external");
  assert.equal(guestVerified.userId, null);

  nextUsersRows = [{ id: blockedId, role: "employee", displayName: "Blocked", isBlocked: true }];
  assert.equal(
    (
      await verifyRequesterTierFromDb(meeting, {
        requesterUserId: blockedId,
        requesterTier: "organizer",
      })
    ).tier,
    "external",
  );
  nextUsersRows = [{ id: guestUserId, role: "guest", displayName: "GuestUser", isBlocked: false }];
  assert.equal(
    (await verifyRequesterTierFromDb(meeting, { requesterUserId: guestUserId })).tier,
    "external",
  );

  nextUsersRows = [{ id: employeeId, role: "employee", displayName: "Иван", isBlocked: false }];
  nextParticipantRows = [{ role: "participant" }];
  const internalVerified = await verifyRequesterTierFromDb(meeting, {
    requesterIdentity: `user:${employeeId}`,
  });
  assert.equal(internalVerified.tier, "internal");
  assert.equal(internalVerified.userId, employeeId);

  nextUsersRows = [{ id: adminId, role: "admin", displayName: "Админ", isBlocked: false }];
  assert.equal(
    (await verifyRequesterTierFromDb(meeting, { requesterUserId: adminId })).tier,
    "organizer",
  );

  assert.deepEqual(await isProtectedMeetingTarget(meeting, "agent:plushkin"), {
    isProtected: true,
    isAgent: true,
  });
  assert.deepEqual(await isProtectedMeetingTarget(meeting, "guest:anon"), {
    isProtected: false,
    isAgent: false,
  });
  assert.deepEqual(await isProtectedMeetingTarget(meeting, `user:${creatorId}`), {
    isProtected: true,
    isAgent: false,
  });

  for (const [uRows, pRows, target, expected] of [
    [[{ role: "admin" }], [], `user:${adminId}`, true],
    [[{ role: "employee" }], [{ role: "organizer" }], `user:${coOrgId}`, true],
    [[{ role: "employee" }], [{ role: "participant" }], `user:${employeeId}`, false],
  ] as const) {
    nextUsersRows = [...uRows];
    nextParticipantRows = [...pRows];
    assert.deepEqual(await isProtectedMeetingTarget(meeting, target), {
      isProtected: expected,
      isAgent: false,
    });
  }

  nextParticipantRows = [{ userId: coOrgId }];
  nextUsersRows = [{ id: adminId }];
  assert.deepEqual(
    await getOrganizerIdentitiesForMeeting(meeting, [
      `user:${creatorId}`,
      `user:${coOrgId}`,
      `user:${adminId}`,
      `user:${employeeId}`,
      "guest:999",
    ]),
    [`user:${creatorId}`, `user:${coOrgId}`, `user:${adminId}`],
  );
});

test("meeting-security: getCallModerationRights, isModeratorTarget & direct_call protection", async (t) => {
  const [creatorId, adminId, moderatorId, participantId, convOwnerId, guestId] = [
    uid(1),
    uid(2),
    uid(3),
    uid(4),
    uid(5),
    uid(6),
  ] as const;
  const meetingSession = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    kind: "meeting" as const,
    createdById: creatorId,
  };
  const directCallSession = {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    conversationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    kind: "direct_call" as const,
    createdById: creatorId,
  };

  let nextUsersRows: unknown[] = [];
  let nextParticipantRows: unknown[] = [];
  let nextConvMemberRows: unknown[] = [];
  const selectMock = installDbSelectMock((table) =>
    table === users
      ? nextUsersRows
      : table === meetingParticipants
        ? nextParticipantRows
        : table === conversationMembers
          ? nextConvMemberRows
          : [],
  );
  t.after(() => selectMock.mock.restore());

  const ORG = {
    isOrganizer: true,
    isModerator: false,
    canModerate: true,
    canAssignModerators: true,
  };
  const MOD = {
    isOrganizer: false,
    isModerator: true,
    canModerate: true,
    canAssignModerators: false,
  };
  const NONE = {
    isOrganizer: false,
    isModerator: false,
    canModerate: false,
    canAssignModerators: false,
  };

  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: guestId, role: "guest", displayName: "Гость" },
      meetingSession,
    ),
    NONE,
  );
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: creatorId, role: "employee", displayName: "Создатель" },
      meetingSession,
    ),
    ORG,
  );
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: adminId, role: "admin", displayName: "Админ" },
      directCallSession,
    ),
    ORG,
  );

  for (const [session, pRows, cRows, sub, expected] of [
    [meetingSession, [{ role: "organizer" }], [], convOwnerId, ORG],
    [meetingSession, [{ role: "moderator" }], [], moderatorId, MOD],
    [meetingSession, [{ role: "participant" }], [], participantId, NONE],
    [directCallSession, [], [{ role: "owner" }], convOwnerId, ORG],
    [directCallSession, [], [{ role: "admin" }], convOwnerId, ORG],
    [directCallSession, [], [{ role: "moderator" }], moderatorId, MOD],
    [directCallSession, [{ role: "moderator" }], [{ role: "member" }], moderatorId, MOD],
    [directCallSession, [], [{ role: "member" }], participantId, NONE],
  ] as const) {
    nextParticipantRows = [...pRows];
    nextConvMemberRows = [...cRows];
    assert.deepEqual(
      await getCallModerationRights(
        { kind: "user", sub, role: "employee", displayName: "U" },
        session,
      ),
      expected,
    );
  }

  assert.equal(await isModeratorTarget(meetingSession.id, "guest:anon"), false);
  assert.equal(await isModeratorTarget(meetingSession.id, "agent:plushkin"), false);
  nextParticipantRows = [{ role: "moderator" }];
  nextConvMemberRows = [];
  assert.equal(await isModeratorTarget(meetingSession.id, `user:${moderatorId}`), true);
  nextParticipantRows = [{ role: "participant" }];
  assert.equal(await isModeratorTarget(meetingSession.id, `user:${participantId}`), false);
  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "moderator" }];
  assert.equal(
    await isModeratorTarget(directCallSession.id, `user:${moderatorId}`, {
      conversationId: directCallSession.conversationId,
      kind: directCallSession.kind,
    }),
    true,
  );

  nextUsersRows = [{ role: "employee" }];
  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "owner" }];
  assert.deepEqual(await isProtectedMeetingTarget(directCallSession, `user:${convOwnerId}`), {
    isProtected: true,
    isAgent: false,
  });
  nextConvMemberRows = [{ role: "moderator" }];
  assert.deepEqual(await isProtectedMeetingTarget(directCallSession, `user:${moderatorId}`), {
    isProtected: false,
    isAgent: false,
  });
});

test("availability: Free/Busy slot merging, near-duplicate dedup & IsPrivate masking", async (t) => {
  const mkId = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`;
  const [viewerId, colleagueId, meetingOwnedId, meetingSecretId] = [
    mkId(1),
    mkId(2),
    mkId(3),
    mkId(4),
  ] as const;
  const ev = (s: string, e: string, b: string, subj: string, loc: string, priv: boolean) =>
    `<CalendarEvent><StartTime>${s}</StartTime><EndTime>${e}</EndTime><BusyType>${b}</BusyType><CalendarEventDetails><Subject>${subj}</Subject><Location>${loc}</Location><IsPrivate>${priv}</IsPrivate></CalendarEventDetails></CalendarEvent>`;

  const ewsServer = http.createServer((req, res) => {
    req.on("data", () => {});
    req.on("end", () => {
      res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetUserAvailabilityResponse xmlns="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><FreeBusyResponseArray><FreeBusyResponse><ResponseMessage ResponseClass="Success"><ResponseCode>NoError</ResponseCode></ResponseMessage><FreeBusyView><FreeBusyViewType>DetailedMerged</FreeBusyViewType><CalendarEventArray>${ev("2026-06-15T09:00:00Z", "2026-06-15T10:00:00Z", "Busy", "Duplicate LSM Sync", "LSM", false)}${ev("2026-06-15T11:00:00Z", "2026-06-15T12:00:00Z", "OOF", "Secret Doctor Visit", "Clinic 5", true)}</CalendarEventArray></FreeBusyView></FreeBusyResponse><FreeBusyResponse><ResponseMessage ResponseClass="Success"><ResponseCode>NoError</ResponseCode></ResponseMessage><FreeBusyView><FreeBusyViewType>DetailedMerged</FreeBusyViewType><CalendarEventArray>${ev("2026-06-15T13:00:00Z", "2026-06-15T14:00:00Z", "Busy", "Confidential Salary Review", "Room 42", true)}</CalendarEventArray></FreeBusyView></FreeBusyResponse></FreeBusyResponseArray></GetUserAvailabilityResponse></s:Body></s:Envelope>`,
      );
    });
  });
  await new Promise<void>((resolve) => ewsServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => ewsServer.close(() => resolve())));
  const ewsUrl = `http://127.0.0.1:${(ewsServer.address() as { port: number }).port}/EWS/Exchange.asmx`;

  const encryptedPassword = encryptExchangePassword("mock-pass");
  const selectMock = installDbSelectMock((table, fields) => {
    if (table === users)
      return [
        { id: viewerId, displayName: "Роман", email: "roman@lsm.local", role: "employee" },
        { id: colleagueId, displayName: "Анна", email: "anna@lsm.local", role: "employee" },
      ];
    if (table === exchangeAccounts)
      return fields && "userId" in fields && !("ewsUrl" in fields)
        ? []
        : [
            {
              id: "ex-1",
              userId: viewerId,
              ewsUrl,
              email: "roman@lsm.local",
              username: "roman",
              encryptedPassword,
              authType: "basic",
              allowSelfSignedTls: true,
              status: "connected",
            },
          ];
    if (table === meetingParticipants)
      return fields && !("userId" in fields)
        ? [{ callSessionId: meetingOwnedId }]
        : [
            {
              callSessionId: meetingOwnedId,
              userId: viewerId,
              role: "organizer",
              rsvpStatus: "accepted",
            },
            {
              callSessionId: meetingSecretId,
              userId: colleagueId,
              role: "participant",
              rsvpStatus: "tentative",
            },
          ];
    if (table === callSessions)
      return [
        {
          id: meetingOwnedId,
          kind: "meeting",
          title: "Планёрка LSM",
          scheduledAt: new Date("2026-06-15T09:00:00.000Z"),
          createdAt: new Date("2026-06-10T09:00:00.000Z"),
          durationMinutes: 60,
          timezone: "UTC",
          recurrence: null,
          createdById: viewerId,
        },
        {
          id: meetingSecretId,
          kind: "meeting",
          title: "Приватное 1-на-1 Анны",
          scheduledAt: new Date("2026-06-15T10:00:00.000Z"),
          createdAt: new Date("2026-06-10T09:00:00.000Z"),
          durationMinutes: 60,
          timezone: "UTC",
          recurrence: null,
          createdById: colleagueId,
        },
      ];
    if (table === meetingOccurrenceOverrides || table === exchangeExternalEvents) return [];
    return [];
  });
  t.after(() => selectMock.mock.restore());

  const result = await getCalendarAvailability(
    { kind: "user", sub: viewerId, role: "employee", displayName: "Роман" },
    {
      from: "2026-06-15T08:00:00.000Z",
      to: "2026-06-15T18:00:00.000Z",
      userIds: [colleagueId],
      emails: ["external.partner@other.com"],
      durationMinutes: 60,
      slotStepMinutes: 30,
      proposedStartAt: "2026-06-15T11:00:00.000Z",
      timezone: "UTC",
      includeOrganizer: true,
      forceRefresh: true,
    },
  );

  assert.equal(result.exchangeConnected, true);
  assert.equal(result.ewsUsed, true);
  assert.equal(result.attendees.length, 3);
  const viewerAtt = result.attendees.find((a) => a.userId === viewerId)!;
  const colleagueAtt = result.attendees.find((a) => a.userId === colleagueId)!;
  const externalAtt = result.attendees.find((a) => a.isExternalMailbox)!;

  const blocksAt9 = viewerAtt.blocks.filter((b) => b.startAt === "2026-06-15T09:00:00.000Z");
  assert.equal(blocksAt9.length, 1);
  assert.equal(blocksAt9[0]?.source, "lsm");
  assert.equal(blocksAt9[0]?.subject, "Планёрка LSM");

  const privateEwsBlock = viewerAtt.blocks.find((b) => b.source === "exchange_ews");
  assert.ok(privateEwsBlock);
  assert.equal(privateEwsBlock.isPrivate, true);
  assert.equal(privateEwsBlock.busyType, "oof");
  assert.equal(privateEwsBlock.subject, null);
  assert.equal(privateEwsBlock.location, null);

  const colleagueLsmBlock = colleagueAtt.blocks.find((b) => b.source === "lsm");
  assert.ok(colleagueLsmBlock);
  assert.equal(colleagueLsmBlock.isPrivate, true);
  assert.equal(colleagueLsmBlock.subject, null);

  const colleagueEwsBlock = colleagueAtt.blocks.find((b) => b.source === "exchange_ews");
  assert.ok(colleagueEwsBlock);
  assert.equal(colleagueEwsBlock.isPrivate, true);
  assert.equal(colleagueEwsBlock.subject, null);

  assert.equal(externalAtt.selectedSlotStatus, "no_data");
  assert.equal(viewerAtt.selectedSlotStatus, "oof");
  assert.equal(result.proposedSummary?.conflictCount, 1);
  assert.equal(result.proposedSummary?.noDataCount, 1);
  assert.ok(result.suggestedSlots.length > 0);
  assert.equal(result.suggestedSlots[0]?.allFree, true);
  assert.equal(result.suggestedSlots[0]?.withinWorkingHours, true);

  await assert.rejects(() =>
    getCalendarAvailability(
      { kind: "user", sub: viewerId, role: "employee", displayName: "Роман" },
      {
        from: "2026-06-15T18:00:00.000Z",
        to: "2026-06-15T08:00:00.000Z",
        userIds: [],
        emails: [],
        durationMinutes: 30,
        slotStepMinutes: 30,
        timezone: "UTC",
        includeOrganizer: true,
        forceRefresh: false,
      },
    ),
  );
});

test("ical: RFC 5545 generation, escaping, folding, RRULE, EXDATE & RECURRENCE-ID", () => {
  assert.equal(buildRruleString(null), null);
  assert.equal(buildRruleString({ frequency: "none", interval: 1, endType: "never" }), null);
  assert.equal(
    buildRruleString({ frequency: "daily", interval: 2, endType: "count", count: 5 }),
    "FREQ=DAILY;INTERVAL=2;COUNT=5",
  );
  assert.equal(
    buildRruleString({ frequency: "weekdays", interval: 1, endType: "never" }),
    "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  );
  assert.equal(
    buildRruleString({
      frequency: "weekly",
      interval: 1,
      byWeekday: [5, 1, 3, 1],
      endType: "until",
      until: "2026-07-01T12:00:00.000Z",
    }),
    "FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20260701T120000Z",
  );

  const ics = generateMeetingIcs(
    {
      id: "mtg-rfc-1",
      title: "Синк; команда, бэк\\фронт",
      description: "Строка 1\nСтрока 2; запятая, слэш \\ конец",
      inviteSlug: "sync-team",
      scheduledAt: "2026-06-01T09:00:00.000Z",
      createdAt: "2026-05-25T09:00:00.000Z",
      durationMinutes: 45,
      recurrence: {
        frequency: "weekly",
        interval: 1,
        byWeekday: [1, 3],
        endType: "count",
        count: 4,
      },
      overrides: [
        {
          id: "ov-ex",
          callSessionId: "mtg-rfc-1",
          originalStartAt: "2026-06-03T09:00:00.000Z",
          occurrenceIndex: 1,
          isCancelled: true,
          overrideStartAt: null,
          overrideDurationMinutes: null,
          overrideTitle: null,
          overrideDescription: null,
        },
        {
          id: "ov-mv",
          callSessionId: "mtg-rfc-1",
          originalStartAt: "2026-06-08T09:00:00.000Z",
          occurrenceIndex: 2,
          isCancelled: false,
          overrideStartAt: "2026-06-08T15:00:00.000Z",
          overrideDurationMinutes: 60,
          overrideTitle: "Перенесённый; синк",
          overrideDescription: null,
        },
      ],
      participants: [
        {
          displayName: 'Иван "Орг"; Главный',
          email: "org@lsm.local",
          role: "organizer",
          rsvpStatus: "accepted",
        },
        {
          displayName: "Мария",
          email: "maria@lsm.local",
          role: "participant",
          rsvpStatus: "tentative",
        },
      ],
      externalAttendeeEmails: ["guest@ext.com", "maria@lsm.local"],
    },
    "https://meet.lsm.local/",
    "REQUEST",
  );

  assert.ok(ics.includes("\r\n"), "ICS must use CRLF line endings");
  assert.ok(ics.endsWith("\r\n"));
  const unfolded = ics.replace(/\r\n /g, "");
  for (const line of [
    "BEGIN:VCALENDAR",
    "METHOD:REQUEST",
    "SUMMARY:Синк\\; команда\\, бэк\\\\фронт",
    "DESCRIPTION:Строка 1\\nСтрока 2\\; запятая\\, слэш \\\\ конец",
    "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4",
    "EXDATE:20260603T090000Z",
    "RECURRENCE-ID:20260608T090000Z",
    "SUMMARY:Перенесённый\\; синк",
    'ORGANIZER;CN="Иван Орг  Главный":mailto:org@lsm.local',
    "PARTSTAT=TENTATIVE:mailto:maria@lsm.local",
    "PARTSTAT=NEEDS-ACTION:mailto:guest@ext.com",
  ])
    assert.ok(unfolded.includes(line));

  for (const rawLine of ics.split("\r\n"))
    assert.ok(Buffer.byteLength(rawLine, "utf8") <= 75, `Line exceeds 75 octets: ${rawLine}`);

  const feed = generateCalendarFeedIcs(
    [
      {
        id: "m1",
        title: "Встреча 1",
        description: null,
        inviteSlug: "m1",
        scheduledAt: "2026-06-01T10:00:00.000Z",
        createdAt: "2026-06-01T09:00:00.000Z",
        durationMinutes: 30,
        recurrence: null,
        participants: [],
      },
      {
        id: "m2",
        title: "Встреча 2",
        description: null,
        inviteSlug: "m2",
        scheduledAt: "2026-06-02T10:00:00.000Z",
        createdAt: "2026-06-01T09:00:00.000Z",
        durationMinutes: 30,
        recurrence: null,
        participants: [],
      },
    ],
    "https://meet.lsm.local",
  );
  assert.equal(feed.match(/BEGIN:VEVENT/g)?.length, 2);
  assert.ok(feed.includes("REFRESH-INTERVAL;VALUE=DURATION:PT15M"));
});

const TEST_EMPLOYEES = [
  { id: "u-org", displayName: "Алексей Смирнов", email: "alexey@lsm.local", tags: ["Management"] },
  { id: "u-bob", displayName: "Дмитрий Орлов", email: "dmitry@lsm.local", tags: ["Backend"] },
  {
    id: "u-elena",
    displayName: "Елена Волкова",
    email: "elena@lsm.local",
    tags: ["Frontend", "Design"],
  },
  { id: "u-ivan", displayName: "Иван Петров", email: "ivan@lsm.local", tags: ["Backend"] },
];

test("ai-meeting-draft: parses Russian date/time/duration, inflected names, tags, emails & recurrence", () => {
  const refNow = new Date("2026-12-11T07:00:00.000Z");
  const draft1 = parseMeetingPromptHeuristic(
    "Запланируй завтра в 15:30 с Дмитрием Орловым и Еленой Волковой на 45 минут по релизу v2.5, обсудим миграцию БД и client@partner.io",
    TEST_EMPLOYEES,
    "u-org",
    "Europe/Moscow",
    refNow,
  );
  assert.equal(draft1.dateStr, "2026-12-12");
  assert.equal(draft1.timeStr, "15:30");
  assert.equal(draft1.durationMinutes, 45);
  assert.equal(draft1.timeExplicit, true);
  assert.ok(draft1.participantIds.includes("u-bob"));
  assert.ok(draft1.participantIds.includes("u-elena"));
  assert.ok(!draft1.participantIds.includes("u-org"));
  assert.deepEqual(draft1.externalAttendeeEmails, ["client@partner.io"]);
  assert.equal(draft1.allowExternalGuests, true);
  assert.match(draft1.title, /релиз/i);
  assert.match(draft1.description, /миграцию/i);

  const draft2 = parseMeetingPromptHeuristic(
    "Подбери свободное окно в понедельник с командой Backend на полтора часа — «Архитектурный ревью», повторять каждую неделю",
    TEST_EMPLOYEES,
    "u-org",
    "Europe/Moscow",
    refNow,
  );
  assert.equal(draft2.dateStr, "2026-12-14");
  assert.equal(draft2.durationMinutes, 90);
  assert.equal(draft2.timeExplicit, false);
  assert.equal(draft2.wantsFreeSlotSearch, true);
  assert.equal(draft2.title, "Архитектурный ревью");
  assert.deepEqual(draft2.matchedTags, ["Backend"]);
  assert.ok(draft2.participantIds.includes("u-bob"));
  assert.ok(draft2.participantIds.includes("u-ivan"));
  assert.equal(draft2.recurrence?.frequency, "weekly");

  const matched = matchEmployeesFromPrompt(
    "Созвон с Орловым и elena@lsm.local",
    TEST_EMPLOYEES,
    "u-org",
  );
  assert.ok(matched.participantIds.includes("u-bob"));
  assert.ok(matched.participantIds.includes("u-elena"));
  assert.deepEqual(matched.externalAttendeeEmails, []);
});

test("ai-meeting-draft: iterative refinement preserves fields, adds/removes attendees & searches after Wednesday", () => {
  const refNow = new Date("2026-12-14T07:00:00.000Z");
  const currentDraft = {
    title: "Синк по релизу v2.5",
    description: "Обсудить готовность API",
    dateStr: "2026-12-15",
    timeStr: "14:00",
    durationMinutes: 45,
    participantIds: ["u-bob"],
    externalAttendeeEmails: [],
    matchedTags: [],
    recurrence: null,
    allowExternalGuests: false,
  };

  const refined1 = parseMeetingPromptHeuristic(
    "Добавь еще Елену Волкову и Ивана Петрова и найди где у всех есть слот после среды",
    TEST_EMPLOYEES,
    "u-org",
    "Europe/Moscow",
    refNow,
    currentDraft,
  );
  assert.equal(refined1.title, "Синк по релизу v2.5");
  assert.equal(refined1.description, "Обсудить готовность API");
  assert.equal(refined1.durationMinutes, 45);
  assert.deepEqual(new Set(refined1.participantIds), new Set(["u-bob", "u-elena", "u-ivan"]));
  assert.equal(refined1.wantsFreeSlotSearch, true);
  assert.equal(refined1.timeExplicit, false);
  assert.equal(refined1.searchRange?.fromDateStr, "2026-12-17");
  assert.equal(refined1.searchRange?.toDateStr, "2026-12-23");

  const refined2 = parseMeetingPromptHeuristic(
    "Убери Ивана и сделай на 30 минут",
    TEST_EMPLOYEES,
    "u-org",
    "Europe/Moscow",
    refNow,
    { ...currentDraft, participantIds: ["u-bob", "u-elena", "u-ivan"] },
  );
  assert.equal(refined2.title, "Синк по релизу v2.5");
  assert.equal(refined2.durationMinutes, 30);
  assert.deepEqual(new Set(refined2.participantIds), new Set(["u-bob", "u-elena"]));
  assert.ok(!refined2.participantIds.includes("u-ivan"));

  const refined3 = parseMeetingPromptHeuristic(
    "Найди другой слот после 14:00",
    TEST_EMPLOYEES,
    "u-org",
    "Europe/Moscow",
    refNow,
    currentDraft,
  );
  assert.equal(refined3.excludeCurrentSlot, true);
  assert.equal(refined3.wantsFreeSlotSearch, true);
  assert.equal(refined3.preferredTimeFromMinutes, 14 * 60);

  const tz = "Europe/Moscow";
  const wh = {
    daysOfWeek: [1, 2, 3, 4, 5],
    startMinutes: 9 * 60,
    endMinutes: 18 * 60,
    timezone: tz,
  };
  const makeAtt = (
    userId: string,
    email: string,
    displayName: string,
    isOrganizer: boolean,
    startAt: string,
    endAt: string,
    subject: string,
  ) => ({
    key: `user:${userId}`,
    userId,
    email,
    displayName,
    isOrganizer,
    isExternalMailbox: false,
    sourceFlags: { lsm: true, exchangeEws: false, exchangeCache: false },
    ewsError: null,
    workingHours: wh,
    blocks: [
      {
        startAt,
        endAt,
        busyType: "busy" as const,
        source: "lsm" as const,
        subject,
        location: null,
        isPrivate: false,
        meetingId: null,
      },
    ],
    selectedSlotStatus: "free" as const,
  });

  const scanned = scanCandidateSlotsInAvailability({
    attendees: [
      makeAtt(
        "u-org",
        "alexey@lsm.local",
        "Алексей Смирнов",
        true,
        "2026-12-17T06:00:00.000Z",
        "2026-12-17T15:00:00.000Z",
        "Workshop",
      ),
      makeAtt(
        "u-elena",
        "elena@lsm.local",
        "Елена Волкова",
        false,
        "2026-12-18T06:00:00.000Z",
        "2026-12-18T08:00:00.000Z",
        "Sync",
      ),
    ],
    fromMs: Date.parse("2026-12-16T21:00:00.000Z"),
    toMs: Date.parse("2026-12-23T21:00:00.000Z"),
    durationMinutes: 45,
    timezone: tz,
    nowMs: refNow.getTime(),
  });
  assert.ok(scanned.length > 0);
  assert.equal(scanned[0]!.allFree, true);
  assert.equal(scanned[0]!.startAt, "2026-12-18T08:00:00.000Z");
});

test("url-guard: validateOutboundUrl returns resolvedIp/resolvedFamily and blocks private IPv4/IPv6 targets", async (t) => {
  for (const [raw, ip, fam] of [
    ["https://93.184.216.34/path", "93.184.216.34", 4],
    ["https://[2001:4860:4860::8888]/dns", "2001:4860:4860::8888", 6],
  ] as const) {
    const res = await validateOutboundUrl(raw, { requireHttps: true, allowPrivateNetwork: false });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.resolvedIp, ip);
      assert.equal(res.resolvedFamily, fam);
    }
  }

  for (const blockedTarget of [
    "http://127.0.0.1/admin",
    "http://[::1]/admin",
    "https://10.20.30.40/api",
    "https://[fc00::1]/ula",
    "https://[fe80::1]/link-local",
  ]) {
    assert.equal(
      (
        await validateOutboundUrl(blockedTarget, {
          requireHttps: false,
          allowPrivateNetwork: false,
        })
      ).ok,
      false,
      `Expected ${blockedTarget} to be blocked`,
    );
  }

  const lookupMock = mock.method(dns, "lookup", async (hostname: string) => {
    if (hostname === "v4.example.com") return [{ address: "93.184.216.34", family: 4 }];
    if (hostname === "v6.example.com") return [{ address: "2001:4860:4860::8888", family: 6 }];
    if (hostname === "mixed-rebind.example.com")
      return [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ];
    throw new Error("ENOTFOUND");
  });
  t.after(() => lookupMock.mock.restore());

  for (const [host, ip, fam] of [
    ["v4.example.com", "93.184.216.34", 4],
    ["v6.example.com", "2001:4860:4860::8888", 6],
  ] as const) {
    const res = await validateOutboundUrl(`https://${host}/page`, {
      requireHttps: true,
      allowPrivateNetwork: false,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.resolvedIp, ip);
      assert.equal(res.resolvedFamily, fam);
    }
  }
  assert.equal(
    (
      await validateOutboundUrl("https://mixed-rebind.example.com/page", {
        requireHttps: true,
        allowPrivateNetwork: false,
      })
    ).ok,
    false,
  );
});

test("url-guard: pinnedOutboundRequest enforces allowPrivateNetwork, maxBytes, stopAtHeadClose, and redirect SSRF guard", async (t) => {
  let receivedPaths: string[] = [];
  const server = http.createServer((req, res) => {
    receivedPaths.push(req.url ?? "/");
    if (req.url === "/head") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.write("<html><head><title>Pinned Preview</title></head>");
      const timer = setTimeout(() => {
        if (!res.destroyed) res.end(`<body>${"x".repeat(50_000)}</body></html>`);
      }, 20);
      timer.unref();
    } else if (req.url === "/large") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("A".repeat(4096));
    } else if (req.url === "/binary") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end("binary");
    } else if (req.url === "/redir-ok") {
      res.writeHead(302, { location: "/head" });
      res.end();
    } else if (req.url === "/redir-meta") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    } else {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  assert.equal(
    (
      await pinnedOutboundRequest(`${baseUrl}/head`, {
        requireHttps: false,
        allowPrivateNetwork: false,
        timeoutMs: 2_000,
        maxRedirects: 2,
        maxBytes: 64 * 1024,
      })
    ).ok,
    false,
  );
  assert.equal(receivedPaths.length, 0);

  const headRes = await pinnedOutboundRequest(`${baseUrl}/head`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
    allowedContentTypes: ["text/html"],
    stopAtHeadClose: true,
  });
  assert.equal(headRes.ok, true);
  if (headRes.ok) {
    assert.equal(headRes.status, 200);
    assert.ok(headRes.bodyText.includes("<title>Pinned Preview</title>"));
    assert.ok(!headRes.bodyText.includes("xxxxxxxx"));
  }

  const cappedRes = await pinnedOutboundRequest(`${baseUrl}/large`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64,
  });
  assert.equal(cappedRes.ok, true);
  if (cappedRes.ok) assert.equal(Buffer.byteLength(cappedRes.bodyText, "utf8"), 64);

  assert.equal(
    (
      await pinnedOutboundRequest(`${baseUrl}/binary`, {
        requireHttps: false,
        allowPrivateNetwork: true,
        timeoutMs: 2_000,
        maxRedirects: 2,
        maxBytes: 1024,
        allowedContentTypes: ["text/html", "application/xhtml+xml"],
      })
    ).ok,
    false,
  );

  const okRedir = await pinnedOutboundRequest(`${baseUrl}/redir-ok`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
    stopAtHeadClose: true,
  });
  assert.equal(okRedir.ok, true);
  if (okRedir.ok) assert.equal(okRedir.finalUrl, `${baseUrl}/head`);

  assert.equal(
    (
      await pinnedOutboundRequest(`${baseUrl}/redir-meta`, {
        requireHttps: false,
        allowPrivateNetwork: true,
        timeoutMs: 2_000,
        maxRedirects: 2,
        maxBytes: 64 * 1024,
      })
    ).ok,
    false,
  );

  receivedPaths = [];
  const lookupMock = mock.method(dns, "lookup", async (hostname: string) => {
    if (hostname === "public-redir.example.com") return [{ address: "93.184.216.34", family: 4 }];
    throw new Error("ENOTFOUND");
  });
  let observedAgent: unknown;
  let observedHostHeader: unknown;
  let allLookupResult: unknown;
  let scalarLookupResult: unknown;
  const reqMock = mock.method(
    http,
    "request",
    (opts: http.RequestOptions, cb?: (res: http.IncomingMessage) => void) => {
      observedAgent = opts.agent;
      observedHostHeader = (opts.headers as Record<string, unknown> | undefined)?.host;
      if (typeof opts.lookup === "function") {
        opts.lookup("public-redir.example.com", { all: true }, (err, addresses) => {
          allLookupResult = err ? null : addresses;
        });
        opts.lookup("public-redir.example.com", {}, (err, address, family) => {
          scalarLookupResult = err ? null : { address, family };
        });
      }
      return Object.assign(new EventEmitter(), {
        destroyed: false,
        end() {
          const fakeRes = Object.assign(new EventEmitter(), {
            statusCode: 302,
            headers: { location: `${baseUrl}/head` },
            destroyed: false,
            resume() {},
            destroy() {
              this.destroyed = true;
            },
          }) as unknown as http.IncomingMessage;
          queueMicrotask(() => cb?.(fakeRes));
        },
        destroy() {
          this.destroyed = true;
        },
      }) as unknown as http.ClientRequest;
    },
  );
  t.after(() => {
    reqMock.mock.restore();
    lookupMock.mock.restore();
  });

  assert.equal(
    (
      await pinnedOutboundRequest("http://public-redir.example.com/start", {
        requireHttps: false,
        allowPrivateNetwork: false,
        timeoutMs: 2_000,
        maxRedirects: 2,
        maxBytes: 64 * 1024,
      })
    ).ok,
    false,
  );
  assert.equal(observedAgent, false);
  assert.equal(observedHostHeader, "public-redir.example.com");
  assert.deepEqual(allLookupResult, [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(scalarLookupResult, { address: "93.184.216.34", family: 4 });
  assert.equal(receivedPaths.length, 0);
});

test("livekit: isLivekitRoomNotFoundError distinguishes 404 / missing room from transient network/503 errors", () => {
  for (const val of [
    { status: 404 },
    { code: 404 },
    { code: "not_found" },
    new Error("requested room does not exist"),
    "Room does not exist",
  ]) {
    assert.equal(isLivekitRoomNotFoundError(val), true);
  }
  for (const val of [
    { code: "ECONNREFUSED" },
    new Error("connect ECONNREFUSED 127.0.0.1:7880"),
    { status: 503, message: "Service Unavailable" },
    null,
  ]) {
    assert.equal(isLivekitRoomNotFoundError(val), false);
  }
});

test("llm-client: sends Bearer header for oauth_subscription+gemini and ?key= for provider=gemini", async (t) => {
  const captured: Array<{ url: string; headers: http.IncomingHttpHeaders }> = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      captured.push({ url: req.url ?? "", headers: { ...req.headers } });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ok-gemini" }] } }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1beta`;

  const selectMock = installDbSelectMock(() => []);
  t.after(() => selectMock.mock.restore());
  const baseCfg = await getRuntimeAiConfig();

  const oauthRes = await invokeLlmCompletion({
    cfg: {
      ...baseCfg,
      llmProvider: "oauth_subscription",
      llmModel: "gemini-2.5-flash",
      oauthPreset: "google_gemini",
      oauthApiProtocol: "gemini",
      oauthApiBaseUrl: baseUrl,
      oauthAccessToken: "oauth-gemini-secret",
    },
    userPrompt: "Привет",
  });
  assert.equal(oauthRes.ok, true);
  assert.equal(oauthRes.content, "ok-gemini");
  assert.equal(captured.length, 1);
  assert.equal(captured[0]!.headers.authorization, "Bearer oauth-gemini-secret");
  assert.equal(captured[0]!.url, "/v1beta/models/gemini-2.5-flash:generateContent");

  const apiKeyRes = await invokeLlmCompletion({
    cfg: {
      ...baseCfg,
      llmProvider: "gemini",
      llmBaseUrl: baseUrl,
      llmModel: "gemini-2.5-flash",
      llmApiKey: "gemini-key-123",
    },
    userPrompt: "Привет",
  });
  assert.equal(apiKeyRes.ok, true);
  assert.equal(apiKeyRes.content, "ok-gemini");
  assert.equal(captured.length, 2);
  assert.equal(captured[1]!.headers.authorization, undefined);
  assert.equal(
    captured[1]!.url,
    "/v1beta/models/gemini-2.5-flash:generateContent?key=gemini-key-123",
  );
});

test("ews: NTLM never pools agents across calls and Basic pools only 2xx responses per password", async (t) => {
  const type2Buf = Buffer.alloc(48);
  type2Buf.write("NTLMSSP\0", 0, "ascii");
  type2Buf.writeUInt32LE(2, 8);
  type2Buf.write("12345678", 24, "ascii");
  const type2Header = `NTLM ${type2Buf.toString("base64")}`;
  const okBody =
    '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetFolderResponse><ResponseMessages><GetFolderResponseMessage ResponseClass="Success"><Folders><CalendarFolder><DisplayName>Cal</DisplayName></CalendarFolder><Folder><UnreadCount>3</UnreadCount></Folder></Folders></GetFolderResponseMessage></ResponseMessages></GetFolderResponse></s:Body></s:Envelope>';

  const ntlmConnPorts: number[] = [];
  const basicConnPorts: number[] = [];
  let basicFailNext = false;

  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const auth = String(req.headers.authorization ?? "");
      const remotePort = req.socket.remotePort ?? 0;
      if (auth.startsWith("NTLM ")) {
        const msg = Buffer.from(auth.slice(5), "base64");
        const msgType = msg.length >= 12 ? msg.readUInt32LE(8) : 0;
        if (msgType === 1) {
          ntlmConnPorts.push(remotePort);
          res.writeHead(401, { "www-authenticate": type2Header });
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
        res.end(okBody);
        return;
      }
      basicConnPorts.push(remotePort);
      if (basicFailNext) {
        basicFailNext = false;
        res.writeHead(401, { "www-authenticate": 'Basic realm="EWS"' });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
      res.end(okBody);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    stopEwsAgents();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const ewsUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/EWS/Exchange.asmx`;

  await testEwsConnection({
    ewsUrl,
    username: "CORP\\alice",
    password: "secret",
    authType: "ntlm",
    allowSelfSignedTls: true,
  });
  await testEwsConnection({
    ewsUrl,
    username: "CORP\\alice",
    password: "secret",
    authType: "ntlm",
    allowSelfSignedTls: true,
  });
  assert.equal(ntlmConnPorts.length, 2);
  assert.notEqual(ntlmConnPorts[0], ntlmConnPorts[1], "NTLM must use a fresh connection per call");

  await testEwsConnection({
    ewsUrl,
    username: "alice",
    password: "pw1",
    authType: "basic",
    allowSelfSignedTls: true,
  });
  await testEwsConnection({
    ewsUrl,
    username: "alice",
    password: "pw1",
    authType: "basic",
    allowSelfSignedTls: true,
  });
  assert.equal(basicConnPorts[0], basicConnPorts[1], "Basic 2xx should reuse pooled socket");

  basicFailNext = true;
  await assert.rejects(() =>
    testEwsConnection({
      ewsUrl,
      username: "alice",
      password: "pw1",
      authType: "basic",
      allowSelfSignedTls: true,
    }),
  );
  await testEwsConnection({
    ewsUrl,
    username: "alice",
    password: "pw1",
    authType: "basic",
    allowSelfSignedTls: true,
  });
  assert.notEqual(
    basicConnPorts[2],
    basicConnPorts[3],
    "Basic 401 must destroy agent instead of returning it to pool",
  );
});
