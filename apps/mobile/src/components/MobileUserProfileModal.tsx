import Ionicons from "@expo/vector-icons/Ionicons";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { usePresence } from "../realtimeStores";
import { useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import { Btn, createThemedStyles, type IoniconName, ModalSheet } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

export interface MobileUserProfileModalProps {
  visible: boolean;
  serverUrl: string;
  user: PublicUser | null;
  currentUserId: string;
  onClose: () => void;
  onStartDm?: (userId: string) => void;
  onStartCall?: (userId: string) => void;
}

export function MobileUserProfileModal({
  visible,
  serverUrl,
  user,
  currentUserId,
  onClose,
  onStartDm,
  onStartCall,
}: MobileUserProfileModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const presence = usePresence(visible && user ? user.id : null);
  if (!visible || !user) return null;

  const isSelf = user.id === currentUserId;
  const presenceLabel =
    presence?.status === "in_call"
      ? "В звонке"
      : presence?.status === "online"
        ? "В сети"
        : "Не в сети";
  const rows: { icon: IoniconName; label: string; value?: string | null; onPress?: () => void }[] =
    [
      { icon: "person-outline", label: "ФИО", value: user.fullName },
      { icon: "briefcase-outline", label: "Должность", value: user.jobTitle },
      {
        icon: "call-outline",
        label: "Телефон",
        value: user.phone,
        onPress: user.phone ? () => void Linking.openURL(`tel:${user.phone}`) : undefined,
      },
      { icon: "mail-outline", label: "Email", value: user.email },
      { icon: "location-outline", label: "Адрес", value: user.address },
      { icon: "document-text-outline", label: "Описание", value: user.bio },
    ];

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Профиль пользователя"
      scrollable
      maxHeight="86%"
      footer={
        !isSelf && (onStartDm || onStartCall) ? (
          <View style={s.actions}>
            {onStartCall ? (
              <Btn
                label="Позвонить"
                icon="call"
                variant="secondary"
                onPress={() => {
                  onClose();
                  onStartCall(user.id);
                }}
                style={{ flex: 1 }}
              />
            ) : null}
            {onStartDm ? (
              <Btn
                label="Написать"
                icon="chatbubble-ellipses"
                onPress={() => {
                  onClose();
                  onStartDm(user.id);
                }}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        ) : undefined
      }
    >
      <View style={s.hero}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={76}
          fontSize={24}
        />
        <View style={s.heroText}>
          <View style={s.nameRow}>
            <Text style={s.displayName} numberOfLines={2}>
              {user.displayName}
            </Text>
            {user.statusEmoji ? <Text style={s.statusEmoji}>{user.statusEmoji}</Text> : null}
          </View>
          {user.fullName && user.fullName !== user.displayName ? (
            <Text style={s.fullName}>{user.fullName}</Text>
          ) : null}
          <View style={s.badgeRow}>
            <View style={s.rolePill}>
              <Text style={s.rolePillText}>{ROLE_LABELS[user.role]}</Text>
            </View>
            <Text style={s.presence}>{presenceLabel}</Text>
          </View>
        </View>
      </View>

      {user.statusEmoji || user.statusText ? (
        <View style={s.statusBanner}>
          {user.statusEmoji ? <Text style={s.statusEmoji}>{user.statusEmoji}</Text> : null}
          <Text style={s.statusBannerText}>{user.statusText || "Статус установлен"}</Text>
        </View>
      ) : null}

      {rows
        .filter((r) => Boolean(r.value))
        .map((r) =>
          r.onPress ? (
            <Pressable key={r.label} onPress={r.onPress} style={s.infoRow}>
              <Ionicons name={r.icon} size={16} color={colors.primary} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.infoLabel}>{r.label}</Text>
                <Text style={[s.infoVal, { color: colors.primary }]}>{r.value}</Text>
              </View>
            </Pressable>
          ) : (
            <View key={r.label} style={s.infoRow}>
              <Ionicons name={r.icon} size={16} color={colors.textMuted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.infoLabel}>{r.label}</Text>
                <Text style={s.infoVal}>{r.value}</Text>
              </View>
            </View>
          ),
        )}

      {user.tags.length > 0 ? (
        <View style={s.tagsWrap}>
          {user.tags.map((t) => (
            <View key={t} style={s.tagPill}>
              <Text style={s.tagText}>#{t}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  hero: { flexDirection: "row", alignItems: "center", gap: 14, paddingBottom: 4 },
  heroText: { flex: 1, minWidth: 0, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  displayName: { color: colors.text, fontSize: 18, fontWeight: "700", flexShrink: 1 },
  statusEmoji: { fontSize: 18 },
  fullName: { color: colors.textMuted, fontSize: 13 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2 },
  rolePill: {
    backgroundColor: colors.primarySurface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  rolePillText: { color: colors.primaryText, fontSize: 11.5, fontWeight: "600" },
  presence: { color: colors.textMuted, fontSize: 12 },
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  statusBannerText: { color: colors.text, fontSize: 13.5, flex: 1 },
  infoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.surfaceBorder,
  },
  infoLabel: { color: colors.textMuted, fontSize: 11.5 },
  infoVal: { color: colors.text, fontSize: 14, lineHeight: 19 },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  tagPill: {
    backgroundColor: colors.inputBg,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tagText: { color: colors.textMuted, fontSize: 12 },
  actions: { flexDirection: "row", gap: 10 },
}));
