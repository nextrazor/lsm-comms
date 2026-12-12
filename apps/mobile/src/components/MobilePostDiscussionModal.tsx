import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatDetailScreen } from "../screens/ChatDetailScreen";
import type { MobileSocket } from "../socket";
import { useAppTheme } from "../theme";
import type { ChatMessageDTO, ConversationSummaryDTO, UserRole } from "../types";

export interface MobilePostDiscussionModalProps {
  visible: boolean;
  post: ChatMessageDTO | null;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  conversations?: ConversationSummaryDTO[];
  socket: MobileSocket | null;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onLeftConversation?: (conversationId: string) => void;
  onClose: () => void;
}

export function MobilePostDiscussionModal({
  visible,
  post,
  onClose,
  ...rest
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
        {post ? <ChatDetailScreen {...rest} threadRootPost={post} onBack={onClose} /> : null}
      </View>
    </Modal>
  );
}
