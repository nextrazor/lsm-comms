import type {
  ChatFolderDTO,
  ChatMessageDTO,
  ConversationSummaryDTO,
  PublicUser,
  UserRole,
} from "@lsm/shared/client";
import type { MutableRefObject, ReactNode } from "react";
import type { ChatTelegramState } from "../components/chat/useChatTelegramState";
import type { ThreadHeaderActionsHandle } from "../components/MobilePostDiscussionModal";
import type { MobileSocket } from "../socket";

export interface ChatDetailBodyProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserName?: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  conversations?: ConversationSummaryDTO[];
  folders?: ChatFolderDTO[];
  users?: PublicUser[];
  socket: MobileSocket | null;
  threadRootPost?: ChatMessageDTO;
  hideThreadRootCard?: boolean;
  initialJumpMessageId?: string | null;
  exchangeConnected?: boolean;
  onJumpHandled?: () => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onFoldersUpdated?: (folders: ChatFolderDTO[]) => void;
  onLeftConversation?: (conversationId: string) => void;
  onSelectConversation?: (conv: ConversationSummaryDTO) => void;
  onBack: () => void;
  onStartDirectCall?: (conversationId: string, withVideo: boolean) => void;
  onStartCallWithUser?: (userId: string, withVideo: boolean) => void;
  onSendEmail?: (email: string) => void;
  /** Topics, live video chat and connected bots resolved by ChatDetailScreen. */
  telegram: ChatTelegramState;
  /** Sticky live banner rendered under the chat header. */
  videoChatBanner?: ReactNode;
  /** When set, replaces the message feed and composer (Forum Topics list mode). */
  topicsSlot?: ReactNode;
  onGroupVideoChat?: (withVideo: boolean) => void;
  onOpenBots?: () => void;
  /** Error raised by ChatDetailScreen-level state (topics, video chat, bots). */
  externalError?: string | null;
  onExternalErrorDismiss?: () => void;
  /** Lets the swipe-back owner disable the gesture while multi-select is active. */
  onSelectionModeChange?: (active: boolean) => void;
  /** Optional handle allowing an external discussion modal header to open search/clean. */
  threadActionsRef?: MutableRefObject<ThreadHeaderActionsHandle | null>;
}

/** Shared identity and conversation props forwarded to a nested post discussion body. */
export function pickThreadBodySharedProps(
  p: Pick<
    ChatDetailBodyProps,
    | "serverUrl"
    | "token"
    | "currentUserId"
    | "currentUserName"
    | "currentUserRole"
    | "conversation"
    | "conversations"
    | "socket"
    | "onConversationUpdated"
    | "onLeftConversation"
  >,
) {
  return {
    serverUrl: p.serverUrl,
    token: p.token,
    currentUserId: p.currentUserId,
    currentUserName: p.currentUserName,
    currentUserRole: p.currentUserRole,
    conversation: p.conversation,
    conversations: p.conversations,
    socket: p.socket,
    onConversationUpdated: p.onConversationUpdated,
    onLeftConversation: p.onLeftConversation,
  };
}
