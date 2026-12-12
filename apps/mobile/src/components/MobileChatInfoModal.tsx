import Ionicons from "@expo/vector-icons/Ionicons";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { buildAuthAssetUrl, mobileApi } from "../api";
import { formatFileSize, isConversationMuted } from "../chatUtils";
import { formatShortDateTime, useAppTheme } from "../theme";
import type {
  ConversationAttachmentItemDTO,
  ConversationLinkItemDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  MemberRole,
  UserRole,
} from "../types";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  formatChatMuteShort,
  isMuteActive,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SegmentedTabs,
  SwitchRow,
} from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

type InfoTab = "info" | "members" | "media" | "files" | "links";
const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Владелец",
  admin: "Админ",
  moderator: "Модератор",
  member: "Участник",
  readonly: "Только чтение",
};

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
  const { colors } = useAppTheme();
  const s = useStyles();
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
  const [memberTarget, setMemberTarget] = useState<ConversationMemberDTO | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [mediaItems, setMediaItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [fileItems, setFileItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [linkItems, setLinkItems] = useState<ConversationLinkItemDTO[]>([]);
  const [loadingTab, setLoadingTab] = useState(false);

  const supportsMembers = conversation.type === "group" || conversation.type === "channel";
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
  const canLeave = supportsMembers && conversation.myRole !== null;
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
    if (!visible) setMemberTarget(null);
  }, [
    conversation.title,
    conversation.description,
    conversation.tags,
    conversation.isBroadcast,
    conversation.isPublic,
    conversation.commentsEnabled,
    visible,
  ]);

  useEffect(() => {
    if (!supportsMembers && tab === "members") setTab("info");
  }, [supportsMembers, tab]);

  const loadTab = useCallback(
    async (targetTab: InfoTab) => {
      if (targetTab === "info") return;
      setLoadingTab(true);
      setError(null);
      try {
        if (targetTab === "members") {
          setMembers(
            (await mobileApi.listConversationMembers(serverUrl, token, conversation.id)).members,
          );
        } else {
          const res = await mobileApi.listConversationAttachments(
            serverUrl,
            token,
            conversation.id,
            { kind: targetTab, limit: 50 },
          );
          if (res.kind === "media") setMediaItems(res.items);
          else if (res.kind === "files") setFileItems(res.items);
          else if (res.kind === "links") setLinkItems(res.items);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : targetTab === "members"
              ? "Не удалось загрузить участников"
              : "Не удалось загрузить вложения",
        );
      } finally {
        setLoadingTab(false);
      }
    },
    [conversation.id, serverUrl, token],
  );

  useEffect(() => {
    if (visible && tab !== "info") void loadTab(tab);
  }, [visible, tab, loadTab]);

  const cleanTag = (raw: string) => raw.trim().replace(/^#+/, "").trim().slice(0, 32);
  const addTag = () => {
    const clean = cleanTag(newTagText);
    if (!clean) return;
    setTagsInput((p) =>
      p.length >= 20 || p.some((t) => t.toLowerCase() === clean.toLowerCase()) ? p : [...p, clean],
    );
    setNewTagText("");
  };

  const handlePickAvatar = async () => {
    setAvatarBusy(true);
    setError(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return setError("Нет доступа к галерее для выбора аватара");
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const a = picked.assets[0];
      const mime = a.mimeType || "image/jpeg";
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const res = await mobileApi.uploadConversationAvatar(serverUrl, token, conversation.id, {
        uri: a.uri,
        name: a.fileName || `conv-avatar.${ext}`,
        type: mime,
      });
      onConversationUpdated?.(res.conversation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleDeleteAvatar = async () => {
    setAvatarBusy(true);
    setError(null);
    try {
      onConversationUpdated?.(
        (await mobileApi.deleteConversationAvatar(serverUrl, token, conversation.id)).conversation,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleSaveConv = async () => {
    const cleanTitle = titleInput.trim();
    if (!cleanTitle || savingInfo) return;
    const extra = cleanTag(newTagText);
    const finalTags =
      extra && !tagsInput.some((t) => t.toLowerCase() === extra.toLowerCase())
        ? [...tagsInput, extra]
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

  const updatePref = async (
    patch: { mutedUntil?: string | null; isArchived?: boolean },
    errMsg: string,
  ) => {
    if (prefBusy) return;
    setPrefBusy(true);
    setError(null);
    try {
      const res = await mobileApi.updateConversationPreferences(
        serverUrl,
        token,
        conversation.id,
        patch,
      );
      onConversationUpdated?.({
        ...conversation,
        mutedUntil: res.preferences.mutedUntil,
        isArchived: res.preferences.isArchived,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : errMsg);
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
          onPress: () =>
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
            })(),
        },
      ],
    );
  };

  const isMuteProtected = useCallback(
    (m: ConversationMemberDTO) =>
      m.userId === currentUserId ||
      m.userRole === "admin" ||
      m.role === "owner" ||
      m.role === "admin" ||
      (conversation.myRole === "moderator" &&
        currentUserRole !== "admin" &&
        m.role === "moderator"),
    [conversation.myRole, currentUserId, currentUserRole],
  );

  const changeRole = useCallback(
    async (m: ConversationMemberDTO, role: MemberRole) => {
      if (memberBusyId) return;
      setMemberBusyId(m.userId);
      setError(null);
      try {
        await mobileApi.updateConversationMemberRole(
          serverUrl,
          token,
          conversation.id,
          m.userId,
          role,
        );
        setMembers((p) => p.map((x) => (x.userId === m.userId ? { ...x, role } : x)));
        if (m.userId === currentUserId) onConversationUpdated?.({ ...conversation, myRole: role });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось изменить роль участника");
      } finally {
        setMemberBusyId(null);
      }
    },
    [conversation, currentUserId, memberBusyId, onConversationUpdated, serverUrl, token],
  );

  const muteMember = useCallback(
    async (
      m: ConversationMemberDTO,
      body: { durationMinutes?: number; forever?: boolean; unmute?: boolean },
    ) => {
      if (memberBusyId) return;
      setMemberBusyId(m.userId);
      setError(null);
      try {
        const res = await mobileApi.muteConversationMember(
          serverUrl,
          token,
          conversation.id,
          m.userId,
          body,
        );
        setMembers((p) =>
          p.map((x) => (x.userId === m.userId ? { ...x, chatMutedUntil: res.chatMutedUntil } : x)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось обновить ограничение");
      } finally {
        setMemberBusyId(null);
      }
    },
    [conversation.id, memberBusyId, serverUrl, token],
  );

  const removeMember = useCallback(
    (m: ConversationMemberDTO) =>
      Alert.alert("Удалить участника?", `Исключить ${m.displayName} из чата?`, [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: () =>
            void (async () => {
              setMemberBusyId(m.userId);
              setError(null);
              try {
                await mobileApi.removeConversationMember(
                  serverUrl,
                  token,
                  conversation.id,
                  m.userId,
                );
                setMembers((p) => p.filter((x) => x.userId !== m.userId));
                onConversationUpdated?.({
                  ...conversation,
                  memberCount: Math.max(0, conversation.memberCount - 1),
                });
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось удалить участника");
              } finally {
                setMemberBusyId(null);
              }
            })(),
        },
      ]),
    [conversation, onConversationUpdated, serverUrl, token],
  );

  const memberSheetItems = useMemo<ActionSheetItem[]>(() => {
    if (!memberTarget) return [];
    const items: ActionSheetItem[] = [];
    if (canManage && (memberTarget.role !== "owner" || canManageOwners)) {
      const roles: MemberRole[] = [
        ...(canManageOwners ? (["owner"] as const) : []),
        "admin",
        "moderator",
        "member",
        "readonly",
      ];
      for (const r of roles) {
        const cur = memberTarget.role === r;
        items.push({
          key: `role-${r}`,
          label: `Роль: ${ROLE_LABELS[r]}`,
          icon: cur ? "checkmark-circle" : "shield-outline",
          tone: cur ? "primary" : "default",
          disabled: Boolean(memberBusyId) || cur,
          onPress: () => void changeRole(memberTarget, r),
        });
      }
    }
    if (canModerate && !isMuteProtected(memberTarget)) {
      if (isMuteActive(memberTarget.chatMutedUntil)) {
        items.push({
          key: "unmute",
          label: "Снять мут",
          icon: "volume-high-outline",
          tone: "primary",
          onPress: () => void muteMember(memberTarget, { unmute: true }),
        });
      }
      for (const opt of [
        { k: "15m", label: "Мут: 15 минут", body: { durationMinutes: 15 } },
        { k: "1h", label: "Мут: 1 час", body: { durationMinutes: 60 } },
        { k: "24h", label: "Мут: 24 часа", body: { durationMinutes: 1440 } },
        { k: "inf", label: "Мут: Навсегда", body: { forever: true } },
      ]) {
        items.push({
          key: `mute-${opt.k}`,
          label: opt.label,
          icon: "volume-mute-outline",
          onPress: () => void muteMember(memberTarget, opt.body),
        });
      }
    }
    if (
      canManage &&
      memberTarget.userId !== currentUserId &&
      (memberTarget.role !== "owner" || canManageOwners)
    ) {
      items.push({
        key: "kick",
        label: "Удалить из чата",
        icon: "person-remove-outline",
        tone: "danger",
        onPress: () => removeMember(memberTarget),
      });
    }
    return items;
  }, [
    memberTarget,
    canManage,
    canManageOwners,
    canModerate,
    memberBusyId,
    currentUserId,
    changeRole,
    isMuteProtected,
    muteMember,
    removeMember,
  ]);

  const tabOptions = [
    { id: "info" as const, label: "Инфо" },
    ...(supportsMembers ? [{ id: "members" as const, label: "Участники" }] : []),
    { id: "media" as const, label: "Медиа" },
    { id: "files" as const, label: "Файлы" },
    { id: "links" as const, label: "Ссылки" },
  ];

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Информация о чате"
      maxHeight="88%"
      contentStyle={s.sheetContent}
      overlay={
        <ActionSheet
          visible={Boolean(memberTarget)}
          onClose={() => setMemberTarget(null)}
          title={memberTarget?.displayName}
          subtitle={memberTarget ? ROLE_LABELS[memberTarget.role] : undefined}
          items={memberSheetItems}
        />
      }
    >
      <SegmentedTabs options={tabOptions} value={tab} onChange={setTab} />
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {tab === "info" ? (
        <ScrollView style={{ maxHeight: 450 }} showsVerticalScrollIndicator={false}>
          <View style={s.infoBody}>
            <View style={s.profileRow}>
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
                <Text style={s.convTitle}>{conversation.title}</Text>
                <Text style={s.convSub}>
                  {conversation.type === "dm"
                    ? "Личный чат"
                    : `${conversation.type === "channel" ? "Канал" : "Группа"} · ${conversation.memberCount} участн.`}
                </Text>
                {conversation.description ? (
                  <Text style={s.convDesc}>{conversation.description}</Text>
                ) : null}
                {Array.isArray(conversation.tags) && conversation.tags.length > 0 ? (
                  <View style={s.tagsRow}>
                    {conversation.tags.map((t) => (
                      <View key={t} style={s.tagBadge}>
                        <Text style={s.tagBadgeText}>#{t}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </View>

            {canManage ? (
              <View style={s.editBox}>
                <View style={s.rowGap}>
                  <Btn
                    label={
                      avatarBusy
                        ? "Загрузка..."
                        : conversation.avatarUrl
                          ? "Сменить аватарку"
                          : "Загрузить аватарку"
                    }
                    disabled={avatarBusy}
                    onPress={() => void handlePickAvatar()}
                    style={{ flex: 1 }}
                  />
                  {conversation.avatarUrl ? (
                    <Btn
                      label="Удалить"
                      variant="danger"
                      disabled={avatarBusy}
                      onPress={() => void handleDeleteAvatar()}
                    />
                  ) : null}
                </View>
                <FormField
                  label="Название"
                  value={titleInput}
                  onChangeText={setTitleInput}
                  placeholder="Название"
                />
                <FormField
                  label="Описание"
                  value={descInput}
                  onChangeText={setDescInput}
                  placeholder="Описание (необязательно)"
                  multiline
                />
                <Text style={s.fieldLabel}>Теги</Text>
                {tagsInput.length > 0 ? (
                  <View style={s.tagsRow}>
                    {tagsInput.map((tag) => (
                      <Pressable
                        key={tag}
                        onPress={() => setTagsInput((p) => p.filter((t) => t !== tag))}
                        style={s.tagChip}
                      >
                        <Text style={s.tagChipText}>#{tag}</Text>
                        <Ionicons name="close" size={12} color={colors.textMuted} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <View style={s.rowGap}>
                  <FormField
                    containerStyle={{ flex: 1 }}
                    value={newTagText}
                    onChangeText={setNewTagText}
                    onSubmitEditing={addTag}
                    placeholder="Добавить тег (например: DevOps)"
                    maxLength={32}
                  />
                  <Btn label="+" variant="secondary" onPress={addTag} />
                </View>
                {conversation.type === "channel" ? (
                  <View>
                    <SwitchRow
                      label="Только авторы публикуют посты"
                      value={isBroadcastInput}
                      onValueChange={setIsBroadcastInput}
                    />
                    <SwitchRow
                      label="Публичный канал (в каталоге)"
                      value={isPublicInput}
                      onValueChange={setIsPublicInput}
                    />
                    <SwitchRow
                      label="Обсуждения под постами"
                      value={commentsEnabledInput}
                      onValueChange={setCommentsEnabledInput}
                    />
                  </View>
                ) : null}
                <Btn
                  label={savingInfo ? "Сохранение..." : "Сохранить изменения"}
                  loading={savingInfo}
                  disabled={!titleInput.trim()}
                  onPress={() => void handleSaveConv()}
                />
              </View>
            ) : null}

            <View style={s.actionsBox}>
              <Pressable
                style={({ pressed }) => [s.actionRow, pressed && { opacity: 0.72 }]}
                disabled={prefBusy}
                onPress={() =>
                  void updatePref(
                    {
                      mutedUntil: muted ? null : new Date(Date.now() + 8 * 3600_000).toISOString(),
                    },
                    "Не удалось обновить уведомления",
                  )
                }
              >
                <Ionicons
                  name={muted ? "notifications-outline" : "notifications-off-outline"}
                  size={19}
                  color={colors.text}
                />
                <Text style={s.actionText}>
                  {muted ? "Включить уведомления" : "Отключить уведомления на 8 ч"}
                </Text>
              </Pressable>
              {conversation.type !== "meeting" ? (
                <Pressable
                  style={({ pressed }) => [s.actionRow, pressed && { opacity: 0.72 }]}
                  disabled={prefBusy}
                  onPress={() =>
                    void updatePref(
                      { isArchived: !conversation.isArchived },
                      "Не удалось обновить архив",
                    )
                  }
                >
                  <Ionicons name="archive-outline" size={19} color={colors.text} />
                  <Text style={s.actionText}>
                    {conversation.isArchived ? "Убрать из архива" : "Переместить в архив"}
                  </Text>
                </Pressable>
              ) : null}
              {canLeave ? (
                <Pressable
                  style={({ pressed }) => [s.actionRow, pressed && { opacity: 0.72 }]}
                  disabled={leaving}
                  onPress={handleLeave}
                >
                  <Ionicons name="exit-outline" size={19} color={colors.danger} />
                  <Text style={[s.actionText, { color: colors.danger }]}>
                    {leaving
                      ? "Выход..."
                      : conversation.type === "channel"
                        ? "Отписаться от канала"
                        : "Покинуть группу"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </ScrollView>
      ) : loadingTab ? (
        <View style={s.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : tab === "members" ? (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={members}
          keyExtractor={(i) => i.userId}
          style={s.tabList}
          ListEmptyComponent={<EmptyState icon="people-outline" title="Участников не найдено" />}
          renderItem={({ item }) => {
            const muteLabel = formatChatMuteShort(item.chatMutedUntil);
            const showActions =
              (canModerate && !isMuteProtected(item)) ||
              (canManage &&
                (item.role !== "owner" || canManageOwners) &&
                (item.userId !== currentUserId || canManageOwners));
            const busy = memberBusyId === item.userId;
            return (
              <View style={s.memberRow}>
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={item.displayName}
                  avatarUrl={item.avatarUrl}
                  size={38}
                  fontSize={13}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={s.memberNameLine}>
                    <Text style={s.itemTitle} numberOfLines={1}>
                      {item.displayName}
                      {item.userId === currentUserId ? " (Вы)" : ""}
                    </Text>
                    <View style={s.roleBadge}>
                      <Text style={s.roleBadgeText}>{ROLE_LABELS[item.role] ?? item.role}</Text>
                    </View>
                  </View>
                  {item.email ? (
                    <Text style={s.itemSub} numberOfLines={1}>
                      {item.email}
                    </Text>
                  ) : null}
                  {muteLabel ? (
                    <View style={s.muteRow}>
                      <Ionicons name="volume-mute-outline" size={12} color={colors.dangerText} />
                      <Text style={s.muteText}>{muteLabel}</Text>
                    </View>
                  ) : null}
                </View>
                {showActions ? (
                  <Pressable
                    hitSlop={8}
                    disabled={busy}
                    onPress={() => setMemberTarget(item)}
                    style={({ pressed }) => [s.actionBtn, pressed && { opacity: 0.72 }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Ionicons name="ellipsis-horizontal" size={18} color={colors.textMuted} />
                    )}
                  </Pressable>
                ) : null}
              </View>
            );
          }}
        />
      ) : tab === "media" ? (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={mediaItems}
          keyExtractor={(i) => i.id}
          numColumns={3}
          style={s.tabList}
          ListEmptyComponent={<EmptyState icon="images-outline" title="Медиафайлов пока нет" />}
          renderItem={({ item }) => {
            const url = buildAuthAssetUrl(serverUrl, item.url, token);
            return (
              <Pressable
                style={({ pressed }) => [s.mediaTile, pressed && { opacity: 0.72 }]}
                onPress={() =>
                  item.kind === "image"
                    ? onOpenImageLightbox(url, item.fileName)
                    : void Linking.openURL(url).catch(() => {})
                }
              >
                {item.kind === "image" ? (
                  <Image
                    source={{ uri: url }}
                    style={s.mediaImg}
                    resizeMode="cover"
                    resizeMethod="resize"
                  />
                ) : (
                  <View style={s.videoTile}>
                    <Ionicons name="videocam" size={24} color={colors.text} />
                  </View>
                )}
              </Pressable>
            );
          }}
        />
      ) : tab === "files" ? (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={fileItems}
          keyExtractor={(i) => i.id}
          style={s.tabList}
          ListEmptyComponent={<EmptyState icon="document-outline" title="Файлов пока нет" />}
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [s.itemRow, pressed && { opacity: 0.72 }]}
              onPress={() =>
                void Linking.openURL(buildAuthAssetUrl(serverUrl, item.url, token)).catch(() => {})
              }
            >
              <Ionicons
                name={item.kind === "audio" ? "mic-outline" : "document-outline"}
                size={20}
                color={colors.primary}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.itemTitle} numberOfLines={1}>
                  {item.fileName}
                </Text>
                <Text style={s.itemSub}>
                  {item.senderName} · {formatFileSize(item.sizeBytes)} ·{" "}
                  {formatShortDateTime(item.createdAt)}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                style={({ pressed }) => [s.jumpChip, pressed && { opacity: 0.72 }]}
                onPress={() => {
                  onClose();
                  onJumpToMessage(item.messageId);
                }}
              >
                <Text style={s.jumpText}>К сообщ.</Text>
              </Pressable>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={linkItems}
          keyExtractor={(i) => i.id}
          style={s.tabList}
          ListEmptyComponent={<EmptyState icon="link-outline" title="Ссылок пока нет" />}
          renderItem={({ item }) => {
            const url = item.urls[0] || "";
            return (
              <Pressable
                style={({ pressed }) => [s.itemRow, pressed && { opacity: 0.72 }]}
                onPress={() => {
                  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => {});
                }}
              >
                <Ionicons name="link-outline" size={20} color={colors.primary} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.itemTitle} numberOfLines={1}>
                    {item.linkPreviews[0]?.title || url}
                  </Text>
                  <Text style={s.itemSub} numberOfLines={1}>
                    {url}
                  </Text>
                  <Text style={s.itemSub}>
                    {item.senderName} · {formatShortDateTime(item.createdAt)}
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  style={({ pressed }) => [s.jumpChip, pressed && { opacity: 0.72 }]}
                  onPress={() => {
                    onClose();
                    onJumpToMessage(item.messageId);
                  }}
                >
                  <Text style={s.jumpText}>К сообщ.</Text>
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  sheetContent: { gap: 10, paddingBottom: 18 },
  center: { paddingVertical: 40, alignItems: "center" },
  tabList: { maxHeight: 380 },
  infoBody: { gap: 14, paddingBottom: 8 },
  profileRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  convTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
  convSub: { color: colors.textMuted, fontSize: 12.5, marginTop: 2 },
  convDesc: { color: colors.textMuted, fontSize: 13, marginTop: 4 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  tagBadge: {
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  tagBadgeText: { fontSize: 11, color: colors.textMuted },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.primarySurface,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  tagChipText: { fontSize: 12, color: colors.text },
  editBox: {
    gap: 9,
    backgroundColor: colors.inputBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
  },
  rowGap: { flexDirection: "row", gap: 8, alignItems: "center" },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  actionsBox: {
    backgroundColor: colors.inputBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    overflow: "hidden",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  actionText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  memberNameLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  roleBadge: {
    backgroundColor: colors.surfaceHover,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  roleBadgeText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "700" },
  muteRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  muteText: { color: colors.dangerText, fontSize: 11, fontWeight: "600" },
  actionBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaTile: { flex: 1 / 3, aspectRatio: 1, padding: 2 },
  mediaImg: { flex: 1, borderRadius: 8, backgroundColor: colors.inputBg },
  videoTile: {
    flex: 1,
    borderRadius: 8,
    backgroundColor: colors.inputBg,
    alignItems: "center",
    justifyContent: "center",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  itemTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  itemSub: { color: colors.textMuted, fontSize: 11.5 },
  jumpChip: {
    backgroundColor: colors.primarySurface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  jumpText: { color: colors.primaryText, fontSize: 11.5, fontWeight: "600" },
}));
