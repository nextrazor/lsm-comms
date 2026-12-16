import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  formatBotCountLabel,
  formatGroupPrivacyLabel,
  formatParticipantsCount,
  type PublicUser,
  type UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../api";
import { isConversationMuted } from "../chatUtils";
import { getConversationDisplayTitle, pickGalleryMedia } from "../screens/chatDetailHelpers";
import type { MobileSocket } from "../socket";
import { useAppTheme } from "../theme";
import { Btn, createThemedStyles, ErrorBanner, ModalSheet, SegmentedTabs } from "../ui";
import { ChatInfoEditForm } from "./chat/ChatInfoEditForm";
import { ChatInfoMembersSection } from "./chat/ChatInfoMembersSection";
import { MobileChatBansSection } from "./chat/MobileChatBansSection";
import { MobileInviteLinksSection } from "./chat/MobileInviteLinksSection";
import { SharedMediaContent } from "./chat/SharedMediaSheet";
import { MobileUserAvatar } from "./MobileUserAvatar";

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
  initialTab?: "info" | "media";
  onClose: () => void;
  onRefreshMembers: () => Promise<void>;
  onUpdatedConversation: (conv: ConversationSummaryDTO) => void;
  onLeftConversation: (conversationId: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string) => void;
  onOpenUserProfile: (userId: string) => void;
  onOpenFolders: () => void;
  onOpenSearch: () => void;
  /** Bot management for groups AND channels (hidden for DMs / guests). */
  onOpenBots?: () => void;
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
}: MobileChatInfoModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [tab, setTab] = useState<"info" | "media">(initialTab);
  const [editing, setEditing] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [bansRefreshKey, setBansRefreshKey] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setTab(initialTab);
    setEditing(false);
    setSavedBanner(false);
    setErr(null);
  }, [initialTab, visible]);

  const myMember = useMemo(
    () => members.find((m) => m.userId === currentUserId) ?? null,
    [currentUserId, members],
  );
  const effectiveMyRole = myMember?.role ?? conversation.myRole;
  const canManage =
    effectiveMyRole === "owner" || effectiveMyRole === "admin" || currentUserRole === "admin";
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
    Alert.alert("Уведомления чата", "На сколько отключить звук?", [
      {
        text: "На 8 часов",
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
        text: "Навсегда",
        onPress: () => {
          void mobileApi
            .updateConversationPreferences(serverUrl, token, conversation.id, {
              mutedUntil: FOREVER_MUTE_ISO,
            })
            .then(() => onUpdatedConversation({ ...conversation, mutedUntil: FOREVER_MUTE_ISO }))
            .catch((e) => setErr(e instanceof Error ? e.message : "Ошибка"));
        },
      },
      { text: "Отмена", style: "cancel" },
    ]);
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

  return (
    <ModalSheet visible={visible} onClose={onClose} title="Информация о чате" maxHeight="92%">
      <SegmentedTabs<"info" | "media">
        options={[
          { id: "info", label: "О чате" },
          { id: "media", label: "Материалы" },
        ]}
        value={tab}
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

      {tab === "media" ? (
        <SharedMediaContent
          serverUrl={serverUrl}
          token={token}
          conversationId={conversation.id}
          onJumpToMessage={onJumpToMessage}
          onOpenImage={onOpenImage}
          onCloseParent={onClose}
        />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={s.profileCard}>
            <Pressable
              disabled={!canEdit}
              onPress={() => {
                if (canEdit) void handleUploadAvatar();
              }}
              style={s.avatarWrap}
            >
              {conversation.type === "dm" ? (
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={displayTitle}
                  avatarUrl={conversation.peerUser?.avatarUrl}
                  size={56}
                />
              ) : (
                <View
                  style={[
                    s.groupAvatar,
                    {
                      backgroundColor:
                        conversation.type === "channel"
                          ? colors.violetSurface
                          : colors.primarySurface,
                    },
                  ]}
                >
                  <Ionicons
                    name={conversation.type === "channel" ? "megaphone-outline" : "people-outline"}
                    size={26}
                    color={conversation.type === "channel" ? colors.violet : colors.primary}
                  />
                </View>
              )}
              {canEdit ? (
                <View style={s.camBadge}>
                  <Ionicons name="camera" size={12} color="#ffffff" />
                </View>
              ) : null}
            </Pressable>

            <View style={s.profileMeta}>
              <Text style={s.chatTitle}>{displayTitle}</Text>
              <Text style={s.chatSub}>
                {conversation.type === "dm"
                  ? conversation.peerUser?.email || "Личный чат"
                  : `${formatGroupPrivacyLabel(conversation.type === "channel" ? "channel" : "group", conversation.isPublic !== false)} · ${formatParticipantsCount(members.length || conversation.memberCount || 0)}`}
              </Text>
              {conversation.description && !editing ? (
                <Text style={s.chatDesc}>{conversation.description}</Text>
              ) : null}
              {conversation.tags?.length && !editing ? (
                <View style={s.tagsView}>
                  {conversation.tags.map((t) => (
                    <View key={t} style={s.tagReadChip}>
                      <Text style={s.tagReadTxt}>#{t}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {canEdit ? (
              <Pressable onPress={() => setEditing((v) => !v)} style={s.editBtn}>
                <Ionicons
                  name={editing ? "close" : "create-outline"}
                  size={18}
                  color={colors.primary}
                />
              </Pressable>
            ) : null}
          </View>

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

          <View style={s.quickActions}>
            <Pressable onPress={handleMuteChoice} style={s.actionTile}>
              <Ionicons
                name={isMuted ? "volume-high-outline" : "volume-mute-outline"}
                size={19}
                color={colors.primary}
              />
              <Text style={s.actionTxt}>{isMuted ? "Вкл. звук" : "Без звука"}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                void handleTogglePin();
              }}
              style={s.actionTile}
            >
              <Ionicons
                name={conversation.isPinned ? "pin" : "pin-outline"}
                size={19}
                color={colors.primary}
              />
              <Text style={s.actionTxt}>{conversation.isPinned ? "Открепить" : "Закрепить"}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onClose();
                onOpenFolders();
              }}
              style={s.actionTile}
            >
              <Ionicons name="folder-outline" size={19} color={colors.primary} />
              <Text style={s.actionTxt}>Папки</Text>
            </Pressable>
            {onOpenBots && conversation.type !== "dm" ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenBots();
                }}
                style={s.actionTile}
              >
                <Ionicons name="hardware-chip-outline" size={19} color={colors.primary} />
                <Text style={s.actionTxt}>
                  {conversation.botCount ? formatBotCountLabel(conversation.botCount) : "Боты"}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => {
                onClose();
                onOpenSearch();
              }}
              style={s.actionTile}
            >
              <Ionicons name="search-outline" size={19} color={colors.primary} />
              <Text style={s.actionTxt}>Поиск</Text>
            </Pressable>
          </View>

          {conversation.type !== "dm" ? (
            <MobileInviteLinksSection
              serverUrl={serverUrl}
              token={token}
              socket={socket}
              conversation={conversation}
              canManage={canManage}
              onUpdatedConversation={onUpdatedConversation}
              onMembersChanged={onRefreshMembers}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" && canManage ? (
            <MobileChatBansSection
              serverUrl={serverUrl}
              token={token}
              conversationId={conversation.id}
              canManage={canManage}
              refreshKey={bansRefreshKey}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" ? (
            <ChatInfoMembersSection
              serverUrl={serverUrl}
              token={token}
              conversationId={conversation.id}
              currentUserId={currentUserId}
              canManageMembers={canManage}
              members={members}
              allUsers={allUsers}
              onRefreshMembers={handleRefreshMembersAndBans}
              onOpenUserProfile={onOpenUserProfile}
              onError={setErr}
            />
          ) : null}

          {conversation.type !== "dm" ? (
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
  profileCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  avatarWrap: { position: "relative" },
  groupAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  camBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  profileMeta: { flex: 1, minWidth: 0, gap: 3 },
  chatTitle: { fontSize: 17, fontWeight: "700", color: c.text },
  chatSub: { fontSize: 13, color: c.textSecondary },
  chatDesc: { fontSize: 13, color: c.textSecondary, marginTop: 4, lineHeight: 18 },
  tagsView: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 6 },
  tagReadChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  tagReadTxt: { fontSize: 11, fontWeight: "600", color: c.primary },
  editBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  quickActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  actionTile: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  actionTxt: { fontSize: 11, fontWeight: "600", color: c.text },
  leaveWrap: { marginTop: 12, marginBottom: 20 },
}));
