import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, View } from "react-native";
import { mobileApi } from "../api";
import {
  EditUserTagsModal,
  ResetUserPasswordModal,
} from "../components/contacts/AdminContactModals";
import { ContactRow } from "../components/contacts/ContactRow";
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
  exchangeConnected,
  onSendEmail,
  onEditOwnProfile,
  onUserUpdated,
}: ContactsScreenProps) {
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("__all__");
  const [serverUsers, setServerUsers] = useState<PublicUser[] | null>(null);
  const [serverTags, setServerTags] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [profileUser, setProfileUser] = useState<PublicUser | null>(null);
  const [adminMenuUser, setAdminMenuUser] = useState<PublicUser | null>(null);
  const [editingTagsUser, setEditingTagsUser] = useState<PublicUser | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<PublicUser | null>(null);
  const reqSeqRef = useRef(0);

  const effectiveRole = useMemo(
    () => currentUserRole ?? users.find((u) => u.id === currentUserId)?.role,
    [currentUserRole, users, currentUserId],
  );
  const isAdmin = effectiveRole === "admin";
  const showEmailBtn = Boolean(
    onSendEmail && (exchangeConnected === undefined || exchangeConnected),
  );

  useEffect(() => {
    setServerUsers(null);
  }, []);

  useEffect(() => {
    if (!token) return;
    const trimmedQ = search.trim();
    const activeTag = selectedTag === "__all__" ? undefined : selectedTag;
    if (!trimmedQ && !activeTag) {
      setServerUsers(null);
      setSearching(false);
      return;
    }
    const seq = ++reqSeqRef.current;
    setSearching(true);
    const timer = setTimeout(() => {
      void mobileApi
        .listUsers(serverUrl, token, { q: trimmedQ || undefined, tag: activeTag })
        .then((res) => {
          if (reqSeqRef.current !== seq) return;
          setServerUsers(res.users);
          setServerTags(res.availableTags ?? []);
        })
        .catch(() => {
          if (reqSeqRef.current === seq) setServerUsers(null);
        })
        .finally(() => {
          if (reqSeqRef.current === seq) setSearching(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
    };
  }, [search, selectedTag, serverUrl, token]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of users) {
      if (u.role === "ai_agent") continue;
      for (const t of u.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    for (const t of [...availableTags, ...serverTags]) {
      if (!counts.has(t)) counts.set(t, 0);
    }
    return counts;
  }, [users, availableTags, serverTags]);

  const allTags = useMemo(
    () => Array.from(tagCounts.keys()).sort((a, b) => a.localeCompare(b, "ru")),
    [tagCounts],
  );

  const tagOptions = useMemo(
    () => [
      { id: "__all__", label: `Все (${users.filter((u) => u.role !== "ai_agent").length})` },
      ...allTags.map((t) => {
        const cnt = tagCounts.get(t) ?? 0;
        return { id: t, label: cnt > 0 ? `#${t} (${cnt})` : `#${t}` };
      }),
    ],
    [allTags, tagCounts, users],
  );

  const displayedUsers = useMemo(() => {
    if (token && serverUsers !== null) return serverUsers.filter((u) => u.role !== "ai_agent");
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (u.role === "ai_agent") return false;
      if (selectedTag !== "__all__" && !(u.tags ?? []).includes(selectedTag)) return false;
      if (!q) return true;
      return [
        u.displayName,
        u.fullName ?? "",
        u.email ?? "",
        u.jobTitle ?? "",
        u.phone ?? "",
        ...(u.tags ?? []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [token, serverUsers, users, search, selectedTag]);

  const hasFilter = search.trim().length > 0 || selectedTag !== "__all__";
  const resetFilters = useCallback(() => {
    setSearch("");
    setSelectedTag("__all__");
  }, []);

  useBackHandler(
    () => {
      resetFilters();
      return true;
    },
    { enabled: hasFilter, priority: BackPriority.SCREEN_MODE },
  );

  const handleUserMutated = useCallback(
    (updated: PublicUser) => {
      setServerUsers((prev) =>
        prev ? prev.map((u) => (u.id === updated.id ? updated : u)) : prev,
      );
      setProfileUser((prev) => (prev?.id === updated.id ? updated : prev));
      onUserUpdated?.(updated);
      onRefresh();
    },
    [onRefresh, onUserUpdated],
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
        onSelectTag={(t) => setSelectedTag((prev) => (prev === t ? "__all__" : t))}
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
        {allTags.length > 0 ? (
          <ChipGroup
            scrollable
            style={s.tagsBar}
            options={tagOptions}
            value={selectedTag}
            onChange={(id) =>
              setSelectedTag((p) => (p === id && id !== "__all__" ? "__all__" : id))
            }
          />
        ) : null}
      </View>

      {searching && displayedUsers.length === 0 ? (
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
                    ? "Попробуйте изменить запрос или сбросить фильтр по тегу."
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
