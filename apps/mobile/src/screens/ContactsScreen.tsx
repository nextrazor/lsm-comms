import {
  buildQuickTagPool,
  type ContactActivityFilter,
  type ContactTagMatchMode,
  countContactActivityFilters,
  countContactTags,
  filterContacts,
  toggleContactTagSelection,
} from "@lsm/shared/client";
import { useCallback, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import {
  EditUserTagsModal,
  ResetUserPasswordModal,
} from "../components/contacts/AdminContactModals";
import { ContactRow } from "../components/contacts/ContactRow";
import { MobileContactsTagFilter } from "../components/contacts/MobileContactsTagFilter";
import { MobileUserProfileModal } from "../components/MobileUserProfileModal";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import type { PublicUser } from "../types";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  ChipGroup,
  ContactsListSkeleton,
  createThemedStyles,
  EmptyState,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";

export interface ContactsScreenProps {
  serverUrl: string;
  users: PublicUser[];
  currentUserId: string;
  refreshing: boolean;
  onRefresh: () => void;
  onStartDm: (userId: string) => void;
  onStartCall: (userId: string, withVideo: boolean) => void;
  token?: string;
  currentUserRole?: PublicUser["role"];
  availableTags?: string[];
  quickTagPool?: string[];
  onQuickTagPoolUpdated?: (pool: string[]) => void;
  exchangeConnected?: boolean;
  onSendEmail?: (email: string) => void;
  onEditOwnProfile?: () => void;
  onUserUpdated?: (user: PublicUser) => void;
}

export function ContactsScreen({
  serverUrl,
  users,
  currentUserId,
  refreshing,
  onRefresh,
  onStartDm,
  onStartCall,
  token,
  currentUserRole,
  availableTags = [],
  quickTagPool = [],
  onQuickTagPoolUpdated,
  exchangeConnected,
  onSendEmail,
  onEditOwnProfile,
  onUserUpdated,
}: ContactsScreenProps) {
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagMode, setTagMode] = useState<ContactTagMatchMode>("or");
  const [activityFilter, setActivityFilter] = useState<ContactActivityFilter>("all");
  const [localQuickPool, setLocalQuickPool] = useState<string[]>([]);
  const [profileUser, setProfileUser] = useState<PublicUser | null>(null);
  const [adminMenuUser, setAdminMenuUser] = useState<PublicUser | null>(null);
  const [editingTagsUser, setEditingTagsUser] = useState<PublicUser | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<PublicUser | null>(null);

  const effectiveRole = useMemo(
    () => currentUserRole ?? users.find((u) => u.id === currentUserId)?.role,
    [currentUserRole, users, currentUserId],
  );
  const isAdmin = effectiveRole === "admin";
  const showEmailBtn = Boolean(
    onSendEmail && (exchangeConnected === undefined || exchangeConnected),
  );

  const handleToggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) => toggleContactTagSelection(prev, tag));
  }, []);

  const activityCounts = useMemo(
    () => countContactActivityFilters(users, { query: search, tags: selectedTags, tagMode }),
    [users, search, selectedTags, tagMode],
  );

  const activityOptions = useMemo(
    () =>
      [
        {
          id: "all",
          label: `Все (${activityCounts.all})`,
          icon: "people-outline",
          testID: "contacts-activity-filter-all",
        },
        {
          id: "activated",
          label: `Заходили (${activityCounts.activated})`,
          icon: "checkmark-circle-outline",
          testID: "contacts-activity-filter-activated",
        },
        {
          id: "not_activated",
          label: `Не заходили (${activityCounts.not_activated})`,
          icon: "time-outline",
          testID: "contacts-activity-filter-not_activated",
        },
        {
          id: "has_app",
          label: `Есть приложение (${activityCounts.has_app})`,
          icon: "apps-outline",
          testID: "contacts-activity-filter-has_app",
        },
        {
          id: "desktop_app",
          label: `Десктоп (${activityCounts.desktop_app})`,
          icon: "desktop-outline",
          testID: "contacts-activity-filter-desktop_app",
        },
        {
          id: "mobile_app",
          label: `Телефон (${activityCounts.mobile_app})`,
          icon: "phone-portrait-outline",
          testID: "contacts-activity-filter-mobile_app",
        },
      ] as const,
    [activityCounts],
  );

  const tagCounts = useMemo(
    () =>
      countContactTags(users, availableTags, {
        query: search,
        activity: activityFilter,
        selectedTags,
        tagMode,
      }),
    [users, availableTags, search, activityFilter, selectedTags, tagMode],
  );

  const allTags = useMemo(
    () => Array.from(tagCounts.keys()).sort((a, b) => a.localeCompare(b, "ru")),
    [tagCounts],
  );

  const effectiveQuickTagPool = useMemo(
    () =>
      buildQuickTagPool({
        availableTags: allTags,
        customPoolTags: [...quickTagPool, ...localQuickPool],
      }),
    [allTags, quickTagPool, localQuickPool],
  );

  const displayedUsers = useMemo(
    () =>
      filterContacts(users, {
        query: search,
        tags: selectedTags,
        tagMode,
        activity: activityFilter,
      }),
    [users, search, selectedTags, tagMode, activityFilter],
  );

  const hasFilter = search.trim().length > 0 || selectedTags.length > 0 || activityFilter !== "all";
  const resetFilters = useCallback(() => {
    setSearch("");
    setSelectedTags([]);
    setTagMode("or");
    setActivityFilter("all");
  }, []);

  useBackHandler(
    () => {
      resetFilters();
      return true;
    },
    { enabled: hasFilter, priority: BackPriority.SCREEN_MODE },
  );

  const handleUserMutated = useCallback(
    (updated: PublicUser, updatedPool?: string[]) => {
      setProfileUser((prev) => (prev?.id === updated.id ? updated : prev));
      const nextPool =
        updatedPool ??
        buildQuickTagPool({
          availableTags: allTags,
          customPoolTags: [...quickTagPool, ...localQuickPool],
          draftTags: updated.tags,
        });
      setLocalQuickPool(nextPool);
      onQuickTagPoolUpdated?.(nextPool);
      onUserUpdated?.(updated);
      onRefresh();
    },
    [allTags, quickTagPool, localQuickPool, onQuickTagPoolUpdated, onRefresh, onUserUpdated],
  );

  const adminMenuItems = useMemo<ActionSheetItem[]>(() => {
    if (!adminMenuUser) return [];
    const items: ActionSheetItem[] = [
      {
        key: "edit-tags",
        label: "Редактировать теги",
        icon: "pricetags-outline",
        onPress: () => setEditingTagsUser(adminMenuUser),
      },
    ];
    if (adminMenuUser.authProvider === "local") {
      items.push({
        key: "reset-password",
        label: "Сбросить пароль",
        icon: "key-outline",
        tone: "danger",
        onPress: () => setResetPwdUser(adminMenuUser),
      });
    }
    return items;
  }, [adminMenuUser]);

  const renderContact = useCallback(
    ({ item }: { item: PublicUser }) => (
      <ContactRow
        item={item}
        serverUrl={serverUrl}
        isSelf={item.id === currentUserId}
        isAdmin={isAdmin}
        showEmailBtn={showEmailBtn}
        onProfile={setProfileUser}
        onSelectTag={handleToggleTag}
        onStartDm={onStartDm}
        onStartCall={onStartCall}
        onSendEmail={onSendEmail}
        onEditOwnProfile={onEditOwnProfile}
        onAdminMenu={setAdminMenuUser}
      />
    ),
    [
      serverUrl,
      currentUserId,
      isAdmin,
      showEmailBtn,
      handleToggleTag,
      onStartDm,
      onStartCall,
      onSendEmail,
      onEditOwnProfile,
    ],
  );

  return (
    <View style={s.container}>
      <View style={s.searchWrap}>
        <View style={s.searchRow}>
          <SearchBar
            testID="contacts-search-input"
            value={search}
            onChangeText={setSearch}
            placeholder="Имя, ФИО, email, должность, телефон, тег..."
            style={s.flex1}
          />
          {hasFilter ? (
            <Btn label="Сброс" icon="close" variant="outline" size="sm" onPress={resetFilters} />
          ) : null}
        </View>
        <ChipGroup
          scrollable
          style={s.tagsBar}
          options={activityOptions}
          value={activityFilter}
          onChange={(id) => setActivityFilter((prev) => (prev === id && id !== "all" ? "all" : id))}
        />
        <MobileContactsTagFilter
          allTags={allTags}
          tagCounts={tagCounts}
          selectedTags={selectedTags}
          tagMode={tagMode}
          onToggleTag={handleToggleTag}
          onClearTags={() => setSelectedTags([])}
          onTagModeChange={setTagMode}
        />
      </View>

      {refreshing && users.length === 0 ? (
        <ContactsListSkeleton style={s.skelPad} />
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={displayedUsers}
          keyExtractor={(u) => u.id}
          refreshing={refreshing}
          onRefresh={onRefresh}
          contentContainerStyle={displayedUsers.length === 0 ? s.emptyGrow : s.listContent}
          ListEmptyComponent={
            <View style={s.emptyOuter}>
              <EmptyState
                icon="people-outline"
                title={hasFilter ? "Контакты не найдены" : "Список сотрудников пуст"}
                description={
                  hasFilter
                    ? "Попробуйте изменить запрос или сбросить фильтры."
                    : "Здесь появятся коллеги из вашего пространства."
                }
                actionLabel={hasFilter ? "Сбросить фильтры" : undefined}
                onAction={hasFilter ? resetFilters : undefined}
              />
            </View>
          }
          renderItem={renderContact}
        />
      )}

      <MobileUserProfileModal
        visible={Boolean(profileUser)}
        serverUrl={serverUrl}
        user={profileUser}
        currentUserId={currentUserId}
        currentUserRole={effectiveRole}
        token={token}
        exchangeConnected={exchangeConnected}
        onClose={() => setProfileUser(null)}
        onStartDm={onStartDm}
        onStartCall={(uid, withVideo) => onStartCall(uid, withVideo ?? true)}
        onSendEmail={onSendEmail}
        onEditOwnProfile={onEditOwnProfile}
        onAdminUpdated={handleUserMutated}
        onEditTags={isAdmin ? setEditingTagsUser : undefined}
        onResetPassword={isAdmin ? setResetPwdUser : undefined}
      />

      <ActionSheet
        visible={Boolean(adminMenuUser)}
        onClose={() => setAdminMenuUser(null)}
        title={adminMenuUser?.displayName}
        subtitle="Управление контактом"
        items={adminMenuItems}
        asModal
      />

      <EditUserTagsModal
        visible={Boolean(editingTagsUser)}
        user={editingTagsUser}
        serverUrl={serverUrl}
        token={token}
        availableTags={allTags}
        quickTagPool={effectiveQuickTagPool}
        onClose={() => setEditingTagsUser(null)}
        onUpdated={handleUserMutated}
      />

      <ResetUserPasswordModal
        visible={Boolean(resetPwdUser)}
        user={resetPwdUser}
        serverUrl={serverUrl}
        token={token}
        onClose={() => setResetPwdUser(null)}
        onUpdated={handleUserMutated}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  flex1: { flex: 1 },
  searchWrap: { padding: 12, paddingBottom: 8, gap: 8 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  tagsBar: { maxHeight: 36 },
  skelPad: { paddingHorizontal: 12 },
  listContent: { paddingHorizontal: 12, paddingBottom: 24, gap: 8 },
  emptyGrow: { flexGrow: 1 },
  emptyOuter: { flex: 1, justifyContent: "center", paddingHorizontal: 16 },
}));
