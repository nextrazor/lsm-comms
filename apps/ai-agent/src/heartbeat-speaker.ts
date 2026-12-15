import type { SpeakerPrivilegeTier, TranscriptUtteranceDTO } from "@lsm/shared/agent";
import type { CommsSessionContext } from "./tools/comms.js";

/** Resolves speaker privilege tier from webhook, utterance, or identity prefix. */
export function resolveSpeakerTier(
  u: TranscriptUtteranceDTO,
  webhookTier?: SpeakerPrivilegeTier,
): SpeakerPrivilegeTier {
  if (webhookTier) return webhookTier;
  if (u.speakerTier) return u.speakerTier;
  if (u.speakerIdentity?.startsWith("guest:")) return "external";
  return u.speakerId || u.speakerIdentity?.startsWith("user:") ? "internal" : "external";
}

/** Fail closed to external when any utterance in the heartbeat batch is external. */
export function resolveHeartbeatSpeakerContext(
  utterances: TranscriptUtteranceDTO[],
  transcriptBuffer: TranscriptUtteranceDTO[],
): { tier: SpeakerPrivilegeTier; reqCtx: Partial<CommsSessionContext> } {
  const verified = utterances.some((u) => resolveSpeakerTier(u) === "external")
    ? undefined
    : [...utterances]
        .reverse()
        .find(
          (u) =>
            resolveSpeakerTier(u) !== "external" &&
            Boolean(u.speakerId || u.speakerIdentity?.startsWith("user:")),
        );
  const tier: SpeakerPrivilegeTier = verified ? resolveSpeakerTier(verified) : "external";
  return {
    tier,
    reqCtx: verified
      ? {
          requesterUserId: verified.speakerId,
          requesterIdentity: verified.speakerIdentity,
          requesterName: verified.speakerName,
          requesterTier: tier,
          transcriptBuffer,
        }
      : { requesterTier: "external", transcriptBuffer },
  };
}
