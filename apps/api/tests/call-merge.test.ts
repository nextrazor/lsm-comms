import assert from "node:assert/strict";
import test from "node:test";
import {
  collectMergeCandidateUserIds,
  extractUserIdFromLivekitIdentity,
} from "../src/services/call-merge.js";

const INITIATOR = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const USER_C = "33333333-3333-4333-8333-333333333333";
const USER_D = "44444444-4444-4444-8444-444444444444";

test("api/call-merge: extractUserIdFromLivekitIdentity parses only valid user:<uuid> identities", () => {
  assert.equal(extractUserIdFromLivekitIdentity(`user:${USER_B}`), USER_B);
  assert.equal(extractUserIdFromLivekitIdentity("guest:abc-123"), null);
  assert.equal(extractUserIdFromLivekitIdentity("agent:plushkin"), null);
  assert.equal(extractUserIdFromLivekitIdentity("user:not-a-uuid"), null);
});

test("api/call-merge: collectMergeCandidateUserIds deduplicates sources and excludes initiator", () => {
  const candidates = collectMergeCandidateUserIds({
    initiatorUserId: INITIATOR,
    activeSocketUserIds: [INITIATOR, USER_B],
    livekitIdentities: [`user:${USER_B}`, `user:${USER_C}`, "agent:plushkin", "guest:temp"],
    acceptedParticipantUserIds: [USER_C],
    sourceCreatedById: USER_D,
    sourceKind: "direct_call",
  });
  assert.deepEqual(candidates.sort(), [USER_B, USER_C, USER_D].sort());
});

test("api/call-merge: collectMergeCandidateUserIds does not auto-include absent organizer for meetings", () => {
  const candidates = collectMergeCandidateUserIds({
    initiatorUserId: INITIATOR,
    activeSocketUserIds: [USER_B],
    livekitIdentities: [],
    acceptedParticipantUserIds: [],
    sourceCreatedById: USER_D,
    sourceKind: "meeting",
  });
  assert.deepEqual(candidates, [USER_B]);
});
