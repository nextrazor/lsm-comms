import { Ionicons } from "@expo/vector-icons";
import type {
  ChatMessageDTO,
  ComposerAutocompleteTrigger,
  ConversationAiProgressEventDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  ConversationTopicDTO,
  PlushkinResponseMode,
  PlushkinSlashCommandDef,
  PresenceStatus,
  UserRole,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { Alert, Pressable, Text, View } from "react-native";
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
  activeTopic?: Pick<ConversationTopicDTO, "title" | "iconEmoji" | "isClosed"> | null;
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
  searchOpen: boolean;
  searchQuery: string;
  searchResults: ChatMessageDTO[];
  searchIdx: number;
  searching: boolean;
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
  onChangeSearchQuery: (q: string) => void;
  onStepSearch: (delta: -1 | 1) => void;
  onSelectSearchResult: (id: string, idx: number) => void;
  onCloseSearch: () => void;
  onDismissError: () => void;
  videoChatBanner?: ReactNode;
}

export function ChatDetailTopChrome(p: ChatDetailTopChromeProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <>
      {p.multiSelectMode ? (
        <View style={s.selectBar}>
          <Pressable onPress={p.onCancelSelect}>
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
          <Text style={s.selectTitle}>Выбрано: {p.selectedCount}</Text>
          <Pressable
            disabled={p.selectedForwardCount === 0 || p.isGuest}
            onPress={p.onForwardSelected}
            style={s.selectAction}
          >
            <Ionicons name="arrow-redo-outline" size={20} color={colors.primary} />
          </Pressable>
          {p.canModerate || p.canDeleteSelected ? (
            <Pressable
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
            topicTitle={
              p.activeTopic ? `${p.activeTopic.iconEmoji} ${p.activeTopic.title}` : undefined
            }
            topicClosed={Boolean(p.activeTopic?.isClosed)}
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

      {!p.isThread && p.pinnedMessages.length > 0 ? (
        <PinnedBanner
          pinnedMessages={p.pinnedMessages}
          activeIdx={p.pinBannerIdx}
          onTapBanner={p.onTapPinBanner}
          onOpenModal={p.onOpenPinsModal}
        />
      ) : null}

      {p.searchOpen ? (
        <InChatSearchBar
          query={p.searchQuery}
          results={p.searchResults}
          activeIdx={p.searchIdx}
          searching={p.searching}
          onChangeQuery={p.onChangeSearchQuery}
          onStep={p.onStepSearch}
          onSelectResult={p.onSelectSearchResult}
          onClose={p.onCloseSearch}
        />
      ) : null}

      {p.error ? <ErrorBanner message={p.error} onDismiss={p.onDismissError} /> : null}
    </>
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
      {p.isPlushkinBotChat || hasAiMentionTrigger(p.text) ? (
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
