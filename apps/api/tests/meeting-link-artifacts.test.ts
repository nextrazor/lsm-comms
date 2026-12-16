import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isGuestArtifactPolicyAllowed } from "@lsm/shared";
import { signGuestToken, verifyAuthToken } from "../src/services/auth.js";
import {
  type ConversationAccessContext,
  evaluateConversationAccess,
} from "../src/services/conversation-access.js";
import {
  canGuestAccessEndedMeetingArtifact,
  resolveCompletedMeetingLinkAccess,
} from "../src/services/meeting-link-artifacts.js";

describe("isGuestArtifactPolicyAllowed", () => {
  it("allows participants and all_employees, denies organizer_only and selected_users", () => {
    assert.equal(isGuestArtifactPolicyAllowed("participants"), true);
    assert.equal(isGuestArtifactPolicyAllowed("all_employees"), true);
    assert.equal(isGuestArtifactPolicyAllowed("organizer_only"), false);
    assert.equal(isGuestArtifactPolicyAllowed("selected_users"), false);
  });
});

describe("canGuestAccessEndedMeetingArtifact", () => {
  const guestAuth = {
    kind: "guest" as const,
    sub: "guest-view:abc",
    displayName: "Внешний участник",
    meetingId: "m-1",
    conversationId: "c-1",
    readonly: true,
  };

  it("allows ended meeting with external guests when policy permits", () => {
    const meeting = {
      id: "m-1",
      status: "ended",
      allowExternalGuests: true,
      recordingAccess: "participants" as const,
      transcriptAccess: "all_employees" as const,
    };
    assert.equal(canGuestAccessEndedMeetingArtifact(guestAuth, meeting, "recording"), true);
    assert.equal(canGuestAccessEndedMeetingArtifact(guestAuth, meeting, "transcript"), true);
  });

  it("denies organizer_only and selected_users policies", () => {
    const meeting = {
      id: "m-1",
      status: "ended",
      allowExternalGuests: true,
      recordingAccess: "organizer_only" as const,
      transcriptAccess: "selected_users" as const,
    };
    assert.equal(canGuestAccessEndedMeetingArtifact(guestAuth, meeting, "recording"), false);
    assert.equal(canGuestAccessEndedMeetingArtifact(guestAuth, meeting, "transcript"), false);
  });

  it("denies active meetings, disabled external guests, and mismatched meetingId", () => {
    assert.equal(
      canGuestAccessEndedMeetingArtifact(
        guestAuth,
        {
          id: "m-1",
          status: "active",
          allowExternalGuests: true,
          recordingAccess: "participants",
          transcriptAccess: "participants",
        },
        "recording",
      ),
      false,
    );
    assert.equal(
      canGuestAccessEndedMeetingArtifact(
        guestAuth,
        {
          id: "m-1",
          status: "ended",
          allowExternalGuests: false,
          recordingAccess: "participants",
          transcriptAccess: "participants",
        },
        "transcript",
      ),
      false,
    );
    assert.equal(
      canGuestAccessEndedMeetingArtifact(
        guestAuth,
        {
          id: "m-other",
          status: "ended",
          allowExternalGuests: true,
          recordingAccess: "participants",
          transcriptAccess: "participants",
        },
        "recording",
      ),
      false,
    );
  });
});

