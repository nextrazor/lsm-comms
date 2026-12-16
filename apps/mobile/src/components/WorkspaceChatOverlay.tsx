import type { ConversationSummaryDTO, PublicUser } from "@lsm/shared/client";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import type { useWorkspaceDomains } from "../hooks/useWorkspaceDomains";
import { registerInAppInviteRoute } from "../lib/inAppLinks";
import { ChatDetailScreen } from "../screens/ChatDetailScreen";
import type { MobileSocket } from "../socket";
import type { ActiveCallState } from "../types";

/**
 * Open chat rendered as an absolute overlay ABOVE the still-mounted workspace (Chats list), so the
 * left-edge swipe-back drags the chat card away and reveals the live list underneath (Telegram).
 * Also routes in-app `/join/:code` links tapped in messages to the native invite sheet.
 */
export function WorkspaceChatOverlay({
  serverUrl,
  token,
  user,
  domain,
  conversation,
  socket,
  activeCall,
  pendingJumpMessageId,
  onJumpHandled,
  onClose,
  onOpenConversation,
  onSendEmail,
  onOpenGroupInvite,
}: {
  serverUrl: string;
  token: string;
  user: PublicUser;
  domain: ReturnType<typeof useWorkspaceDomains>;
  conversation: ConversationSummaryDTO | null;
  socket: MobileSocket | null;
  activeCall: ActiveCallState | null;
  pendingJumpMessageId: string | null;
  onJumpHandled: () => void;
  onClose: () => void;
  onOpenConversation: (conversationId: string) => void;
  onSendEmail: (email?: string) => void;
  onOpenGroupInvite: (code: string) => void;
}) {
  useEffect(
    () => registerInAppInviteRoute({ serverUrl, onInvite: onOpenGroupInvite }),
    [onOpenGroupInvite, serverUrl],
  );

  if (!conversation) return null;
  const { setConversations, setActiveMeetingConversation } = domain;
  const close = () => {
    onClose();
    setActiveMeetingConversation(null);
  };
  return (
    <View style={StyleSheet.absoluteFill}>
      <ChatDetailScreen
        serverUrl={serverUrl}
        token={token}
        currentUserId={user.id}
        currentUserName={user.displayName}
        currentUserRole={user.role}
        conversation={conversation}
        conversations={domain.conversations}
        folders={domain.folders}
        users={domain.users}
        socket={socket}
        initialJumpMessageId={pendingJumpMessageId}
        exchangeConnected={domain.exchangeAccount?.status === "connected"}
        onJumpHandled={onJumpHandled}
        onConversationUpdated={(upd) =>
          setConversations((prev) => prev.map((c) => (c.id === upd.id ? { ...c, ...upd } : c)))
        }
        onFoldersUpdated={domain.setFolders}
        onLeftConversation={(cid) => {
          setConversations((prev) => prev.filter((c) => c.id !== cid));
          close();
        }}
        onSelectConversation={(conv) => {
          // Bot DMs opened from the bots sheet may not be in the list yet.
          setConversations((prev) => (prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev]));
          onOpenConversation(conv.id);
        }}
        onBack={close}
        onStartDirectCall={(cid, v) => void domain.handleStartDirectCall(cid, v)}
        onStartCallWithUser={(uid, v) => void domain.handleStartCallWithUser(uid, v)}
        onSendEmail={onSendEmail}
        onGroupVideoChat={domain.handleGroupVideoChat}
        activeCallMeetingId={activeCall?.session.meeting.id ?? null}
      />
    </View>
  );
}
