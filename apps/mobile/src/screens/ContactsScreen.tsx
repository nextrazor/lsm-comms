import Ionicons from "@expo/vector-icons/Ionicons";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { formatLastSeenLabel } from "../chatUtils";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { MobileUserProfileModal } from "../components/MobileUserProfileModal";
import { usePresence } from "../realtimeStores";
import { useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import { ChipGroup, createThemedStyles, EmptyState, PERF_FLATLIST_PROPS, SearchBar } from "../ui";

interface ContactsScreenProps {
  serverUrl: string;
  users: PublicUser[];
  currentUserId: string;
  refreshing: boolean;
  onRefresh: () => void;
  onStartDm: (userId: string) => void;
  onStartCall: (userId: string, withVideo: boolean) => void;
}

const ContactRow = memo(function ContactRow({
  item,
  serverUrl,
  onProfile,
  onStartDm,
  onStartCall,
}: {
  item: PublicUser;
  serverUrl: string;
  onProfile: (u: PublicUser) => void;
  onStartDm: (uid: string) => void;
  onStartCall: (uid: string, v: boolean) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const pr = usePresence(item.id);
  const isOnline = pr?.status === "online";
  const isInCall = pr?.status === "in_call";
  const presenceText = formatLastSeenLabel(pr?.status, pr?.lastSeenAt);
  return (
    <Pressable style={s.row} onPress={() => onProfile(item)}>
      <View style={s.avatarWrap}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={item.displayName}
          avatarUrl={item.avatarUrl}
          size={44}
          fontSize={15}
        />
        {isOnline || isInCall ? (
          <View style={[s.presenceDot, isInCall ? s.dotCall : s.dotOnline]} />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.name} numberOfLines={1}>
          {item.displayName}
          {item.statusEmoji ? ` ${item.statusEmoji}` : ""}
        </Text>
        {item.jobTitle || item.statusText ? (
          <Text style={[s.sub, { color: colors.text }]} numberOfLines={1}>
            {[item.jobTitle, item.statusText].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
        <Text
          style={[
            s.sub,
            isOnline && { color: colors.success },
            isInCall && { color: colors.primary },
          ]}
          numberOfLines={1}
        >
          {presenceText
            ? `${presenceText}${item.email ? ` · ${item.email}` : ""}`
            : item.email || "Сотрудник"}
        </Text>
        {item.tags.length > 0 ? (
          <View style={s.userTags}>
            {item.tags.map((t) => (
              <View key={t} style={s.badge}>
                <Text style={s.badgeText}>{t}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <View style={s.actions}>
        <Pressable
          hitSlop={8}
          style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
          onPress={() => onStartDm(item.id)}
        >
          <Ionicons name="chatbubble-outline" size={18} color={colors.text} />
        </Pressable>
        <Pressable
          hitSlop={8}
          style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
          onPress={() => onStartCall(item.id, true)}
        >
          <Ionicons name="videocam-outline" size={18} color={colors.primary} />
        </Pressable>
      </View>
    </Pressable>
  );
});

export function ContactsScreen({
  serverUrl,
  users,
  currentUserId,
  refreshing,
  onRefresh,
  onStartDm,
  onStartCall,
}: ContactsScreenProps) {
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("__all__");
  const [profileUser, setProfileUser] = useState<PublicUser | null>(null);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const u of users) for (const t of u.tags ?? []) set.add(t);
    return Array.from(set).sort();
  }, [users]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (u.id === currentUserId || u.role === "ai_agent") return false;
      if (selectedTag !== "__all__" && !(u.tags ?? []).includes(selectedTag)) return false;
      return (
        !q ||
        `${u.displayName} ${u.email ?? ""} ${(u.tags ?? []).join(" ")}`.toLowerCase().includes(q)
      );
    });
  }, [users, currentUserId, search, selectedTag]);

  const hasFilter = search.trim().length > 0 || selectedTag !== "__all__";
  const tagOptions = useMemo(
    () => [{ id: "__all__", label: "Все" }, ...allTags.map((t) => ({ id: t, label: t }))],
    [allTags],
  );
  const listEmpty = useMemo(
    () => (
      <View style={s.emptyOuter}>
        <EmptyState
          icon="people-outline"
          title={hasFilter ? "Ничего не найдено" : "Нет других сотрудников"}
          actionLabel={hasFilter ? "Сбросить поиск" : undefined}
          onAction={
            hasFilter
              ? () => {
                  setSearch("");
                  setSelectedTag("__all__");
                }
              : undefined
          }
        />
      </View>
    ),
    [hasFilter, s.emptyOuter],
  );
  const renderContact = useCallback(
    ({ item }: { item: PublicUser }) => (
      <ContactRow
        item={item}
        serverUrl={serverUrl}
        onProfile={setProfileUser}
        onStartDm={onStartDm}
        onStartCall={onStartCall}
      />
    ),
    [serverUrl, onStartDm, onStartCall],
  );

  return (
    <View style={s.container}>
      <View style={s.searchWrap}>
        <SearchBar
          testID="contacts-search-input"
          value={search}
          onChangeText={setSearch}
          placeholder="Поиск сотрудников по имени, email, тегу..."
        />
        {allTags.length > 0 ? (
          <ChipGroup
            scrollable
            style={s.tagsBar}
            options={tagOptions}
            value={selectedTag}
            onChange={(id) =>
              setSelectedTag((prev) => (prev === id && id !== "__all__" ? "__all__" : id))
            }
          />
        ) : null}
      </View>

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={filtered}
        keyExtractor={(u) => u.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
        contentContainerStyle={filtered.length === 0 ? { flexGrow: 1 } : s.listContent}
        ListEmptyComponent={listEmpty}
        renderItem={renderContact}
      />

      {Boolean(profileUser) && (
        <MobileUserProfileModal
          visible
          serverUrl={serverUrl}
          user={profileUser}
          currentUserId={currentUserId}
          onClose={() => setProfileUser(null)}
          onStartDm={onStartDm}
          onStartCall={(uid) => onStartCall(uid, true)}
        />
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  searchWrap: { padding: 12, paddingBottom: 6, gap: 8 },
  tagsBar: { maxHeight: 36 },
  listContent: { paddingHorizontal: 12, paddingBottom: 24, gap: 8 },
  emptyOuter: { flex: 1, justifyContent: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
  },
  avatarWrap: { position: "relative" },
  presenceDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  dotOnline: { backgroundColor: colors.success },
  dotCall: { backgroundColor: colors.primary },
  name: { color: colors.text, fontSize: 15, fontWeight: "700" },
  sub: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  userTags: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  badge: {
    backgroundColor: colors.primarySurface,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: { color: colors.primaryText, fontSize: 10.5, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 6 },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
}));
