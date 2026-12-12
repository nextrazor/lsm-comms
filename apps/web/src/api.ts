import { createLsmApi } from "@lsm/shared/client";

export const api = createLsmApi(() => "");

export {
  ApiError,
  UploadAbortedError,
  buildAuthAssetUrl,
  isLobbyWaitingResponse,
  type AiClientSettingsDTO,
  type ConversationAttachmentItemDTO,
  type ConversationAttachmentsResponseDTO,
  type ConversationLinkItemDTO,
  type GlobalSearchMessageDTO,
  type MessagesAroundResponseDTO,
  type OAuthPresetDTO,
  type RegisteredAgentDTO,
  type StagedAttachmentDTO,
  type UploadMessageAttachmentsOptions,
} from "@lsm/shared/client";
