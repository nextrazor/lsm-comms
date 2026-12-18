import { z } from "zod";
import {
  WHITEBOARD_ACCESS_POLICIES,
  WHITEBOARD_EDIT_POLICIES,
  WHITEBOARD_FOLDER_COLORS,
  WHITEBOARD_MAX_ELEMENTS,
  WHITEBOARD_TEMPLATE_IDS,
} from "./whiteboard-types.js";

export const whiteboardEditPolicySchema = z.enum(WHITEBOARD_EDIT_POLICIES);
export const whiteboardAccessPolicySchema = z.enum(WHITEBOARD_ACCESS_POLICIES);
export const whiteboardTemplateIdSchema = z.enum(WHITEBOARD_TEMPLATE_IDS);
export const whiteboardFolderColorSchema = z.enum(WHITEBOARD_FOLDER_COLORS);

export const whiteboardElementSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    type: z.string().trim().min(1).max(64),
    version: z.number().int().min(0),
    versionNonce: z.number().int(),
    isDeleted: z.boolean().default(false),
    updated: z.number().finite().optional(),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite(),
    height: z.number().finite(),
  })
  .passthrough();

export const whiteboardAppStateSchema = z
  .object({
    viewBackgroundColor: z.string().trim().max(32).optional(),
    gridSize: z.number().int().min(4).max(200).nullable().optional(),
    gridStep: z.number().int().min(1).max(20).optional(),
    gridModeEnabled: z.boolean().optional(),
  })
  .passthrough();

export const whiteboardViewportSchema = z.object({
  scrollX: z.number().finite(),
  scrollY: z.number().finite(),
  zoom: z.number().finite().min(0.05).max(30),
});

export const createWhiteboardSchema = z.object({
  title: z.string().trim().min(1, "Введите название доски").max(160).optional(),
  templateId: whiteboardTemplateIdSchema.optional(),
  editPolicy: whiteboardEditPolicySchema.optional(),
  accessPolicy: whiteboardAccessPolicySchema.optional(),
  folderId: z.string().uuid().nullable().optional(),
});

export const updateWhiteboardSchema = z.object({
  title: z.string().trim().min(1, "Название не может быть пустым").max(160).optional(),
  editPolicy: whiteboardEditPolicySchema.optional(),
  accessPolicy: whiteboardAccessPolicySchema.optional(),
});

export const createWhiteboardFolderSchema = z.object({
  name: z.string().trim().min(1, "Введите название папки").max(80),
  color: whiteboardFolderColorSchema.optional(),
});

export const updateWhiteboardFolderSchema = z.object({
  name: z.string().trim().min(1, "Название папки не может быть пустым").max(80).optional(),
  color: whiteboardFolderColorSchema.optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export const moveWhiteboardToFolderSchema = z.object({
  folderId: z.string().uuid().nullable(),
});

export const attachMeetingWhiteboardSchema = z.object({
  whiteboardId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  templateId: whiteboardTemplateIdSchema.optional(),
  editPolicy: whiteboardEditPolicySchema.optional(),
  breakoutRoomId: z.string().uuid().nullable().optional(),
  openOnStage: z.boolean().optional(),
});

export const setMeetingWhiteboardStageSchema = z.object({
  whiteboardId: z.string().uuid().nullable(),
  breakoutRoomId: z.string().uuid().nullable().optional(),
});

export const shareWhiteboardToChatSchema = z.object({
  conversationId: z.string().uuid(),
  message: z.string().trim().max(2000).optional(),
  canEdit: z.boolean().optional(),
});

export const createMeetingFromWhiteboardSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  scheduledAt: z.string().datetime().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  allowExternalGuests: z.boolean().optional(),
  lobbyEnabled: z.boolean().optional(),
  participantIds: z.array(z.string().uuid()).max(200).optional(),
});

export const whiteboardDeltaPayloadSchema = z.object({
  boardId: z.string().uuid(),
  elements: z.array(whiteboardElementSchema).max(WHITEBOARD_MAX_ELEMENTS),
  appState: whiteboardAppStateSchema.optional(),
});

export const whiteboardPointerPayloadSchema = z.object({
  boardId: z.string().uuid(),
  x: z.number().finite(),
  y: z.number().finite(),
  button: z.enum(["up", "down"]),
  tool: z.enum(["pointer", "laser"]),
});

export const whiteboardFollowPayloadSchema = z.object({
  boardId: z.string().uuid(),
  active: z.boolean(),
  viewport: whiteboardViewportSchema.nullable().optional(),
});

export const whiteboardViewportPayloadSchema = z.object({
  boardId: z.string().uuid(),
  viewport: whiteboardViewportSchema,
});

export const uploadWhiteboardFileJsonSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  mimeType: z.string().trim().min(1).max(128),
  dataUrl: z.string().trim().min(1),
});

export const egressWhiteboardAuthSchema = z.object({
  livekitToken: z.string().trim().min(10).max(8192),
});

export type CreateWhiteboardInput = z.infer<typeof createWhiteboardSchema>;
export type UpdateWhiteboardInput = z.infer<typeof updateWhiteboardSchema>;
export type CreateWhiteboardFolderInput = z.infer<typeof createWhiteboardFolderSchema>;
export type UpdateWhiteboardFolderInput = z.infer<typeof updateWhiteboardFolderSchema>;
export type MoveWhiteboardToFolderInput = z.infer<typeof moveWhiteboardToFolderSchema>;
export type AttachMeetingWhiteboardInput = z.infer<typeof attachMeetingWhiteboardSchema>;
export type SetMeetingWhiteboardStageInput = z.infer<typeof setMeetingWhiteboardStageSchema>;
export type ShareWhiteboardToChatInput = z.infer<typeof shareWhiteboardToChatSchema>;
export type CreateMeetingFromWhiteboardInput = z.infer<typeof createMeetingFromWhiteboardSchema>;
