import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiError,
  buildAuthAssetUrl,
  createLsmApi,
  isLobbyWaitingResponse,
  normalizeCalendarEvent,
  qs,
  resolveLivekitUrlForDevice,
} from "../src/api-client.js";
import { connectExchangeSchema } from "../src/schemas.js";
import type { CalendarEventDTO, MeetingSummary } from "../src/types.js";

const sampleMeeting = (id: string, title = "Weekly Sync"): MeetingSummary => ({
  id,
  conversationId: "conv-1",
  title,
  description: null,
  inviteSlug: "weekly-sync",
  livekitRoomName: "room-weekly",
  status: "active",
  scheduledAt: "2026-06-15T10:00:00.000Z",
  durationMinutes: 45,
  timezone: "UTC",
  recurrence: null,
  allowExternalGuests: true,
  lobbyEnabled: false,
  recordingMode: "audio_video",
  recordingAccess: "participants",
  recordingAccessUserIds: [],
  recordingAccessUsers: [],
  transcriptAccess: "participants",
  transcriptAccessUserIds: [],
  transcriptAccessUsers: [],
  participants: [],
  externalAttendeeEmails: [],
  organizerName: "Organizer",
  createdAt: "2026-06-01T10:00:00.000Z",
  isOrganizer: true,
  isParticipant: true,
  myRsvpStatus: "accepted",
  canAccessRecordings: true,
  canAccessTranscript: true,
  activeRecordingId: null,
  activeAgentSession: null,
});

const rawCalEvent = (effectiveDurationMinutes = 45) => ({
  occurrenceId: "m-1:0",
  meetingId: "m-1",
  originalStartAt: "2026-06-15T10:00:00.000Z",
  startAt: "2026-06-15T10:00:00.000Z",
  endAt: "2026-06-15T10:45:00.000Z",
  occurrenceIndex: 0,
  isRecurring: false,
  isScheduled: true,
  isModifiedOccurrence: false,
  effectiveTitle: "",
  effectiveDescription: null,
  effectiveDurationMinutes,
});

test("qs builds query strings while omitting null, undefined, and empty string", () => {
  assert.equal(qs({}), "");
  assert.equal(qs({ a: undefined, b: null, c: "" }), "");
  assert.equal(qs({ q: "hello", limit: 20, archived: false }), "?q=hello&limit=20&archived=false");
});

test("buildAuthAssetUrl, resolveLivekitUrlForDevice, and isLobbyWaitingResponse", () => {
  assert.equal(
    buildAuthAssetUrl("https://meet.local/", "/api/v1/files/1", "tok+en"),
    "https://meet.local/api/v1/files/1?token=tok%2Ben",
  );
  assert.equal(
    buildAuthAssetUrl("https://meet.local", "https://cdn.local/f?v=2", "abc", true),
    "https://cdn.local/f?v=2&token=abc&download=1",
  );
  assert.equal(
    resolveLivekitUrlForDevice("https://192.168.1.50:3000", "ws://localhost:7880"),
    "ws://192.168.1.50:7880",
  );
  assert.equal(
    resolveLivekitUrlForDevice("https://meet.example.com", "wss://lk.example.com"),
    "wss://lk.example.com",
  );
  assert.equal(
    isLobbyWaitingResponse({ waiting: true, requestId: "r1", status: "waiting" } as never),
    true,
  );
});

test("createLsmApi hydrates slim CalendarEventDTO.meeting from meetings[] and propagates ApiError", async () => {
  const origFetch = globalThis.fetch;
  const requests: Array<{ url: string; method: string; auth: string | null }> = [];
  const meeting = sampleMeeting("m-1", "Architecture Review");
  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    requests.push({
      url,
      method: init?.method ?? "GET",
      auth: headers.authorization ?? headers.Authorization ?? null,
    });
    if (url.includes("/api/v1/calendar/events")) {
      return jsonRes({
        from: "2026-06-15T00:00:00.000Z",
        to: "2026-06-16T00:00:00.000Z",
        events: [rawCalEvent(45)],
        meetings: [meeting],
      });
    }
    if (url.endsWith("/api/v1/devices/token") && init?.method === "POST")
      return jsonRes({ ok: true });
    return jsonRes({ error: "Недостаточно прав" }, 403);
  }) as typeof fetch;

  try {
    const api = createLsmApi(() => "https://api.test/");
    const cal = await api.getCalendarEvents(
      "jwt-1",
      "2026-06-15T00:00:00.000Z",
      "2026-06-16T00:00:00.000Z",
    );
    assert.equal(cal.events.length, 1);
    assert.equal(cal.events[0]?.meeting?.id, "m-1");
    assert.equal(cal.events[0]?.effectiveTitle, "Architecture Review");
    assert.equal(cal.events[0]?.inviteSlug, "weekly-sync");

    await api.registerDeviceToken("jwt-1", { token: "fcm-tok", platform: "android_fcm" });
    assert.equal(requests[0]?.auth, "Bearer jwt-1");
    assert.equal(requests[1]?.url, "https://api.test/api/v1/devices/token");

    await assert.rejects(
      () => api.getAdminOverview("jwt-1"),
      (err: unknown) =>
        err instanceof ApiError && err.status === 403 && err.message === "Недостаточно прав",
    );

    const hydrated = normalizeCalendarEvent(
      rawCalEvent(30) as unknown as CalendarEventDTO,
      new Map([["m-1", meeting]]),
    );
    assert.equal(hydrated.meeting.title, "Architecture Review");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("ApiError surfaces fieldErrors from details and connectExchangeSchema defaults username to email", async () => {
  const parsed = connectExchangeSchema.parse({
    ewsUrl: "mail.company.ru",
    email: "ivanov@company.ru",
    password: "",
  });
  assert.equal(parsed.ewsUrl, "https://mail.company.ru/EWS/Exchange.asmx");
  assert.equal(parsed.username, "ivanov@company.ru");
  assert.equal(parsed.password, undefined);
  assert.equal(parsed.allowSelfSignedTls, true);

  const explicitUser = connectExchangeSchema.parse({
    ewsUrl: "mail.company.ru",
    email: "ivanov@company.ru",
    username: "CORP\\ivanov",
    password: "secret",
  });
  assert.equal(explicitUser.username, "CORP\\ivanov");
  assert.equal(explicitUser.password, "secret");

  const invalid = connectExchangeSchema.safeParse({ ewsUrl: "badhost", email: "not-an-email" });
  assert.equal(invalid.success, false);
  const flat = invalid.error.flatten();
  assert.match(flat.fieldErrors.ewsUrl?.[0] ?? "", /доменное имя/);
  assert.match(flat.fieldErrors.email?.[0] ?? "", /корректный корпоративный email/);

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: "Проверьте корректность полей Exchange",
        details: {
          formErrors: [],
          fieldErrors: { email: ["Укажите корректный корпоративный email"] },
        },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    )) as typeof fetch;

  try {
    const api = createLsmApi(() => "https://api.test");
    await assert.rejects(
      () =>
        api.testExchangeConnection("jwt-1", {
          ewsUrl: "mail.company.ru",
          email: "bad",
          authType: "auto",
          allowSelfSignedTls: true,
          syncCalendarEnabled: true,
          pushMeetingsEnabled: true,
          syncMailEnabled: true,
        }),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        err.message.includes("Укажите корректный корпоративный email") &&
        typeof err.details === "object",
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
