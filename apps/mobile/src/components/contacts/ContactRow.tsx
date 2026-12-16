import Ionicons from "@expo/vector-icons/Ionicons";
import { isContactActivated } from "@lsm/shared/client";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLastSeenLabel } from "../../chatUtils";
import { usePresence } from "../../realtimeStores";
import { useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import { Badge, Btn, createThemedStyles } from "../../ui";
import { MobileUserAvatar, StatusEmojiBadge } from "../MobileUserAvatar";

export interface ContactRowProps {
  item: PublicUser;
  serverUrl: string;
  isSelf: boolean;
  isAdmin: boolean;
  showEmailBtn: boolean;
  onProfile: (u: PublicUser) => void;
  onSelectTag: (tag: string) => void;
  onStartDm: (uid: string) => void;
  onStartCall: (uid: string, withVideo: boolean) => void;
  onSendEmail?: (email: string) => void;
  onEditOwnProfile?: () => void;
  onAdminMenu: (u: PublicUser) => void;
}

export const ContactRow = memo(function ContactRow({
  item,
  serverUrl,
  isSelf,
  isAdmin,
  showEmailBtn,
  onProfile,
  onSelectTag,
  onStartDm,
  onStartCall,
  onSendEmail,
  onEditOwnProfile,
  onAdminMenu,
}: ContactRowProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const pr = usePresence(item.id);
  const status = pr?.status ?? undefined;
  const presenceText = formatLastSeenLabel(status, pr?.lastSeenAt);
  const subContact = [item.email, item.phone].filter(Boolean).join(" · ");
  const itemEmail = item.email;
  const activated = isContactActivated(item);
  const showNotActivated = item.hasLoggedIn !== undefined && !activated;

  return (
    <Pressable
      testID={`contact-card-${item.id}`}
      style={({ pressed }) => [s.row, pressed && { opacity: 0.9 }]}
      onPress={() => onProfile(item)}
    >
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={item.displayName}
        avatarUrl={item.avatarUrl}
        size={46}
        fontSize={16}
        presenceStatus={status ?? null}
        ring
        ringColor={colors.surface}
      />

      <View style={s.rowBody}>
        <View style={s.nameLine}>
          <Text style={s.name} numberOfLines={1}>
            {item.displayName}
          </Text>
          <StatusEmojiBadge emoji={item.statusEmoji} size={14} />
          {item.role === "admin" ? <Badge tone="violet" label="Админ" size="xs" /> : null}
          {isSelf ? <Badge tone="neutral" label="Вы" size="xs" /> : null}
          {item.hasDesktopApp ? (
            <Badge
              testID={`contact-app-desktop-${item.id}`}
              tone="accent"
              icon="desktop-outline"
              label="Десктоп"
              size="xs"
            />
          ) : null}
          {item.hasMobileApp ? (
            <Badge
              testID={`contact-app-mobile-${item.id}`}
              tone="success"
              icon="phone-portrait-outline"
              label="Телефон"
              size="xs"
            />
          ) : null}
          {showNotActivated ? (
            <Badge
              testID={`contact-not-activated-${item.id}`}
              tone="neutral"
              label="Не заходил"
              size="xs"
            />
          ) : null}
        </View>

        {item.jobTitle || item.statusText ? (
          <Text style={s.jobLine} numberOfLines={1}>
            {[item.jobTitle, item.statusText].filter(Boolean).join(" · ")}
          </Text>
        ) : null}

        <Text
          style={[
            s.sub,
            status === "online" && { color: colors.successText },
            status === "in_call" && { color: colors.warningText },
          ]}
          numberOfLines={1}
        >
          {presenceText
            ? `${presenceText}${subContact ? ` · ${subContact}` : ""}`
            : subContact || "Сотрудник"}
        </Text>

        {item.tags.length > 0 ? (
          <View style={s.userTags}>
            {item.tags.map((t) => (
              <Pressable
                key={t}
                hitSlop={4}
                onPress={() => onSelectTag(t)}
                style={({ pressed }) => [s.tagChip, pressed && { opacity: 0.72 }]}
              >
                <Text style={s.tagChipText}>#{t}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={s.actions}>
        {isSelf ? (
          onEditOwnProfile ? (
            <Btn label="Мой профиль" variant="outline" size="xs" onPress={onEditOwnProfile} />
          ) : null
        ) : (
          <>
            <Pressable
              hitSlop={6}
              accessibilityLabel="Написать в чат"
              style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
              onPress={() => onStartDm(item.id)}
            >
              <Ionicons name="chatbubble-outline" size={16} color={colors.text} />
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityLabel="Аудиозвонок"
              style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
              onPress={() => onStartCall(item.id, false)}
            >
              <Ionicons name="call-outline" size={16} color={colors.success} />
            </Pressable>
            <Pressable
              hitSlop={6}
              accessibilityLabel="Видеозвонок"
              style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
              onPress={() => onStartCall(item.id, true)}
            >
              <Ionicons name="videocam-outline" size={16} color={colors.accent} />
            </Pressable>
            {showEmailBtn && itemEmail && onSendEmail ? (
              <Pressable
                hitSlop={6}
                accessibilityLabel="Написать письмо"
                style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
                onPress={() => onSendEmail(itemEmail)}
              >
                <Ionicons name="mail-outline" size={16} color={colors.cyan} />
              </Pressable>
            ) : null}
          </>
        )}
        {isAdmin ? (
          <Pressable
            hitSlop={6}
            accessibilityLabel="Действия администратора"
            style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
            onPress={() => onAdminMenu(item)}
          >
            <Ionicons name="ellipsis-vertical" size={15} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
});

const useStyles = createThemedStyles((colors) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  nameLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5 },
  name: { color: colors.text, fontSize: 15, fontWeight: "700", flexShrink: 1 },
  jobLine: { color: colors.textSecondary, fontSize: 12 },
  sub: { color: colors.textMuted, fontSize: 12 },
  userTags: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 4 },
  tagChip: {
    backgroundColor: colors.accentSoft,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tagChipText: { color: colors.primaryText, fontSize: 10.5, fontWeight: "600" },
  actions: { flexDirection: "row", alignItems: "center", gap: 5 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
}));
