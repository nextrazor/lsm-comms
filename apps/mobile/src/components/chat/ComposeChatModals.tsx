import { Ionicons } from "@expo/vector-icons";
import type { ConversationSummaryDTO, PublicUser, UserRole } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import {
  createGroupOrChannelWithAvatar,
  pickGalleryMedia,
  type StagedMediaFile,
} from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  ModalSheet,
  SearchBar,
  SegmentedTabs,
  SwitchRow,
} from "../../ui";
import { UserPickRow } from "../UserPickRow";
import { DiscoverChannelsView } from "./DiscoverChannelsView";

export type ComposeModalMode = "dm" | "group" | "channel" | "discover";

const PRESET_TAGS = ["команда", "проект", "новости", "поддержка", "разработка"];

interface ComposeChatModalsProps {
  visible: boolean;
  initialMode: ComposeModalMode;
  serverUrl: string;
  token: string;
  users: PublicUser[];
  currentUserId: string;
  currentUserRole: UserRole;
  onClose: () => void;
  onCreateDm: (userId: string) => Promise<void>;
  onCreatedConversation: (conv: ConversationSummaryDTO) => void;
  onOpenExternalInvite: () => void;
}

export function ComposeChatModals({
  visible,
  initialMode,
  serverUrl,
  token,
  users,
  currentUserId,
  currentUserRole,
  onClose,
  onCreateDm,
  onCreatedConversation,
  onOpenExternalInvite,
}: ComposeChatModalsProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isGuest = currentUserRole === "guest";

  const [mode, setMode] = useState<ComposeModalMode>(initialMode);
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [customTag, setCustomTag] = useState("");
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [channelOpts, setChannelOpts] = useState({
    isPublic: true,
    isBroadcast: false,
    commentsEnabled: true,
  });
  const [groupOpts, setGroupOpts] = useState({ isPublic: false, topicsEnabled: false });
  const [avatarFile, setAvatarFile] = useState<StagedMediaFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setMode(initialMode);
    setSearch("");
    setTitle("");
    setDescription("");
    setTags([]);
    setCustomTag("");
    setSelectedMembers([]);
    setChannelOpts({ isPublic: true, isBroadcast: false, commentsEnabled: true });
    setGroupOpts({ isPublic: false, topicsEnabled: false });
    setAvatarFile(null);
    setErr(null);
  }, [initialMode, visible]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (u.id === currentUserId) return false;
      if (isGuest && u.role === "ai_agent") return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q) ||
        (u.statusText ?? "").toLowerCase().includes(q)
      );
    });
  }, [currentUserId, isGuest, search, users]);

  const groupMemberUsers = useMemo(
    () => filteredUsers.filter((u) => u.role !== "ai_agent"),
    [filteredUsers],
  );

  const toggleMember = (uid: string) => {
    setSelectedMembers((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const toggleTag = (tag: string) => {
    const clean = tag.trim().toLowerCase();
    if (!clean) return;
    setTags((prev) => (prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean]));
  };

  const handlePickAvatar = async () => {
    try {
      const picked = await pickGalleryMedia(true);
      const img = picked.find((f) => f.kind === "image") ?? picked[0];
      if (img) setAvatarFile(img);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось выбрать изображение");
    }
  };

  const handleCreateGroupOrChannel = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setErr(mode === "group" ? "Введите название группы" : "Введите название канала");
      return;
    }
    if (mode !== "group" && mode !== "channel") return;
    setSubmitting(true);
    setErr(null);
    try {
      const created = await createGroupOrChannelWithAvatar({
        serverUrl,
        token,
        mode,
        title: trimmed,
        description: description.trim() || undefined,
        tags: tags.length > 0 ? tags : undefined,
        memberIds: selectedMembers,
        isPublic: mode === "group" ? groupOpts.isPublic : channelOpts.isPublic,
        topicsEnabled: mode === "group" ? groupOpts.topicsEnabled : undefined,
        isBroadcast: channelOpts.isBroadcast,
        commentsEnabled: channelOpts.commentsEnabled,
        avatarFile,
      });
      onCreatedConversation(created);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось создать чат");
    } finally {
      setSubmitting(false);
    }
  };

  const tabs = isGuest
    ? [
        { id: "dm" as const, label: "Личный" },
        { id: "discover" as const, label: "Каналы" },
      ]
    : [
        { id: "dm" as const, label: "Личный" },
        { id: "group" as const, label: "Группа" },
        { id: "channel" as const, label: "Канал" },
        { id: "discover" as const, label: "Обзор" },
      ];

  const handleDmPick = async (uid: string) => {
    setSubmitting(true);
    try {
      await onCreateDm(uid);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось открыть чат");
    } finally {
      setSubmitting(false);
    }
  };

  const allTags = useMemo(() => Array.from(new Set([...PRESET_TAGS, ...tags])), [tags]);

  const modalTitle =
    mode === "dm"
      ? "Новый личный чат"
      : mode === "group"
        ? "Новая группа"
        : mode === "channel"
          ? "Новый канал"
          : "Публичные каналы";

  const isDirty =
    (mode === "group" || mode === "channel") &&
    Boolean(
      title.trim() ||
        description.trim() ||
        tags.length > 0 ||
        selectedMembers.length > 0 ||
        avatarFile,
    );

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title={modalTitle}
      maxHeight="92%"
      footer={({ requestClose }) =>
        mode === "group" || mode === "channel" ? (
          <View style={s.footer}>
            <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
            <Btn
              label={mode === "group" ? "Создать группу" : "Создать канал"}
              variant="primary"
              size="sm"
              loading={submitting}
              onPress={() => {
                void handleCreateGroupOrChannel();
              }}
            />
          </View>
        ) : undefined
      }
    >
      <SegmentedTabs<ComposeModalMode>
        options={tabs}
        value={mode}
        onChange={(next) => {
          setMode(next);
          setErr(null);
        }}
        style={s.tabs}
      />

      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {mode === "dm" ? (
        <View style={s.flexBody}>
          {!isGuest ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onOpenExternalInvite();
              }}
              style={s.inviteCard}
            >
              <Ionicons name="link-outline" size={18} color={colors.primary} />
              <View style={s.inviteTextWrap}>
                <Text style={s.inviteTitle}>Пригласить внешнего собеседника</Text>
                <Text style={s.inviteSub}>Создать ссылку для личного чата 1-на-1</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
          <SearchBar value={search} onChangeText={setSearch} placeholder="Найти сотрудника..." />
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.listContent}>
            {filteredUsers.length === 0 ? (
              <EmptyState icon="people-outline" title="Никого не найдено" />
            ) : (
              filteredUsers.map((u) => (
                <UserPickRow
                  key={u.id}
                  serverUrl={serverUrl}
                  user={u}
                  onPress={() => {
                    void handleDmPick(u.id);
                  }}
                />
              ))
            )}
          </ScrollView>
        </View>
      ) : null}

      {mode === "group" || mode === "channel" ? (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={s.avatarRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void handlePickAvatar();
              }}
              style={s.avatarPicker}
            >
              {avatarFile ? (
                <Image source={{ uri: avatarFile.uri }} style={s.avatarImg} />
              ) : (
                <Ionicons
                  name={mode === "channel" ? "megaphone-outline" : "camera-outline"}
                  size={24}
                  color={colors.primary}
                />
              )}
            </Pressable>
            <View style={s.avatarMeta}>
              <Btn
                label={avatarFile ? "Заменить аватар" : "Загрузить аватар"}
                variant="secondary"
                size="sm"
                onPress={() => {
                  void handlePickAvatar();
                }}
              />
              {avatarFile ? (
                <Pressable onPress={() => setAvatarFile(null)}>
                  <Text style={s.removeAvatar}>Убрать фото</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <FormField
            label={mode === "group" ? "Название группы" : "Название канала"}
            value={title}
            onChangeText={setTitle}
            placeholder={mode === "group" ? "Например: Команда разработки" : "Например: Релизы"}
            maxLength={100}
          />
          <FormField
            label="Описание (необязательно)"
            value={description}
            onChangeText={setDescription}
            placeholder="Краткое описание темы или правил"
            multiline
            maxLength={400}
          />

          <Text style={s.sectionTitle}>Теги</Text>
          <View style={s.tagRow}>
            {allTags.map((tag) => {
              const active = tags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  onPress={() => toggleTag(tag)}
                  style={[s.tagChip, active && s.tagChipActive]}
                >
                  <Text style={[s.tagTxt, active && s.tagTxtActive]}>#{tag}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={s.customTagRow}>
            <View style={s.customTagField}>
              <FormField
                label="Свой тег"
                value={customTag}
                onChangeText={setCustomTag}
                placeholder="marketing"
                maxLength={24}
              />
            </View>
            <Btn
              label="Добавить"
              variant="secondary"
              size="sm"
              onPress={() => {
                toggleTag(customTag);
                setCustomTag("");
              }}
            />
          </View>

          {mode === "group" ? (
            <View style={s.switchesWrap}>
              <SwitchRow
                label="Приватная группа"
                subtitle="Вступление только по ссылке-приглашению"
                value={!groupOpts.isPublic}
                onValueChange={(priv) => setGroupOpts((p) => ({ ...p, isPublic: !priv }))}
              />
              <SwitchRow
                label="Темы (форум)"
                subtitle="Разделить группу на темы, как в Telegram"
                value={groupOpts.topicsEnabled}
                onValueChange={(v) => setGroupOpts((p) => ({ ...p, topicsEnabled: v }))}
              />
            </View>
          ) : null}

          {mode === "channel" ? (
            <View style={s.switchesWrap}>
              <SwitchRow
                label="Публичный канал"
                subtitle="Виден всем в поиске каналов"
                value={channelOpts.isPublic}
                onValueChange={(v) => setChannelOpts((p) => ({ ...p, isPublic: v }))}
              />
              <SwitchRow
                label="Режим вещания"
                subtitle="Публикуют только администраторы"
                value={channelOpts.isBroadcast}
                onValueChange={(v) => setChannelOpts((p) => ({ ...p, isBroadcast: v }))}
              />
              <SwitchRow
                label="Комментарии под постами"
                value={channelOpts.commentsEnabled}
                onValueChange={(v) => setChannelOpts((p) => ({ ...p, commentsEnabled: v }))}
              />
            </View>
          ) : null}

          <Text style={s.sectionTitle}>Участники ({selectedMembers.length})</Text>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            placeholder="Поиск участников..."
            style={s.memberSearch}
          />
          <View style={s.listContent}>
            {groupMemberUsers.map((u) => (
              <UserPickRow
                key={u.id}
                serverUrl={serverUrl}
                user={u}
                showCheckbox
                selected={selectedMembers.includes(u.id)}
                onPress={() => toggleMember(u.id)}
              />
            ))}
          </View>
        </ScrollView>
      ) : null}

      {mode === "discover" ? (
        <DiscoverChannelsView
          serverUrl={serverUrl}
          token={token}
          search={search}
          onChangeSearch={setSearch}
          onError={setErr}
          onJoined={(conv) => {
            onCreatedConversation(conv);
            onClose();
          }}
        />
      ) : null}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  tabs: { marginBottom: 10 },
  flexBody: { gap: 10, maxHeight: 520 },
  listContent: { gap: 6, paddingBottom: 16 },
  inviteCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.primarySurface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  inviteTextWrap: { flex: 1 },
  inviteTitle: { fontSize: 14, fontWeight: "700", color: c.primary },
  inviteSub: { fontSize: 12, color: c.textSecondary, marginTop: 1 },
  avatarRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 },
  avatarPicker: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: c.primarySurface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarImg: { width: 60, height: 60, borderRadius: 30 },
  avatarMeta: { gap: 6, alignItems: "flex-start" },
  removeAvatar: { fontSize: 12, fontWeight: "600", color: c.danger },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 10,
    marginBottom: 6,
  },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  tagChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  tagChipActive: { backgroundColor: c.primary, borderColor: c.primary },
  tagTxt: { fontSize: 12, fontWeight: "600", color: c.textSecondary },
  tagTxtActive: { color: "#ffffff" },
  customTagRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginBottom: 4 },
  customTagField: { flex: 1 },
  switchesWrap: { marginVertical: 8, gap: 4 },
  memberSearch: { marginBottom: 8 },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
