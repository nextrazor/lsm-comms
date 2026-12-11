import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { buildAuthAssetUrl, mobileApi } from "../api";
import { formatFileSize, isConversationMuted } from "../chatUtils";
import { MobileUserAvatar } from "./MobileUserAvatar";
import {
  formatShortDateTime,
  getAvatarColor,
  getInitials,
  useAppTheme,
  type ThemePalette,
} from "../theme";
import type {
  ConversationAttachmentItemDTO,
  ConversationLinkItemDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  MemberRole,
  UserRole,
} from "../types";

type InfoTab = "info" | "members" | "media" | "files" | "links";

const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Владелец",
  admin: "Админ",
  moderator: "Модератор",
  member: "Участник",
  readonly: "Только чтение",
};

function isChatMuteActive(chatMutedUntil?: string | null): boolean {
  if (!chatMutedUntil) return false;
  const ts = Date.parse(chatMutedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

function formatChatMuteLabel(chatMutedUntil?: string | null): string | null {
  if (!isChatMuteActive(chatMutedUntil) || !chatMutedUntil) return null;
  const dt = new Date(chatMutedUntil);
  if (dt.getUTCFullYear() >= 2090 || dt.getTime() - Date.now() > 10 * 365 * 24 * 60 * 60 * 1000) {
    return "Мут навсегда";
  }
  return `Мут до ${formatShortDateTime(chatMutedUntil)}`;
}

interface MobileChatInfoModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  onClose: () => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onLeftConversation?: (conversationId: string) => void;
  onOpenImageLightbox: (url: string, fileName: string) => void;
  onJumpToMessage: (messageId: string) => void;
}

export function MobileChatInfoModal({
  visible,
  serverUrl,
  token,
  currentUserId,
  currentUserRole,
  conversation,
  onClose,
  onConversationUpdated,
  onLeftConversation,
  onOpenImageLightbox,
  onJumpToMessage,
}: MobileChatInfoModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [tab, setTab] = useState<InfoTab>("info");
  const [titleInput, setTitleInput] = useState(conversation.title);
  const [descInput, setDescInput] = useState(conversation.description ?? "");
  const [tagsInput, setTagsInput] = useState<string[]>(
    Array.isArray(conversation.tags) ? conversation.tags : [],
  );
  const [newTagText, setNewTagText] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [isBroadcastInput, setIsBroadcastInput] = useState(conversation.isBroadcast);
  const [isPublicInput, setIsPublicInput] = useState(conversation.isPublic);
  const [commentsEnabledInput, setCommentsEnabledInput] = useState(
    Boolean(conversation.commentsEnabled),
  );
  const [savingInfo, setSavingInfo] = useState(false);
  const [prefBusy, setPrefBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [members, setMembers] = useState<ConversationMemberDTO[]>([]);
  const [memberActionTarget, setMemberActionTarget] = useState<ConversationMemberDTO | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);

  const [mediaItems, setMediaItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [fileItems, setFileItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [linkItems, setLinkItems] = useState<ConversationLinkItemDTO[]>([]);
  const [loadingTab, setLoadingTab] = useState(false);

  const supportsMembersTab = conversation.type === "group" || conversation.type === "channel";

  const canManage =
    conversation.type !== "dm" &&
    conversation.type !== "meeting" &&
    (conversation.myRole === "owner" ||
      conversation.myRole === "admin" ||
      currentUserRole === "admin");

  const canModerate =
    conversation.type !== "dm" &&
    conversation.type !== "meeting" &&
    (canManage || conversation.myRole === "moderator");

  const canManageOwners = currentUserRole === "admin" || conversation.myRole === "owner";

  const canLeave =
    (conversation.type === "group" || conversation.type === "channel") &&
    conversation.myRole !== null;

  const muted = isConversationMuted(conversation);

  useEffect(() => {
    setTitleInput(conversation.title);
    setDescInput(conversation.description ?? "");
    setTagsInput(Array.isArray(conversation.tags) ? conversation.tags : []);
    setNewTagText("");
    setIsBroadcastInput(conversation.isBroadcast);
    setIsPublicInput(conversation.isPublic);
    setCommentsEnabledInput(Boolean(conversation.commentsEnabled));
    setError(null);
  }, [
    conversation.id,
    conversation.title,
    conversation.description,
    conversation.tags,
    conversation.isBroadcast,
    conversation.isPublic,
    conversation.commentsEnabled,
    visible,
  ]);

  useEffect(() => {
    if (!supportsMembersTab && tab === "members") {
      setTab("info");
    }
  }, [supportsMembersTab, tab]);

  useEffect(() => {
    if (!visible) {
      setMemberActionTarget(null);
    }
  }, [visible]);

  const loadMembersTab = useCallback(async () => {
    setLoadingTab(true);
    setError(null);
    try {
      const res = await mobileApi.listConversationMembers(serverUrl, token, conversation.id);
      setMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить участников");
    } finally {
      setLoadingTab(false);
    }
  }, [conversation.id, serverUrl, token]);

  const loadAttachmentsTab = useCallback(
    async (targetTab: "media" | "files" | "links") => {
      setLoadingTab(true);
      setError(null);
      try {
        const res = await mobileApi.listConversationAttachments(
          serverUrl,
          token,
          conversation.id,
          { kind: targetTab, limit: 50 },
        );
        if (res.kind === "media") setMediaItems(res.items);
        else if (res.kind === "files") setFileItems(res.items);
        else if (res.kind === "links") setLinkItems(res.items);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить вложения");
      } finally {
        setLoadingTab(false);
      }
    },
    [conversation.id, serverUrl, token],
  );

  useEffect(() => {
    if (!visible || tab === "info") return;
    if (tab === "members") {
      void loadMembersTab();
      return;
    }
    void loadAttachmentsTab(tab);
  }, [visible, tab, loadMembersTab, loadAttachmentsTab]);

  const handleAddTag = () => {
    const clean = newTagText.trim().replace(/^#+/, "").trim().slice(0, 32);
    if (!clean) return;
    setTagsInput((prev) => {
      if (prev.length >= 20) return prev;
      if (prev.some((t) => t.toLowerCase() === clean.toLowerCase())) return prev;
      return [...prev, clean];
    });
    setNewTagText("");
  };

  const handlePickConvAvatar = async () => {
    setAvatarBusy(true);
    setError(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError("Нет доступа к галерее для выбора аватара");
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const mime = asset.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const res = await mobileApi.uploadConversationAvatar(serverUrl, token, conversation.id, {
        uri: asset.uri,
        name: asset.fileName || `conv-avatar.${ext}`,
        type: mime,
      });
      onConversationUpdated?.(res.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleDeleteConvAvatar = async () => {
    setAvatarBusy(true);
    setError(null);
    try {
      const res = await mobileApi.deleteConversationAvatar(serverUrl, token, conversation.id);
      onConversationUpdated?.(res.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveConversation = async () => {
    const cleanTitle = titleInput.trim();
    if (!cleanTitle || savingInfo) return;
    const finalTags = newTagText.trim()
      ? (() => {
          const clean = newTagText.trim().replace(/^#+/, "").trim().slice(0, 32);
          if (clean && !tagsInput.some((t) => t.toLowerCase() === clean.toLowerCase())) {
            return [...tagsInput, clean];
          }
          return tagsInput;
        })()
      : tagsInput;
    setTagsInput(finalTags);
    setNewTagText("");
    setSavingInfo(true);
    setError(null);
    try {
      const res = await mobileApi.updateConversation(serverUrl, token, conversation.id, {
        title: cleanTitle,
        description: descInput.trim() || null,
        tags: finalTags,
        ...(conversation.type === "channel"
          ? {
              isBroadcast: isBroadcastInput,
              isPublic: isPublicInput,
              commentsEnabled: commentsEnabledInput,
            }
          : {}),
      });
      onConversationUpdated?.(res.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки чата");
    } finally {
      setSavingInfo(false);
    }
  };

  const handleToggleMute = async () => {
    if (prefBusy) return;
    setPrefBusy(true);
    setError(null);
    const nextMutedUntil = muted ? null : new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    try {
      const res = await mobileApi.updateConversationPreferences(serverUrl, token, conversation.id, {
        mutedUntil: nextMutedUntil,
      });
      onConversationUpdated?.({
        ...conversation,
        mutedUntil: res.preferences.mutedUntil,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить уведомления");
    } finally {
      setPrefBusy(false);
    }
  };

  const handleToggleArchive = async () => {
    if (prefBusy) return;
    setPrefBusy(true);
    setError(null);
    try {
      const res = await mobileApi.updateConversationPreferences(serverUrl, token, conversation.id, {
        isArchived: !conversation.isArchived,
      });
      onConversationUpdated?.({
        ...conversation,
        isArchived: res.preferences.isArchived,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить архив");
    } finally {
      setPrefBusy(false);
    }
  };

  const handleLeave = () => {
    Alert.alert(
      conversation.type === "channel" ? "Отписаться от канала?" : "Покинуть группу?",
      `Вы уверены, что хотите выйти из «${conversation.title}»?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Выйти",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setLeaving(true);
              setError(null);
              try {
                await mobileApi.removeConversationMember(
                  serverUrl,
                  token,
                  conversation.id,
                  currentUserId,
                );
                onClose();
                onLeftConversation?.(conversation.id);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось выйти из чата");
              } finally {
                setLeaving(false);
              }
            })();
          },
        },
      ],
    );
  };

  const isTargetProtectedFromMute = (member: ConversationMemberDTO): boolean => {
    if (member.userId === currentUserId) return true;
    if (member.userRole === "admin") return true;
    if (member.role === "owner" || member.role === "admin") return true;
    if (
      conversation.myRole === "moderator" &&
      currentUserRole !== "admin" &&
      member.role === "moderator"
    ) {
      return true;
    }
    return false;
  };

  const handleChangeMemberRole = async (member: ConversationMemberDTO, nextRole: MemberRole) => {
    if (memberBusyId) return;
    setMemberBusyId(member.userId);
    setError(null);
    try {
      await mobileApi.updateConversationMemberRole(
        serverUrl,
        token,
        conversation.id,
        member.userId,
        nextRole,
      );
      setMembers((prev) =>
        prev.map((m) => (m.userId === member.userId ? { ...m, role: nextRole } : m)),
      );
      setMemberActionTarget(null);
      if (member.userId === currentUserId) {
        onConversationUpdated?.({ ...conversation, myRole: nextRole });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось изменить роль участника");
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleMuteMember = async (
    member: ConversationMemberDTO,
    body: { durationMinutes?: number; forever?: boolean; unmute?: boolean },
  ) => {
    if (memberBusyId) return;
    setMemberBusyId(member.userId);
    setError(null);
    try {
      const res = await mobileApi.muteConversationMember(
        serverUrl,
        token,
        conversation.id,
        member.userId,
        body,
      );
      setMembers((prev) =>
        prev.map((m) =>
          m.userId === member.userId ? { ...m, chatMutedUntil: res.chatMutedUntil } : m,
        ),
      );
      setMemberActionTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить ограничение");
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleRemoveMember = (member: ConversationMemberDTO) => {
    Alert.alert("Удалить участника?", `Исключить ${member.displayName} из чата?`, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setMemberBusyId(member.userId);
            setError(null);
            try {
              await mobileApi.removeConversationMember(
                serverUrl,
                token,
                conversation.id,
                member.userId,
              );
              setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
              setMemberActionTarget(null);
              onConversationUpdated?.({
                ...conversation,
                memberCount: Math.max(0, conversation.memberCount - 1),
              });
            } catch (err) {
              setError(err instanceof Error ? err.message : "Не удалось удалить участника");
            } finally {
              setMemberBusyId(null);
            }
          })();
        },
      },
    ]);
  };

  const availableTabs = useMemo(() => {
    const base: Array<{ key: InfoTab; label: string }> = [{ key: "info", label: "О чате" }];
    if (supportsMembersTab) {
      base.push({ key: "members", label: "Участники" });
    }
    base.push(
      { key: "media", label: "Медиа" },
      { key: "files", label: "Файлы" },
      { key: "links", label: "Ссылки" },
    );
    return base;
  }, [supportsMembersTab]);

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={[styles.card, { paddingBottom: Math.max(insets.bottom, 16) + 4 }]}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Информация о чате</Text>
            <Pressable
              hitSlop={8}
              style={({ pressed }) => [pressed && { opacity: 0.72 }]}
              onPress={onClose}
            >
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          <View style={styles.tabsRow}>
            {availableTabs.map((item) => (
              <Pressable
                key={item.key}
                style={({ pressed }) => [
                  styles.tabBtn,
                  tab === item.key && styles.tabBtnActive,
                  pressed && { opacity: 0.72 },
                ]}
                onPress={() => setTab(item.key)}
              >
                <Text
                  style={[styles.tabText, tab === item.key && styles.tabTextActive]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {error && (
            <View style={styles.errBanner}>
              <Text style={styles.errText}>{error}</Text>
            </View>
          )}

          {tab === "info" ? (
            <ScrollView style={{ maxHeight: 450 }} showsVerticalScrollIndicator={false}>
              <View style={styles.infoBody}>
                <View style={styles.profileRow}>
                  <MobileUserAvatar
                    serverUrl={serverUrl}
                    displayName={conversation.title}
                    avatarUrl={
                      conversation.type === "dm"
                        ? conversation.peerUser?.avatarUrl
                        : conversation.avatarUrl
                    }
                    size={54}
                    fontSize={19}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.convTitle}>{conversation.title}</Text>
                    <Text style={styles.convSub}>
                      {conversation.type === "dm"
                        ? "Личный чат"
                        : `${conversation.type === "channel" ? "Канал" : "Группа"} · ${conversation.memberCount} участн.`}
                    </Text>
                    {Boolean(conversation.description) && (
                      <Text style={styles.convDesc}>{conversation.description}</Text>
                    )}
                    {Array.isArray(conversation.tags) && conversation.tags.length > 0 && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                        {conversation.tags.map((t) => (
                          <View
                            key={t}
                            style={{
                              backgroundColor: colors.surfaceAlt,
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                              borderRadius: 8,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: colors.textMuted }}>#{t}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                </View>

                {canManage && (
                  <View style={styles.editSection}>
                    <View style={{ flexDirection: "row", gap: 8, marginBottom: 4 }}>
                      <Pressable
                        disabled={avatarBusy}
                        style={({ pressed }) => [
                          styles.saveBtn,
                          { flex: 1, marginTop: 0 },
                          pressed && { opacity: 0.72 },
                        ]}
                        onPress={() => void handlePickConvAvatar()}
                      >
                        <Text style={styles.saveBtnText}>
                          {avatarBusy
                            ? "Загрузка..."
                            : conversation.avatarUrl
                              ? "Сменить аватарку"
                              : "Загрузить аватарку"}
                        </Text>
                      </Pressable>
                      {conversation.avatarUrl ? (
                        <Pressable
                          disabled={avatarBusy}
                          style={({ pressed }) => [
                            styles.saveBtn,
                            { backgroundColor: colors.surfaceAlt, marginTop: 0, paddingHorizontal: 14 },
                            pressed && { opacity: 0.72 },
                          ]}
                          onPress={() => void handleDeleteConvAvatar()}
                        >
                          <Text style={[styles.saveBtnText, { color: colors.dangerText }]}>
                            Удалить
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text style={styles.label}>Название</Text>
                    <TextInput
                      style={styles.input}
                      value={titleInput}
                      onChangeText={setTitleInput}
                      placeholder="Название"
                      placeholderTextColor={colors.textDim}
                    />
                    <Text style={styles.label}>Описание</Text>
                    <TextInput
                      style={styles.input}
                      value={descInput}
                      onChangeText={setDescInput}
                      placeholder="Описание (необязательно)"
                      placeholderTextColor={colors.textDim}
                      multiline
                    />
                    <Text style={styles.label}>Теги</Text>
                    {tagsInput.length > 0 && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                        {tagsInput.map((tag) => (
                          <Pressable
                            key={tag}
                            onPress={() => setTagsInput((prev) => prev.filter((t) => t !== tag))}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              backgroundColor: colors.primarySurface,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 8,
                            }}
                          >
                            <Text style={{ fontSize: 12, color: colors.text }}>#{tag}</Text>
                            <Ionicons name="close" size={12} color={colors.textMuted} />
                          </Pressable>
                        ))}
                      </View>
                    )}
                    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        value={newTagText}
                        onChangeText={setNewTagText}
                        onSubmitEditing={handleAddTag}
                        placeholder="Добавить тег (например: DevOps)"
                        placeholderTextColor={colors.textDim}
                        maxLength={32}
                      />
                      <Pressable
                        onPress={handleAddTag}
                        style={{
                          backgroundColor: colors.surfaceAlt,
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          borderRadius: 10,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>+</Text>
                      </Pressable>
                    </View>
                    {conversation.type === "channel" && (
                      <View style={styles.switchesWrap}>
                        <View style={styles.switchRow}>
                          <Text style={styles.switchLabel}>Только авторы публикуют посты</Text>
                          <Switch
                            value={isBroadcastInput}
                            onValueChange={setIsBroadcastInput}
                            trackColor={{ false: colors.surfaceAlt, true: colors.primary }}
                          />
                        </View>
                        <View style={styles.switchRow}>
                          <Text style={styles.switchLabel}>Публичный канал (в каталоге)</Text>
                          <Switch
                            value={isPublicInput}
                            onValueChange={setIsPublicInput}
                            trackColor={{ false: colors.surfaceAlt, true: colors.primary }}
                          />
                        </View>
                        <View style={styles.switchRow}>
                          <Text style={styles.switchLabel}>Обсуждения под постами</Text>
                          <Switch
                            value={commentsEnabledInput}
                            onValueChange={setCommentsEnabledInput}
                            trackColor={{ false: colors.surfaceAlt, true: colors.primary }}
                          />
                        </View>
                      </View>
                    )}
                    <Pressable
                      style={({ pressed }) => [
                        styles.saveBtn,
                        (!titleInput.trim() || savingInfo) && { opacity: 0.5 },
                        pressed && { opacity: 0.72 },
                      ]}
                      disabled={!titleInput.trim() || savingInfo}
                      onPress={() => void handleSaveConversation()}
                    >
                      <Text style={styles.saveBtnText}>
                        {savingInfo ? "Сохранение..." : "Сохранить изменения"}
                      </Text>
                    </Pressable>
                  </View>
                )}

                <View style={styles.actionsSection}>
                  <Pressable
                    style={({ pressed }) => [styles.actionRow, pressed && { opacity: 0.72 }]}
                    disabled={prefBusy}
                    onPress={() => void handleToggleMute()}
                  >
                    <Ionicons
                      name={muted ? "notifications-outline" : "notifications-off-outline"}
                      size={19}
                      color={colors.text}
                    />
                    <Text style={styles.actionText}>
                      {muted ? "Включить уведомления" : "Отключить уведомления на 8 ч"}
                    </Text>
                  </Pressable>

                  {conversation.type !== "meeting" && (
                    <Pressable
                      style={({ pressed }) => [styles.actionRow, pressed && { opacity: 0.72 }]}
                      disabled={prefBusy}
                      onPress={() => void handleToggleArchive()}
                    >
                      <Ionicons name="archive-outline" size={19} color={colors.text} />
                      <Text style={styles.actionText}>
                        {conversation.isArchived ? "Убрать из архива" : "Переместить в архив"}
                      </Text>
                    </Pressable>
                  )}

                  {canLeave && (
                    <Pressable
                      style={({ pressed }) => [styles.actionRow, pressed && { opacity: 0.72 }]}
                      disabled={leaving}
                      onPress={handleLeave}
                    >
                      <Ionicons name="exit-outline" size={19} color={colors.danger} />
                      <Text style={[styles.actionText, { color: colors.danger }]}>
                        {leaving
                          ? "Выход..."
                          : conversation.type === "channel"
                            ? "Отписаться от канала"
                            : "Покинуть группу"}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </ScrollView>
          ) : loadingTab ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : tab === "members" ? (
            <FlatList
              data={members}
              keyExtractor={(item) => item.userId}
              style={{ maxHeight: 380 }}
              ListEmptyComponent={<Text style={styles.emptyText}>Участников не найдено</Text>}
              renderItem={({ item }) => {
                const muteLabel = formatChatMuteLabel(item.chatMutedUntil);
                const canMuteTarget = canModerate && !isTargetProtectedFromMute(item);
                const canManageTarget =
                  canManage &&
                  (item.role !== "owner" || canManageOwners) &&
                  (item.userId !== currentUserId || canManageOwners);
                const showActions = canMuteTarget || canManageTarget;
                const busy = memberBusyId === item.userId;

                return (
                  <View style={styles.memberRow}>
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={item.displayName}
                      avatarUrl={item.avatarUrl}
                      size={38}
                      fontSize={13}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.memberNameLine}>
                        <Text style={styles.itemTitle} numberOfLines={1}>
                          {item.displayName}
                          {item.userId === currentUserId ? " (Вы)" : ""}
                        </Text>
                        <View
                          style={[
                            styles.roleBadge,
                            item.role === "owner" && styles.roleBadgeOwner,
                            item.role === "moderator" && styles.roleBadgeMod,
                            item.role === "admin" && styles.roleBadgeAdmin,
                          ]}
                        >
                          <Text
                            style={[
                              styles.roleBadgeText,
                              item.role === "owner" && { color: colors.warningText },
                              item.role === "moderator" && { color: colors.infoText },
                              item.role === "admin" && { color: colors.successText },
                            ]}
                          >
                            {MEMBER_ROLE_LABELS[item.role] ?? item.role}
                          </Text>
                        </View>
                      </View>
                      {Boolean(item.email) && (
                        <Text style={styles.itemSub} numberOfLines={1}>
                          {item.email}
                        </Text>
                      )}
                      {Boolean(muteLabel) && (
                        <View style={styles.muteBadgeRow}>
                          <Ionicons name="volume-mute-outline" size={12} color={colors.dangerText} />
                          <Text style={styles.muteBadgeText}>{muteLabel}</Text>
                        </View>
                      )}
                    </View>
                    {showActions && (
                      <Pressable
                        hitSlop={8}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.memberActionBtn,
                          pressed && { opacity: 0.72 },
                        ]}
                        onPress={() => setMemberActionTarget(item)}
                      >
                        {busy ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Ionicons name="ellipsis-horizontal" size={18} color={colors.textMuted} />
                        )}
                      </Pressable>
                    )}
                  </View>
                );
              }}
            />
          ) : tab === "media" ? (
            <FlatList
              data={mediaItems}
              keyExtractor={(item) => item.id}
              numColumns={3}
              style={{ maxHeight: 360 }}
              ListEmptyComponent={<Text style={styles.emptyText}>Медиафайлов пока нет</Text>}
              renderItem={({ item }) => {
                const url = buildAuthAssetUrl(serverUrl, item.url, token);
                return (
                  <Pressable
                    style={({ pressed }) => [styles.mediaTile, pressed && { opacity: 0.72 }]}
                    onPress={() => {
                      if (item.kind === "image") {
                        onOpenImageLightbox(url, item.fileName);
                      } else {
                        void Linking.openURL(url).catch(() => {});
                      }
                    }}
                  >
                    {item.kind === "image" ? (
                      <Image source={{ uri: url }} style={styles.mediaImg} resizeMode="cover" />
                    ) : (
                      <View style={styles.videoTile}>
                        <Ionicons name="videocam" size={24} color={colors.text} />
                      </View>
                    )}
                  </Pressable>
                );
              }}
            />
          ) : tab === "files" ? (
            <FlatList
              data={fileItems}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 360 }}
              ListEmptyComponent={<Text style={styles.emptyText}>Файлов пока нет</Text>}
              renderItem={({ item }) => (
                <Pressable
                  style={({ pressed }) => [styles.itemRow, pressed && { opacity: 0.72 }]}
                  onPress={() => {
                    const url = buildAuthAssetUrl(serverUrl, item.url, token);
                    void Linking.openURL(url).catch(() => {});
                  }}
                >
                  <Ionicons
                    name={item.kind === "audio" ? "mic-outline" : "document-outline"}
                    size={20}
                    color={colors.primary}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {item.fileName}
                    </Text>
                    <Text style={styles.itemSub}>
                      {item.senderName} · {formatFileSize(item.sizeBytes)} ·{" "}
                      {formatShortDateTime(item.createdAt)}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    style={({ pressed }) => [styles.jumpChip, pressed && { opacity: 0.72 }]}
                    onPress={() => {
                      onClose();
                      onJumpToMessage(item.messageId);
                    }}
                  >
                    <Text style={styles.jumpChipText}>К сообщ.</Text>
                  </Pressable>
                </Pressable>
              )}
            />
          ) : (
            <FlatList
              data={linkItems}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 360 }}
              ListEmptyComponent={<Text style={styles.emptyText}>Ссылок пока нет</Text>}
              renderItem={({ item }) => {
                const primaryUrl = item.urls[0] || "";
                const previewTitle = item.linkPreviews[0]?.title;
                return (
                  <Pressable
                    style={({ pressed }) => [styles.itemRow, pressed && { opacity: 0.72 }]}
                    onPress={() => {
                      if (/^https?:\/\//i.test(primaryUrl)) {
                        void Linking.openURL(primaryUrl).catch(() => {});
                      }
                    }}
                  >
                    <Ionicons name="link-outline" size={20} color={colors.primary} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>
                        {previewTitle || primaryUrl}
                      </Text>
                      <Text style={styles.itemSub} numberOfLines={1}>
                        {primaryUrl}
                      </Text>
                      <Text style={styles.itemSub}>
                        {item.senderName} · {formatShortDateTime(item.createdAt)}
                      </Text>
                    </View>
                    <Pressable
                      hitSlop={8}
                      style={({ pressed }) => [styles.jumpChip, pressed && { opacity: 0.72 }]}
                      onPress={() => {
                        onClose();
                        onJumpToMessage(item.messageId);
                      }}
                    >
                      <Text style={styles.jumpChipText}>К сообщ.</Text>
                    </Pressable>
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </View>

      {/* Действия с участником (роль, мут в чате, удаление) */}
      <Modal
        visible={Boolean(memberActionTarget)}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setMemberActionTarget(null)}
      >
        <Pressable style={styles.subBackdrop} onPress={() => setMemberActionTarget(null)}>
          {memberActionTarget && (
            <Pressable
              style={[styles.subCard, { paddingBottom: Math.max(insets.bottom, 16) }]}
              onPress={(e) => e.stopPropagation()}
            >
              <View style={styles.header}>
                <Text style={styles.headerTitle} numberOfLines={1}>
                  {memberActionTarget.displayName}
                </Text>
                <Pressable onPress={() => setMemberActionTarget(null)}>
                  <Ionicons name="close" size={22} color={colors.textMuted} />
                </Pressable>
              </View>

              <ScrollView style={{ maxHeight: 380 }}>
                {canManage &&
                  (memberActionTarget.role !== "owner" || canManageOwners) && (
                    <View style={styles.subSection}>
                      <Text style={styles.label}>Роль в чате</Text>
                      {(
                        [
                          ...(canManageOwners ? (["owner"] as const) : []),
                          "admin",
                          "moderator",
                          "member",
                          "readonly",
                        ] as MemberRole[]
                      ).map((roleOption) => {
                        const isCurrent = memberActionTarget.role === roleOption;
                        return (
                          <Pressable
                            key={roleOption}
                            disabled={Boolean(memberBusyId) || isCurrent}
                            style={({ pressed }) => [
                              styles.subActionRow,
                              isCurrent && { backgroundColor: colors.primarySurface },
                              pressed && { opacity: 0.72 },
                            ]}
                            onPress={() =>
                              void handleChangeMemberRole(memberActionTarget, roleOption)
                            }
                          >
                            <Text
                              style={[
                                styles.subActionText,
                                isCurrent && { color: colors.primary, fontWeight: "700" },
                              ]}
                            >
                              {MEMBER_ROLE_LABELS[roleOption]}
                            </Text>
                            {isCurrent && (
                              <Ionicons name="checkmark" size={18} color={colors.primary} />
                            )}
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                {canModerate && !isTargetProtectedFromMute(memberActionTarget) && (
                  <View style={styles.subSection}>
                    <Text style={styles.label}>Ограничение отправки сообщений (мут)</Text>
                    {isChatMuteActive(memberActionTarget.chatMutedUntil) && (
                      <Pressable
                        disabled={Boolean(memberBusyId)}
                        style={({ pressed }) => [styles.subActionRow, pressed && { opacity: 0.72 }]}
                        onPress={() =>
                          void handleMuteMember(memberActionTarget, { unmute: true })
                        }
                      >
                        <Text style={[styles.subActionText, { color: colors.successText }]}>
                          Снять мут
                        </Text>
                      </Pressable>
                    )}
                    {[
                      { label: "15 минут", body: { durationMinutes: 15 } },
                      { label: "1 час", body: { durationMinutes: 60 } },
                      { label: "24 часа", body: { durationMinutes: 1440 } },
                      { label: "Навсегда", body: { forever: true } },
                    ].map((opt) => (
                      <Pressable
                        key={opt.label}
                        disabled={Boolean(memberBusyId)}
                        style={({ pressed }) => [styles.subActionRow, pressed && { opacity: 0.72 }]}
                        onPress={() => void handleMuteMember(memberActionTarget, opt.body)}
                      >
                        <Text style={styles.subActionText}>Мут: {opt.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}

                {canManage &&
                  memberActionTarget.userId !== currentUserId &&
                  (memberActionTarget.role !== "owner" || canManageOwners) && (
                    <View style={styles.subSection}>
                      <Pressable
                        disabled={Boolean(memberBusyId)}
                        style={({ pressed }) => [styles.subActionRow, pressed && { opacity: 0.72 }]}
                        onPress={() => handleRemoveMember(memberActionTarget)}
                      >
                        <Text style={[styles.subActionText, { color: colors.danger }]}>
                          Удалить из чата
                        </Text>
                      </Pressable>
                    </View>
                  )}
              </ScrollView>
            </Pressable>
          )}
        </Pressable>
      </Modal>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    card: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 16,
      maxHeight: "88%",
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
      gap: 8,
    },
    headerTitle: { color: colors.text, fontSize: 17, fontWeight: "700", flex: 1 },
    tabsRow: {
      flexDirection: "row",
      backgroundColor: colors.bg,
      borderRadius: 10,
      padding: 3,
      marginBottom: 12,
    },
    tabBtn: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 7,
      paddingHorizontal: 2,
      borderRadius: 8,
    },
    tabBtnActive: { backgroundColor: colors.surfaceAlt },
    tabText: { color: colors.textMuted, fontSize: 11, fontWeight: "500" },
    tabTextActive: { color: colors.text, fontWeight: "700" },
    errBanner: {
      backgroundColor: colors.dangerSurface,
      borderRadius: 8,
      padding: 8,
      marginBottom: 8,
    },
    errText: { color: colors.dangerText, fontSize: 12 },
    infoBody: { gap: 14 },
    profileRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { color: "#fff", fontSize: 18, fontWeight: "700" },
    convTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
    convSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    convDesc: { color: colors.text, fontSize: 12.5, marginTop: 4 },
    editSection: {
      gap: 8,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
    },
    label: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    input: {
      backgroundColor: colors.surfaceAlt,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 13.5,
    },
    switchesWrap: {
      gap: 6,
      marginTop: 2,
    },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingVertical: 2,
    },
    switchLabel: {
      flex: 1,
      color: colors.text,
      fontSize: 13,
    },
    saveBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 10,
      alignItems: "center",
      marginTop: 2,
    },
    saveBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
    actionsSection: {
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
      paddingTop: 6,
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 11,
    },
    actionText: { color: colors.text, fontSize: 14, fontWeight: "500" },
    center: { paddingVertical: 40, alignItems: "center" },
    emptyText: {
      color: colors.textMuted,
      fontSize: 13,
      textAlign: "center",
      paddingVertical: 32,
    },
    memberRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 9,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    memberNameLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexWrap: "wrap",
    },
    roleBadge: {
      backgroundColor: colors.chipBg,
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    roleBadgeOwner: { backgroundColor: colors.warningSurface },
    roleBadgeMod: { backgroundColor: colors.infoSurface },
    roleBadgeAdmin: { backgroundColor: colors.successSurface },
    roleBadgeText: {
      color: colors.textMuted,
      fontSize: 10,
      fontWeight: "700",
    },
    muteBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 3,
    },
    muteBadgeText: {
      color: colors.dangerText,
      fontSize: 11,
      fontWeight: "600",
    },
    memberActionBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    mediaTile: {
      width: "32%",
      aspectRatio: 1,
      margin: "0.66%",
      borderRadius: 8,
      overflow: "hidden",
      backgroundColor: colors.surfaceAlt,
    },
    mediaImg: { width: "100%", height: "100%" },
    videoTile: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    itemRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    itemTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
    itemSub: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
    jumpChip: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    jumpChipText: { color: colors.primary, fontSize: 11, fontWeight: "600" },
    subBackdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    subCard: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 16,
      maxHeight: "75%",
    },
    subSection: {
      gap: 4,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    subActionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingVertical: 10,
      borderRadius: 10,
    },
    subActionText: {
      color: colors.text,
      fontSize: 14,
      fontWeight: "500",
    },
  });
