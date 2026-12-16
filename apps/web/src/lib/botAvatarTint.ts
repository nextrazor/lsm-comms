import { getAvatarPalette } from "@lsm/shared/client";
import type { CSSProperties } from "react";

/** Deterministic per-bot avatar fill (shared avatar palette) so bots are visually distinct. */
export function botAvatarStyle(botUsername: string): CSSProperties {
  const [from, to] = getAvatarPalette(`bot:${botUsername.toLowerCase()}`);
  return { backgroundImage: `linear-gradient(135deg, ${from}, ${to})`, color: "#ffffff" };
}
