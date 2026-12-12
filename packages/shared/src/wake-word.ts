export const DEFAULT_WAKE_WORDS = [
  "плюшкин",
  "плюшкина",
  "плюшкину",
  "плюшкиным",
  "плюшкине",
  "плюшка",
  "плюшки",
  "плюшке",
  "пюшкин",
  "клюшкин",
  "люшкин",
  "блюшкин",
  "плюшкен",
  "плюшкинг",
  "plushkin",
  "plyushkin",
] as const;

const POLITE_PREFIX_WORDS = new Set([
  "эй",
  "ну",
  "слушай",
  "слушайте",
  "мистер",
  "смистер",
  "господин",
  "товарищ",
  "бот",
  "ассистент",
  "помощник",
  "привет",
  "здравствуй",
  "здравствуйте",
  "алло",
  "ало",
  "окей",
  "ок",
  "скажи",
  "пожалуйста",
  "так",
  "hey",
  "hi",
  "ok",
]);

export interface WakeWordMatchResult {
  matched: boolean;
  matchedWord: string | null;
  command: string;
  isBareWakeWord: boolean;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeRussian = (s: string) => s.toLowerCase().replace(/ё/g, "е");

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return dp[n]!;
}

function stripLeadingPoliteWords(phrase: string): string {
  const words = phrase
    .replace(/^[\s,.:;!?—–-]+|[\s,.:;!?—–-]+$/g, "")
    .split(/\s+/)
    .filter(Boolean);
  let idx = 0;
  while (idx < words.length) {
    const w = normalizeRussian(words[idx]!.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
    if (!w || POLITE_PREFIX_WORDS.has(w)) idx++;
    else break;
  }
  return words.slice(idx).join(" ").trim();
}

function buildResult(
  originalText: string,
  matchedWord: string,
  matchStart: number,
  matchLength: number,
): WakeWordMatchResult {
  const trailing = originalText
    .slice(matchStart + matchLength)
    .replace(/^[\s,.:;!?—–-]+/, "")
    .trim();
  const leading = stripLeadingPoliteWords(
    originalText
      .slice(0, matchStart)
      .replace(/[\s,.:;!?—–-]+$/, "")
      .trim(),
  );
  if (trailing.length >= 2)
    return { matched: true, matchedWord, command: trailing, isBareWakeWord: false };
  if (leading.length >= 2)
    return { matched: true, matchedWord, command: leading, isBareWakeWord: false };
  return { matched: true, matchedWord, command: "", isBareWakeWord: true };
}

const NO_MATCH: WakeWordMatchResult = {
  matched: false,
  matchedWord: null,
  command: "",
  isBareWakeWord: false,
};

export function detectWakeWord(
  text: string,
  wakeWords: readonly string[] = DEFAULT_WAKE_WORDS,
): WakeWordMatchResult {
  const cleaned = text.trim();
  const baseWords = wakeWords.map((w) => normalizeRussian(w.trim())).filter((w) => w.length >= 2);
  if (!cleaned || baseWords.length === 0) return NO_MATCH;

  const expanded = new Set<string>(baseWords);
  if (baseWords.some((w) => w.startsWith("плюшк") || w === "plushkin")) {
    for (const alias of DEFAULT_WAKE_WORDS) expanded.add(alias);
  }
  const sorted = [...expanded].sort((a, b) => b.length - a.length);
  const regex = new RegExp(
    `(^|[^\\p{L}\\p{N}_])(${sorted.map(escapeRegExp).join("|")})(?=$|[^\\p{L}\\p{N}_])`,
    "iu",
  );
  const match = regex.exec(normalizeRussian(cleaned));
  if (match && match.index !== undefined) {
    const start = match.index + (match[1]?.length ?? 0);
    const len = match[2]?.length ?? 0;
    return buildResult(cleaned, cleaned.slice(start, start + len), start, len);
  }

  const fuzzyTargets = sorted.filter((w) => w.length >= 6);
  if (fuzzyTargets.length === 0) return NO_MATCH;

  const tokens: Array<{ raw: string; norm: string; start: number; end: number }> = [];
  for (const m of cleaned.matchAll(/[\p{L}\p{N}_]+/gu)) {
    tokens.push({
      raw: m[0],
      norm: normalizeRussian(m[0]),
      start: m.index!,
      end: m.index! + m[0].length,
    });
  }
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.norm.length < 5) continue;
    if (
      !fuzzyTargets.some(
        (t) => Math.abs(t.length - tok.norm.length) <= 1 && levenshtein(tok.norm, t) <= 1,
      )
    )
      continue;
    if (tok.norm.startsWith("пушкин")) {
      const before = cleaned.slice(0, tok.start);
      const after = cleaned.slice(tok.end);
      const hasPunct = /[,!?:;—–-]\s*$/.test(before) || /^\s*[,!?:;—–-]/.test(after);
      if (stripLeadingPoliteWords(before).length > 0 && i !== tokens.length - 1 && !hasPunct)
        continue;
    }
    return buildResult(cleaned, tok.raw, tok.start, tok.raw.length);
  }
  return NO_MATCH;
}
