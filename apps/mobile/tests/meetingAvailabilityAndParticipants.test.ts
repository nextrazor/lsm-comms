import assert from "node:assert/strict";
import test from "node:test";
import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import {
  buildUserEmailIndex,
  collectExcludedParticipantEmails,
  dedupeExchangeGalContacts,
  filterMeetingParticipants,
  isValidParticipantEmail,
  resolveParticipantEmailInput,
} from "../src/components/meeting/participantPickerHelpers.ts";
import { buildAvailabilityQueryKey } from "../src/screens/calendar/availabilityQueryKey.ts";

function makeUser(
  overrides: Partial<PublicUser> & { id: string; displayName: string },
): PublicUser {
  return {
    id: overrides.id,
    email: overrides.email ?? null,
    displayName: overrides.displayName,
    fullName: overrides.fullName ?? null,
    avatarUrl: null,
    role: overrides.role ?? "employee",
    authProvider: "local",
    tags: overrides.tags ?? [],
    jobTitle: overrides.jobTitle ?? null,
    phone: null,
    address: null,
    bio: null,
    statusText: null,
    statusEmoji: null,
    hasLoggedIn: true,
    hasDesktopApp: false,
    hasMobileApp: false,
  };
}

function makeContact(
  email: string,
  displayName: string,
  source: ExchangeContactDTO["source"] = "exchange_gal",
): ExchangeContactDTO {
  return {
    email,
    displayName,
    jobTitle: null,
    department: null,
    company: null,
    mailboxType: "Mailbox",
    source,
  };
}

test("buildAvailabilityQueryKey stays identical across fresh query object literals with same params", () => {
  const first = buildAvailabilityQueryKey(
    {
      serverUrl: "https://comms.example",
      token: "tok-1",
      dateStr: "2026-12-18",
      timeStr: "14:00",
      durationMinutes: 60,
      userIds: ["u-2", "u-1"],
      emails: ["Bob@Corp.ru", "alice@corp.ru"],
      excludeMeetingId: null,
    },
    "Europe/Moscow",
  );
  const second = buildAvailabilityQueryKey(
    {
      serverUrl: "https://comms.example",
      token: "tok-1",
      dateStr: "2026-12-18",
      timeStr: "14:00",
      durationMinutes: 60,
      userIds: ["u-1", "u-2", "u-1"],
      emails: ["alice@corp.ru", "  bob@corp.ru "],
      excludeMeetingId: undefined,
    },
    "Europe/Moscow",
  );

  assert.ok(first);
  assert.equal(first, second);

  const differentTime = buildAvailabilityQueryKey(
    {
      serverUrl: "https://comms.example",
      token: "tok-1",
      dateStr: "2026-12-18",
      timeStr: "14:30",
      durationMinutes: 60,
      userIds: ["u-1", "u-2"],
      emails: ["alice@corp.ru", "bob@corp.ru"],
    },
    "Europe/Moscow",
  );
  assert.notEqual(first, differentTime);

  assert.equal(buildAvailabilityQueryKey(null, "Europe/Moscow"), null);
  assert.equal(
    buildAvailabilityQueryKey(
      {
        serverUrl: "https://comms.example",
        token: "",
        dateStr: "2026-12-18",
        timeStr: "14:00",
        durationMinutes: 60,
        userIds: [],
      },
      "Europe/Moscow",
    ),
    null,
  );
});

test("dedupeExchangeGalContacts excludes shown colleagues, organizer, and duplicate GAL rows", () => {
  const organizer = makeUser({ id: "u-org", displayName: "Организатор", email: "org@corp.ru" });
  const ivan = makeUser({ id: "u-ivan", displayName: "Иван Иванов", email: "Ivan@Corp.ru" });
  const anna = makeUser({ id: "u-anna", displayName: "Анна Смирнова", email: "anna@corp.ru" });

  const users = [organizer, ivan, anna];
  const selectable = [ivan, anna];
  const filtered = filterMeetingParticipants(selectable, "иван");
  const shownColleagueEmails = new Set(
    filtered.map((u) => u.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e)),
  );
  const excludedEmails = collectExcludedParticipantEmails(users, [organizer.id]);

  const galContacts: ExchangeContactDTO[] = [
    makeContact("ivan@corp.ru", "Иван Иванов (Exchange)"),
    makeContact("ORG@CORP.RU", "Организатор"),
    makeContact("partner@ext.ru", "Внешний Иван"),
    makeContact("  PARTNER@EXT.RU ", "Внешний Иван дубль", "exchange_recent"),
    makeContact("", "Без почты"),
    makeContact("guest@other.org", "Гость Иван"),
  ];

  const deduped = dedupeExchangeGalContacts({
    contacts: galContacts,
    excludedEmails,
    shownColleagueEmails,
  });

  assert.deepEqual(
    deduped.map((c) => c.email),
    ["partner@ext.ru", "guest@other.org"],
  );
});

test("resolveParticipantEmailInput rejects organizer email and maps colleagues to internal userIds", () => {
  const organizer = makeUser({ id: "u-org", displayName: "Организатор", email: "org@corp.ru" });
  const ivan = makeUser({ id: "u-ivan", displayName: "Иван Иванов", email: "ivan@corp.ru" });

  const userEmailIndex = buildUserEmailIndex([ivan]);
  const excludedEmails = collectExcludedParticipantEmails([organizer, ivan], [organizer.id]);

  assert.equal(isValidParticipantEmail("partner@ext.ru"), true);
  assert.equal(isValidParticipantEmail("not-an-email"), false);

  const selfRes = resolveParticipantEmailInput({
    raw: "ORG@CORP.RU",
    fromGal: false,
    userEmailIndex,
    excludedEmails,
    selectedIds: [],
    externalEmails: [],
  });
  assert.ok(selfRes.error !== null);

  const colleagueRes = resolveParticipantEmailInput({
    raw: "Ivan@Corp.ru",
    fromGal: true,
    userEmailIndex,
    excludedEmails,
    selectedIds: [],
    externalEmails: [],
  });
  assert.equal(colleagueRes.error, null);
  assert.deepEqual(colleagueRes.nextSelectedIds, ["u-ivan"]);
  assert.equal(colleagueRes.nextExternalEmails, undefined);

  const externalRes = resolveParticipantEmailInput({
    raw: "Partner@Ext.ru",
    fromGal: false,
    userEmailIndex,
    excludedEmails,
    selectedIds: ["u-ivan"],
    externalEmails: [],
  });
  assert.equal(externalRes.error, null);
  assert.deepEqual(externalRes.nextExternalEmails, ["partner@ext.ru"]);
  assert.equal(externalRes.clearInput, true);
});
