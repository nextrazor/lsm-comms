export const AVATAR_PALETTE: readonly (readonly [string, string])[] = [
  ["#335C85", "#284B6E"],
  ["#2D6A65", "#235450"],
  ["#4C568B", "#3B4473"],
  ["#8B524A", "#714039"],
  ["#826438", "#6B512C"],
  ["#684E79", "#533D62"],
  ["#3D6B53", "#2E5440"],
] as const;

export const AVATAR_GRADIENTS = [
  "from-[#335C85] to-[#284B6E]",
  "from-[#2D6A65] to-[#235450]",
  "from-[#4C568B] to-[#3B4473]",
  "from-[#8B524A] to-[#714039]",
  "from-[#826438] to-[#6B512C]",
  "from-[#684E79] to-[#533D62]",
  "from-[#3D6B53] to-[#2E5440]",
] as const;

export const SENDER_NAME_COLORS = [
  "text-sky-400",
  "text-emerald-400",
  "text-blue-300",
  "text-violet-300",
  "text-amber-300",
  "text-cyan-300",
  "text-teal-300",
] as const;

export const SENDER_NAME_HEX_COLORS = {
  dark: ["#38bdf8", "#34d399", "#93c5fd", "#c4b5fd", "#fcd34d", "#67e8f9", "#5eead4"],
  light: ["#0369a1", "#047857", "#1d4ed8", "#6d28d9", "#b45309", "#0e7490", "#0f766e"],
} as const;

/** FNV-1a 32-bit string hash used for deterministic avatar/sender coloring. */
export function hashString(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

export function getAvatarPalette(seed: string): readonly [string, string] {
  const idx = hashString(seed || "default") % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[idx] ?? AVATAR_PALETTE[0]!;
}

export function getSenderNameHexColor(seed: string, mode: "dark" | "light" = "dark"): string {
  const palette = SENDER_NAME_HEX_COLORS[mode];
  const idx = hashString(seed || "default") % palette.length;
  return palette[idx] ?? palette[0]!;
}

export function getAvatarGradient(seed: string): string {
  const idx = hashString(seed || "default") % AVATAR_GRADIENTS.length;
  return AVATAR_GRADIENTS[idx] ?? AVATAR_GRADIENTS[0];
}

export function getSenderNameColor(seed: string): string {
  const idx = hashString(seed || "default") % SENDER_NAME_COLORS.length;
  return SENDER_NAME_COLORS[idx] ?? SENDER_NAME_COLORS[0];
}

export function getInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length >= 2) {
    const pair =
      `${Array.from(words[0] ?? "")[0] ?? ""}${Array.from(words[1] ?? "")[0] ?? ""}`.toUpperCase();
    return pair || "?";
  }
  return (
    Array.from(words[0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}
