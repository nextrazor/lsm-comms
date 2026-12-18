import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { Btn, createThemedStyles, FormField } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

/** Colleagues list section rendered above Exchange contacts in the mobile participant picker. */
export function ParticipantColleaguesListBox({
  serverUrl,
  visibleUsers,
  selectedSet,
  hiddenColleagueCount,
  showAllColleagues,
  hasSearchQuery,
  totalFilteredCount,
  hasExternalFallback,
  onToggleUser,
  onToggleShowAll,
}: {
  serverUrl: string;
  visibleUsers: readonly PublicUser[];
  selectedSet: ReadonlySet<string>;
  hiddenColleagueCount: number;
  showAllColleagues: boolean;
  hasSearchQuery: boolean;
  totalFilteredCount: number;
  hasExternalFallback: boolean;
  onToggleUser: (userId: string) => void;
  onToggleShowAll: (showAll: boolean) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.list}>
      <Text style={s.sectionHint}>Коллеги</Text>
      {visibleUsers.map((u) => {
        const checked = selectedSet.has(u.id);
        return (
          <Pressable
            key={u.id}
            onPress={() => onToggleUser(u.id)}
            style={[s.userRow, checked && s.userRowActive]}
          >
            <MobileUserAvatar
              serverUrl={serverUrl}
              displayName={u.displayName}
              avatarUrl={u.avatarUrl}
              size={32}
              fontSize={12}
            />
            <View style={s.userInfo}>
              <Text style={s.userName} numberOfLines={1}>
                {u.displayName}
              </Text>
              <Text style={s.userSub} numberOfLines={1}>
                {u.jobTitle || u.email || (u.tags[0] ?? "Сотрудник")}
              </Text>
            </View>
            <Ionicons
              name={checked ? "checkmark-circle" : "ellipse-outline"}
              size={21}
              color={checked ? colors.accent : colors.textDim}
            />
          </Pressable>
        );
      })}
      {hiddenColleagueCount > 0 ? (
        <Pressable onPress={() => onToggleShowAll(true)} style={s.moreColleaguesBtn}>
          <Text style={s.expandText}>Показать всех коллег (+{hiddenColleagueCount})</Text>
        </Pressable>
      ) : showAllColleagues && !hasSearchQuery && totalFilteredCount > 6 ? (
        <Pressable onPress={() => onToggleShowAll(false)} style={s.moreColleaguesBtn}>
          <Text style={s.expandText}>Свернуть список коллег</Text>
        </Pressable>
      ) : null}
      {visibleUsers.length === 0 ? (
        <Text style={s.emptyText}>
          {hasExternalFallback ? "Среди коллег совпадений нет" : "Никого не найдено"}
        </Text>
      ) : null}
    </View>
  );
}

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

/** One-tap email invite action + optional manual email input rendered below colleagues. */
export function ParticipantEmailInviteControls({
  canAddQueryAsEmail,
  normalizedQueryEmail,
  onQuickAddEmail,
  showEmailPanel,
  exchangeConnected,
  emailInput,
  emailError,
  onChangeEmailInput,
  onSubmitEmailInput,
}: {
  canAddQueryAsEmail: boolean;
  normalizedQueryEmail: string;
  onQuickAddEmail: () => void;
  showEmailPanel: boolean;
  exchangeConnected: boolean;
  emailInput: string;
  emailError: string | null;
  onChangeEmailInput: (txt: string) => void;
  onSubmitEmailInput: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <>
      {canAddQueryAsEmail ? (
        <Pressable onPress={onQuickAddEmail} style={s.quickEmailRow}>
          <View style={s.extAvatar}>
            <Ionicons name="mail-outline" size={14} color={colors.cyanText} />
          </View>
          <View style={s.userInfo}>
            <Text style={s.userName} numberOfLines={1}>
              Пригласить {normalizedQueryEmail}
            </Text>
            <Text style={s.userSub}>Внешний участник по email</Text>
          </View>
          <Ionicons name="add-circle-outline" size={20} color={colors.accent} />
        </Pressable>
      ) : null}

      {showEmailPanel ? (
        <FormField
          value={emailInput}
          onChangeText={onChangeEmailInput}
          placeholder={
            exchangeConnected ? "name@company.ru или имя в Exchange GAL" : "name@company.ru"
          }
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          error={emailError}
          onSubmitEditing={onSubmitEmailInput}
          right={
            <Btn size="xs" variant="secondary" label="Добавить" onPress={onSubmitEmailInput} />
          }
        />
      ) : null}
    </>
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
            key={lower}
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
  list: { gap: 4 },
  sectionHint: { color: colors.textDim, fontSize: 11, fontWeight: "600", paddingHorizontal: 2 },
  moreColleaguesBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  expandText: { color: colors.accent, fontSize: 11.5, fontWeight: "600" },
  emptyText: { color: colors.textDim, fontSize: 12, textAlign: "center", paddingVertical: 10 },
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
  quickEmailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.cyanBorder,
    backgroundColor: colors.cyanSurface,
  },
  extAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.cyanSurface,
    alignItems: "center",
    justifyContent: "center",
  },
}));
