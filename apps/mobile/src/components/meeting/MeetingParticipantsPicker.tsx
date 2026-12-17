import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { RADII, SPACING, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, FormField, SearchBar } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface MeetingParticipantsPickerProps {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  currentUserId?: string;
  selectedIds: string[];
  onChangeSelectedIds: (ids: string[]) => void;
  optionalIds?: string[];
  onChangeOptionalIds?: (ids: string[]) => void;
  moderatorIds?: string[];
  onChangeModeratorIds?: (ids: string[]) => void;
  externalEmails: string[];
  onChangeExternalEmails: (emails: string[]) => void;
  optionalExternalEmails?: string[];
  onChangeOptionalExternalEmails?: (emails: string[]) => void;
  availableTags?: string[];
  label?: string;
}

export function MeetingParticipantsPicker({
  serverUrl,
  token,
  users,
  currentUserId,
  selectedIds,
  onChangeSelectedIds,
  optionalIds = [],
  onChangeOptionalIds,
  moderatorIds = [],
  onChangeModeratorIds,
  externalEmails,
  onChangeExternalEmails,
  optionalExternalEmails = [],
  onChangeOptionalExternalEmails,
  availableTags,
  label = "Участники встречи",
}: MeetingParticipantsPickerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [query, setQuery] = useState("");
  const [addAsOptional, setAddAsOptional] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const [showEmailPanel, setShowEmailPanel] = useState(false);
  const [emailInput, setEmailInput] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [galContacts, setGalContacts] = useState<ExchangeContactDTO[]>([]);
  const [galLoading, setGalLoading] = useState(false);
  const [galConnected, setGalConnected] = useState(false);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const optionalSet = useMemo(() => new Set(optionalIds), [optionalIds]);
  const optionalEmailSet = useMemo(
    () => new Set(optionalExternalEmails.map((e) => e.toLowerCase())),
    [optionalExternalEmails],
  );
  const moderatorSet = useMemo(() => new Set(moderatorIds), [moderatorIds]);
  const selectableUsers = useMemo(
    () => users.filter((u) => u.id !== currentUserId),
    [users, currentUserId],
  );
  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u] as const)), [users]);
  const userEmailIndex = useMemo(() => {
    const map = new Map<string, PublicUser>();
    for (const u of selectableUsers) if (u.email) map.set(u.email.trim().toLowerCase(), u);
    return map;
  }, [selectableUsers]);

  const departmentTags = useMemo(() => {
    const set = new Set<string>(availableTags ?? []);
    for (const u of selectableUsers) for (const tag of u.tags) if (tag.trim()) set.add(tag.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ru"));
  }, [selectableUsers, availableTags]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? selectableUsers
      : selectableUsers.filter((u) =>
          `${u.displayName} ${u.fullName ?? ""} ${u.email ?? ""} ${u.jobTitle ?? ""} ${u.tags.join(" ")}`
            .toLowerCase()
            .includes(q),
        );
    return list.slice(0, 24);
  }, [selectableUsers, query]);

  const galLookupQuery = (showEmailPanel ? emailInput.trim() : "") || query.trim();

  useEffect(() => {
    const trimmed = galLookupQuery.trim();
    if ((!showEmailPanel && !trimmed.includes("@") && trimmed.length < 2) || trimmed.length < 2) {
      setGalContacts([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setGalLoading(true);
      void mobileApi
        .searchExchangeContacts(serverUrl, token, trimmed, 15)
        .then((res) => {
          if (!cancelled) {
            setGalConnected(res.exchangeConnected);
            setGalContacts(res.contacts);
          }
        })
        .catch(() => {
          if (!cancelled) setGalContacts([]);
        })
        .finally(() => {
          if (!cancelled) setGalLoading(false);
        });
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [galLookupQuery, serverUrl, showEmailPanel, token]);

  const toggleUser = (userId: string) => {
    if (!selectedSet.has(userId)) {
      onChangeSelectedIds([...selectedIds, userId]);
      if (addAsOptional && onChangeOptionalIds && !optionalSet.has(userId))
        onChangeOptionalIds([...optionalIds, userId]);
      return;
    }
    onChangeSelectedIds(selectedIds.filter((id) => id !== userId));
    if (onChangeOptionalIds && optionalSet.has(userId))
      onChangeOptionalIds(optionalIds.filter((id) => id !== userId));
    if (onChangeModeratorIds && moderatorSet.has(userId))
      onChangeModeratorIds(moderatorIds.filter((id) => id !== userId));
  };

  const toggleDepartmentTag = (tag: string) => {
    const matches = selectableUsers.filter((u) => u.tags.includes(tag)).map((u) => u.id);
    if (matches.length === 0) return;
    if (matches.every((id) => selectedSet.has(id))) {
      const drop = new Set(matches);
      onChangeSelectedIds(selectedIds.filter((id) => !drop.has(id)));
      if (onChangeOptionalIds) onChangeOptionalIds(optionalIds.filter((id) => !drop.has(id)));
      if (onChangeModeratorIds) onChangeModeratorIds(moderatorIds.filter((id) => !drop.has(id)));
      return;
    }
    const fresh = matches.filter((id) => !selectedSet.has(id));
    onChangeSelectedIds(Array.from(new Set([...selectedIds, ...matches])));
    if (addAsOptional && onChangeOptionalIds && fresh.length > 0)
      onChangeOptionalIds(Array.from(new Set([...optionalIds, ...fresh])));
  };

  const addEmailOrMatch = (raw: string, fromGal = false) => {
    const clean = raw.trim().toLowerCase();
    if (!clean) return;
    if (!fromGal && !EMAIL_REGEX.test(clean))
      return setEmailError("Введите корректный email, например user@company.ru");
    setEmailError(null);
    const matched = userEmailIndex.get(clean);
    if (matched) {
      if (!selectedSet.has(matched.id)) {
        onChangeSelectedIds([...selectedIds, matched.id]);
        if (addAsOptional && onChangeOptionalIds && !optionalSet.has(matched.id))
          onChangeOptionalIds([...optionalIds, matched.id]);
      }
    } else if (!externalEmails.some((e) => e.toLowerCase() === clean)) {
      onChangeExternalEmails([...externalEmails, clean]);
      if (addAsOptional && onChangeOptionalExternalEmails && !optionalEmailSet.has(clean))
        onChangeOptionalExternalEmails([...optionalExternalEmails, clean]);
    }
    if (!fromGal) setEmailInput("");
  };

  return (
    <View style={s.wrap}>
      <View style={s.headerRow}>
        <Text style={s.label}>
          {label} ({selectedIds.length + externalEmails.length})
        </Text>
        <View style={s.quickActions}>
          {onChangeOptionalIds || onChangeOptionalExternalEmails ? (
            <Pressable
              onPress={() => setAddAsOptional((v) => !v)}
              style={[s.miniBtn, addAsOptional && s.miniBtnOptActive]}
            >
              <Text style={[s.miniBtnText, addAsOptional && { color: colors.warningText }]}>
                {addAsOptional ? "Режим: опц." : "+ Опц."}
              </Text>
            </Pressable>
          ) : null}
          {departmentTags.length > 0 ? (
            <Pressable
              onPress={() => setShowTags((v) => !v)}
              style={[s.miniBtn, showTags && s.miniBtnActive]}
            >
              <Ionicons
                name="people-outline"
                size={13}
                color={showTags ? colors.primaryText : colors.textSecondary}
              />
              <Text style={[s.miniBtnText, showTags && { color: colors.primaryText }]}>
                + По отделу
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setShowEmailPanel((v) => !v)}
            style={[s.miniBtn, showEmailPanel && s.miniBtnActive]}
          >
            <Ionicons
              name="mail-outline"
              size={13}
              color={showEmailPanel ? colors.primaryText : colors.textSecondary}
            />
            <Text style={[s.miniBtnText, showEmailPanel && { color: colors.primaryText }]}>
              + По email
            </Text>
          </Pressable>
        </View>
      </View>

      {selectedIds.length > 0 || externalEmails.length > 0 ? (
        <View style={s.selectedWrap}>
          {selectedIds.map((id) => {
            const u = usersById.get(id);
            if (!u) return null;
            const isMod = moderatorSet.has(id);
            const isOpt = optionalSet.has(id);
            return (
              <View key={id} style={[s.selectedChip, isOpt && s.optChip]}>
                <Text style={s.selectedChipText} numberOfLines={1}>
                  {u.displayName}
                </Text>
                {onChangeOptionalIds ? (
                  <Pressable
                    onPress={() =>
                      onChangeOptionalIds(
                        isOpt ? optionalIds.filter((x) => x !== id) : [...optionalIds, id],
                      )
                    }
                    hitSlop={6}
                  >
                    <Badge
                      size="xs"
                      tone={isOpt ? "warning" : "neutral"}
                      label={isOpt ? "Необяз." : "+Опц."}
                    />
                  </Pressable>
                ) : null}
                {onChangeModeratorIds ? (
                  <Pressable
                    onPress={() =>
                      onChangeModeratorIds(
                        isMod ? moderatorIds.filter((x) => x !== id) : [...moderatorIds, id],
                      )
                    }
                    hitSlop={6}
                  >
                    <Badge
                      size="xs"
                      tone={isMod ? "accent" : "neutral"}
                      label={isMod ? "Модер" : "+Модер"}
                    />
                  </Pressable>
                ) : null}
                <Pressable onPress={() => toggleUser(id)} hitSlop={6}>
                  <Ionicons name="close-circle" size={16} color={colors.textDim} />
                </Pressable>
              </View>
            );
          })}
          {externalEmails.map((email) => {
            const lower = email.toLowerCase();
            const isOpt = optionalEmailSet.has(lower);
            return (
              <View key={email} style={[s.selectedChip, s.extChip, isOpt && s.optChip]}>
                <Ionicons name="mail" size={12} color={colors.warningText} />
                <Text style={[s.selectedChipText, { color: colors.warningText }]} numberOfLines={1}>
                  {email}
                </Text>
                {onChangeOptionalExternalEmails ? (
                  <Pressable
                    onPress={() =>
                      onChangeOptionalExternalEmails(
                        isOpt
                          ? optionalExternalEmails.filter((e) => e.toLowerCase() !== lower)
                          : [...optionalExternalEmails, lower],
                      )
                    }
                    hitSlop={6}
                  >
                    <Badge
                      size="xs"
                      tone={isOpt ? "warning" : "neutral"}
                      label={isOpt ? "Необяз." : "+Опц."}
                    />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    onChangeExternalEmails(externalEmails.filter((e) => e !== email));
                    if (onChangeOptionalExternalEmails)
                      onChangeOptionalExternalEmails(
                        optionalExternalEmails.filter((e) => e.toLowerCase() !== lower),
                      );
                  }}
                  hitSlop={6}
                >
                  <Ionicons name="close-circle" size={16} color={colors.warningText} />
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {showTags && departmentTags.length > 0 ? (
        <View style={s.tagsBox}>
          <Text style={s.subNote}>Нажмите отдел, чтобы добавить или убрать команду:</Text>
          <View style={s.tagsWrap}>
            {departmentTags.map((tag) => {
              const members = selectableUsers.filter((u) => u.tags.includes(tag));
              const active = members.length > 0 && members.every((u) => selectedSet.has(u.id));
              return (
                <Pressable
                  key={tag}
                  onPress={() => toggleDepartmentTag(tag)}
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
      ) : null}

      {showEmailPanel ? (
        <FormField
          value={emailInput}
          onChangeText={(txt) => {
            setEmailInput(txt);
            if (emailError) setEmailError(null);
          }}
          placeholder="name@company.ru или имя в Exchange GAL"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          error={emailError}
          onSubmitEditing={() => addEmailOrMatch(emailInput)}
          right={
            <Btn
              size="xs"
              variant="secondary"
              label="Добавить"
              onPress={() => addEmailOrMatch(emailInput)}
            />
          }
        />
      ) : null}

      <SearchBar value={query} onChangeText={setQuery} placeholder="Поиск коллег или email..." />

      {galLoading || galContacts.length > 0 ? (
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
                onPress={() => addEmailOrMatch(contact.email, true)}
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
      ) : null}

      <View style={s.list}>
        {filteredUsers.map((u) => {
          const checked = selectedSet.has(u.id);
          return (
            <Pressable
              key={u.id}
              onPress={() => toggleUser(u.id)}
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
        {filteredUsers.length === 0 ? <Text style={s.emptyText}>Никого не найдено</Text> : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.sm },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: "700" },
  quickActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  miniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  miniBtnActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  miniBtnOptActive: { backgroundColor: colors.warningSurface, borderColor: colors.warningBorder },
  miniBtnText: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  selectedWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  selectedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: "100%",
  },
  extChip: { backgroundColor: colors.warningSurface, borderColor: colors.warningBorder },
  optChip: { borderStyle: "dashed", borderColor: colors.warningBorder },
  selectedChipText: { color: colors.text, fontSize: 12, fontWeight: "600", maxWidth: 150 },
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
  list: { gap: 4 },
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
  emptyText: { color: colors.textDim, fontSize: 12, textAlign: "center", paddingVertical: 10 },
}));
