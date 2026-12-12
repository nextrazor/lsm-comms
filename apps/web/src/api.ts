import { createLsmApi } from "@lsm/shared/client";

export const api = createLsmApi(() => "");

export {
  ApiError,
  type ConversationAttachmentItemDTO,
  type ConversationLinkItemDTO,
  type GlobalSearchMessageDTO,
  isLobbyWaitingResponse,
  type OAuthPresetDTO,
  type RegisteredAgentDTO,
  type StagedAttachmentDTO,
  UploadAbortedError,
} from "@lsm/shared/client";
