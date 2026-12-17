import { Ionicons } from "@expo/vector-icons";
import {
  type ChatMessageDTO,
  type ComposerAutocompleteTrigger,
  type ConversationAiProgressEventDTO,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  isTopicMuted,
  type PlushkinResponseMode,
  type PlushkinSlashCommandDef,
  type PresenceStatus,
  type UserRole,
} from "@lsm/shared/client";
import { type ReactNode, useEffect, useState } from "react";
import { Alert, Keyboard, Platform, Pressable, Text, View } from "react-native";
import type { InChatSearchProps } from "../../lib/chatSearchHelpers";
import { hasAiMentionTrigger } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { createThemedStyles, ErrorBanner } from "../../ui";
import { ChatHeaderProfile } from "../ChatHeaderProfile";
import { MobilePlushkinModeBar, MobilePlushkinProgressCard } from "../MobilePlushkinExtras";
import { MobilePlushkinSlashMenu } from "../MobilePlushkinSlashMenu";
import { MobilePlushkinThreadsControl } from "../MobilePlushkinThreadSheet";
import { InChatSearchBar } from "./InChatSearchBar";
import { MentionAutocompleteBar } from "./MentionAutocompleteBar";
import { PinnedBanner } from "./PinnedBannerAndModal";

interface ChatDetailTopChromeProps {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  conversations: ConversationSummaryDTO[];
  topics?: readonly ConversationTopicDTO[];
  activeTopic?: Pick<
    ConversationTopicDTO,
    "title" | "iconEmoji" | "iconColor" | "isClosed" | "mutedUntil"
  > | null;
  isThread: boolean;
  hideThreadRootCard: boolean;
  isPlushkinBotChat: boolean;
  canModerate: boolean;
  canDeleteSelected: boolean;
  isGuest: boolean;
  multiSelectMode: boolean;
  selectedCount: number;
  selectedForwardCount: number;
  peerPresenceStatus?: PresenceStatus;
  peerLastSeenAt?: string | null;
  typingNames: string[];
  pinnedMessages: ChatMessageDTO[];
  pinBannerIdx: number;
  inChatSearch: InChatSearchProps;
  error: string | null;
  onCancelSelect: () => void;
  onForwardSelected: () => void;
  onDeleteSelected: () => void;
  onBack: () => void;
  onPressProfile: () => void;
  onAudioCall?: () => void;
  onVideoCall?: () => void;
  onOpenMenu: () => void;
  onSelectAiThread: (conv: ConversationSummaryDTO) => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onTapPinBanner: () => void;
  onOpenPinsModal: () => void;
  onDismissError: () => void;
  videoChatBanner?: ReactNode;
}

