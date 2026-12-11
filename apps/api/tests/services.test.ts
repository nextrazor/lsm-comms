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
import { getCalendarAvailability } from "../src/services/availability.js";
import {
  matchEmployeesFromPrompt,
  parseMeetingPromptHeuristic,
  scanCandidateSlotsInAvailability,
} from "../src/services/ai-meeting-draft.js";
import { encryptExchangePassword } from "../src/services/exchange-sync.js";
import {
  buildRruleString,
  generateCalendarFeedIcs,
  generateMeetingIcs,
} from "../src/services/ical.js";
import { isLivekitRoomNotFoundError } from "../src/services/livekit.js";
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

/**
 * Creates a lightweight Drizzle-compatible select query mock keyed by table object.
 */
function installDbSelectMock(
  resolver: (table: unknown, fields: Record<string, unknown> | undefined) => unknown[],
) {
  return mock.method(db, "select", (fields?: Record<string, unknown>) => ({
    from(table: unknown) {
      let rows = resolver(table, fields);
      const chain: Record<string, unknown> = {
        where() {
          return chain;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return chain;
        },
        orderBy() {
          return chain;
        },
        then(onFulfilled: (val: unknown[]) => unknown, onRejected?: (err: unknown) => unknown) {
          return Promise.resolve(rows).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
  }) as unknown as typeof db.select);
}

test("url-guard: rejects SSRF targets, private IPs, non-http schemes and accepts valid public HTTPS URLs", async (t) => {
  const rejectedPublicUrls = [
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
  ];

  for (const rawUrl of rejectedPublicUrls) {
    const res = await validateOutboundUrl(rawUrl, {
      requireHttps: true,
      allowPrivateNetwork: false,
    });
    assert.equal(res.ok, false, `Expected rejection for ${rawUrl}`);
  }

  // Private network webhook mode allows RFC1918/loopback HTTP, but STILL blocks cloud metadata / link-local
  assert.equal(
    (
      await validateOutboundUrl("http://10.0.0.1:8080/webhook", {
        requireHttps: false,
        allowPrivateNetwork: true,
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await validateOutboundUrl("http://127.0.0.1:4150/webhook", {
        requireHttps: false,
        allowPrivateNetwork: true,
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await validateOutboundUrl("http://169.254.169.254/latest/meta-data", {
        requireHttps: false,
        allowPrivateNetwork: true,
      })
    ).ok,
    false,
  );

  // Mock DNS lookup without hitting the real network
  const lookupMock = mock.method(
    dns,
    "lookup",
    async (hostname: string) => {
      if (hostname === "push.example.com") {
        return [{ address: "93.184.216.34", family: 4 }];
      }
      if (hostname === "rebind-v4.example.com") {
        return [{ address: "10.0.0.1", family: 4 }];
      }
      if (hostname === "rebind-v6.example.com") {
        return [{ address: "::1", family: 6 }];
      }
      throw new Error("ENOTFOUND");
    },
  );
  t.after(() => lookupMock.mock.restore());

  const valid = await validateOutboundUrl("https://push.example.com/v1/send?token=abc", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.url.hostname, "push.example.com");
  }

  assert.equal(
    (
      await validateOutboundUrl("https://rebind-v4.example.com/hook", {
        requireHttps: true,
        allowPrivateNetwork: false,
      })
    ).ok,
    false,
  );
  assert.equal(
    (
      await validateOutboundUrl("https://rebind-v6.example.com/hook", {
        requireHttps: true,
        allowPrivateNetwork: false,
      })
    ).ok,
    false,
  );
  assert.equal(
    (
      await validateOutboundUrl("https://missing-dns.example.com/hook", {
        requireHttps: true,
        allowPrivateNetwork: false,
      })
    ).ok,
    false,
  );
});

test("meeting-security: 3-tier organizer/internal/external checks & protected target guards", async (t) => {
  const creatorId = "11111111-1111-4111-8111-111111111111";
  const adminId = "22222222-2222-4222-8222-222222222222";
  const coOrgId = "33333333-3333-4333-8333-333333333333";
  const employeeId = "44444444-4444-4444-8444-444444444444";
  const blockedId = "55555555-5555-4555-8555-555555555555";
  const guestUserId = "66666666-6666-4666-8666-666666666666";
  const meeting = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    createdById: creatorId,
  };

  assert.equal(extractUserIdFromIdentity(`user:${creatorId}`), creatorId);
  assert.equal(extractUserIdFromIdentity(creatorId), creatorId);
  assert.equal(extractUserIdFromIdentity("guest:abc"), null);
  assert.equal(extractUserIdFromIdentity("agent:plushkin"), null);
  assert.equal(extractUserIdFromIdentity("user:not-a-uuid"), null);

  let nextUsersRows: unknown[] = [];
  let nextParticipantRows: unknown[] = [];
  const selectMock = installDbSelectMock((table) => {
    if (table === users) return nextUsersRows;
    if (table === meetingParticipants) return nextParticipantRows;
    return [];
  });
  t.after(() => selectMock.mock.restore());

  // resolveSpeakerTierForMeeting
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "guest", sub: "g-1", meetingId: meeting.id, displayName: "Гость" },
      meeting,
    ),
    "external",
  );
  assert.equal(
    await resolveSpeakerTierForMeeting(
      { kind: "connector", sub: "agent-1", sessionId: "s-1", meetingId: meeting.id },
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

  // verifyRequesterTierFromDb fails closed on guest / blocked / unknown even when requesterTier is spoofed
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
  const adminVerified = await verifyRequesterTierFromDb(meeting, {
    requesterUserId: adminId,
  });
  assert.equal(adminVerified.tier, "organizer");

  // isProtectedMeetingTarget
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

  nextUsersRows = [{ role: "admin" }];
  nextParticipantRows = [];
  assert.deepEqual(await isProtectedMeetingTarget(meeting, `user:${adminId}`), {
    isProtected: true,
    isAgent: false,
  });

  nextUsersRows = [{ role: "employee" }];
  nextParticipantRows = [{ role: "organizer" }];
  assert.deepEqual(await isProtectedMeetingTarget(meeting, `user:${coOrgId}`), {
    isProtected: true,
    isAgent: false,
  });

  nextUsersRows = [{ role: "employee" }];
  nextParticipantRows = [{ role: "participant" }];
  assert.deepEqual(await isProtectedMeetingTarget(meeting, `user:${employeeId}`), {
    isProtected: false,
    isAgent: false,
  });

  // getOrganizerIdentitiesForMeeting
  nextParticipantRows = [{ userId: coOrgId }];
  nextUsersRows = [{ id: adminId }];
  const orgIds = await getOrganizerIdentitiesForMeeting(meeting, [
    `user:${creatorId}`,
    `user:${coOrgId}`,
    `user:${adminId}`,
    `user:${employeeId}`,
    "guest:999",
  ]);
  assert.deepEqual(orgIds, [`user:${creatorId}`, `user:${coOrgId}`, `user:${adminId}`]);
});

test("meeting-security: getCallModerationRights, isModeratorTarget & direct_call protection", async (t) => {
  const creatorId = "11111111-1111-4111-8111-111111111111";
  const adminId = "22222222-2222-4222-8222-222222222222";
  const moderatorId = "33333333-3333-4333-8333-333333333333";
  const participantId = "44444444-4444-4444-8444-444444444444";
  const convOwnerId = "55555555-5555-4555-8555-555555555555";
  const guestId = "66666666-6666-4666-8666-666666666666";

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
  const selectMock = installDbSelectMock((table) => {
    if (table === users) return nextUsersRows;
    if (table === meetingParticipants) return nextParticipantRows;
    if (table === conversationMembers) return nextConvMemberRows;
    return [];
  });
  t.after(() => selectMock.mock.restore());

  // Guest and creator/admin shortcuts
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: guestId, role: "guest", displayName: "Гость" },
      meetingSession,
    ),
    { isOrganizer: false, isModerator: false, canModerate: false, canAssignModerators: false },
  );
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: creatorId, role: "employee", displayName: "Создатель" },
      meetingSession,
    ),
    { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true },
  );
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: adminId, role: "admin", displayName: "Админ" },
      directCallSession,
    ),
    { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true },
  );

  // Meeting: organizer vs moderator vs regular participant
  nextParticipantRows = [{ role: "organizer" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: convOwnerId, role: "employee", displayName: "Со-орг" },
      meetingSession,
    ),
    { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true },
  );

  nextParticipantRows = [{ role: "moderator" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: moderatorId, role: "employee", displayName: "Модератор" },
      meetingSession,
    ),
    { isOrganizer: false, isModerator: true, canModerate: true, canAssignModerators: false },
  );

  nextParticipantRows = [{ role: "participant" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: participantId, role: "employee", displayName: "Участник" },
      meetingSession,
    ),
    { isOrganizer: false, isModerator: false, canModerate: false, canAssignModerators: false },
  );

  // Direct call: inherits owner/admin/moderator from conversationMembers + meetingParticipants
  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "owner" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: convOwnerId, role: "employee", displayName: "Владелец группы" },
      directCallSession,
    ),
    { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true },
  );

  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "admin" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: convOwnerId, role: "employee", displayName: "Админ группы" },
      directCallSession,
    ),
    { isOrganizer: true, isModerator: false, canModerate: true, canAssignModerators: true },
  );

  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "moderator" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: moderatorId, role: "employee", displayName: "Модератор группы" },
      directCallSession,
    ),
    { isOrganizer: false, isModerator: true, canModerate: true, canAssignModerators: false },
  );

  nextParticipantRows = [{ role: "moderator" }];
  nextConvMemberRows = [{ role: "member" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: moderatorId, role: "employee", displayName: "Назначенный модератор" },
      directCallSession,
    ),
    { isOrganizer: false, isModerator: true, canModerate: true, canAssignModerators: false },
  );

  nextParticipantRows = [];
  nextConvMemberRows = [{ role: "member" }];
  assert.deepEqual(
    await getCallModerationRights(
      { kind: "user", sub: participantId, role: "employee", displayName: "Участник группы" },
      directCallSession,
    ),
    { isOrganizer: false, isModerator: false, canModerate: false, canAssignModerators: false },
  );

  // isModeratorTarget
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

  // isProtectedMeetingTarget for direct_call checks conversationMembers owner/admin vs moderator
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
  const viewerId = "10000000-0000-4000-8000-000000000001";
  const colleagueId = "20000000-0000-4000-8000-000000000002";
  const meetingOwnedId = "30000000-0000-4000-8000-000000000003";
  const meetingSecretId = "40000000-0000-4000-8000-000000000004";

  // Start a local loopback mock EWS SOAP server so zero external traffic occurs
  const ewsServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <GetUserAvailabilityResponse xmlns="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">
      <FreeBusyResponseArray>
        <FreeBusyResponse>
          <ResponseMessage ResponseClass="Success"><ResponseCode>NoError</ResponseCode></ResponseMessage>
          <FreeBusyView>
            <FreeBusyViewType>DetailedMerged</FreeBusyViewType>
            <CalendarEventArray>
              <CalendarEvent>
                <StartTime>2026-06-15T09:00:00Z</StartTime>
                <EndTime>2026-06-15T10:00:00Z</EndTime>
                <BusyType>Busy</BusyType>
                <CalendarEventDetails>
                  <Subject>Duplicate LSM Sync</Subject>
                  <Location>LSM</Location>
                  <IsPrivate>false</IsPrivate>
                </CalendarEventDetails>
              </CalendarEvent>
              <CalendarEvent>
                <StartTime>2026-06-15T11:00:00Z</StartTime>
                <EndTime>2026-06-15T12:00:00Z</EndTime>
                <BusyType>OOF</BusyType>
                <CalendarEventDetails>
                  <Subject>Secret Doctor Visit</Subject>
                  <Location>Clinic 5</Location>
                  <IsPrivate>true</IsPrivate>
                </CalendarEventDetails>
              </CalendarEvent>
            </CalendarEventArray>
          </FreeBusyView>
        </FreeBusyResponse>
        <FreeBusyResponse>
          <ResponseMessage ResponseClass="Success"><ResponseCode>NoError</ResponseCode></ResponseMessage>
          <FreeBusyView>
            <FreeBusyViewType>DetailedMerged</FreeBusyViewType>
            <CalendarEventArray>
              <CalendarEvent>
                <StartTime>2026-06-15T13:00:00Z</StartTime>
                <EndTime>2026-06-15T14:00:00Z</EndTime>
                <BusyType>Busy</BusyType>
                <CalendarEventDetails>
                  <Subject>Confidential Salary Review</Subject>
                  <Location>Room 42</Location>
                  <IsPrivate>true</IsPrivate>
                </CalendarEventDetails>
              </CalendarEvent>
            </CalendarEventArray>
          </FreeBusyView>
        </FreeBusyResponse>
      </FreeBusyResponseArray>
    </GetUserAvailabilityResponse>
  </s:Body>
