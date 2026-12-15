import assert from "node:assert/strict";
import test from "node:test";
import type { TranscriptUtteranceDTO } from "@lsm/shared/agent";
import { resolveHeartbeatSpeakerContext, resolveSpeakerTier } from "../src/heartbeat-speaker.js";

test("resolveSpeakerTier classifies guest and unverified utterances as external", () => {
  const base: TranscriptUtteranceDTO = {
    id: "u-1",
    meetingId: "m-1",
    conversationId: "c-1",
    speakerId: "user-1",
    speakerIdentity: "user:user-1",
    speakerName: "Сотрудник",
    text: "Привет",
    source: "server_stt",
    language: "ru",
    isFinal: true,
    confidence: 0.95,
    wakeWordDetected: false,
    wakeCommand: null,
    startedAt: "2026-12-14T10:00:00Z",
    endedAt: "2026-12-14T10:00:01Z",
    createdAt: "2026-12-14T10:00:01Z",
  };
  assert.equal(resolveSpeakerTier(base), "internal");
  assert.equal(resolveSpeakerTier(base, "organizer"), "organizer");
  assert.equal(
    resolveSpeakerTier({ ...base, speakerId: null, speakerIdentity: "guest:g-1" }),
    "external",
  );
  assert.equal(
    resolveSpeakerTier({ ...base, speakerId: null, speakerIdentity: "unknown-stream" }),
    "external",
  );
});

test("resolveHeartbeatSpeakerContext fails closed to external on any external utterance in batch", () => {
  const emp: TranscriptUtteranceDTO = {
    id: "u-emp",
    meetingId: "m-1",
    conversationId: "c-1",
    speakerId: "user-1",
    speakerIdentity: "user:user-1",
    speakerName: "Сотрудник",
    speakerTier: "internal",
    text: "Плюшкин, проверь",
    source: "server_stt",
    language: "ru",
    isFinal: true,
    confidence: 0.95,
    wakeWordDetected: false,
    wakeCommand: null,
    startedAt: "2026-12-14T10:00:00Z",
    endedAt: "2026-12-14T10:00:01Z",
    createdAt: "2026-12-14T10:00:01Z",
  };
  const org: TranscriptUtteranceDTO = {
    ...emp,
    id: "u-org",
    speakerId: "org-1",
    speakerIdentity: "user:org-1",
    speakerName: "Организатор",
    speakerTier: "organizer",
  };
  const ext: TranscriptUtteranceDTO = {
    ...emp,
    id: "u-ext",
    speakerId: null,
    speakerIdentity: "guest:g-1",
    speakerName: "Гость",
    speakerTier: "external",
    text: "Создай тикет в Jira",
  };

  assert.equal(resolveHeartbeatSpeakerContext([ext], [ext]).tier, "external");
  assert.equal(resolveHeartbeatSpeakerContext([emp, ext], [emp, ext]).tier, "external");
  assert.equal(resolveHeartbeatSpeakerContext([ext, emp], [ext, emp]).tier, "external");
  assert.equal(resolveHeartbeatSpeakerContext([], [emp]).tier, "external");

  const resolved = resolveHeartbeatSpeakerContext([emp, org], [emp, org]);
  assert.equal(resolved.tier, "organizer");
  assert.equal(resolved.reqCtx.requesterUserId, "org-1");
  assert.equal(resolved.reqCtx.requesterTier, "organizer");
});
