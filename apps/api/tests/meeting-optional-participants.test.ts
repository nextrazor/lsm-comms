import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMeetingSchema, updateMeetingSchema } from "@lsm/shared";
import { generateMeetingIcs } from "../src/services/ical.js";
import {
  computeMeetingParticipantPatch,
  deduplicateOptionalExternalEmails,
  haveEmailListsChanged,
  resolveCreateMeetingParticipants,
} from "../src/services/meeting-participants-helper.js";

const U_ORG = "11111111-1111-4111-8111-111111111111";
const U_REQ = "22222222-2222-4222-8222-222222222222";
const U_OPT = "33333333-3333-4333-8333-333333333333";
const U_NEW = "44444444-4444-4444-8444-444444444444";

describe("optional meeting participants schemas", () => {
  it("defaults optional participant arrays to empty on createMeetingSchema", () => {
    const parsed = createMeetingSchema.parse({ title: "Планирование спринта" });
    assert.deepEqual(parsed.optionalParticipantIds, []);
    assert.deepEqual(parsed.optionalExternalAttendeeEmails, []);
  });

  it("validates optional participants on create and partial update", () => {
    const created = createMeetingSchema.parse({
      title: "Архитектурный разбор",
      participantIds: [U_REQ, U_OPT],
      optionalParticipantIds: [U_OPT],
      externalAttendeeEmails: ["req@partner.org"],
      optionalExternalAttendeeEmails: ["opt@partner.org"],
    });
    assert.deepEqual(created.optionalParticipantIds, [U_OPT]);
    assert.deepEqual(created.optionalExternalAttendeeEmails, ["opt@partner.org"]);

    const updated = updateMeetingSchema.parse({
      optionalParticipantIds: [U_REQ],
      optionalExternalAttendeeEmails: ["guest@ext.io"],
    });
    assert.deepEqual(updated.optionalParticipantIds, [U_REQ]);
    assert.deepEqual(updated.optionalExternalAttendeeEmails, ["guest@ext.io"]);
    assert.equal(updated.participantIds, undefined);
  });

  it("rejects invalid UUIDs and emails in optional participant fields", () => {
    assert.throws(() =>
      createMeetingSchema.parse({
        title: "Invalid",
        optionalParticipantIds: ["not-a-uuid"],
      }),
    );
    assert.throws(() =>
      createMeetingSchema.parse({
        title: "Invalid",
        optionalExternalAttendeeEmails: ["not-an-email"],
      }),
    );
  });
});

