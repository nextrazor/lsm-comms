import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MediaLibraryItemDTO } from "@lsm/shared";

const STICKER_DEFS: readonly [slug: string, title: string][] = [
  ["ok", "Ок!"],
  ["on-call", "На созвоне"],
  ["deploy", "В прод!"],
  ["lgtm", "LGTM"],
  ["coffee", "Кофе-брейк"],
  ["fire", "Срочно!"],
  ["thanks", "Спасибо!"],
  ["thinking", "Думаю..."],
];

const GIF_DEFS: readonly [slug: string, title: string][] = [
  ["thumbs-up", "Класс!"],
  ["party", "Праздник"],
  ["rocket", "Поехали!"],
  ["fire", "Огонь!"],
  ["clap", "Аплодисменты"],
  ["check", "Готово"],
];

export const BUILT_IN_STICKERS: MediaLibraryItemDTO[] = STICKER_DEFS.map(([slug, title]) => ({
  id: `builtin-sticker-${slug}`,
  kind: "sticker",
  packName: "Корпоративный",
  title,
  url: `/stickers/${slug}.png`,
  mimeType: "image/png",
  isBuiltIn: true,
}));

export const BUILT_IN_GIFS: MediaLibraryItemDTO[] = GIF_DEFS.map(([slug, title]) => ({
  id: `builtin-gif-${slug}`,
  kind: "gif",
  packName: "Анимации",
  title,
  url: `/gifs/${slug}.gif`,
  mimeType: "image/gif",
  isBuiltIn: true,
}));

const STICKER_FILES = new Map<string, string>(
  STICKER_DEFS.map(([slug]) => [`${slug}.png`, "image/png"]),
);
const GIF_FILES = new Map<string, string>(GIF_DEFS.map(([slug]) => [`${slug}.gif`, "image/gif"]));
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves a built-in sticker or GIF asset strictly from the built-in allowlist so direct API
 * clients (including mobile dev builds bypassing nginx) render previews without path traversal.
 */
export function resolveBuiltInMediaFile(
  kind: "stickers" | "gifs",
  fileName: string,
): { filePath: string; mimeType: string } | null {
  const mimeType = kind === "stickers" ? STICKER_FILES.get(fileName) : GIF_FILES.get(fileName);
  if (!mimeType) return null;

  const candidates = [
    path.resolve(MODULE_DIR, "../public", kind, fileName),
    path.resolve(MODULE_DIR, "../../public", kind, fileName),
    path.resolve(MODULE_DIR, "../../web/public", kind, fileName),
    path.resolve(MODULE_DIR, "../../../web/public", kind, fileName),
    path.resolve(process.cwd(), "apps/web/public", kind, fileName),
  ];

  for (const filePath of candidates) {
    if (existsSync(filePath)) return { filePath, mimeType };
  }
  return null;
}
