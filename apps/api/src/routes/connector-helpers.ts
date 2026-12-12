import { type SpeakerPrivilegeTier, speakerPrivilegeTierSchema } from "@lsm/shared";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError, resolveAgentSecretAuth } from "../lib/http.js";

export const connectorMessageSchema = z.object({
  content: z.string().trim().min(1).max(8000),
  type: z.enum(["text", "ai_summary"]).default("text"),
  replyToId: z.string().uuid().optional(),
});

function safeDecode(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function requireAgent(request: FastifyRequest) {
  const a = await resolveAgentSecretAuth(request);
  if (!a) throw new HttpError(401, "Invalid agent secret");
  return a;
}

export interface RequesterBodyFields {
  requesterTier?: unknown;
  requesterUserId?: unknown;
  requesterIdentity?: unknown;
  requesterName?: unknown;
}

export function extractHeaderRequester(request: FastifyRequest, bodyObj?: RequesterBodyFields) {
  const hdr = (name: string) => {
    const v = request.headers[name];
    return Array.isArray(v) ? v[0] : v;
  };
  const rawTier =
    (typeof bodyObj?.requesterTier === "string" ? bodyObj.requesterTier : undefined) ??
    hdr("x-lsm-requester-tier");
  const parsedTier = rawTier ? speakerPrivilegeTierSchema.safeParse(rawTier) : null;
  return {
    requesterUserId:
      (typeof bodyObj?.requesterUserId === "string" ? bodyObj.requesterUserId : null) ??
      hdr("x-lsm-requester-user-id") ??
      null,
    requesterIdentity:
      (typeof bodyObj?.requesterIdentity === "string" ? bodyObj.requesterIdentity : null) ??
      hdr("x-lsm-requester-identity") ??
      null,
    requesterName:
      (typeof bodyObj?.requesterName === "string" ? bodyObj.requesterName : null) ??
      safeDecode(hdr("x-lsm-requester-name")),
    requesterTier: parsedTier?.success ? (parsedTier.data as SpeakerPrivilegeTier) : undefined,
  };
}
