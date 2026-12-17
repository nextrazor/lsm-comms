import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

/** Department toggle chips card for batch adding/removing team members. */
export function ParticipantDepartmentTagsBox({
  departmentTags,
  selectableUsers,
  selectedSet,
  onToggleTag,
}: {
  departmentTags: readonly string[];
  selectableUsers: readonly PublicUser[];
  selectedSet: ReadonlySet<string>;
  onToggleTag: (tag: string) => void;
}) {
  const s = useStyles();
  return (
    <View style={s.tagsBox}>
      <Text style={s.subNote}>Нажмите отдел, чтобы добавить или убрать команду:</Text>
      <View style={s.tagsWrap}>
        {departmentTags.map((tag) => {
          const members = selectableUsers.filter((u) => u.tags.includes(tag));
          const active = members.length > 0 && members.every((u) => selectedSet.has(u.id));
          return (
            <Pressable
              key={tag}
              onPress={() => onToggleTag(tag)}
              style={[s.tagChip, active && s.tagChipActive]}
            >
              <Text style={[s.tagChipText, active && s.tagChipTextActive]}>
                {tag} ({members.length})
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Exchange GAL suggestion list inside Mobile participant picker. */
export function ParticipantGalResultsBox({
  galConnected,
  galLoading,
  galContacts,
  externalEmails,
  selectedSet,
  userEmailIndex,
  onPickContact,
}: {
  galConnected: boolean;
  galLoading: boolean;
  galContacts: readonly ExchangeContactDTO[];
  externalEmails: readonly string[];
  selectedSet: ReadonlySet<string>;
  userEmailIndex: ReadonlyMap<string, PublicUser>;
  onPickContact: (email: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.galBox}>
      <View style={s.galHeader}>
        <Text style={s.subNote}>{galConnected ? "Exchange GAL" : "Контакты Exchange"}</Text>
        {galLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      </View>
      {galContacts.slice(0, 5).map((contact) => {
        const lower = contact.email.trim().toLowerCase();
        const isAdded =
          externalEmails.some((e) => e.toLowerCase() === lower) ||
          selectedSet.has(userEmailIndex.get(lower)?.id ?? "");
        return (
          <Pressable
            key={contact.email}
            onPress={() => onPickContact(contact.email)}
            style={[s.userRow, isAdded && s.userRowActive]}
          >
            <View style={s.userInfo}>
              <Text style={s.userName} numberOfLines={1}>
                {contact.displayName || contact.email}
              </Text>
              <Text style={s.userSub} numberOfLines={1}>
                {contact.email}
                {contact.department ? ` · ${contact.department}` : ""}
              </Text>
            </View>
            <Ionicons
              name={isAdded ? "checkmark-circle" : "add-circle-outline"}
              size={20}
              color={isAdded ? colors.accent : colors.textDim}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  tagsBox: {
    gap: 6,
    padding: 10,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tagChipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  tagChipText: { color: colors.textSecondary, fontSize: 12, fontWeight: "500" },
  tagChipTextActive: { color: colors.primaryText, fontWeight: "700" },
  galBox: {
    gap: 4,
    padding: 8,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  galHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  subNote: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: colors.surfaceSubtle,
  },
  userRowActive: { backgroundColor: colors.accentSoft, borderColor: colors.infoBorder },
  userInfo: { flex: 1, minWidth: 0, gap: 1 },
  userName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  userSub: { color: colors.textSecondary, fontSize: 11 },
}));
