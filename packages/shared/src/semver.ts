interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: string[] | null;
}

function parseSemver(raw: string): ParsedSemver | null {
  const [core, pre] = raw.trim().replace(/^v/i, "").split("-", 2);
  const parts = (core || "").split(".");
  if (parts.length !== 3) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
  const [major, minor, patch] = nums;
  if (major === undefined || minor === undefined || patch === undefined) return null;
  return { major, minor, patch, pre: pre ? pre.split(".") : null };
}

/**
 * Compare two SemVer strings (`> 0` if `a > b`, `< 0` if `a < b`, `0` if equal).
 * Falls back to `localeCompare` if either string is not valid `major.minor.patch`.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  const maxLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxLen; i++) {
    const sA = pa.pre[i];
    const sB = pb.pre[i];
    if (sA === undefined) return -1;
    if (sB === undefined) return 1;
    const nA = /^\d+$/.test(sA) ? Number(sA) : null;
    const nB = /^\d+$/.test(sB) ? Number(sB) : null;
    if (nA !== null && nB !== null) {
      if (nA !== nB) return nA - nB;
    } else if (nA !== null) {
      return -1;
    } else if (nB !== null) {
      return 1;
    } else {
      const c = sA.localeCompare(sB);
      if (c !== 0) return c;
    }
  }
  return 0;
}