describe("resolveCompletedMeetingLinkAccess", () => {
  it("denies unauthenticated guest when allowExternalGuests is false", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: false,
      isParticipantOrMember: false,
      allowExternalGuests: false,
      recordingAccess: "participants",
      transcriptAccess: "participants",
      userCanAccessRecordings: false,
      userCanAccessTranscript: false,
    });
    assert.equal(res.allowed, false);
  });

  it("grants read-only chat and policy-filtered artifacts to unauthenticated guest when enabled", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: false,
      isParticipantOrMember: false,
      allowExternalGuests: true,
      recordingAccess: "participants",
      transcriptAccess: "organizer_only",
      userCanAccessRecordings: false,
      userCanAccessTranscript: false,
    });
    assert.deepEqual(res, {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: true,
      canAccessRecordings: true,
      canAccessTranscript: false,
      needsGuestToken: true,
    });
  });

  it("grants interactive chat without guest token to authenticated participant", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: true,
      isParticipantOrMember: true,
      allowExternalGuests: false,
      recordingAccess: "organizer_only",
      transcriptAccess: "participants",
      userCanAccessRecordings: false,
      userCanAccessTranscript: true,
    });
    assert.deepEqual(res, {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: false,
      canAccessRecordings: false,
      canAccessTranscript: true,
      needsGuestToken: false,
    });
  });

  it("grants read-only chat via guest token to authenticated non-participant when external guests allowed", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: true,
      isParticipantOrMember: false,
      allowExternalGuests: true,
      recordingAccess: "participants",
      transcriptAccess: "selected_users",
      userCanAccessRecordings: false,
      userCanAccessTranscript: true,
    });
    assert.deepEqual(res, {
      allowed: true,
      canAccessChat: true,
      isReadOnlyChat: true,
      canAccessRecordings: true,
      canAccessTranscript: true,
      needsGuestToken: true,
    });
  });

  it("allows artifact-only view for non-participant employee when all_employees policy applies", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: true,
      isParticipantOrMember: false,
      allowExternalGuests: false,
      recordingAccess: "all_employees",
      transcriptAccess: "organizer_only",
      userCanAccessRecordings: true,
      userCanAccessTranscript: false,
    });
    assert.deepEqual(res, {
      allowed: true,
      canAccessChat: false,
      isReadOnlyChat: true,
      canAccessRecordings: true,
      canAccessTranscript: false,
      needsGuestToken: false,
    });
  });

  it("denies non-participant employee when external guests disabled and no artifact policy matches", () => {
    const res = resolveCompletedMeetingLinkAccess({
      isAuthenticatedUser: true,
      isParticipantOrMember: false,
      allowExternalGuests: false,
      recordingAccess: "participants",
      transcriptAccess: "participants",
      userCanAccessRecordings: false,
      userCanAccessTranscript: false,
    });
    assert.equal(res.allowed, false);
  });
});

describe("readonly guest token enforcement", () => {
  const convCtx = {
    conversation: { id: "conv-1", type: "meeting" } as ConversationAccessContext["conversation"],
    memberRole: null,
    memberChatMutedUntil: null,
    isMember: false,
    mtgCreatedById: "org-1",
    hasParticipant: false,
    participantRole: null,
  };

  it("allows read and blocks post for readonly guest token in evaluateConversationAccess", () => {
    const readonlyGuest = {
      kind: "guest" as const,
      sub: "guest-view:1",
      displayName: "Внешний участник",
      meetingId: "m-1",
      conversationId: "conv-1",
      readonly: true,
    };
    assert.equal(evaluateConversationAccess(readonlyGuest, convCtx, "read").ok, true);
    const postRes = evaluateConversationAccess(readonlyGuest, convCtx, "post");
    assert.equal(postRes.ok, false);
    if (!postRes.ok) assert.equal(postRes.status, 403);

    const wrongConv = evaluateConversationAccess(
      { ...readonlyGuest, conversationId: "conv-other" },
      convCtx,
      "read",
    );
    assert.equal(wrongConv.ok, false);
  });

  it("round-trips readonly flag through signGuestToken and verifyAuthToken", async () => {
    const tok = await signGuestToken({
      identity: "guest-view:test",
      displayName: "Гость",
      meetingId: "m-1",
      conversationId: "c-1",
      readonly: true,
    });
    const verified = await verifyAuthToken(tok);
    assert.equal(verified?.kind, "guest");
    if (verified?.kind === "guest") {
      assert.equal(verified.readonly, true);
      assert.equal(verified.meetingId, "m-1");
      assert.equal(verified.conversationId, "c-1");
    }

    const activeTok = await signGuestToken({
      identity: "guest:active",
      displayName: "Активный гость",
      meetingId: "m-1",
      conversationId: "c-1",
    });
    const verifiedActive = await verifyAuthToken(activeTok);
    assert.equal(verifiedActive?.kind, "guest");
    if (verifiedActive?.kind === "guest") {
      assert.equal(verifiedActive.readonly, undefined);
    }
  });
});
