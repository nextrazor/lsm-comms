import Ionicons from "@expo/vector-icons/Ionicons";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import { Badge, copyText, createThemedStyles, type IoniconName } from "../../ui";
import { MobileUserAvatar, StatusEmojiBadge } from "../MobileUserAvatar";

const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

export function ProfileHeroCard({
  serverUrl,
  user,
  status,
  presenceLabel,
  presenceToneColor,
}: {
  serverUrl: string;
  user: PublicUser;
  status: "online" | "in_call" | "offline" | null;
  presenceLabel: string;
  presenceToneColor: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View style={s.heroCard}>
      <View pointerEvents="none" style={s.heroAccentLayer} />
      <View pointerEvents="none" style={s.heroVioletLayer} />
      <View style={s.heroRow}>
        <MobileUserAvatar
          serverUrl={serverUrl}
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={80}
          fontSize={26}
          presenceStatus={status}
          ring
          ringColor={colors.surface}
          testID="user-profile-avatar"
        />
        <View style={s.heroText}>
          <View style={s.nameRow}>
            <Text style={s.displayName} numberOfLines={2}>
              {user.displayName}
            </Text>
            <StatusEmojiBadge emoji={user.statusEmoji} size={18} />
          </View>
          {user.fullName && user.fullName !== user.displayName ? (
            <Text style={s.fullName} numberOfLines={1}>
              {user.fullName}
            </Text>
          ) : null}
          <View style={s.badgeRow}>
            <Badge
              tone={user.role === "admin" ? "violet" : "accent"}
              icon={user.role === "admin" ? "shield-checkmark-outline" : "person-outline"}
              label={ROLE_LABELS[user.role]}
              size="xs"
            />
            <Text style={[s.presence, { color: presenceToneColor }]} numberOfLines={1}>
              {presenceLabel}
            </Text>
          </View>
        </View>
      </View>

      {user.statusEmoji || user.statusText ? (
        <View style={s.statusBanner}>
          {user.statusEmoji ? <Text style={s.statusEmoji}>{user.statusEmoji}</Text> : null}
          <Text style={s.statusBannerText}>{user.statusText || "Статус установлен"}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ProfileInfoRows({
  user,
  copiedEmail,
  onCopiedEmail,
}: {
  user: PublicUser;
  copiedEmail: boolean;
  onCopiedEmail: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const rows: Array<{
    icon: IoniconName;
    label: string;
    value: string;
    isLink?: boolean;
    isEmail?: boolean;
    onPress?: () => void;
  }> = [];

  if (user.fullName) rows.push({ icon: "person-outline", label: "ФИО", value: user.fullName });
  if (user.jobTitle)
    rows.push({ icon: "briefcase-outline", label: "Должность", value: user.jobTitle });
  if (user.phone) {
    const phone = user.phone;
    rows.push({
      icon: "call-outline",
      label: "Телефон",
      value: phone,
      isLink: true,
      onPress: () => {
        void Linking.openURL(`tel:${phone}`).catch(() => {});
      },
    });
  }
  if (user.email) {
    const email = user.email;
    rows.push({
      icon: "mail-outline",
      label: "Email",
      value: email,
      isEmail: true,
      onPress: () => {
        void copyText(email).then((ok) => {
          if (ok) onCopiedEmail();
        });
      },
    });
  }
  if (user.address) rows.push({ icon: "location-outline", label: "Адрес", value: user.address });
  if (user.bio) rows.push({ icon: "document-text-outline", label: "Описание", value: user.bio });

  return (
    <View style={s.rowsList}>
      {rows.map((row) => (
        <Pressable
          key={row.label}
          disabled={!row.onPress}
          onPress={row.onPress}
          style={({ pressed }) => [s.infoRow, pressed && row.onPress && { opacity: 0.72 }]}
        >
          <Ionicons
            name={row.icon}
            size={17}
            color={row.isLink ? colors.accent : colors.textMuted}
            style={s.rowIcon}
          />
          <View style={s.rowBody}>
            <Text style={s.infoLabel}>{row.label}</Text>
            <Text style={[s.infoVal, row.isLink && { color: colors.accent }]} selectable>
              {row.value}
            </Text>
          </View>
          {row.isEmail ? (
            <View style={s.copyChip}>
              <Ionicons
                name={copiedEmail ? "checkmark" : "copy-outline"}
                size={14}
                color={copiedEmail ? colors.successText : colors.textMuted}
              />
              <Text style={[s.copyText, copiedEmail && { color: colors.successText }]}>
                {copiedEmail ? "Скопировано" : "Копия"}
              </Text>
            </View>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  heroCard: {
    position: "relative",
    overflow: "hidden",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    padding: 14,
    gap: 12,
  },
  heroAccentLayer: {
    position: "absolute",
    top: -24,
    left: -24,
    width: 190,
    height: 140,
    borderRadius: 95,
    backgroundColor: colors.accentSoft,
  },
  heroVioletLayer: {
    position: "absolute",
    bottom: -30,
    right: -20,
    width: 180,
    height: 130,
    borderRadius: 90,
    backgroundColor: colors.violetSurface,
  },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  heroText: { flex: 1, minWidth: 0, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  displayName: { color: colors.text, fontSize: 18, fontWeight: "700", flexShrink: 1 },
  statusEmoji: { fontSize: 17 },
  fullName: { color: colors.textSecondary, fontSize: 13 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 },
  presence: { fontSize: 12, fontWeight: "600" },
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  statusBannerText: { color: colors.text, fontSize: 13, flex: 1 },
  rowsList: { gap: 2 },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowIcon: { alignSelf: "flex-start", marginTop: 2 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  infoLabel: { color: colors.textMuted, fontSize: 11.5 },
  infoVal: { color: colors.text, fontSize: 14, lineHeight: 19 },
  copyChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  copyText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
}));
