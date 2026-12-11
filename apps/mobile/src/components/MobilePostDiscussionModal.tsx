import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Socket } from "socket.io-client";
import { ChatDetailScreen } from "../screens/ChatDetailScreen";
import { useAppTheme } from "../theme";
import type {
  ChatMessageDTO,
  ConversationSummaryDTO,
  UserPresenceDTO,
  UserRole,
} from "../types";

export interface MobilePostDiscussionModalProps {
  visible: boolean;
  post: ChatMessageDTO | null;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  conversations?: ConversationSummaryDTO[];
  presenceMap?: Record<string, UserPresenceDTO>;
  socket: Socket | null;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onLeftConversation?: (conversationId: string) => void;
  onClose: () => void;
}

export function MobilePostDiscussionModal({
  visible,
  post,
  serverUrl,
  token,
  currentUserId,
  currentUserRole,
  conversation,
  conversations,
  presenceMap,
  socket,
  onConversationUpdated,
  onLeftConversation,
  onClose,
}: MobilePostDiscussionModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();

  return (
    <Modal
      visible={visible && Boolean(post)}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        {post && (
          <ChatDetailScreen
            serverUrl={serverUrl}
            token={token}
            currentUserId={currentUserId}
            currentUserRole={currentUserRole}
            conversation={conversation}
            conversations={conversations}
            presenceMap={presenceMap}
            socket={socket}
            threadRootPost={post}
            onConversationUpdated={onConversationUpdated}
            onLeftConversation={onLeftConversation}
            onBack={onClose}
          />
        )}
      </View>
    </Modal>
  );
}
