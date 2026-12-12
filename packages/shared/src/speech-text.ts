const TECH_PRONUNCIATION_MAP: ReadonlyArray<[RegExp, string]> = [
  [/\bLSM\.Comms\b/gi, "ЛСМ Комс"],
  [/\bConfluence\b/gi, "Конфлюенс"],
  [/\bJira\b/gi, "Джира"],
  [/\bLiveKit\b/gi, "ЛайвКит"],
  [/\bAI\b/g, "ИИ"],
];

export interface SpeechGlossaryEntry {
  term: string;
  aliases?: string[];
  spokenForm?: string;
}
export interface TranscriptGlossaryEntry {
  term: string;
  aliases?: string[];
}

const escapeRegExp = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeGlossaryKey = (v: string) =>
  v.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
const buildPhrasePattern = (v: string) =>
  escapeRegExp(v.trim().replace(/\s+/g, " ")).replace(/[её]/gi, "[её]").replace(/ /g, "\\s+");

function applyGlossaryReplacements(
  text: string,
  pairs: ReadonlyArray<{ match: string; replacement: string }>,
): string {
  if (!text || pairs.length === 0) return text;
  const map = new Map<string, string>();
  const candidates: string[] = [];
  for (const { match, replacement } of pairs) {
    const m = match.trim();
    const r = replacement.trim();
    const key = m ? normalizeGlossaryKey(m) : "";
    if (!m || !r || !key || map.has(key)) continue;
    map.set(key, r);
    candidates.push(m);
  }
  if (candidates.length === 0) return text;
  candidates.sort((a, b) => b.length - a.length);
  const regex = new RegExp(
    `(^|[^\\p{L}\\p{N}_])(${candidates.map(buildPhrasePattern).join("|")})(?=$|[^\\p{L}\\p{N}_])`,
    "giu",
  );
  return text.replace(regex, (full, prefix: string, matched: string) => {
    const rep = map.get(normalizeGlossaryKey(matched));
    return rep ? `${prefix}${rep}` : full;
  });
}

export function applyGlossaryToTranscript(
  text: string,
  glossary?: ReadonlyArray<TranscriptGlossaryEntry>,
): string {
  if (!text || !glossary?.length) return text;
  const pairs: Array<{ match: string; replacement: string }> = [];
  for (const entry of glossary) {
    const canonical = entry.term?.trim();
    if (!canonical) continue;
    for (const alias of entry.aliases ?? [])
      if (alias?.trim()) pairs.push({ match: alias.trim(), replacement: canonical });
    pairs.push({ match: canonical, replacement: canonical });
  }
  return applyGlossaryReplacements(text, pairs);
}

export function sanitizeTextForSpeech(
  raw: string,
  glossary?: ReadonlyArray<SpeechGlossaryEntry>,
  maxLength?: number,
): string;
export function sanitizeTextForSpeech(
  raw: string,
  maxLength?: number,
  glossary?: ReadonlyArray<SpeechGlossaryEntry>,
): string;
export function sanitizeTextForSpeech(
  raw: string,
  glossaryOrMax?: ReadonlyArray<SpeechGlossaryEntry> | number,
  maybeMaxOrGlossary?: number | ReadonlyArray<SpeechGlossaryEntry>,
): string {
  const glossary = Array.isArray(glossaryOrMax)
    ? glossaryOrMax
    : Array.isArray(maybeMaxOrGlossary)
      ? maybeMaxOrGlossary
      : undefined;
  const maxLength =
    typeof glossaryOrMax === "number"
      ? glossaryOrMax
      : typeof maybeMaxOrGlossary === "number"
        ? maybeMaxOrGlossary
        : 550;
  if (!raw?.trim()) return "";

  const hadCodeBlock = /```[\s\S]*?```/.test(raw);
  const hadUrl = /https?:\/\/\S+/i.test(raw);
  let text = raw
    .replace(/```[\s\S]*?```/g, ", код отправил в чат, ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(date:[^)]*\)/gi, "$1")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]*\)/gi, "$1")
    .replace(/\|\|([^|]+)\|\|/g, "$1")
    .replace(/(^|[^\p{L}\p{N}_])__([^_]+)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/(?:^|\n)\s*(?:[-*•]+|\d+[.)])\s+/g, ". ")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, " ")
    .replace(/\r?\n+/g, ". ");

  if (glossary?.length) {
    const pairs: Array<{ match: string; replacement: string }> = [];
    for (const entry of glossary) {
      const spoken = entry.spokenForm?.trim();
      if (!spoken) continue;
      if (entry.term?.trim()) pairs.push({ match: entry.term.trim(), replacement: spoken });
      for (const alias of entry.aliases ?? [])
        if (alias?.trim()) pairs.push({ match: alias.trim(), replacement: spoken });
    }
    text = applyGlossaryReplacements(text, pairs);
  }
  for (const [pattern, spoken] of TECH_PRONUNCIATION_MAP) text = text.replace(pattern, spoken);

  text = text
    .replace(/\s+[—–-]+\s+/g, ", ")
    .replace(/[«»""''„“”()[\]{}<>\\/|_*#~^@&=+]/g, " ")
    .replace(/:\s*(?=[.!?]|$)/g, "")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/([.!?])(?:\s*[.!?])+/g, "$1")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/([.!?])\s*,+/g, "$1 ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;!?-]+/, "")
    .trim();

  if (!text) return hadCodeBlock ? "Код отправил в чат." : hadUrl ? "Ссылку отправил в чат." : "";
  if (text.length <= maxLength) return text;

  const sliced = text.slice(0, maxLength);
  const lastSent = Math.max(
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("! "),
    sliced.lastIndexOf("? "),
  );
  if (lastSent >= Math.floor(maxLength * 0.45)) return sliced.slice(0, lastSent + 1).trim();
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace >= Math.floor(maxLength * 0.6))
    return `${sliced
      .slice(0, lastSpace)
      .replace(/[,:;—-]+$/, "")
      .trim()}.`;
  return sliced.trim();
}

const tokenizeNormalized = (text: string) =>
  text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);

export function computeTextSimilarity(reference: string, candidate: string): number {
  const refTokens = tokenizeNormalized(reference);
  const candTokens = tokenizeNormalized(candidate);
  if (!refTokens.length || !candTokens.length) return 0;
  const refSet = new Set(refTokens);
  let matches = 0;
  for (const tok of candTokens) if (refSet.has(tok)) matches++;
  return matches / candTokens.length;
}
