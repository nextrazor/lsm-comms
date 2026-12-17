import { Ionicons } from "@expo/vector-icons";
import type {
  ConversationMemberDTO,
  MemberRole,
  MuteConversationMemberInput,
  PublicUser,
} from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  buildMemberActionSheetItems,
  buildMuteActionSheetItems,
  buildRoleActionSheetItems,
} from "../../lib/memberModerationActions";
import { buildRemoveMemberConfirm } from "../../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../../theme";
import { type ActionSheetItem, Btn, createThemedStyles, SearchBar } from "../../ui";
import { MobileUserAvatar, StatusEmojiBadge } from "../MobileUserAvatar";
import { UserPickRow } from "../UserPickRow";

function formatMuteBadgeLabel(chatMutedUntil?: string | null): string | null {
  if (!chatMutedUntil) return null;
  const ts = Date.parse(chatMutedUntil);
  if (!Number.isFinite(ts) || ts <= Date.now()) return null;
  const dt = new Date(ts);
  if (dt.getUTCFullYear() >= 2090 || ts - Date.now() > 10 * 365 * 24 * 60 * 60 * 1000) {
    return "Мут навсегда";
  }
  return `Мут до ${dt.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
}

interface ChatInfoMembersSectionProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  currentUserId: string;
  canModerate: boolean;
  canManageMembers: boolean;
  members: ConversationMemberDTO[];
  allUsers: PublicUser[];
  onRefreshMembers: () => Promise<void>;
  onOpenUserProfile: (userId: string) => void;
  onOpenActionSheet: (sheet: {
    title: string;
    subtitle?: string;
    items: ActionSheetItem[];
  }) => void;
  onError: (msg: string) => void;
}

const ROLE_META: Record<
  MemberRole,
  { label: string; bg: "warn" | "primary" | "violet" | "neutral" }
> = {
  owner: { label: "Владелец", bg: "warn" },
  admin: { label: "Админ", bg: "primary" },
  moderator: { label: "Модератор", bg: "violet" },
  member: { label: "Участник", bg: "neutral" },
  readonly: { label: "Только чтение", bg: "neutral" },
};

export function ChatInfoMembersSection({
  serverUrl,
  token,
  conversationId,
  currentUserId,
  canModerate,
  canManageMembers,
  members,
  allUsers,
  onRefreshMembers,
  onOpenUserProfile,
  onOpenActionSheet,
  onError,
}: ChatInfoMembersSectionProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [search, setSearch] = useState("");
  const [addingMode, setAddingMode] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [selectedToAdd, setSelectedToAdd] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const memberIds = useMemo(() => new Set(members.map((m) => m.userId)), [members]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => m.displayName.toLowerCase().includes(q) || (m.email ?? "").toLowerCase().includes(q),
    );
  }, [members, search]);

  const candidates = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return allUsers.filter((u) => {
      if (memberIds.has(u.id) || u.role === "ai_agent" || u.role === "guest") return false;
      if (!q) return true;
      return u.displayName.toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q);
    });
  }, [addSearch, allUsers, memberIds]);

  const handleAddMembers = async () => {
    if (selectedToAdd.length === 0) return;
    setBusy(true);
    try {
      await mobileApi.addConversationMembers(serverUrl, token, conversationId, selectedToAdd);
      setSelectedToAdd([]);
      setAddingMode(false);
      setAddSearch("");
      await onRefreshMembers();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось добавить участников");
    } finally {
      setBusy(false);
    }
  };

  const canActOnMember = (m: ConversationMemberDTO) => {
    if (m.userId === currentUserId || m.role === "owner") return false;
    if (canManageMembers) return true;
    return canModerate && m.role !== "admin" && m.role !== "moderator";
  };

  const applyRole = (m: ConversationMemberDTO, nextRole: MemberRole) => {
    void mobileApi
      .updateConversationMemberRole(serverUrl, token, conversationId, m.userId, nextRole)
      .then(() => onRefreshMembers())
      .catch((e) => onError(e instanceof Error ? e.message : "Не удалось изменить роль"));
  };

  const applyMute = (m: ConversationMemberDTO, payload: MuteConversationMemberInput) => {
    void mobileApi
      .muteConversationMember(serverUrl, token, conversationId, m.userId, payload)
      .then(() => onRefreshMembers())
      .catch((e) => onError(e instanceof Error ? e.message : "Не удалось изменить мут"));
  };

  const openRoleMenu = (m: ConversationMemberDTO) => {
    onOpenActionSheet({
      title: `Роль: ${m.displayName}`,
      subtitle: `Текущая: ${ROLE_META[m.role].label}`,
      items: buildRoleActionSheetItems(m.role, (role) => applyRole(m, role)),
    });
  };

  const openMuteMenu = (m: ConversationMemberDTO) => {
    const activeMute = formatMuteBadgeLabel(m.chatMutedUntil);
    onOpenActionSheet({
      title: `Мут: ${m.displayName}`,
      subtitle: activeMute ?? "Ограничить отправку сообщений",
      items: buildMuteActionSheetItems(activeMute, (payload) => applyMute(m, payload)),
    });
  };

  const openMemberActions = (m: ConversationMemberDTO) => {
    if (!canActOnMember(m)) {
      onOpenUserProfile(m.userId);
      return;
    }
    const activeMute = formatMuteBadgeLabel(m.chatMutedUntil);
    onOpenActionSheet({
      title: m.displayName,
      subtitle: m.email || undefined,
      items: buildMemberActionSheetItems({
        member: m,
        activeMuteLabel: activeMute,
        canManageMembers,
        onProfile: () => onOpenUserProfile(m.userId),
        onOpenRoles: () => setTimeout(() => openRoleMenu(m), 0),
        onOpenMute: () => setTimeout(() => openMuteMenu(m), 0),
        onRemove: () => {
          const confirm = buildRemoveMemberConfirm(m.displayName, () => {
            void mobileApi
              .removeConversationMember(serverUrl, token, conversationId, m.userId)
              .then(() => onRefreshMembers())
              .catch((e) =>
                onError(e instanceof Error ? e.message : "Не удалось удалить участника"),
              );
          });
          Alert.alert(confirm.title, confirm.message, confirm.buttons);
        },
      }),
    });
  };

  const roleStyle = (role: MemberRole) => {
    const tone = ROLE_META[role]?.bg ?? "neutral";
    if (tone === "warn") return { bg: colors.warnSurface, fg: colors.warnText };
    if (tone === "primary") return { bg: colors.primarySurface, fg: colors.primary };
    if (tone === "violet") return { bg: colors.violetSurface, fg: colors.violetText };
    return { bg: colors.surfaceAlt, fg: colors.textMuted };
  };

  return (
    <View style={s.wrap}>
      <View style={s.headerRow}>
        <Text style={s.sectionTitle}>Участники ({members.length})</Text>
        {canManageMembers ? (
          <Pressable
            onPress={() => {
              setAddingMode((v) => !v);
              setSelectedToAdd([]);
            }}
            style={s.addToggleBtn}
          >
            <Ionicons
              name={addingMode ? "close-outline" : "person-add-outline"}
              size={15}
              color={colors.primary}
            />
            <Text style={s.addToggleTxt}>{addingMode ? "Скрыть" : "Добавить"}</Text>
          </Pressable>
        ) : null}
      </View>

      {addingMode ? (
        <View style={s.addBox}>
          <SearchBar
            value={addSearch}
            onChangeText={setAddSearch}
            placeholder="Найти сотрудника для добавления..."
          />
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={s.candidatesScroll}
            contentContainerStyle={s.candidatesList}
          >
            {candidates.slice(0, 30).map((u) => (
              <UserPickRow
                key={u.id}
                serverUrl={serverUrl}
                user={u}
                showCheckbox
                selected={selectedToAdd.includes(u.id)}
                onPress={() =>
                  setSelectedToAdd((prev) =>
                    prev.includes(u.id) ? prev.filter((x) => x !== u.id) : [...prev, u.id],
                  )
                }
              />
            ))}
          </ScrollView>
          <Btn
            label={`Добавить (${selectedToAdd.length})`}
            variant="primary"
            size="sm"
            loading={busy}
            disabled={selectedToAdd.length === 0}
            onPress={() => {
              void handleAddMembers();
            }}
          />
        </View>
      ) : null}

      <SearchBar value={search} onChangeText={setSearch} placeholder="Поиск среди участников..." />

      <View style={s.list}>
        {filteredMembers.map((m) => {
          const badge = roleStyle(m.role);
          const showRoleBadge = m.role === "owner" || m.role === "admin" || m.role === "moderator";
          const isExternal = m.isExternal || m.userRole === "guest";
          const muteLabel = formatMuteBadgeLabel(m.chatMutedUntil);
          const canAct = canActOnMember(m);
          return (
            <Pressable
              key={m.userId}
              onPress={() => onOpenUserProfile(m.userId)}
              onLongPress={() => openMemberActions(m)}
              style={s.memberRow}
            >
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={m.displayName}
                avatarUrl={m.avatarUrl}
                size={36}
              />
              <View style={s.memberMeta}>
                <View style={s.memberTop}>
                  <Text style={s.memberName} numberOfLines={1}>
                    {m.displayName}
                  </Text>
                  <StatusEmojiBadge emoji={m.statusEmoji} size={13} />
                  {showRoleBadge ? (
                    <View style={[s.badge, { backgroundColor: badge.bg }]}>
                      <Ionicons name="shield-checkmark" size={11} color={badge.fg} />
                      <Text style={[s.badgeTxt, { color: badge.fg }]}>
                        {ROLE_META[m.role].label}
                      </Text>
                    </View>
                  ) : null}
                  {m.role === "readonly" ? (
                    <View style={[s.badge, { backgroundColor: colors.surfaceAlt }]}>
                      <Text style={[s.badgeTxt, { color: colors.textMuted }]}>Только чтение</Text>
                    </View>
                  ) : null}
                  {muteLabel ? (
                    <View style={[s.badge, { backgroundColor: colors.dangerSurface }]}>
                      <Ionicons name="notifications-off" size={10} color={colors.dangerText} />
                      <Text style={[s.badgeTxt, { color: colors.dangerText }]}>{muteLabel}</Text>
                    </View>
                  ) : null}
                  {isExternal ? (
                    <View style={[s.badge, { backgroundColor: colors.warnSurface }]}>
                      <Text style={[s.badgeTxt, { color: colors.warnText }]}>Внешний</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={s.memberSub} numberOfLines={1}>
                  {m.statusText || m.email || ROLE_META[m.role].label}
                </Text>
              </View>
              {canAct ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Действия с участником ${m.displayName}`}
                  hitSlop={8}
                  onPress={() => openMemberActions(m)}
                >
                  <Ionicons name="ellipsis-vertical" size={16} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 8, marginTop: 8 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  addToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  addToggleTxt: { fontSize: 12, fontWeight: "700", color: c.primary },
  addBox: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 8,
  },
  candidatesScroll: { maxHeight: 220 },
  candidatesList: { gap: 6 },
  list: { gap: 6, paddingBottom: 16 },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  memberMeta: { flex: 1, minWidth: 0 },
  memberTop: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
  memberName: { fontSize: 14, fontWeight: "600", color: c.text, flexShrink: 1 },
  memberSub: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  badgeTxt: { fontSize: 10, fontWeight: "700" },
}));
