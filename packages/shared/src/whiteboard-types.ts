import type { MeetingSummary } from "./types.js";

export const WHITEBOARD_SCOPES = ["standalone", "meeting", "breakout"] as const;
export type WhiteboardScope = (typeof WHITEBOARD_SCOPES)[number];

export const WHITEBOARD_LIST_SCOPES = ["all", "standalone", "meeting", "trash"] as const;
export type WhiteboardListScope = (typeof WHITEBOARD_LIST_SCOPES)[number];

export const WHITEBOARD_FOLDER_COLORS = [
  "sky",
  "emerald",
  "amber",
  "violet",
  "rose",
  "slate",
] as const;
export type WhiteboardFolderColor = (typeof WHITEBOARD_FOLDER_COLORS)[number];

export const WHITEBOARD_TRASH_RETENTION_DAYS = 30;
export const WHITEBOARD_TRASH_RETENTION_MS = WHITEBOARD_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const WHITEBOARD_MAX_FOLDERS_PER_USER = 50;

export const WHITEBOARD_EDIT_POLICIES = ["all_participants", "moderators_only"] as const;
export type WhiteboardEditPolicy = (typeof WHITEBOARD_EDIT_POLICIES)[number];

export const WHITEBOARD_ACCESS_POLICIES = [
  "owner_only",
  "shared",
  "employees",
  "meeting_participants",
] as const;
export type WhiteboardAccessPolicy = (typeof WHITEBOARD_ACCESS_POLICIES)[number];

export const WHITEBOARD_TEMPLATE_IDS = [
  "blank",
  "kanban",
  "retro",
  "flowchart",
  "mindmap",
] as const;
export type WhiteboardTemplateId = (typeof WHITEBOARD_TEMPLATE_IDS)[number];

export const STICKY_NOTE_COLORS = [
  { id: "yellow", label: "Жёлтый", background: "#fef08a", stroke: "#ca8a04" },
  { id: "green", label: "Зелёный", background: "#bbf7d0", stroke: "#16a34a" },
  { id: "blue", label: "Синий", background: "#bfdbfe", stroke: "#2563eb" },
  { id: "pink", label: "Розовый", background: "#fbcfe8", stroke: "#db2777" },
  { id: "orange", label: "Оранжевый", background: "#fed7aa", stroke: "#ea580c" },
  { id: "purple", label: "Фиолетовый", background: "#e9d5ff", stroke: "#9333ea" },
] as const;

export const WHITEBOARD_COLLABORATOR_COLORS = [
  "#38bdf8",
  "#34d399",
  "#f472b6",
  "#fb923c",
  "#a78bfa",
  "#facc15",
  "#2dd4bf",
  "#fb7185",
] as const;

export const WHITEBOARD_MAX_ELEMENTS = 5000;
export const WHITEBOARD_MAX_DELTA_BYTES = 512 * 1024;
export const WHITEBOARD_MAX_FILE_BYTES = 15 * 1024 * 1024;
export const WHITEBOARD_ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
] as const;

export interface WhiteboardElementRecord {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  updated?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  index?: string | null;
  [key: string]: unknown;
}

export interface WhiteboardAppStateSnapshot {
  viewBackgroundColor?: string;
  gridSize?: number | null;
  gridStep?: number;
  gridModeEnabled?: boolean;
}

