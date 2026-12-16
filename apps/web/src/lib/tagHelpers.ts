export {
  appendContactTagUnique as appendTagUnique,
  CONTACT_MAX_TAG_LENGTH as MAX_TAG_LENGTH,
  CONTACT_MAX_TAGS as MAX_TAGS,
  normalizeContactTag as normalizeTag,
} from "@lsm/shared/client";

export function generateTempPassword(length = 14): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}
