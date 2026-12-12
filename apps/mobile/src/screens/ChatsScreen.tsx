import Ionicons from "@expo/vector-icons/Ionicons";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, Text, View } from "react-native";
import { mobileApi } from "../api";
import {
  formatMobilePreview,
  getChatDraftsSnapshot,
  isConversationMuted,
  subscribeChatDrafts,
} from "../chatUtils";
import { ConversationRow } from "../components/ConversationRow";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { usePresence } from "../realtimeStores";
import { formatShortDateTime, getAvatarColor, useAppTheme } from "../theme";
import type {
  ChatFolderDTO,
  ConversationSummaryDTO,
  GlobalSearchMessageDTO,
  PublicUser,
  UserRole,
} from "../types";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  ChipGroup,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
  SegmentedTabs,
  SwitchRow,
} from "../ui";

interface ChatsScreenProps {
  serverUrl: string;
  token: string;
  conversations: ConversationSummaryDTO[];
  folders: ChatFolderDTO[];
  users: PublicUser[];
  currentUserId: string;
  currentUserRole?: UserRole;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectConversation: (conv: ConversationSummaryDTO, targetMessageId?: string) => void;
  onCreateDm: (targetUserId: string) => Promise<void>;
  onCreateGroup: (title: string, memberIds: string[]) => Promise<void>;
  onChannelJoinedOrCreated?: (conv: ConversationSummaryDTO, openImmediately?: boolean) => void;
  onTogglePinConversation?: (conv: ConversationSummaryDTO) => Promise<void>;
  onUpdatePreferences?: (
    conversationId: string,
    prefs: { mutedUntil?: string | null; isArchived?: boolean; markedUnread?: boolean },
  ) => Promise<void>;
  onMarkConversationRead?: (conversationId: string) => Promise<void>;
  onLeaveConversation?: (conversationId: string) => Promise<void>;
}

const CHAT_ROW_HEIGHT = 71;

const UserPickRow = memo(function UserPickRow({
  item,
  serverUrl,
  picked,
  isGroup,
  creating,
  onPress,
}: {
  item: PublicUser;
  serverUrl: string;
  picked: boolean;
  isGroup: boolean;
  creating: boolean;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const p = usePresence(item.id);
  return (
    <Pressable
      style={({ pressed }) => [s.pickRow, pressed && { opacity: 0.72 }]}
      disabled={creating}
      onPress={onPress}
    >
      <View style={{ position: "relative" }}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={item.displayName}
          avatarUrl={item.avatarUrl}
          size={38}
          fontSize={13}
        />
        {p?.status === "online" || p?.status === "in_call" ? (
          <View
            style={[
              s.smDot,
              { backgroundColor: p.status === "in_call" ? colors.primary : colors.success },
            ]}
          />
        ) : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.pickTitle}>{item.displayName}</Text>
        <Text style={s.pickSub}>{item.email || "Сотрудник"}</Text>
      </View>
      {isGroup ? (
        <Ionicons
          name={picked ? "checkbox" : "square-outline"}
          size={20}
          color={picked ? colors.primary : colors.textDim}
        />
      ) : null}
    </Pressable>
  );
});

const sortConvs = (list: ConversationSummaryDTO[]) =>
  [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.isPinned && b.isPinned && (a.pinOrder ?? Infinity) !== (b.pinOrder ?? Infinity))
      return (a.pinOrder ?? Infinity) - (b.pinOrder ?? Infinity);
    return (
      Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
      Date.parse(a.lastMessage?.createdAt ?? a.createdAt)
    );
  });

