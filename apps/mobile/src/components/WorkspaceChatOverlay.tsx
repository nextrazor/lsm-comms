import type { ConversationSummaryDTO, PublicUser } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { useWorkspaceDomains } from "../hooks/useWorkspaceDomains";
import {
  type MobileOpenEmojiPackTarget,
  setMobileEmojiContext,
  subscribeOpenEmojiPack,
} from "../lib/emojiPackEvents";
import { registerInAppInviteRoute } from "../lib/inAppLinks";
import {
  type MobileOpenMediaLibraryItemTarget,
  subscribeOpenMediaLibraryItem,
} from "../lib/mediaLibraryEvents";
import { ChatDetailScreen } from "../screens/ChatDetailScreen";
import type { MobileSocket } from "../socket";
import type { ActiveCallState } from "../types";
import { MobileEmojiPackSheet } from "./chat/MobileEmojiPackSheet";
import { MobileMediaLibraryItemSheet } from "./chat/MobileMediaLibraryItemSheet";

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
  onOpenAppUrl,
  onSwipeBackDraggingChange,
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
  onOpenAppUrl?: (url: string) => void;
  onSwipeBackDraggingChange?: (dragging: boolean) => void;
}) {
  const [emojiPackTarget, setEmojiPackTarget] = useState<MobileOpenEmojiPackTarget | null>(null);
  const [mediaItemTarget, setMediaItemTarget] = useState<MobileOpenMediaLibraryItemTarget | null>(
    null,
  );
  useEffect(() => {
    setMobileEmojiContext(serverUrl, token);
  }, [serverUrl, token]);
  useEffect(() => subscribeOpenEmojiPack(setEmojiPackTarget), []);
  useEffect(() => subscribeOpenMediaLibraryItem(setMediaItemTarget), []);
  useEffect(
    () => registerInAppInviteRoute({ serverUrl, onInvite: onOpenGroupInvite, onUrl: onOpenAppUrl }),
    [onOpenAppUrl, onOpenGroupInvite, serverUrl],
  );
  useEffect(() => {
    if (!conversation) onSwipeBackDraggingChange?.(false);
  }, [conversation, onSwipeBackDraggingChange]);

  if (!conversation) {
    return emojiPackTarget ? (
      <MobileEmojiPackSheet
        visible
        mode={emojiPackTarget.mode ?? "view"}
        serverUrl={serverUrl}
        token={token}
        slug={emojiPackTarget.slug}
        itemId={emojiPackTarget.itemId}
        onClose={() => setEmojiPackTarget(null)}
      />
    ) : mediaItemTarget ? (
      <MobileMediaLibraryItemSheet
        visible
        serverUrl={serverUrl}
        token={token}
        target={mediaItemTarget}
        onClose={() => setMediaItemTarget(null)}
      />
    ) : null;
  }
  const { setConversations, setActiveMeetingConversation } = domain;
  const close = () => {
    onClose();
    setActiveMeetingConversation(null);
  };
  return (
    <View collapsable={false} accessibilityViewIsModal aria-modal style={StyleSheet.absoluteFill}>
      <ChatDetailScreen
        key={conversation.id}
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
        swipeBackDisabled={Boolean(emojiPackTarget || mediaItemTarget)}
        onSwipeBackDraggingChange={onSwipeBackDraggingChange}
      />
      <MobileEmojiPackSheet
        visible={Boolean(emojiPackTarget)}
        mode={emojiPackTarget?.mode ?? "view"}
        serverUrl={serverUrl}
        token={token}
        slug={emojiPackTarget?.slug}
        itemId={emojiPackTarget?.itemId}
        onClose={() => setEmojiPackTarget(null)}
      />
      <MobileMediaLibraryItemSheet
        visible={Boolean(mediaItemTarget)}
        serverUrl={serverUrl}
        token={token}
        target={mediaItemTarget}
        onClose={() => setMediaItemTarget(null)}
      />
    </View>
  );
}
