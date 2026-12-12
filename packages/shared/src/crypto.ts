import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const LSM_SIGNATURE_HEADER = "x-lsm-signature";

export function signWebhookPayload(rawBody: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  secret: string,
  signatureHeader: string | undefined,
): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const a = Buffer.from(signatureHeader, "utf8");
  const b = Buffer.from(signWebhookPayload(rawBody, secret), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

const deriveAesKey = (masterSecret: string) =>
  createHash("sha256").update(`lsm-comms:aes256gcm:${masterSecret}`, "utf8").digest();

export function encryptSecret(plaintext: string, masterSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveAesKey(masterSecret), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64"),
  });
}

export function decryptSecret(payload: string, masterSecret: string): string {
  const parsed = JSON.parse(payload) as { v: number; iv: string; tag: string; data: string };
  if (
    parsed?.v !== 1 ||
    typeof parsed.iv !== "string" ||
    !parsed.iv ||
    typeof parsed.tag !== "string" ||
    !parsed.tag ||
    typeof parsed.data !== "string"
  ) {
    throw new Error("Invalid encrypted secret format");
  }
  const iv = Buffer.from(parsed.iv, "base64");
  const tag = Buffer.from(parsed.tag, "base64");
  if (iv.length !== 12 || tag.length !== 16)
    throw new Error("Invalid encrypted secret IV or auth tag length");
  const decipher = createDecipheriv("aes-256-gcm", deriveAesKey(masterSecret), iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(parsed.data, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