export function ChatDetailTopChrome(p: ChatDetailTopChromeProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEv, () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener(hideEv, () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  return (
    <View style={s.topChromeWrap}>
      {p.multiSelectMode ? (
        <View style={s.selectBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Отменить выбор"
            onPress={p.onCancelSelect}
          >
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
          <Text style={s.selectTitle}>Выбрано: {p.selectedCount}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Переслать выбранные"
            disabled={p.selectedForwardCount === 0 || p.isGuest}
            onPress={p.onForwardSelected}
            style={s.selectAction}
          >
            <Ionicons name="arrow-redo-outline" size={20} color={colors.primary} />
          </Pressable>
          {p.canModerate || p.canDeleteSelected ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Удалить выбранные"
              disabled={!p.canDeleteSelected}
              onPress={() =>
                Alert.alert("Удалить выбранные?", `Будет удалено: ${p.selectedCount}`, [
                  { text: "Отмена", style: "cancel" },
                  { text: "Удалить", style: "destructive", onPress: p.onDeleteSelected },
                ])
              }
              style={s.selectAction}
            >
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
            </Pressable>
          ) : null}
        </View>
      ) : !p.hideThreadRootCard ? (
        <View>
          <ChatHeaderProfile
            serverUrl={p.serverUrl}
            conversation={p.conversation}
            topicTitle={p.activeTopic?.title}
            topicIconEmoji={p.activeTopic?.iconEmoji}
            topicIconColor={p.activeTopic?.iconColor}
            topicClosed={Boolean(p.activeTopic?.isClosed)}
            topicMuted={isTopicMuted(p.activeTopic)}
            presenceStatus={p.peerPresenceStatus}
            lastSeenAt={p.peerLastSeenAt}
            typingNames={p.typingNames}
            isThread={p.isThread}
            onBack={p.onBack}
            onPressProfile={p.onPressProfile}
            onAudioCall={p.onAudioCall}
            onVideoCall={p.onVideoCall}
            onOpenMenu={p.onOpenMenu}
          />
          {p.isPlushkinBotChat && !p.isThread ? (
            <View style={s.aiThreadsBar}>
              <MobilePlushkinThreadsControl
                serverUrl={p.serverUrl}
                token={p.token}
                activeConversation={p.conversation}
                conversations={p.conversations}
                onSelectThread={p.onSelectAiThread}
                onThreadTitleSynced={p.onConversationUpdated}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {p.videoChatBanner}

      {!p.isThread && p.pinnedMessages.length > 0 && !p.inChatSearch.open && !keyboardOpen ? (
        <PinnedBanner
          serverUrl={p.serverUrl}
          token={p.token}
          pinnedMessages={p.pinnedMessages}
          topics={p.topics}
          showTopicBadge={!p.activeTopic && Boolean(p.topics?.length)}
          activeIdx={p.pinBannerIdx}
          onTapBanner={p.onTapPinBanner}
          onOpenModal={p.onOpenPinsModal}
        />
      ) : null}

      {p.inChatSearch.open ? (
        <InChatSearchBar
          query={p.inChatSearch.query}
          results={p.inChatSearch.results}
          globalResults={p.inChatSearch.globalResults}
          attachmentsOnly={p.inChatSearch.attachmentsOnly}
          onlyCurrentChat={p.inChatSearch.onlyCurrentChat}
          canSearchAllChats={p.inChatSearch.canSearchAllChats}
          activeIdx={p.inChatSearch.activeIdx}
          searching={p.inChatSearch.searching}
          error={p.inChatSearch.error}
          onChangeQuery={p.inChatSearch.onChangeQuery}
          onToggleAttachmentsOnly={p.inChatSearch.onToggleAttachmentsOnly}
          onToggleOnlyCurrentChat={p.inChatSearch.onToggleOnlyCurrentChat}
          onStep={p.inChatSearch.onStep}
          onSelectResult={p.inChatSearch.onSelectResult}
          onSelectGlobalResult={p.inChatSearch.onSelectGlobalResult}
          onClose={p.inChatSearch.onClose}
        />
      ) : null}

      {p.error ? <ErrorBanner message={p.error} onDismiss={p.onDismissError} /> : null}
    </View>
  );
}

interface ChatDetailComposerOverlaysProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  currentUserId: string;
  currentUserRole: UserRole;
  members: ConversationMemberDTO[];
  isPlushkinBotChat: boolean;
  text: string;
  autocompleteTrigger: ComposerAutocompleteTrigger;
  aiProgress: ConversationAiProgressEventDTO | null;
  aiMode: PlushkinResponseMode;
  hasMessages: boolean;
  resettingContext: boolean;
  onStopAi: () => void;
  onSelectMention: (token: string) => void;
  onSelectSlash: (cmd: PlushkinSlashCommandDef) => void;
  onDismissSlash: () => void;
  onChangeAiMode: (next: PlushkinResponseMode) => void;
  onResetAiContext: () => void;
  onOpenSlash: () => void;
}

export function ChatDetailComposerOverlays(p: ChatDetailComposerOverlaysProps) {
  const isGuest = p.currentUserRole === "guest";
  const showModeBar =
    !isGuest &&
    (p.isPlushkinBotChat || hasAiMentionTrigger(p.text) || p.autocompleteTrigger?.kind === "slash");

  return (
    <>
      {p.aiProgress && p.aiProgress.conversationId === p.conversationId ? (
        <MobilePlushkinProgressCard
          progress={p.aiProgress}
          conversationId={p.conversationId}
          onStop={p.onStopAi}
        />
      ) : null}

      <MentionAutocompleteBar
        visible={p.autocompleteTrigger?.kind === "mention"}
        query={p.autocompleteTrigger?.query ?? ""}
        serverUrl={p.serverUrl}
        members={p.members}
        currentUserId={p.currentUserId}
        currentUserRole={p.currentUserRole}
        isPlushkinDm={p.isPlushkinBotChat}
        onSelect={p.onSelectMention}
      />

      {!isGuest && p.autocompleteTrigger?.kind === "slash" ? (
        <MobilePlushkinSlashMenu
          query={p.autocompleteTrigger.query}
          isGroupChat={!p.isPlushkinBotChat}
          onSelect={p.onSelectSlash}
          onDismiss={p.onDismissSlash}
        />
      ) : null}

      {showModeBar ? (
        <MobilePlushkinModeBar
          mode={p.aiMode}
          onChangeMode={p.onChangeAiMode}
          isDirectBotChat={p.isPlushkinBotChat}
          serverUrl={p.serverUrl}
          token={p.token}
          currentUserRole={p.currentUserRole}
          hasMessages={p.hasMessages}
          resetting={p.resettingContext}
          onResetContext={p.onResetAiContext}
          onOpenSlash={p.onOpenSlash}
        />
      ) : null}
    </>
  );
}

const useStyles = createThemedStyles((c) => ({
  topChromeWrap: {
    zIndex: 10,
    elevation: 4,
    backgroundColor: c.surface,
  },
  selectBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: c.surface,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
  },
  selectTitle: { flex: 1, fontSize: 16, fontWeight: "700", color: c.text },
  selectAction: { padding: 6 },
  aiThreadsBar: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: c.surfaceSubtle,
    borderBottomWidth: 1,
    borderBottomColor: c.surfaceBorder,
  },
}));