</s:Envelope>`;
      res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
      res.end(xml);
    });
  });

  await new Promise<void>((resolve) => ewsServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => ewsServer.close(() => resolve())));
  const addr = ewsServer.address() as { port: number };
  const ewsUrl = `http://127.0.0.1:${addr.port}/EWS/Exchange.asmx`;

  const encryptedPass = encryptExchangePassword("mock-pass");
  const selectMock = installDbSelectMock((table, fields) => {
    if (table === users) {
      return [
        { id: viewerId, displayName: "Роман", email: "roman@lsm.local", role: "employee" },
        { id: colleagueId, displayName: "Анна", email: "anna@lsm.local", role: "employee" },
      ];
    }
    if (table === exchangeAccounts) {
      // Notice: only return exchangeAccounts on the full account lookup (not email lookup)
      if (fields && "userId" in fields && !("ewsUrl" in fields)) {
        return [];
      }
      return [
        {
          id: "ex-1",
          userId: viewerId,
          ewsUrl,
          email: "roman@lsm.local",
          username: "roman",
          encryptedPassword: encryptedPass,
          authType: "basic",
          allowSelfSignedTls: true,
          status: "connected",
        },
      ];
    }
    if (table === meetingParticipants) {
      if (fields && !("userId" in fields)) {
        // viewerParticipantRows: viewer only participates in meetingOwnedId, NOT meetingSecretId
        return [{ callSessionId: meetingOwnedId }];
      }
      return [
        { callSessionId: meetingOwnedId, userId: viewerId, role: "organizer", rsvpStatus: "accepted" },
        { callSessionId: meetingSecretId, userId: colleagueId, role: "participant", rsvpStatus: "tentative" },
      ];
    }
    if (table === callSessions) {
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
    }
    if (table === meetingOccurrenceOverrides) {
      return [];
    }
    if (table === exchangeExternalEvents) {
      return [];
    }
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

  // Near-duplicate EWS block at 09:00 must be deduplicated against existing LSM block
  const blocksAt9 = viewerAtt.blocks.filter((b) => b.startAt === "2026-06-15T09:00:00.000Z");
  assert.equal(blocksAt9.length, 1);
  assert.equal(blocksAt9[0]?.source, "lsm");
  assert.equal(blocksAt9[0]?.subject, "Планёрка LSM");

  // IsPrivate=true from Exchange EWS must mask subject and location
  const privateEwsBlock = viewerAtt.blocks.find((b) => b.source === "exchange_ews");
  assert.ok(privateEwsBlock);
  assert.equal(privateEwsBlock.isPrivate, true);
  assert.equal(privateEwsBlock.busyType, "oof");
  assert.equal(privateEwsBlock.subject, null);
  assert.equal(privateEwsBlock.location, null);

  // Colleague's private LSM meeting must mask title from non-participating viewer
  const colleagueLsmBlock = colleagueAtt.blocks.find((b) => b.source === "lsm");
  assert.ok(colleagueLsmBlock);
  assert.equal(colleagueLsmBlock.isPrivate, true);
  assert.equal(colleagueLsmBlock.subject, null);

  // Colleague's IsPrivate EWS block also masked
  const colleagueEwsBlock = colleagueAtt.blocks.find((b) => b.source === "exchange_ews");
  assert.ok(colleagueEwsBlock);
  assert.equal(colleagueEwsBlock.isPrivate, true);
  assert.equal(colleagueEwsBlock.subject, null);

  // External mailbox without Exchange data gets no_data at proposed slot
  assert.equal(externalAtt.selectedSlotStatus, "no_data");
  assert.equal(viewerAtt.selectedSlotStatus, "oof");
  assert.equal(result.proposedSummary?.conflictCount, 1);
  assert.equal(result.proposedSummary?.noDataCount, 1);

  // Suggested slots must include free working-hour windows (e.g. 14:00..17:00)
  assert.ok(result.suggestedSlots.length > 0);
  assert.equal(result.suggestedSlots[0]?.allFree, true);
  assert.equal(result.suggestedSlots[0]?.withinWorkingHours, true);

  // Invalid date range throws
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

  // Unfold RFC 5545 folded lines before verifying logical properties
  const unfolded = ics.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("BEGIN:VCALENDAR"));
  assert.ok(unfolded.includes("METHOD:REQUEST"));
  assert.ok(unfolded.includes("SUMMARY:Синк\\; команда\\, бэк\\\\фронт"));
  assert.ok(unfolded.includes("DESCRIPTION:Строка 1\\nСтрока 2\\; запятая\\, слэш \\\\ конец"));
  assert.ok(unfolded.includes("RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4"));
  assert.ok(unfolded.includes("EXDATE:20260603T090000Z"));
  assert.ok(unfolded.includes("RECURRENCE-ID:20260608T090000Z"));
  assert.ok(unfolded.includes("SUMMARY:Перенесённый\\; синк"));
  assert.ok(unfolded.includes('ORGANIZER;CN="Иван Орг  Главный":mailto:org@lsm.local'));
  assert.ok(unfolded.includes("PARTSTAT=TENTATIVE:mailto:maria@lsm.local"));
  assert.ok(unfolded.includes("PARTSTAT=NEEDS-ACTION:mailto:guest@ext.com"));

  // Verify no raw unfolded line exceeds 75 UTF-8 bytes
  for (const rawLine of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(rawLine, "utf8") <= 75, `Line exceeds 75 octets: ${rawLine}`);
  }

  // Feed generator wraps multiple VEVENTs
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

