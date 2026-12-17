import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  Collaborator,
  DataURL,
  ExcalidrawImperativeAPI,
  NormalizedZoomValue,
  SocketId,
} from "@excalidraw/excalidraw/types";
import type {
  WhiteboardAppStateSnapshot,
  WhiteboardCollaboratorDTO,
  WhiteboardElementRecord,
  WhiteboardPointerDTO,
} from "@lsm/shared/client";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

export type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

let modulePromise: Promise<ExcalidrawModule> | null = null;

function ensureExcalidrawAssetPath(): void {
  if (typeof window === "undefined") return;
  window.EXCALIDRAW_ASSET_PATH = `${window.location.origin}/excalidraw-assets/`;
}

export function loadExcalidrawModule(): Promise<ExcalidrawModule> {
  ensureExcalidrawAssetPath();
  if (!modulePromise) {
    modulePromise = Promise.all([
      import("@excalidraw/excalidraw"),
      import("@excalidraw/excalidraw/index.css"),
    ]).then(([mod]) => mod);
  }
  return modulePromise;
}

export function toOrderedElements(
  records: readonly WhiteboardElementRecord[],
): readonly OrderedExcalidrawElement[] {
  return records as unknown as readonly OrderedExcalidrawElement[];
}

export function toWhiteboardRecords(
  elements: readonly OrderedExcalidrawElement[],
): WhiteboardElementRecord[] {
  return elements as unknown as WhiteboardElementRecord[];
}

export function toNormalizedZoom(value: number): NormalizedZoomValue {
  const clamped = Math.max(0.1, Math.min(30, Number.isFinite(value) ? value : 1));
  return clamped as NormalizedZoomValue;
}

export function toBinaryMimeType(raw: string): BinaryFileData["mimeType"] {
  const lower = raw.trim().toLowerCase();
  if (
    lower === "image/png" ||
    lower === "image/jpeg" ||
    lower === "image/webp" ||
    lower === "image/gif" ||
    lower === "image/svg+xml"
  ) {
    return lower;
  }
  return "application/octet-stream";
}

export function toExcalidrawAppState(
  snapshot?: WhiteboardAppStateSnapshot | null,
  theme?: "dark" | "light",
): Partial<AppState> {
  const out: Partial<AppState> = {};
  if (snapshot?.viewBackgroundColor !== undefined) {
    out.viewBackgroundColor = snapshot.viewBackgroundColor;
  }
  if (snapshot?.gridSize !== undefined && snapshot.gridSize !== null) {
    out.gridSize = snapshot.gridSize;
  }
  if (snapshot?.gridStep !== undefined) {
    out.gridStep = snapshot.gridStep;
  }
  if (snapshot?.gridModeEnabled !== undefined) {
    out.gridModeEnabled = snapshot.gridModeEnabled;
  }
  if (theme) out.theme = theme;
  return out;
}

export function toExcalidrawUpdateAppState(
  snapshot: WhiteboardAppStateSnapshot,
): NonNullable<Parameters<ExcalidrawImperativeAPI["updateScene"]>[0]["appState"]> {
  return toExcalidrawAppState(snapshot) as NonNullable<
    Parameters<ExcalidrawImperativeAPI["updateScene"]>[0]["appState"]
  >;
}

export function toDataUrl(raw: string): DataURL {
  return raw as DataURL;
}

export function buildExcalidrawCollaboratorMap(
  collaborators: readonly WhiteboardCollaboratorDTO[],
  pointers: ReadonlyMap<string, WhiteboardPointerDTO>,
  selfSocketId: string | null,
): Map<SocketId, Collaborator> {
  const map = new Map<SocketId, Collaborator>();
  for (const c of collaborators) {
    if (selfSocketId && c.socketId === selfSocketId) continue;
    const ptr = pointers.get(c.socketId);
    const entry: Collaborator = {
      socketId: c.socketId as SocketId,
      id: c.userId,
      username: c.displayName,
      avatarUrl: c.avatarUrl ?? undefined,
      color: { background: c.color, stroke: c.color },
      ...(ptr
        ? {
            pointer: {
              x: ptr.x,
              y: ptr.y,
              tool: ptr.tool,
              renderCursor: true,
              laserColor: c.color,
            },
            button: ptr.button,
          }
        : {}),
    };
    map.set(c.socketId as SocketId, entry);
  }
  return map;
}
