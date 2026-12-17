import type {
  WhiteboardEmbedToNativeMessage,
  WhiteboardEmbedToWebMessage,
} from "@lsm/shared/client";

export function buildWhiteboardEmbedUrl(serverUrl: string): string {
  const clean = serverUrl.trim().replace(/\/+$/, "");
  return `${clean}/whiteboard-embed`;
}

export function serializeWhiteboardEmbedMessage(msg: WhiteboardEmbedToWebMessage): string {
  return JSON.stringify(msg);
}

export function parseWhiteboardEmbedMessage(raw: string): WhiteboardEmbedToNativeMessage | null {
  if (!raw || typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || !("type" in parsed)) return null;
  const candidate = parsed as Partial<WhiteboardEmbedToNativeMessage>;
  switch (candidate.type) {
    case "READY":
    case "CLOSE_REQUESTED":
      return { type: candidate.type };
    case "BOARD_CHANGED": {
      const p = (candidate as { payload?: { boardId?: unknown; title?: unknown } }).payload;
      if (!p || (p.boardId !== null && typeof p.boardId !== "string")) return null;
      return {
        type: "BOARD_CHANGED",
        payload: {
          boardId: p.boardId,
          ...(typeof p.title === "string" ? { title: p.title } : {}),
        },
      };
    }
    case "EXPORT_FILE": {
      const p = (
        candidate as {
          payload?: { filename?: unknown; mimeType?: unknown; base64Data?: unknown };
        }
      ).payload;
      if (
        !p ||
        typeof p.filename !== "string" ||
        typeof p.mimeType !== "string" ||
        typeof p.base64Data !== "string"
      ) {
        return null;
      }
      return {
        type: "EXPORT_FILE",
        payload: { filename: p.filename, mimeType: p.mimeType, base64Data: p.base64Data },
      };
    }
    case "TOAST": {
      const p = (candidate as { payload?: { tone?: unknown; message?: unknown } }).payload;
      if (
        !p ||
        (p.tone !== "info" && p.tone !== "success" && p.tone !== "error") ||
        typeof p.message !== "string"
      ) {
        return null;
      }
      return { type: "TOAST", payload: { tone: p.tone, message: p.message } };
    }
    default:
      return null;
  }
}