test("ai-meeting-draft: parses Russian date/time/duration, inflected names, tags, emails & recurrence", () => {
  const employees = [
    { id: "u-org", displayName: "Алексей Смирнов", email: "alexey@lsm.local", tags: ["Management"] },
    { id: "u-bob", displayName: "Дмитрий Орлов", email: "dmitry@lsm.local", tags: ["Backend"] },
    { id: "u-elena", displayName: "Елена Волкова", email: "elena@lsm.local", tags: ["Frontend", "Design"] },
    { id: "u-ivan", displayName: "Иван Петров", email: "ivan@lsm.local", tags: ["Backend"] },
  ];
  // 2026-12-11T10:00:00+03:00 (Friday)
  const refNow = new Date("2026-12-11T07:00:00.000Z");

  const draft1 = parseMeetingPromptHeuristic(
    "Запланируй завтра в 15:30 с Дмитрием Орловым и Еленой Волковой на 45 минут по релизу v2.5, обсудим миграцию БД и client@partner.io",
    employees,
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
    employees,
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

  const matched = matchEmployeesFromPrompt("Созвон с Орловым и elena@lsm.local", employees, "u-org");
  assert.ok(matched.participantIds.includes("u-bob"));
  assert.ok(matched.participantIds.includes("u-elena"));
  assert.deepEqual(matched.externalAttendeeEmails, []);
});

test("ai-meeting-draft: iterative refinement preserves fields, adds/removes attendees & searches after Wednesday", () => {
  const employees = [
    { id: "u-org", displayName: "Алексей Смирнов", email: "alexey@lsm.local", tags: ["Management"] },
    { id: "u-bob", displayName: "Дмитрий Орлов", email: "dmitry@lsm.local", tags: ["Backend"] },
    { id: "u-elena", displayName: "Елена Волкова", email: "elena@lsm.local", tags: ["Frontend", "Design"] },
    { id: "u-ivan", displayName: "Иван Петров", email: "ivan@lsm.local", tags: ["Backend"] },
  ];
  // 2026-12-14 is Monday 10:00 MSK -> Wednesday is 2026-12-16 -> "после среды" starts Thu 2026-12-17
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

  // 1. Add two colleagues + find free slot after Wednesday
  const refined1 = parseMeetingPromptHeuristic(
    "Добавь еще Елену Волкову и Ивана Петрова и найди где у всех есть слот после среды",
    employees,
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

  // 2. Remove one colleague + shorten duration + keep title & other attendees
  const refined2 = parseMeetingPromptHeuristic(
    "Убери Ивана и сделай на 30 минут",
    employees,
    "u-org",
    "Europe/Moscow",
    refNow,
    {
      ...currentDraft,
      participantIds: ["u-bob", "u-elena", "u-ivan"],
    },
  );
  assert.equal(refined2.title, "Синк по релизу v2.5");
  assert.equal(refined2.durationMinutes, 30);
  assert.deepEqual(new Set(refined2.participantIds), new Set(["u-bob", "u-elena"]));
  assert.ok(!refined2.participantIds.includes("u-ivan"));

  // 3. Ask for another slot after 14:00
  const refined3 = parseMeetingPromptHeuristic(
    "Найди другой слот после 14:00",
    employees,
    "u-org",
    "Europe/Moscow",
    refNow,
    currentDraft,
  );
  assert.equal(refined3.excludeCurrentSlot, true);
  assert.equal(refined3.wantsFreeSlotSearch, true);
  assert.equal(refined3.preferredTimeFromMinutes, 14 * 60);

  // 4. Multi-day slot scanner skips busy blocks and returns earliest all-free working-hours slot
  const tz = "Europe/Moscow"; // UTC+3
  const wh = { daysOfWeek: [1, 2, 3, 4, 5], startMinutes: 9 * 60, endMinutes: 18 * 60, timezone: tz };
  const attendees = [
    {
      key: "user:u-org",
      userId: "u-org",
      email: "alexey@lsm.local",
      displayName: "Алексей Смирнов",
      isOrganizer: true,
      isExternalMailbox: false,
      sourceFlags: { lsm: true, exchangeEws: false, exchangeCache: false },
      ewsError: null,
      workingHours: wh,
      // Busy all Thu 09:00..18:00 MSK (06:00..15:00Z)
      blocks: [
        {
          startAt: "2026-12-17T06:00:00.000Z",
          endAt: "2026-12-17T15:00:00.000Z",
          busyType: "busy" as const,
          source: "lsm" as const,
          subject: "Workshop",
          location: null,
          isPrivate: false,
          meetingId: null,
        },
      ],
      selectedSlotStatus: "free" as const,
    },
    {
      key: "user:u-elena",
      userId: "u-elena",
      email: "elena@lsm.local",
      displayName: "Елена Волкова",
      isOrganizer: false,
      isExternalMailbox: false,
      sourceFlags: { lsm: true, exchangeEws: false, exchangeCache: false },
      ewsError: null,
      workingHours: wh,
      // Busy Fri 09:00..11:00 MSK (06:00..08:00Z)
      blocks: [
        {
          startAt: "2026-12-18T06:00:00.000Z",
          endAt: "2026-12-18T08:00:00.000Z",
          busyType: "busy" as const,
          source: "lsm" as const,
          subject: "Sync",
          location: null,
          isPrivate: false,
          meetingId: null,
        },
      ],
      selectedSlotStatus: "free" as const,
    },
  ];

  const scanned = scanCandidateSlotsInAvailability({
    attendees,
    fromMs: Date.parse("2026-12-16T21:00:00.000Z"), // Thu 2026-12-17 00:00 MSK
    toMs: Date.parse("2026-12-23T21:00:00.000Z"),
    durationMinutes: 45,
    timezone: tz,
    nowMs: refNow.getTime(),
  });
  assert.ok(scanned.length > 0);
  // First all-free working-hours slot should be Fri 2026-12-18 11:00 MSK (08:00Z)
  assert.equal(scanned[0]!.allFree, true);
  assert.equal(scanned[0]!.startAt, "2026-12-18T08:00:00.000Z");
});

test("url-guard: validateOutboundUrl returns resolvedIp/resolvedFamily and blocks private IPv4/IPv6 targets", async (t) => {
  const ipLiteralV4 = await validateOutboundUrl("https://93.184.216.34/path", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(ipLiteralV4.ok, true);
  if (ipLiteralV4.ok) {
    assert.equal(ipLiteralV4.resolvedIp, "93.184.216.34");
    assert.equal(ipLiteralV4.resolvedFamily, 4);
  }

  const ipLiteralV6 = await validateOutboundUrl("https://[2001:4860:4860::8888]/dns", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(ipLiteralV6.ok, true);
  if (ipLiteralV6.ok) {
    assert.equal(ipLiteralV6.resolvedIp, "2001:4860:4860::8888");
    assert.equal(ipLiteralV6.resolvedFamily, 6);
  }

  for (const blockedTarget of [
    "http://127.0.0.1/admin",
    "http://[::1]/admin",
    "https://10.20.30.40/api",
    "https://[fc00::1]/ula",
    "https://[fe80::1]/link-local",
  ]) {
    const res = await validateOutboundUrl(blockedTarget, {
      requireHttps: false,
      allowPrivateNetwork: false,
    });
    assert.equal(res.ok, false, `Expected ${blockedTarget} to be blocked`);
  }

  const lookupMock = mock.method(dns, "lookup", async (hostname: string) => {
    if (hostname === "v4.example.com") {
      return [{ address: "93.184.216.34", family: 4 }];
    }
    if (hostname === "v6.example.com") {
      return [{ address: "2001:4860:4860::8888", family: 6 }];
    }
    if (hostname === "mixed-rebind.example.com") {
      return [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ];
    }
    throw new Error("ENOTFOUND");
  });
  t.after(() => lookupMock.mock.restore());

  const dnsV4 = await validateOutboundUrl("https://v4.example.com/page", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(dnsV4.ok, true);
  if (dnsV4.ok) {
    assert.equal(dnsV4.resolvedIp, "93.184.216.34");
    assert.equal(dnsV4.resolvedFamily, 4);
  }

  const dnsV6 = await validateOutboundUrl("https://v6.example.com/page", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(dnsV6.ok, true);
  if (dnsV6.ok) {
    assert.equal(dnsV6.resolvedIp, "2001:4860:4860::8888");
    assert.equal(dnsV6.resolvedFamily, 6);
  }

  // Even if first A record is public, any private/loopback record in the set must fail closed
  const mixedRes = await validateOutboundUrl("https://mixed-rebind.example.com/page", {
    requireHttps: true,
    allowPrivateNetwork: false,
  });
  assert.equal(mixedRes.ok, false);
});

test("url-guard: pinnedOutboundRequest enforces allowPrivateNetwork, maxBytes, stopAtHeadClose, and redirect SSRF guard", async (t) => {
  let receivedPaths: string[] = [];
  const server = http.createServer((req, res) => {
    receivedPaths.push(req.url ?? "/");
    if (req.url === "/head") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.write("<html><head><title>Pinned Preview</title></head>");
      // Write a large body after </head>; stopAtHeadClose should cut off early
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.end(`<body>${"x".repeat(50_000)}</body></html>`);
        }
      }, 20);
      timer.unref();
      return;
    }
    if (req.url === "/large") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("A".repeat(4096));
      return;
    }
    if (req.url === "/binary") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end("binary");
      return;
    }
    if (req.url === "/redir-ok") {
      res.writeHead(302, { location: "/head" });
      res.end();
      return;
    }
    if (req.url === "/redir-meta") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // 1. allowPrivateNetwork: false blocks loopback before any connection hits the server
  const blocked = await pinnedOutboundRequest(`${baseUrl}/head`, {
    requireHttps: false,
    allowPrivateNetwork: false,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
  });
  assert.equal(blocked.ok, false);
  assert.equal(receivedPaths.length, 0);

  // 2. stopAtHeadClose stops reading once </head> is decoded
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

  // 3. maxBytes caps downloaded bytes
  const cappedRes = await pinnedOutboundRequest(`${baseUrl}/large`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64,
  });
  assert.equal(cappedRes.ok, true);
  if (cappedRes.ok) {
    assert.equal(Buffer.byteLength(cappedRes.bodyText, "utf8"), 64);
  }

  // 4. Disallowed content-type is rejected before reading body
  const badCt = await pinnedOutboundRequest(`${baseUrl}/binary`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 1024,
    allowedContentTypes: ["text/html", "application/xhtml+xml"],
  });
  assert.equal(badCt.ok, false);

  // 5. Valid redirect resolves finalUrl cleanly; metadata redirect is blocked
  const okRedir = await pinnedOutboundRequest(`${baseUrl}/redir-ok`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
    stopAtHeadClose: true,
  });
  assert.equal(okRedir.ok, true);
  if (okRedir.ok) {
    assert.equal(okRedir.finalUrl, `${baseUrl}/head`);
  }

  const blockedMetaRedir = await pinnedOutboundRequest(`${baseUrl}/redir-meta`, {
    requireHttps: false,
    allowPrivateNetwork: true,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
  });
  assert.equal(blockedMetaRedir.ok, false);

  // 6. Redirect from a public DNS host to 127.0.0.1 is blocked when allowPrivateNetwork: false,
  //    and hop 0 receives pinned lookup (handling both {all: true} and scalar forms) + agent: false
  receivedPaths = [];
  const lookupMock = mock.method(dns, "lookup", async (hostname: string) => {
    if (hostname === "public-redir.example.com") {
      return [{ address: "93.184.216.34", family: 4 }];
    }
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
      const fakeReq = Object.assign(new EventEmitter(), {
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
      });
      return fakeReq as unknown as http.ClientRequest;
    },
  );
  t.after(() => {
    reqMock.mock.restore();
    lookupMock.mock.restore();
  });

  const blockedLoopbackRedir = await pinnedOutboundRequest("http://public-redir.example.com/start", {
    requireHttps: false,
    allowPrivateNetwork: false,
    timeoutMs: 2_000,
    maxRedirects: 2,
    maxBytes: 64 * 1024,
  });
  assert.equal(blockedLoopbackRedir.ok, false);
  assert.equal(observedAgent, false);
  assert.equal(observedHostHeader, "public-redir.example.com");
  assert.deepEqual(allLookupResult, [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(scalarLookupResult, { address: "93.184.216.34", family: 4 });
  assert.equal(receivedPaths.length, 0);
});

test("livekit: isLivekitRoomNotFoundError distinguishes 404 / missing room from transient network/503 errors", () => {
  assert.equal(isLivekitRoomNotFoundError({ status: 404 }), true);
  assert.equal(isLivekitRoomNotFoundError({ code: 404 }), true);
  assert.equal(isLivekitRoomNotFoundError({ code: "not_found" }), true);
  assert.equal(isLivekitRoomNotFoundError(new Error("requested room does not exist")), true);
  assert.equal(isLivekitRoomNotFoundError("Room does not exist"), true);

  assert.equal(isLivekitRoomNotFoundError({ code: "ECONNREFUSED" }), false);
  assert.equal(isLivekitRoomNotFoundError(new Error("connect ECONNREFUSED 127.0.0.1:7880")), false);
  assert.equal(isLivekitRoomNotFoundError({ status: 503, message: "Service Unavailable" }), false);
  assert.equal(isLivekitRoomNotFoundError(null), false);
});
