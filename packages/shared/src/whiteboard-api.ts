import type { UploadFilePart } from "./types.js";
import type {
  AttachMeetingWhiteboardInput,
  CreateMeetingFromWhiteboardInput,
  CreateWhiteboardFolderInput,
  CreateWhiteboardInput,
  MoveWhiteboardToFolderInput,
  SetMeetingWhiteboardStageInput,
  ShareWhiteboardToChatInput,
  UpdateWhiteboardFolderInput,
  UpdateWhiteboardInput,
} from "./whiteboard-schemas.js";
import type {
  WhiteboardCreateMeetingResultDTO,
  WhiteboardDetailDTO,
  WhiteboardEgressAuthResultDTO,
  WhiteboardFileDTO,
  WhiteboardFolderDTO,
  WhiteboardListScope,
  WhiteboardShareResultDTO,
  WhiteboardSummaryDTO,
} from "./whiteboard-types.js";

export interface WhiteboardApiTransport {
  base: () => string;
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  put: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
  postForm: <R>(
    path: string,
    form: FormData,
    token?: string | null,
    opts?: { timeoutMs?: number },
  ) => Promise<R>;
}

export function createWhiteboardApiMethods(t: WhiteboardApiTransport) {
  return {
    listWhiteboards: (
      token: string,
      opts?: { scope?: WhiteboardListScope; folderId?: string | null; q?: string },
    ) => {
      const qs = new URLSearchParams();
      if (opts?.scope && opts.scope !== "all") qs.set("scope", opts.scope);
      if (opts?.folderId) qs.set("folderId", opts.folderId);
      if (opts?.q?.trim()) qs.set("q", opts.q.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return t.get<{ whiteboards: WhiteboardSummaryDTO[]; trashCount: number }>(
        `/api/v1/whiteboards${suffix}`,
        token,
      );
    },

    createWhiteboard: (token: string, input: CreateWhiteboardInput) =>
      t.post<{ whiteboard: WhiteboardDetailDTO }>("/api/v1/whiteboards", input, token),

    getWhiteboard: (token: string, id: string, opts?: { meetingId?: string | null }) => {
      const qs = opts?.meetingId ? `?meetingId=${encodeURIComponent(opts.meetingId)}` : "";
      return t.get<{ whiteboard: WhiteboardDetailDTO }>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}${qs}`,
        token,
      );
    },

    getWhiteboardBySlug: (token: string, slug: string) =>
      t.get<{ whiteboard: WhiteboardDetailDTO }>(
        `/api/v1/whiteboards/slug/${encodeURIComponent(slug)}`,
        token,
      ),

    updateWhiteboard: (token: string, id: string, input: UpdateWhiteboardInput) =>
      t.patch<{ whiteboard: WhiteboardSummaryDTO }>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}`,
        input,
        token,
      ),

    deleteWhiteboard: (token: string, id: string) =>
      t.del<{ ok: boolean; whiteboard?: WhiteboardSummaryDTO }>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}`,
        token,
      ),

    restoreWhiteboard: (token: string, id: string) =>
      t.post<{ ok: boolean; whiteboard: WhiteboardSummaryDTO }>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}/restore`,
        {},
        token,
      ),

    permanentlyDeleteWhiteboard: (token: string, id: string) =>
      t.del<{ ok: boolean }>(`/api/v1/whiteboards/${encodeURIComponent(id)}/permanent`, token),

    emptyWhiteboardTrash: (token: string) =>
      t.del<{ ok: boolean; deletedCount: number }>("/api/v1/whiteboards/trash", token),

    listWhiteboardFolders: (token: string) =>
      t.get<{ folders: WhiteboardFolderDTO[]; trashCount: number }>(
        "/api/v1/whiteboard-folders",
        token,
      ),

    createWhiteboardFolder: (token: string, input: CreateWhiteboardFolderInput) =>
      t.post<{ folder: WhiteboardFolderDTO; folders: WhiteboardFolderDTO[] }>(
        "/api/v1/whiteboard-folders",
        input,
        token,
      ),

    updateWhiteboardFolder: (token: string, id: string, input: UpdateWhiteboardFolderInput) =>
      t.patch<{ folder: WhiteboardFolderDTO | null; folders: WhiteboardFolderDTO[] }>(
        `/api/v1/whiteboard-folders/${encodeURIComponent(id)}`,
        input,
        token,
      ),

    deleteWhiteboardFolder: (token: string, id: string) =>
      t.del<{ ok: boolean; id: string; folders: WhiteboardFolderDTO[] }>(
        `/api/v1/whiteboard-folders/${encodeURIComponent(id)}`,
        token,
      ),

    moveWhiteboardToFolder: (token: string, boardId: string, input: MoveWhiteboardToFolderInput) =>
      t.put<{ ok: boolean; boardId: string; folderId: string | null }>(
        `/api/v1/whiteboards/${encodeURIComponent(boardId)}/folder`,
        input,
        token,
      ),

    shareWhiteboardToChat: (token: string, id: string, input: ShareWhiteboardToChatInput) =>
      t.post<WhiteboardShareResultDTO>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}/share-to-chat`,
        input,
        token,
      ),

    createMeetingFromWhiteboard: (
      token: string,
      id: string,
      input: CreateMeetingFromWhiteboardInput,
    ) =>
      t.post<WhiteboardCreateMeetingResultDTO>(
        `/api/v1/whiteboards/${encodeURIComponent(id)}/create-meeting`,
        input,
        token,
      ),

    listMeetingWhiteboards: (
      token: string,
      meetingId: string,
      opts?: { breakoutRoomId?: string | null },
    ) => {
      const qs = opts?.breakoutRoomId
        ? `?breakoutRoomId=${encodeURIComponent(opts.breakoutRoomId)}`
        : "";
      return t.get<{
        whiteboards: WhiteboardSummaryDTO[];
        activeWhiteboardId: string | null;
      }>(`/api/v1/meetings/${encodeURIComponent(meetingId)}/whiteboards${qs}`, token);
    },

    createOrAttachMeetingWhiteboard: (
      token: string,
      meetingId: string,
      input: AttachMeetingWhiteboardInput,
    ) =>
      t.post<{
        whiteboard: WhiteboardDetailDTO;
        whiteboards: WhiteboardSummaryDTO[];
        activeWhiteboardId: string | null;
      }>(`/api/v1/meetings/${encodeURIComponent(meetingId)}/whiteboards`, input, token),

    removeMeetingWhiteboard: (
      token: string,
      meetingId: string,
      boardId: string,
      opts?: { breakoutRoomId?: string | null },
    ) => {
      const qs = opts?.breakoutRoomId
        ? `?breakoutRoomId=${encodeURIComponent(opts.breakoutRoomId)}`
        : "";
      return t.del<{
        ok: boolean;
        trashedBoardId?: string | null;
        detachedStandalone?: boolean;
        whiteboards: WhiteboardSummaryDTO[];
        activeWhiteboardId: string | null;
      }>(
        `/api/v1/meetings/${encodeURIComponent(meetingId)}/whiteboards/${encodeURIComponent(boardId)}${qs}`,
        token,
      );
    },

    setMeetingWhiteboardStage: (
      token: string,
      meetingId: string,
      input: SetMeetingWhiteboardStageInput,
    ) =>
      t.post<{
        ok: boolean;
        activeWhiteboardId: string | null;
        board: WhiteboardSummaryDTO | null;
      }>(`/api/v1/meetings/${encodeURIComponent(meetingId)}/whiteboards/stage`, input, token),

    uploadWhiteboardFile: (
      token: string,
      boardId: string,
      input: { id?: string; mimeType: string; dataUrl: string },
    ) =>
      t.post<{ file: WhiteboardFileDTO }>(
        `/api/v1/whiteboards/${encodeURIComponent(boardId)}/files`,
        input,
        token,
      ),

    getWhiteboardFileUrl: (boardId: string, fileId: string, token?: string | null) => {
      const rel = `/api/v1/whiteboards/${encodeURIComponent(boardId)}/files/${encodeURIComponent(fileId)}`;
      const full = t.base() ? `${t.base()}${rel}` : rel;
      return token ? `${full}?token=${encodeURIComponent(token)}` : full;
    },

    sendWhiteboardSnapshotToChat: (
      token: string,
      boardId: string,
      input: {
        conversationId: string;
        file: UploadFilePart;
        caption?: string;
      },
    ) => {
      const form = new FormData();
      form.append("conversationId", input.conversationId);
      if (input.caption?.trim()) form.append("caption", input.caption.trim());
      form.append("file", input.file as unknown as Blob);
      return t.postForm<{ ok: boolean; messageId: string }>(
        `/api/v1/whiteboards/${encodeURIComponent(boardId)}/snapshot-to-chat`,
        form,
        token,
        { timeoutMs: 60_000 },
      );
    },

    authenticateEgressWhiteboard: (livekitToken: string) =>
      t.post<WhiteboardEgressAuthResultDTO>("/api/v1/whiteboards/egress-auth", {
        livekitToken,
      }),
  };
}
