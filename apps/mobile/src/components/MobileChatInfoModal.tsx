import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  isBotApiUser,
  isPlushkinDm,
  type MeetingSummary,
  type PublicUser,
  type UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../api";
import { isConversationMuted } from "../chatUtils";
import type { LightboxMediaItem } from "../lib/imageLightboxMath";
import { getConversationDisplayTitle, pickGalleryMedia } from "../screens/chatDetailHelpers";
import type { MobileSocket } from "../socket";
import { useAppTheme } from "../theme";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  createThemedStyles,
  ErrorBanner,
  ModalSheet,
  SegmentedTabs,
} from "../ui";
import { ChatInfoEditForm } from "./chat/ChatInfoEditForm";
import { ChatInfoHeroAndActions } from "./chat/ChatInfoHeroAndActions";
import { ChatInfoMembersSection } from "./chat/ChatInfoMembersSection";
import { MobileChatBansSection } from "./chat/MobileChatBansSection";
import type { MobileCallArtifactTab } from "./chat/MobileConversationCallsSection";
import { MobileInviteLinksSection } from "./chat/MobileInviteLinksSection";
import { SharedMediaContent } from "./chat/SharedMediaSheet";

const FOREVER_MUTE_ISO = "2099-12-31T23:59:59.000Z";

interface MobileChatInfoModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  socket?: MobileSocket | null;
  conversation: ConversationSummaryDTO;
  currentUserId: string;
  currentUserRole?: UserRole;
  members: ConversationMemberDTO[];
  allUsers: PublicUser[];
  initialTab?: "info" | "members" | "media";
  onClose: () => void;
  onRefreshMembers: () => Promise<void>;
  onUpdatedConversation: (conv: ConversationSummaryDTO) => void;
  onLeftConversation: (conversationId: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
  onOpenUserProfile: (userId: string) => void;
  onOpenFolders: () => void;
  onOpenSearch: () => void;
  /** Bot management for groups AND channels (hidden for DMs / guests). */
  onOpenBots?: () => void;
  onStartCall?: () => void;
  onOpenCallArtifacts?: (meeting: MeetingSummary, tab: MobileCallArtifactTab) => void;
}