export function ChatsScreen({
  serverUrl,
  token,
  conversations,
  folders,
  users,
  currentUserId,
  currentUserRole,
  refreshing,
  onRefresh,
  onSelectConversation,
  onCreateDm,
  onCreateGroup,
  onChannelJoinedOrCreated,
  onTogglePinConversation,
  onUpdatePreferences,
  onMarkConversationRead,
  onLeaveConversation,
}: ChatsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [activeFolderId, setActiveFolderId] = useState("all");
  const [archiveExpanded, setArchiveExpanded] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>(() => getChatDraftsSnapshot());
  useEffect(() => subscribeChatDrafts(() => setDrafts(getChatDraftsSnapshot())), []);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newMode, setNewMode] = useState<"dm" | "group" | "channels">("dm");
  const [groupTitle, setGroupTitle] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [discoverChannels, setDiscoverChannels] = useState<ConversationSummaryDTO[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [joiningChannelId, setJoiningChannelId] = useState<string | null>(null);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [channelTitle, setChannelTitle] = useState("");
  const [channelDesc, setChannelDesc] = useState("");
  const [channelPublic, setChannelPublic] = useState(true);
  const [channelBroadcast, setChannelBroadcast] = useState(true);
  const [channelComments, setChannelComments] = useState(false);

  const [actionConv, setActionConv] = useState<ConversationSummaryDTO | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState("");
  const [globalHasAttachment, setGlobalHasAttachment] = useState(false);
  const [globalResults, setGlobalResults] = useState<GlobalSearchMessageDTO[]>([]);
  const [globalSearching, setGlobalSearching] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const messengerConvs = useMemo(
    () => conversations.filter((c) => c.type !== "meeting"),
    [conversations],
  );
  const activeFolder = useMemo(
    () => folders.find((f) => f.id === activeFolderId) ?? null,
    [folders, activeFolderId],
  );

  const matches = useCallback(
    (c: ConversationSummaryDTO) => {
      if (
        activeFolder &&
        c.type !== "meeting" &&
        !activeFolder.includeTypes.includes(c.type) &&
        !activeFolder.conversationIds.includes(c.id)
      )
        return false;
      const q = search.trim().toLowerCase();
      return (
        !q ||
        c.title.toLowerCase().includes(q) ||
        (c.lastMessage?.content ?? "").toLowerCase().includes(q) ||
        (drafts[c.id] ?? "").toLowerCase().includes(q)
      );
    },
    [activeFolder, search, drafts],
  );

  const activeList = useMemo(
    () => sortConvs(messengerConvs.filter((c) => !c.isArchived && matches(c))),
    [messengerConvs, matches],
  );
  const archivedList = useMemo(
    () => sortConvs(messengerConvs.filter((c) => Boolean(c.isArchived) && matches(c))),
    [messengerConvs, matches],
  );
  const archivedUnread = useMemo(
    () =>
      archivedList.reduce(
        (acc, c) => acc + (c.unreadCount > 0 ? c.unreadCount : c.markedUnread ? 1 : 0),
        0,
      ),
    [archivedList],
  );
  const otherUsers = useMemo(
    () => users.filter((u) => u.id !== currentUserId && u.role !== "ai_agent"),
    [users, currentUserId],
  );

  useEffect(() => {
    if (!newChatOpen || newMode !== "channels" || currentUserRole === "guest") return;
    setLoadingChannels(true);
    setModalError(null);
    void mobileApi
      .discoverChannels(serverUrl, token)
      .then((r) => setDiscoverChannels(r.channels))
      .catch((e) => setModalError(e instanceof Error ? e.message : "Не удалось загрузить каналы"))
      .finally(() => setLoadingChannels(false));
  }, [newChatOpen, newMode, serverUrl, token, currentUserRole]);

  useEffect(() => {
    if (!globalSearchOpen) {
      setGlobalResults([]);
      setGlobalSearching(false);
      setGlobalError(null);
      return;
    }
    const q = globalQuery.trim();
    if (!q && !globalHasAttachment) {
      setGlobalResults([]);
      setGlobalSearching(false);
      setGlobalError(null);
      return;
    }
    const ctrl = new AbortController();
    setGlobalSearching(true);
    setGlobalError(null);
    const t = setTimeout(() => {
      void mobileApi
        .searchGlobalMessages(serverUrl, token, {
          q: q || undefined,
          hasAttachment: globalHasAttachment || undefined,
          limit: 40,
          signal: ctrl.signal,
        })
        .then((r) => {
          if (!ctrl.signal.aborted) setGlobalResults(r.messages);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted)
            setGlobalError(e instanceof Error ? e.message : "Ошибка глобального поиска");
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setGlobalSearching(false);
        });
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [globalSearchOpen, globalQuery, globalHasAttachment, serverUrl, token]);

  const resetNewModal = () => {
    setNewChatOpen(false);
    setGroupTitle("");
    setSelectedMemberIds([]);
    setCreateChannelOpen(false);
    setChannelTitle("");
    setChannelDesc("");
    setChannelComments(false);
    setModalError(null);
  };

  const withCreating = async (fn: () => Promise<void>, errMsg: string, mirrorScreen = false) => {
    if (creating) return;
    setCreating(true);
    setModalError(null);
    if (mirrorScreen) setScreenError(null);
    try {
      await fn();
      resetNewModal();
    } catch (e) {
      const msg = e instanceof Error ? e.message : errMsg;
      setModalError(msg);
      if (mirrorScreen) setScreenError(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleJoinChannel = async (ch: ConversationSummaryDTO) => {
    if (ch.myRole !== null) {
      resetNewModal();
      return onSelectConversation(ch);
    }
    if (joiningChannelId) return;
    setJoiningChannelId(ch.id);
    setModalError(null);
    try {
      onChannelJoinedOrCreated?.(
        (await mobileApi.joinPublicChannel(serverUrl, token, ch.id)).conversation,
        true,
      );
      resetNewModal();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Не удалось вступить в канал");
    } finally {
      setJoiningChannelId(null);
    }
  };

  const runConvAction = useCallback(
    async (fn: () => Promise<void>, fallbackErr: string) => {
      if (actionBusy) return;
      setActionBusy(true);
      setScreenError(null);
      try {
        await fn();
      } catch (e) {
        setScreenError(e instanceof Error ? e.message : fallbackErr);
      } finally {
        setActionBusy(false);
        setActionConv(null);
      }
    },
    [actionBusy],
  );

  const actionItems = useMemo<ActionSheetItem[]>(() => {
    if (!actionConv) return [];
    const items: ActionSheetItem[] = [];
    if (onTogglePinConversation) {
      items.push({
        key: "pin",
        label: actionConv.isPinned ? "Открепить чат" : "Закрепить чат",
        icon: "pin-outline",
        onPress: () =>
          void runConvAction(() => onTogglePinConversation(actionConv), "Не удалось закрепить чат"),
      });
    }
    if (onUpdatePreferences) {
      if (isConversationMuted(actionConv)) {
        items.push({
          key: "unmute",
          label: "Включить уведомления",
          icon: "notifications-outline",
          onPress: () =>
            void runConvAction(
              () => onUpdatePreferences(actionConv.id, { mutedUntil: null }),
              "Не удалось включить уведомления",
            ),
        });
      } else {
        items.push({
          key: "mute8h",
          label: "Отключить звук на 8 часов",
          icon: "notifications-off-outline",
          onPress: () =>
            void runConvAction(
              () =>
                onUpdatePreferences(actionConv.id, {
                  mutedUntil: new Date(Date.now() + 8 * 3600_000).toISOString(),
                }),
              "Не удалось отключить уведомления",
            ),
        });
        items.push({
          key: "muteInf",
          label: "Отключить звук навсегда",
          icon: "volume-mute-outline",
          onPress: () =>
            void runConvAction(
              () => onUpdatePreferences(actionConv.id, { mutedUntil: "2099-01-01T00:00:00.000Z" }),
              "Не удалось отключить уведомления",
            ),
        });
      }
      items.push({
        key: "arch",
        label: actionConv.isArchived ? "Убрать из архива" : "В архив",
        icon: "archive-outline",
        onPress: () =>
          void runConvAction(
            () => onUpdatePreferences(actionConv.id, { isArchived: !actionConv.isArchived }),
            "Не удалось изменить архив",
          ),
      });
      if (actionConv.unreadCount > 0 || actionConv.markedUnread) {
        if (onMarkConversationRead)
          items.push({
            key: "read",
            label: "Отметить прочитанным",
            icon: "checkmark-done-outline",
            onPress: () =>
              void runConvAction(
                () => onMarkConversationRead(actionConv.id),
                "Не удалось отметить прочитанным",
              ),
          });
      } else {
        items.push({
          key: "unread",
          label: "Отметить непрочитанным",
          icon: "mail-unread-outline",
          onPress: () =>
            void runConvAction(
              () => onUpdatePreferences(actionConv.id, { markedUnread: true }),
              "Не удалось отметить непрочитанным",
            ),
        });
      }
    }
    if (
      onLeaveConversation &&
      (actionConv.type === "group" || actionConv.type === "channel") &&
      actionConv.myRole !== null
    ) {
      const target = actionConv;
      items.push({
        key: "leave",
        label: target.type === "channel" ? "Отписаться от канала" : "Покинуть группу",
        icon: "exit-outline",
        tone: "danger",
        onPress: () =>
          Alert.alert(
            target.type === "channel" ? "Отписаться от канала?" : "Покинуть группу?",
            `Вы уверены, что хотите выйти из «${target.title}»?`,
            [
              { text: "Отмена", style: "cancel" },
              {
                text: "Выйти",
                style: "destructive",
                onPress: () =>
                  void runConvAction(
                    () => onLeaveConversation(target.id),
                    "Не удалось выйти из чата",
                  ),
              },
            ],
          ),
      });
    }
    return items;
  }, [
    actionConv,
    onTogglePinConversation,
    onUpdatePreferences,
    onMarkConversationRead,
    onLeaveConversation,
    runConvAction,
  ]);

  const folderOptions = useMemo(
    () => [
      { id: "all", label: "Все" },
      ...folders.map((f) => {
        const unread = messengerConvs
          .filter(
            (c) =>
              !c.isArchived &&
              (f.conversationIds.includes(c.id) ||
                (c.type !== "meeting" && f.includeTypes.includes(c.type))),
          )
          .reduce((a, c) => a + (c.unreadCount || 0), 0);
        return { id: f.id, label: `${f.name}${unread > 0 ? ` (${unread})` : ""}` };
      }),
    ],
    [folders, messengerConvs],
  );

  const hasFilter = search.trim().length > 0 || activeFolderId !== "all";
  const renderRow = useCallback(
    (c: ConversationSummaryDTO) => (
      <ConversationRow
        key={c.id}
        item={c}
        serverUrl={serverUrl}
        currentUserId={currentUserId}
        draft={drafts[c.id]}
        onPress={onSelectConversation}
        onLongPress={setActionConv}
      />
    ),
    [serverUrl, currentUserId, drafts, onSelectConversation],
  );
  const renderFlatItem = useCallback(
    ({ item }: { item: ConversationSummaryDTO }) => renderRow(item),
    [renderRow],
  );
  const listHeader = useMemo(
    () =>
      archivedList.length > 0 ? (
        <View style={s.archiveBox}>
          <Pressable
            style={({ pressed }) => [s.archiveHeader, pressed && { opacity: 0.72 }]}
            onPress={() => setArchiveExpanded((p) => !p)}
          >
            <View style={s.archiveIcon}>
              <Ionicons name="archive-outline" size={18} color={colors.textMuted} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.archiveTitle}>Архив ({archivedList.length})</Text>
              <Text style={s.archiveSub} numberOfLines={1}>
                {archivedList
                  .map((a) => a.title)
                  .slice(0, 3)
                  .join(", ")}
              </Text>
            </View>
            {archivedUnread > 0 ? (
              <View style={s.unreadMuted}>
                <Text style={s.unreadText}>{archivedUnread}</Text>
              </View>
            ) : null}
            <Ionicons
              name={archiveExpanded ? "chevron-up" : "chevron-down"}
              size={18}
              color={colors.textMuted}
            />
          </Pressable>
          {archiveExpanded ? <View>{archivedList.map(renderRow)}</View> : null}
        </View>
      ) : null,
    [archivedList, archivedUnread, archiveExpanded, renderRow, s, colors.textMuted],
  );
  const listEmpty = useMemo(
    () =>
      archivedList.length === 0 || hasFilter ? (
        <EmptyState
          icon={hasFilter ? "search-outline" : "chatbubbles-outline"}
          title={hasFilter ? "Чаты не найдены" : "Чатов пока нет"}
          subtitle={
            hasFilter
              ? "Попробуйте изменить запрос или сбросить фильтр по папке."
              : "Начните личный диалог с коллегой, создайте рабочую группу или подключитесь к каналу."
          }
          actionLabel={hasFilter ? "Сбросить фильтры" : "Начать чат"}
          onAction={() => {
            if (hasFilter) {
              setSearch("");
              setActiveFolderId("all");
            } else {
              setModalError(null);
              setNewChatOpen(true);
            }
          }}
        />
      ) : null,
    [archivedList.length, hasFilter],
  );

  return (
    <View style={s.container}>
      <View style={s.topBar}>
        <SearchBar
          testID="chats-search-input"
          value={search}
          onChangeText={setSearch}
          placeholder="Поиск чатов и сообщений..."
          style={{ flex: 1 }}
        />
        <Pressable
          hitSlop={8}
          onPress={() => setGlobalSearchOpen(true)}
          style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
        >
          <Ionicons name="search-circle-outline" size={22} color={colors.text} />
        </Pressable>
        <Pressable
          testID="chats-new-btn"
          hitSlop={8}
          onPress={() => {
            setModalError(null);
            setNewChatOpen(true);
          }}
          style={({ pressed }) => [s.newBtn, pressed && { opacity: 0.72 }]}
        >
          <Ionicons name="create-outline" size={20} color="#fff" />
        </Pressable>
      </View>

      <ErrorBanner
        message={screenError}
        onDismiss={() => setScreenError(null)}
        style={{ marginHorizontal: 12, marginTop: 8 }}
      />

      {folders.length > 0 ? (
        <View style={s.foldersBar}>
          <ChipGroup
            scrollable
            options={folderOptions}
            value={activeFolderId}
            onChange={setActiveFolderId}
          />
        </View>
      ) : null}

      {search.trim().length >= 2 ? (
        <Pressable
          style={({ pressed }) => [s.globalPrompt, pressed && { opacity: 0.72 }]}
          onPress={() => {
            setGlobalQuery(search.trim());
            setGlobalSearchOpen(true);
          }}
        >
          <Ionicons name="search" size={14} color={colors.primary} />
          <Text style={s.globalPromptText} numberOfLines={1}>
            Найти «{search.trim()}» во всех сообщениях →
          </Text>
        </Pressable>
      ) : null}

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={activeList}
        keyExtractor={(c) => c.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
        getItemLayout={(_d, index) => ({
          length: CHAT_ROW_HEIGHT,
          offset: CHAT_ROW_HEIGHT * index,
          index,
        })}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        renderItem={renderFlatItem}
      />

      {newChatOpen && (
        <ModalSheet
          visible
          onClose={resetNewModal}
          title="Новый чат"
          maxHeight="88%"
          contentStyle={{ gap: 10, paddingBottom: 18 }}
        >
          <ErrorBanner message={modalError} onDismiss={() => setModalError(null)} />
          <SegmentedTabs
            value={newMode}
            onChange={(m) => {
              setModalError(null);
              setNewMode(m);
            }}
            options={[
              { id: "dm", label: "Личный" },
              { id: "group", label: "Группа" },
              ...(currentUserRole !== "guest"
                ? [{ id: "channels" as const, label: "Каналы" }]
                : []),
            ]}
          />
          {newMode === "channels" ? (
            <View style={{ gap: 10 }}>
              <Btn
                label={createChannelOpen ? "Скрыть форму создания" : "Создать новый канал"}
                icon={createChannelOpen ? "chevron-up" : "add-circle-outline"}
                variant="secondary"
                onPress={() => setCreateChannelOpen((p) => !p)}
              />
              {createChannelOpen ? (
                <View style={{ gap: 8 }}>
                  <FormField
                    placeholder="Название канала"
                    value={channelTitle}
                    onChangeText={setChannelTitle}
                  />
                  <FormField
                    placeholder="Описание (необязательно)"
                    value={channelDesc}
                    onChangeText={setChannelDesc}
                  />
                  <SwitchRow
                    label="Публичный канал (в каталоге)"
                    value={channelPublic}
                    onValueChange={setChannelPublic}
                  />
                  <SwitchRow
                    label="Только авторы публикуют посты"
                    value={channelBroadcast}
                    onValueChange={setChannelBroadcast}
                  />
                  <SwitchRow
                    label="Обсуждения под постами"
                    value={channelComments}
                    onValueChange={setChannelComments}
                  />
                  <Btn
                    label={creating ? "Создание..." : "Создать канал"}
                    loading={creating}
                    disabled={!channelTitle.trim()}
                    onPress={() =>
                      void withCreating(async () => {
                        const res = await mobileApi.createChannel(serverUrl, token, {
                          title: channelTitle.trim(),
                          description: channelDesc.trim() || undefined,
                          isPublic: channelPublic,
                          isBroadcast: channelBroadcast,
                          commentsEnabled: channelComments,
                        });
                        onChannelJoinedOrCreated?.(res.conversation, true);
                      }, "Не удалось создать канал")
                    }
                  />
                </View>
              ) : loadingChannels ? (
                <ActivityIndicator color={colors.primary} style={{ paddingVertical: 28 }} />
              ) : (
                <FlatList
                  {...PERF_FLATLIST_PROPS}
                  data={discoverChannels}
                  keyExtractor={(c) => c.id}
                  style={{ maxHeight: 300 }}
                  ListEmptyComponent={
                    <EmptyState icon="megaphone-outline" title="Публичных каналов пока нет" />
                  }
                  renderItem={({ item }) => {
                    const joined = item.myRole !== null;
                    return (
                      <View style={s.pickRow}>
                        <View style={[s.smAvatar, { backgroundColor: getAvatarColor(item.title) }]}>
                          <Ionicons name="megaphone-outline" size={16} color="#fff" />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={s.pickTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
                          <Text style={s.pickSub} numberOfLines={1}>
                            {item.memberCount} участн.
                            {item.description ? ` · ${item.description}` : ""}
                          </Text>
                        </View>
                        <Btn
                          label={
                            joiningChannelId === item.id ? "..." : joined ? "Открыть" : "Вступить"
                          }
                          size="sm"
                          variant={joined ? "secondary" : "primary"}
                          disabled={joiningChannelId === item.id}
                          onPress={() => void handleJoinChannel(item)}
                        />
                      </View>
                    );
                  }}
                />
              )}
            </View>
          ) : (
            <>
              {newMode === "group" ? (
                <FormField
                  placeholder="Название группы"
                  value={groupTitle}
                  onChangeText={setGroupTitle}
                />
              ) : null}
              <FlatList
                {...PERF_FLATLIST_PROPS}
                data={otherUsers}
                keyExtractor={(u) => u.id}
                style={{ maxHeight: 280 }}
                renderItem={({ item }) => (
                  <UserPickRow
                    item={item}
                    serverUrl={serverUrl}
                    picked={selectedMemberIds.includes(item.id)}
                    isGroup={newMode === "group"}
                    creating={creating}
                    onPress={() =>
                      newMode === "dm"
                        ? void withCreating(
                            () => onCreateDm(item.id),
                            "Не удалось открыть личный чат",
                            true,
                          )
                        : setSelectedMemberIds((prev) =>
                            prev.includes(item.id)
                              ? prev.filter((x) => x !== item.id)
                              : [...prev, item.id],
                          )
                    }
                  />
                )}
              />
              {newMode === "group" ? (
                <Btn
                  label={creating ? "Создание..." : "Создать группу"}
                  loading={creating}
                  disabled={!groupTitle.trim()}
                  onPress={() =>
                    void withCreating(
                      () => onCreateGroup(groupTitle.trim(), selectedMemberIds),
                      "Не удалось создать группу",
                      true,
                    )
                  }
                />
              ) : null}
            </>
          )}
        </ModalSheet>
      )}

      {Boolean(actionConv) && (
        <ActionSheet
          visible
          asModal
          title={actionConv?.title}
          items={actionItems}
          onClose={() => setActionConv(null)}
        />
      )}

      {globalSearchOpen && (
        <ModalSheet
          visible
          onClose={() => setGlobalSearchOpen(false)}
          title="Поиск по всем сообщениям"
          maxHeight="88%"
          contentStyle={{ gap: 8, paddingBottom: 18 }}
        >
          <SearchBar
            value={globalQuery}
            onChangeText={setGlobalQuery}
            placeholder="Текст сообщения или имя файла..."
            autoFocus
          />
          <View style={{ flexDirection: "row" }}>
            <Pressable
              onPress={() => setGlobalHasAttachment((p) => !p)}
              style={[s.filterChip, globalHasAttachment && s.filterChipActive]}
            >
              <Text style={[s.filterChipText, globalHasAttachment && { color: "#fff" }]}>
                Только с вложениями
              </Text>
            </Pressable>
          </View>
          <ErrorBanner message={globalError} onDismiss={() => setGlobalError(null)} />
          {globalSearching ? (
            <ActivityIndicator color={colors.primary} style={{ paddingVertical: 32 }} />
          ) : (
            <FlatList
              {...PERF_FLATLIST_PROPS}
              data={globalResults}
              keyExtractor={(m) => m.id}
              style={{ maxHeight: 380 }}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <EmptyState
                  icon="search-outline"
                  title={
                    globalQuery.trim() || globalHasAttachment
                      ? "Совпадений не найдено"
                      : "Введите запрос для поиска по перепискам"
                  }
                />
              }
              renderItem={({ item }) => (
                <Pressable
                  style={({ pressed }) => [s.globalRow, pressed && { opacity: 0.72 }]}
                  onPress={() => {
                    const conv = conversations.find((c) => c.id === item.conversationId);
                    setGlobalSearchOpen(false);
                    onSelectConversation(
                      conv ?? {
                        id: item.conversationId,
                        type: item.conversationType,
                        title: item.conversationTitle,
                        description: null,
                        avatarUrl: null,
                        tags: [],
                        isBroadcast: false,
                        isPublic: false,
                        isExternalAllowed: false,
                        hasExternalParticipants: false,
                        hasExternalMember: false,
                        myRole: "member",
                        memberCount: 2,
                        unreadCount: 0,
                        isPinned: false,
                        pinOrder: null,
                        peerUser: null,
                        lastMessage: null,
                        createdAt: item.createdAt,
                      },
                      item.id,
                    );
                  }}
                >
                  <View style={s.globalHeader}>
                    <Text style={s.globalChat} numberOfLines={1}>
                      {item.conversationTitle}
                    </Text>
                    <Text style={s.globalTime}>{formatShortDateTime(item.createdAt)}</Text>
                  </View>
                  <Text style={s.pickSub} numberOfLines={1}>
                    {item.senderName}:{" "}
                    {formatMobilePreview(item.type, item.content, item.deletedAt)}
                  </Text>
                </Pressable>
              )}
            />
          )}
        </ModalSheet>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  newBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  foldersBar: {
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  globalPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: colors.primarySurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  globalPromptText: { color: colors.primaryText, fontSize: 13, fontWeight: "600", flex: 1 },
  archiveBox: { borderBottomWidth: 1, borderBottomColor: colors.surfaceBorder },
  archiveHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: colors.surface,
  },
  archiveIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  archiveTitle: { color: colors.text, fontSize: 14.5, fontWeight: "700" },
  archiveSub: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  unreadMuted: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.textDim,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  smAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  smDot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  pickTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  pickSub: { color: colors.textMuted, fontSize: 12 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterChipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  globalRow: {
    paddingVertical: 10,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
    gap: 3,
  },
  globalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  globalChat: { color: colors.text, fontSize: 13.5, fontWeight: "700", flex: 1 },
  globalTime: { color: colors.textDim, fontSize: 11.5 },
}));
