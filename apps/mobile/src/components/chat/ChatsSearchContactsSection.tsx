import { Ionicons } from "@expo/vector-icons";
import { formatQuickSearchContactSubtitle, type PublicUser } from "@lsm/shared/client";
import { memo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { usePresence } from "../../realtimeStores";
import { useAppTheme } from "../../theme";
import { createThemedStyles, hapticLight } from "../../ui";
import { MobileUserAvatar, StatusEmojiBadge } from "../MobileUserAvatar";

const MobileSearchContactRow = memo(function MobileSearchContactRow({
  serverUrl,
  contact,
  busy,
  disabled,
  onStartDm,
}: {
  serverUrl: string;
  contact: PublicUser;
  busy: boolean;
  disabled: boolean;
  onStartDm: (userId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const presence = usePresence(contact.id);
  const subtitle = formatQuickSearchContactSubtitle(contact);

  return (
    <Pressable
      testID={`chats-search-contact-${contact.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Начать чат с ${contact.displayName}`}
      disabled={disabled}
      onPress={() => {
        hapticLight();
        onStartDm(contact.id);
      }}
      style={({ pressed }) => [s.row, pressed && s.rowPressed, disabled && !busy && s.rowDisabled]}
    >
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={contact.displayName}
        avatarUrl={contact.avatarUrl}
        size={42}
        fontSize={15}
        presenceStatus={presence?.status ?? null}
        ring
        ringColor={colors.surface}
      />
      <View style={s.body}>
        <View style={s.nameLine}>
          <Text style={s.name} numberOfLines={1}>
            {contact.displayName}
          </Text>
          <StatusEmojiBadge emoji={contact.statusEmoji} size={13} />
        </View>
        <Text style={s.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <View style={s.actionPill}>
        {busy ? (
          <ActivityIndicator size="small" color={colors.accent} />
        ) : (
          <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.accent} />
        )}
        <Text style={s.actionTxt}>Начать чат</Text>
      </View>
    </Pressable>
  );
});

/**
 * Displays matching directory contacts inside the Mobile Chats quick search so users can start
 * a first-time 1-on-1 chat directly without switching to the Contacts tab.
 */
export function ChatsSearchContactsSection({
  serverUrl,
  contacts,
  noChatsFound,
  busyUserId,
  onStartDm,
}: {
  serverUrl: string;
  contacts: PublicUser[];
  noChatsFound: boolean;
  busyUserId: string | null;
  onStartDm: (userId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  if (contacts.length === 0) return null;

  return (
    <View
      testID="chats-search-contacts-section"
      style={[s.section, !noChatsFound && s.sectionBordered]}
    >
      <View style={s.headerWrap}>
        <View style={s.headerRow}>
          <Ionicons name="people-outline" size={14} color={colors.accent} />
          <Text style={s.headerTitle}>Из контактов ({contacts.length})</Text>
        </View>
        {noChatsFound ? (
          <Text testID="chats-search-contacts-hint" style={s.hint}>
            В чатах не найдено — выберите контакт, чтобы начать диалог
          </Text>
        ) : null}
      </View>
      <View style={s.list}>
        {contacts.map((contact) => (
          <MobileSearchContactRow
            key={contact.id}
            serverUrl={serverUrl}
            contact={contact}
            busy={busyUserId === contact.id}
            disabled={busyUserId !== null}
            onStartDm={onStartDm}
          />
        ))}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  section: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, gap: 8 },
  sectionBordered: { borderTopWidth: 1, borderTopColor: c.surfaceBorder, marginTop: 6 },
  headerWrap: { gap: 2, paddingHorizontal: 2 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  headerTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textMuted,
    textTransform: "uppercase",
  },
  hint: { fontSize: 12, color: c.textSecondary },
  list: { gap: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  rowPressed: { opacity: 0.85, backgroundColor: c.surfaceAlt },
  rowDisabled: { opacity: 0.6 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  nameLine: { flexDirection: "row", alignItems: "center", gap: 5 },
  name: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: c.text },
  subtitle: { fontSize: 12, color: c.textMuted },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: c.accentSoft,
  },
  actionTxt: { fontSize: 12, fontWeight: "700", color: c.accent },
}));