export function MobileChatInfoModal({
  visible,
  serverUrl,
  token,
  socket = null,
  conversation,
  currentUserId,
  currentUserRole,
  members,
  allUsers,
  initialTab = "info",
  onClose,
  onRefreshMembers,
  onUpdatedConversation,
  onLeftConversation,
  onJumpToMessage,
  onOpenImage,
  onOpenUserProfile,
  onOpenFolders,
  onOpenSearch,
  onOpenBots,
  onStartCall,
  onOpenCallArtifacts,
}: MobileChatInfoModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [tab, setTab] = useState<"info" | "members" | "media">(initialTab);
  const [editing, setEditing] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [bansRefreshKey, setBansRefreshKey] = useState(0);
  const [memberActionSheet, setMemberActionSheet] = useState<{
    title: string;
    subtitle?: string;
    items: ActionSheetItem[];
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const deferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runAfterClose = useCallback(
    (action: () => void) => {
      onClose();
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
      deferTimerRef.current = setTimeout(() => {
        deferTimerRef.current = null;
        action();
      }, 180);
    },
    [onClose],
  );

  useEffect(
    () => () => {
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!visible) return;
    setTab(initialTab);
    setEditing(false);
    setSavedBanner(false);
    setMemberActionSheet(null);
    setErr(null);
  }, [initialTab, visible]);

  const myMember = useMemo(
    () => members.find((m) => m.userId === currentUserId) ?? null,
    [currentUserId, members],
  );
  const effectiveMyRole = myMember?.role ?? conversation.myRole;
  const canManage =
    effectiveMyRole === "owner" || effectiveMyRole === "admin" || currentUserRole === "admin";
  const canModerate = canManage || effectiveMyRole === "moderator";
  const canEdit = conversation.type !== "dm" && canManage;
  const handleRefreshMembersAndBans = useCallback(async () => {
    await onRefreshMembers();
    setBansRefreshKey((n) => n + 1);
  }, [onRefreshMembers]);
  const isMuted = isConversationMuted(conversation);
  const displayTitle = getConversationDisplayTitle(conversation);

  const handleUploadAvatar = async () => {
    try {
      const picked = await pickGalleryMedia(true);
      const img = picked.find((f) => f.kind === "image") ?? picked[0];
      if (!img) return;
      const res = await mobileApi.uploadConversationAvatar(serverUrl, token, conversation.id, {
        uri: img.uri,
        name: img.name,
        type: img.mimeType,
      });
      onUpdatedConversation(res.conversation);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось обновить аватар");
    }
  };

  const handleDeleteAvatar = () => {
    Alert.alert("Удалить аватар?", "Аватар чата будет удалён.", [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void mobileApi
            .deleteConversationAvatar(serverUrl, token, conversation.id)
            .then((res) => onUpdatedConversation(res.conversation))
            .catch((e) => setErr(e instanceof Error ? e.message : "Не удалось удалить аватар"));
        },
      },
    ]);
  };

  const handleMuteChoice = useCallback(() => {
    if (isMuted) {
      void (async () => {
        try {
          await mobileApi.updateConversationPreferences(serverUrl, token, conversation.id, {
            mutedUntil: null,
          });
          onUpdatedConversation({ ...conversation, mutedUntil: null });
        } catch (e) {
          setErr(e instanceof Error ? e.message : "Не удалось включить уведомления");
        }
      })();
      return;
    }
    setMemberActionSheet({
      title: "Уведомления чата",
      subtitle: "На сколько отключить звук?",
      items: [
        {
          label: "На 8 часов",
          icon: "time-outline",
          onPress: () => {
            const until = new Date(Date.now() + 8 * 3600_000).toISOString();
            void mobileApi
              .updateConversationPreferences(serverUrl, token, conversation.id, {
                mutedUntil: until,
              })
              .then(() => onUpdatedConversation({ ...conversation, mutedUntil: until }))
              .catch((e) => setErr(e instanceof Error ? e.message : "Ошибка"));
          },
        },
        {
          label: "Навсегда",
          icon: "notifications-off-outline",
          tone: "danger",
          onPress: () => {
            void mobileApi
              .updateConversationPreferences(serverUrl, token, conversation.id, {
                mutedUntil: FOREVER_MUTE_ISO,
              })
              .then(() => onUpdatedConversation({ ...conversation, mutedUntil: FOREVER_MUTE_ISO }))
              .catch((e) => setErr(e instanceof Error ? e.message : "Ошибка"));
          },
        },
      ],
    });
  }, [conversation, isMuted, onUpdatedConversation, serverUrl, token]);

  const handleTogglePin = async () => {
    try {
      await mobileApi.pinConversation(serverUrl, token, conversation.id, !conversation.isPinned);
      onUpdatedConversation({ ...conversation, isPinned: !conversation.isPinned });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось обновить закрепление");
    }
  };

  const handleLeave = () => {
    Alert.alert("Покинуть чат?", `Вы выйдете из «${displayTitle}».`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Покинуть",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await mobileApi.removeConversationMember(
                serverUrl,
                token,
                conversation.id,
                currentUserId,
              );
              onClose();
              onLeftConversation(conversation.id);
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Не удалось выйти из чата");
            }
          })();
        },
      },
    ]);
  };

  const isDm = conversation.type === "dm";
  const effectiveTab = isDm && tab === "members" ? "info" : tab;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Информация о чате"
      maxHeight="92%"
      overlay={
        memberActionSheet ? (
          <ActionSheet
            visible
            onClose={() => setMemberActionSheet(null)}
            title={memberActionSheet.title}
            subtitle={memberActionSheet.subtitle}
            items={memberActionSheet.items}
          />
        ) : null
      }
    >
      <SegmentedTabs<"info" | "members" | "media">
        options={
          isDm
            ? [
                { id: "info", label: "О чате" },
                { id: "media", label: "Материалы" },
              ]
            : [
                { id: "info", label: "О чате" },
                { id: "members", label: `Участники (${members.length})` },
                { id: "media", label: "Материалы" },
              ]
        }
        value={effectiveTab}
        onChange={setTab}
        style={s.tabs}
      />

      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}
      {savedBanner ? (
        <View style={s.savedBanner}>
          <Ionicons name="checkmark-circle" size={16} color={colors.success} />
          <Text style={s.savedTxt}>Изменения сохранены</Text>
        </View>
      ) : null}

      {visible && effectiveTab === "media" ? (
        <SharedMediaContent
          serverUrl={serverUrl}
          token={token}
          conversationId={conversation.id}
          conversationType={conversation.type}
          showCallsTab={
            (conversation.type === "dm" || conversation.type === "group") &&
            !isPlushkinDm(conversation) &&
            !isBotApiUser(conversation.peerUser)
          }
          onJumpToMessage={onJumpToMessage}
          onOpenImage={onOpenImage}
          onCloseParent={onClose}
          onStartCall={onStartCall ? () => runAfterClose(onStartCall) : undefined}
          onOpenCallArtifacts={
            onOpenCallArtifacts
              ? (meeting, t) => runAfterClose(() => onOpenCallArtifacts(meeting, t))
              : undefined
          }
        />
      ) : effectiveTab === "members" && !isDm ? (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <ChatInfoMembersSection
            serverUrl={serverUrl}
            token={token}
            conversationId={conversation.id}
            currentUserId={currentUserId}
            canModerate={canModerate}
            canManageMembers={canManage}
            members={members}
            allUsers={allUsers}
            onRefreshMembers={handleRefreshMembersAndBans}
            onOpenUserProfile={onOpenUserProfile}
            onOpenActionSheet={setMemberActionSheet}
            onError={setErr}
          />
          {canModerate ? (
            <MobileChatBansSection
              serverUrl={serverUrl}
              token={token}
              conversationId={conversation.id}
              canManage={canModerate}
              refreshKey={bansRefreshKey}
              onError={setErr}
            />
          ) : null}
        </ScrollView>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <ChatInfoHeroAndActions
            serverUrl={serverUrl}
            token={token}
            conversation={conversation}
            memberCount={members.length}
            canEdit={canEdit}
            editing={editing}
            isMuted={isMuted}
            hasBotsButton={Boolean(onOpenBots && conversation.type !== "dm")}
            onToggleEdit={() => setEditing((v) => !v)}
            onUploadAvatar={() => void handleUploadAvatar()}
            onDeleteAvatar={handleDeleteAvatar}
            onMuteChoice={handleMuteChoice}
            onTogglePin={() => void handleTogglePin()}
            onOpenFolders={() => runAfterClose(onOpenFolders)}
            onOpenBots={onOpenBots ? () => runAfterClose(onOpenBots) : undefined}
            onOpenSearch={() => runAfterClose(onOpenSearch)}
          />

          {editing ? (
            <ChatInfoEditForm
              serverUrl={serverUrl}
              token={token}
              conversation={conversation}
              onSaved={(updated) => {
                onUpdatedConversation(updated);
                setEditing(false);
                setSavedBanner(true);
                setTimeout(() => setSavedBanner(false), 2500);
              }}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" ? (
            <MobileInviteLinksSection
              serverUrl={serverUrl}
              token={token}
              socket={socket}
              conversation={conversation}
              canManage={canManage}
              hideAccessControls={editing}
              onUpdatedConversation={onUpdatedConversation}
              onMembersChanged={onRefreshMembers}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" && canModerate ? (
            <MobileChatBansSection
              serverUrl={serverUrl}
              token={token}
              conversationId={conversation.id}
              canManage={canModerate}
              refreshKey={bansRefreshKey}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" && effectiveMyRole !== "owner" ? (
            <View style={s.leaveWrap}>
              <Btn label="Покинуть чат" variant="danger" size="sm" onPress={handleLeave} />
            </View>
          ) : null}
        </ScrollView>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  tabs: { marginBottom: 10 },
  savedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 10,
    borderRadius: 10,
    backgroundColor: c.successSurface,
    marginBottom: 8,
  },
  savedTxt: { fontSize: 13, fontWeight: "600", color: c.successText },
  leaveWrap: { marginTop: 12, marginBottom: 20 },
}));