export interface WhiteboardViewport {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface WhiteboardFileDTO {
  id: string;
  whiteboardId: string;
  mimeType: string;
  sizeBytes: number;
  createdById: string | null;
  createdAt: string;
}

export interface WhiteboardCollaboratorDTO {
  socketId: string;
  userId: string;
  displayName: string;
  color: string;
  avatarUrl: string | null;
  isExternal: boolean;
  canEdit: boolean;
}

export interface WhiteboardPointerDTO {
  socketId: string;
  userId: string;
  displayName: string;
  color: string;
  x: number;
  y: number;
  button: "up" | "down";
  tool: "pointer" | "laser";
}

export interface WhiteboardFollowStateDTO {
  active: boolean;
  leaderSocketId: string | null;
  leaderUserId: string | null;
  leaderName: string | null;
  viewport: WhiteboardViewport | null;
}

export interface WhiteboardPermissionsDTO {
  canView: boolean;
  canEdit: boolean;
  canModerate: boolean;
  canDelete: boolean;
}

export interface WhiteboardFolderDTO {
  id: string;
  name: string;
  color: WhiteboardFolderColor;
  sortOrder: number;
  boardCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WhiteboardSummaryDTO {
  id: string;
  slug: string;
  title: string;
  scope: WhiteboardScope;
  ownerId: string | null;
  ownerName: string | null;
  editPolicy: WhiteboardEditPolicy;
  accessPolicy: WhiteboardAccessPolicy;
  revision: number;
  elementCount: number;
  lastEditedById: string | null;
  lastEditedByName: string | null;
  lastEditedAt: string | null;
  createdAt: string;
  updatedAt: string;
  folderId?: string | null;
  folderName?: string | null;
  folderColor?: WhiteboardFolderColor | null;
  deletedAt?: string | null;
  deletedById?: string | null;
  purgeAt?: string | null;
  daysUntilPurge?: number | null;
  meetingId?: string | null;
  meetingTitle?: string | null;
  breakoutRoomId?: string | null;
  sortOrder?: number;
  isActiveOnStage?: boolean;
  permissions: WhiteboardPermissionsDTO;
}

export interface WhiteboardDetailDTO extends WhiteboardSummaryDTO {
  elements: WhiteboardElementRecord[];
  appState: WhiteboardAppStateSnapshot;
  files: WhiteboardFileDTO[];
}

export interface WhiteboardJoinPayload {
  boardId: string;
  meetingId?: string | null;
  breakoutRoomId?: string | null;
}

export interface WhiteboardJoinAck {
  ok: boolean;
  error?: string;
  board?: WhiteboardDetailDTO;
  collaborators?: WhiteboardCollaboratorDTO[];
  followState?: WhiteboardFollowStateDTO;
}

export interface WhiteboardDeltaPayload {
  boardId: string;
  elements: WhiteboardElementRecord[];
  appState?: WhiteboardAppStateSnapshot;
}

export interface WhiteboardDeltaAck {
  ok: boolean;
  revision?: number;
  error?: string;
}

export interface WhiteboardPointerPayload {
  boardId: string;
  x: number;
  y: number;
  button: "up" | "down";
  tool: "pointer" | "laser";
}

export interface WhiteboardFollowSetPayload {
  boardId: string;
  active: boolean;
  viewport?: WhiteboardViewport | null;
}

export interface WhiteboardViewportPayload {
  boardId: string;
  viewport: WhiteboardViewport;
}

export interface WhiteboardShareResultDTO {
  ok: boolean;
  messageId: string;
  shareUrl: string;
  sharedCount: number;
}

export interface WhiteboardCreateMeetingResultDTO {
  meeting: MeetingSummary;
  whiteboard: WhiteboardSummaryDTO;
}

export interface WhiteboardEgressAuthResultDTO {
  token: string;
  meetingId: string;
  conversationId: string;
  activeWhiteboardId: string | null;
}

export interface WhiteboardEmbedAuthPayload {
  token: string;
  boardId?: string | null;
  meetingId?: string | null;
  breakoutRoomId?: string | null;
  canModerate?: boolean;
  readonly?: boolean;
  theme?: "dark" | "light";
}

export type WhiteboardEmbedToWebMessage =
  | { type: "AUTH"; payload: WhiteboardEmbedAuthPayload }
  | { type: "SET_THEME"; payload: { theme: "dark" | "light" } }
  | {
      type: "SET_SCOPE";
      payload: {
        boardId?: string | null;
        meetingId?: string | null;
        breakoutRoomId?: string | null;
      };
    };

export type WhiteboardEmbedToNativeMessage =
  | { type: "READY" }
  | {
      type: "EXPORT_FILE";
      payload: { filename: string; mimeType: string; base64Data: string };
    }
  | { type: "CLOSE_REQUESTED" }
  | { type: "BOARD_CHANGED"; payload: { boardId: string | null; title?: string } }
  | { type: "TOAST"; payload: { tone: "info" | "success" | "error"; message: string } };

export interface WhiteboardServerEvents {
  "whiteboard:delta": (payload: {
    boardId: string;
    revision: number;
    senderSocketId: string;
    senderUserId: string;
    elements: WhiteboardElementRecord[];
    appState?: WhiteboardAppStateSnapshot;
  }) => void;
  "whiteboard:presence": (payload: {
    boardId: string;
    collaborators: WhiteboardCollaboratorDTO[];
  }) => void;
  "whiteboard:pointer": (payload: { boardId: string; pointer: WhiteboardPointerDTO }) => void;
  "whiteboard:follow_state": (payload: {
    boardId: string;
    followState: WhiteboardFollowStateDTO;
  }) => void;
  "whiteboard:meta_updated": (payload: { board: WhiteboardSummaryDTO }) => void;
  "whiteboard:file_added": (payload: { boardId: string; file: WhiteboardFileDTO }) => void;
  "whiteboard:stage_changed": (payload: {
    meetingId: string;
    breakoutRoomId: string | null;
    activeWhiteboardId: string | null;
    board: WhiteboardSummaryDTO | null;
    actorUserId: string | null;
    actorName: string | null;
  }) => void;
  "whiteboard:list_updated": (payload: {
    meetingId: string;
    breakoutRoomId: string | null;
    boards: WhiteboardSummaryDTO[];
    activeWhiteboardId: string | null;
  }) => void;
  "whiteboard:deleted": (payload: { boardId: string }) => void;
}

export interface WhiteboardClientEvents {
  "whiteboard:join": (
    payload: WhiteboardJoinPayload,
    ack?: (res: WhiteboardJoinAck) => void,
  ) => void;
  "whiteboard:leave": (payload: { boardId: string }) => void;
  "whiteboard:delta": (
    payload: WhiteboardDeltaPayload,
    ack?: (res: WhiteboardDeltaAck) => void,
  ) => void;
  "whiteboard:pointer": (payload: WhiteboardPointerPayload) => void;
  "whiteboard:follow_set": (payload: WhiteboardFollowSetPayload) => void;
  "whiteboard:viewport": (payload: WhiteboardViewportPayload) => void;
}