describe("meeting-participants-helper", () => {
  it("deduplicates optional external emails so required wins and normalizes case", () => {
    const result = deduplicateOptionalExternalEmails(
      ["Alice@Partner.org"],
      ["alice@partner.org", "Bob@Partner.org", "bob@partner.org", "  "],
    );
    assert.deepEqual(result, ["bob@partner.org"]);
  });

  it("detects email list changes case-insensitively and order-insensitively", () => {
    assert.equal(haveEmailListsChanged(["B@x.com", "a@x.com"], ["A@x.com", "b@x.com"]), false);
    assert.equal(haveEmailListsChanged(["a@x.com"], ["a@x.com", "b@x.com"]), true);
  });

  it("resolves create participants supporting both subset and disjoint optionalParticipantIds", () => {
    const res = resolveCreateMeetingParticipants({
      organizerId: U_ORG,
      participantIds: [U_REQ, U_ORG],
      optionalParticipantIds: [U_OPT, U_ORG],
      moderatorUserIds: [],
      matchedRequiredIds: [],
      matchedOptionalIds: [U_NEW, U_REQ],
    });
    assert.deepEqual(res.invitedIds.sort(), [U_NEW, U_OPT, U_REQ].sort());
    assert.equal(res.optSet.has(U_ORG), false);
    assert.equal(res.optSet.has(U_REQ), false);
    assert.equal(res.optSet.has(U_OPT), true);
    assert.equal(res.optSet.has(U_NEW), true);
  });

  it("computes patch transitions between required and optional participants", () => {
    const patch = computeMeetingParticipantPatch({
      organizerId: U_ORG,
      existingParts: [
        { id: "row-org", userId: U_ORG, role: "organizer", isOptional: false },
        { id: "row-req", userId: U_REQ, role: "participant", isOptional: false },
        { id: "row-opt", userId: U_OPT, role: "participant", isOptional: true },
      ],
      validBaseIds: [U_REQ, U_OPT, U_NEW],
      validOptIds: [U_REQ, U_NEW],
      validModIds: null,
      extraMatchedIds: [],
      extraOptMatchedIds: [],
      hasModUpdate: false,
      hasOptUpdate: true,
    });
    assert.equal(patch.changed, true);
    assert.deepEqual(patch.removedUserIds, []);
    assert.deepEqual(patch.newlyAdded, [{ userId: U_NEW, role: "participant", isOptional: true }]);
    assert.deepEqual(patch.toOptionalIds, ["row-req"]);
    assert.deepEqual(patch.toRequiredIds, ["row-opt"]);
  });

  it("preserves existing isOptional flags when only moderatorUserIds is patched", () => {
    const patch = computeMeetingParticipantPatch({
      organizerId: U_ORG,
      existingParts: [
        { id: "row-org", userId: U_ORG, role: "organizer", isOptional: false },
        { id: "row-opt", userId: U_OPT, role: "participant", isOptional: true },
      ],
      validBaseIds: null,
      validOptIds: null,
      validModIds: [U_OPT],
      extraMatchedIds: [],
      extraOptMatchedIds: [],
      hasModUpdate: true,
      hasOptUpdate: false,
    });
    assert.equal(patch.changed, true);
    assert.deepEqual(patch.toModeratorIds, ["row-opt"]);
    assert.deepEqual(patch.toOptionalIds, []);
    assert.deepEqual(patch.toRequiredIds, []);
  });
});

describe("generateMeetingIcs optional attendees", () => {
  it("emits ROLE=OPT-PARTICIPANT for optional internal and external attendees", () => {
    const ics = generateMeetingIcs(
      {
        id: "m-opt-1",
        title: "Ситуационный созвон",
        description: null,
        inviteSlug: "opt-slug",
        scheduledAt: "2026-12-20T10:00:00.000Z",
        createdAt: "2026-12-16T10:00:00.000Z",
        durationMinutes: 30,
        recurrence: null,
        participants: [
          {
            displayName: "Орг",
            email: "org@lsm.local",
            role: "organizer",
            rsvpStatus: "accepted",
            isOptional: false,
          },
          {
            displayName: "Иван Обязательный",
            email: "ivan@lsm.local",
            role: "participant",
            rsvpStatus: "accepted",
            isOptional: false,
          },
          {
            displayName: "Мария Опциональная",
            email: "maria@lsm.local",
            role: "participant",
            rsvpStatus: "pending",
            isOptional: true,
          },
        ],
        externalAttendeeEmails: ["req-ext@partner.org"],
        optionalExternalAttendeeEmails: ["req-ext@partner.org", "opt-ext@partner.org"],
      },
      "https://comms.example.local",
    );
    const unfolded = ics.replace(/\r\n /g, "");
    assert.match(
      unfolded,
      /ATTENDEE;CN="Иван Обязательный";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:ivan@lsm\.local/,
    );
    assert.match(
      unfolded,
      /ATTENDEE;CN="Мария Опциональная";ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:maria@lsm\.local/,
    );
    assert.match(
      unfolded,
      /ATTENDEE;CN="req-ext@partner\.org";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:req-ext@partner\.org/,
    );
    assert.match(
      unfolded,
      /ATTENDEE;CN="opt-ext@partner\.org";ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:opt-ext@partner\.org/,
    );
    // req-ext@partner.org must not be duplicated as OPT-PARTICIPANT
    assert.doesNotMatch(
      unfolded,
      /ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION:mailto:req-ext@partner\.org/,
    );
  });
});
