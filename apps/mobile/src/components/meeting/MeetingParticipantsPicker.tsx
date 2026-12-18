import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeContactDTO, PublicUser } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { RADII, SPACING, useAppTheme } from "../../theme";
import { Badge, createThemedStyles, SearchBar } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";
import {
  ParticipantColleaguesListBox,
  ParticipantDepartmentTagsBox,
  ParticipantEmailInviteControls,
  ParticipantGalResultsBox,
} from "./ParticipantPickerPanels";
import {
  buildUserEmailIndex,
  collectDepartmentTags,
  collectExcludedParticipantEmails,
  dedupeExchangeGalContacts,
  filterMeetingParticipants,
  isValidParticipantEmail,
  resolveParticipantEmailInput,
  toggleDepartmentSelection,
  toggleUserInParticipantList,
} from "./participantPickerHelpers";

interface MeetingParticipantsPickerProps {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  currentUserId?: string;
  organizerUserId?: string;
  exchangeConnected?: boolean;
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
  resetKey?: number;
}

export function MeetingParticipantsPicker({
  serverUrl,
  token,
  users,
  currentUserId,
  organizerUserId,
  exchangeConnected = false,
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
  resetKey,
}: MeetingParticipantsPickerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [query, setQuery] = useState("");
  const [showTags, setShowTags] = useState(false);
  const [showEmailPanel, setShowEmailPanel] = useState(false);
  const [showAllSelected, setShowAllSelected] = useState(false);
  const [showAllColleagues, setShowAllColleagues] = useState(false);
  const [emailInput, setEmailInput] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [galContacts, setGalContacts] = useState<ExchangeContactDTO[]>([]);
  const [galLoading, setGalLoading] = useState(false);
  const [galConnected, setGalConnected] = useState(false);

  useEffect(() => {
    if (resetKey === undefined) return;
    setQuery("");
    setShowTags(false);
    setShowEmailPanel(false);
    setShowAllSelected(false);
    setShowAllColleagues(false);
    setEmailInput("");
    setEmailError(null);
    setGalContacts([]);
  }, [resetKey]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const optionalSet = useMemo(() => new Set(optionalIds), [optionalIds]);
  const optionalEmailSet = useMemo(
    () => new Set(optionalExternalEmails.map((e) => e.toLowerCase())),
    [optionalExternalEmails],
  );
  const moderatorSet = useMemo(() => new Set(moderatorIds), [moderatorIds]);
  const resolvedOrganizerId = organizerUserId ?? currentUserId;
  const selectableUsers = useMemo(
    () => users.filter((u) => u.id !== currentUserId && u.id !== resolvedOrganizerId),
    [users, currentUserId, resolvedOrganizerId],
  );
  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u] as const)), [users]);
  const organizerUser = resolvedOrganizerId ? usersById.get(resolvedOrganizerId) : undefined;
  const userEmailIndex = useMemo(() => buildUserEmailIndex(selectableUsers), [selectableUsers]);
  const excludedEmails = useMemo(
    () => collectExcludedParticipantEmails(users, [currentUserId, resolvedOrganizerId]),
    [users, currentUserId, resolvedOrganizerId],
  );
  const departmentTags = useMemo(
    () => collectDepartmentTags(selectableUsers, availableTags),
    [selectableUsers, availableTags],
  );
  const filteredUsers = useMemo(
    () => filterMeetingParticipants(selectableUsers, query),
    [selectableUsers, query],
  );
  const trimmedQuery = query.trim();
  const visibleUsers = useMemo(
    () => (trimmedQuery || showAllColleagues ? filteredUsers : filteredUsers.slice(0, 6)),
    [filteredUsers, showAllColleagues, trimmedQuery],
  );
  const hiddenColleagueCount = Math.max(0, filteredUsers.length - visibleUsers.length);
  const shownColleagueEmails = useMemo(() => {
    const emails = new Set<string>();
    for (const u of visibleUsers) {
      if (u.email) {
        const clean = u.email.trim().toLowerCase();
        if (clean) emails.add(clean);
      }
    }
    return emails;
  }, [visibleUsers]);
  const dedupedGalContacts = useMemo(
    () =>
      dedupeExchangeGalContacts({
        contacts: galContacts,
        excludedEmails,
        shownColleagueEmails,
      }),
    [excludedEmails, galContacts, shownColleagueEmails],
  );
  const galLookupQuery = (showEmailPanel ? emailInput.trim() : "") || trimmedQuery;
  const normalizedQueryEmail = trimmedQuery.toLowerCase();
  const canAddQueryAsEmail =
    isValidParticipantEmail(normalizedQueryEmail) &&
    !excludedEmails.has(normalizedQueryEmail) &&
    !userEmailIndex.has(normalizedQueryEmail) &&
    !externalEmails.some((e) => e.toLowerCase() === normalizedQueryEmail);
  const totalInvitees = selectedIds.length + externalEmails.length;
  const shownSelectedIds = showAllSelected ? selectedIds : selectedIds.slice(0, 2);
  const remainingShownSlots = showAllSelected
    ? externalEmails.length
    : Math.max(0, 2 - shownSelectedIds.length);
  const shownExternalEmails = externalEmails.slice(0, remainingShownSlots);
  const hiddenInviteeCount =
    selectedIds.length -
    shownSelectedIds.length +
    (externalEmails.length - shownExternalEmails.length);

  useEffect(() => {
    const trimmed = galLookupQuery.trim();
    if (!exchangeConnected || trimmed.length < 2) {
      setGalContacts([]);
      setGalLoading(false);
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
  }, [exchangeConnected, galLookupQuery, serverUrl, token]);

  const applyListUpdate = (next: {
    selectedIds: string[];
    optionalIds: string[];
    moderatorIds: string[];
  }) => {
    onChangeSelectedIds(next.selectedIds);
    onChangeOptionalIds?.(next.optionalIds);
    onChangeModeratorIds?.(next.moderatorIds);
  };

  const toggleUser = (userId: string) =>
    applyListUpdate(
      toggleUserInParticipantList({ userId, selectedIds, optionalIds, moderatorIds }),
    );

  const toggleDepartmentTag = (tag: string) => {
    const next = toggleDepartmentSelection({
      tag,
      selectableUsers,
      selectedIds,
      optionalIds,
      moderatorIds,
    });
    if (next) applyListUpdate(next);
  };

  const addEmailOrMatch = (raw: string, fromGal = false) => {
    const res = resolveParticipantEmailInput({
      raw,
      fromGal,
      userEmailIndex,
      excludedEmails,
      selectedIds,
      externalEmails,
    });
    if (res.error !== null) return setEmailError(res.error);
    setEmailError(null);
    if (res.nextSelectedIds) onChangeSelectedIds(res.nextSelectedIds);
    if (res.nextExternalEmails) onChangeExternalEmails(res.nextExternalEmails);
    if (res.clearInput) setEmailInput("");
  };

  const renderOptionalBtn = (isOptional: boolean, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityLabel={isOptional ? "Сделать обязательным" : "Сделать необязательным"}
      style={[s.optPill, isOptional && s.optPillActive]}
    >
      <Text style={[s.optPillText, isOptional && s.optPillTextActive]}>
        {isOptional ? "Необяз." : "Обязат."}
      </Text>
    </Pressable>
  );

  return (
    <View style={s.wrap}>
      <View style={s.headerRow}>
        <Text style={s.label}>
          {label} ({selectedIds.length + externalEmails.length + 1})
        </Text>
        <View style={s.quickActions}>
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
              <Text style={[s.miniBtnText, showTags && { color: colors.primaryText }]}>Отдел</Text>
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
              По email
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={s.selectedList}>
        <View style={s.selectedRow}>
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={organizerUser?.displayName || "Вы"}
            avatarUrl={organizerUser?.avatarUrl}
            size={28}
            fontSize={11}
          />
          <View style={s.selectedMain}>
            <Text style={s.selectedName} numberOfLines={1}>
              {resolvedOrganizerId && resolvedOrganizerId !== currentUserId
                ? organizerUser?.displayName || "Организатор"
                : "Вы"}
            </Text>
          </View>
          <Text style={s.organizerRole}>Организатор</Text>
        </View>
        {shownSelectedIds.map((id) => {
          const u = usersById.get(id);
          if (!u) return null;
          const isMod = moderatorSet.has(id);
          const isOpt = optionalSet.has(id);
          return (
            <View key={id} style={[s.selectedRow, s.selectedRowBorder]}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={u.displayName}
                avatarUrl={u.avatarUrl}
                size={28}
                fontSize={11}
              />
              <View style={s.selectedMain}>
                <Text style={s.selectedName} numberOfLines={1}>
                  {u.displayName}
                </Text>
                {isMod || isOpt ? (
                  <View style={s.selectedBadges}>
                    {isMod ? <Badge size="xs" tone="violet" label="Модератор" /> : null}
                    {isOpt ? <Badge size="xs" tone="warning" label="Необяз." /> : null}
                  </View>
                ) : null}
              </View>
              <View style={s.rowActions}>
                {onChangeOptionalIds
                  ? renderOptionalBtn(isOpt, () =>
                      onChangeOptionalIds(
                        isOpt ? optionalIds.filter((x) => x !== id) : [...optionalIds, id],
                      ),
                    )
                  : null}
                {onChangeModeratorIds ? (
                  <Pressable
                    onPress={() =>
                      onChangeModeratorIds(
                        isMod ? moderatorIds.filter((x) => x !== id) : [...moderatorIds, id],
                      )
                    }
                    hitSlop={6}
                    accessibilityLabel={isMod ? "Снять права модератора" : "Сделать модератором"}
                    style={[s.rowIconBtn, isMod && s.rowIconBtnMod]}
                  >
                    <Ionicons
                      name={isMod ? "shield" : "shield-outline"}
                      size={15}
                      color={isMod ? colors.violetText : colors.textDim}
                    />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => toggleUser(id)}
                  hitSlop={6}
                  accessibilityLabel={`Удалить ${u.displayName}`}
                  style={s.rowIconBtn}
                >
                  <Ionicons name="close-outline" size={16} color={colors.textDim} />
                </Pressable>
              </View>
            </View>
          );
        })}
        {shownExternalEmails.map((email) => {
          const lower = email.toLowerCase();
          const isOpt = optionalEmailSet.has(lower);
          return (
            <View key={email} style={[s.selectedRow, s.selectedRowBorder]}>
              <View style={s.extAvatar}>
                <Ionicons name="mail-outline" size={14} color={colors.cyanText} />
              </View>
              <View style={s.selectedMain}>
                <Text style={s.selectedName} numberOfLines={1}>
                  {email}
                </Text>
                <View style={s.selectedBadges}>
                  <Badge size="xs" tone="cyan" label="Внешний" />
                  {isOpt ? <Badge size="xs" tone="warning" label="Необяз." /> : null}
                </View>
              </View>
              <View style={s.rowActions}>
                {onChangeOptionalExternalEmails
                  ? renderOptionalBtn(isOpt, () =>
                      onChangeOptionalExternalEmails(
                        isOpt
                          ? optionalExternalEmails.filter((e) => e.toLowerCase() !== lower)
                          : [...optionalExternalEmails, lower],
                      ),
                    )
                  : null}
                <Pressable
                  onPress={() => {
                    onChangeExternalEmails(externalEmails.filter((e) => e !== email));
                    if (onChangeOptionalExternalEmails)
                      onChangeOptionalExternalEmails(
                        optionalExternalEmails.filter((e) => e.toLowerCase() !== lower),
                      );
                  }}
                  hitSlop={6}
                  accessibilityLabel={`Удалить ${email}`}
                  style={s.rowIconBtn}
                >
                  <Ionicons name="close-outline" size={16} color={colors.textDim} />
                </Pressable>
              </View>
            </View>
          );
        })}
        {totalInvitees > 2 ? (
          <Pressable
            onPress={() => setShowAllSelected((v) => !v)}
            style={[s.selectedRow, s.selectedRowBorder, s.expandRow]}
          >
            <Text style={s.expandText}>
              {showAllSelected
                ? "Свернуть список"
                : `Показать всех участников (+${hiddenInviteeCount})`}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {showTags && departmentTags.length > 0 ? (
        <ParticipantDepartmentTagsBox
          departmentTags={departmentTags}
          selectableUsers={selectableUsers}
          selectedSet={selectedSet}
          onToggleTag={toggleDepartmentTag}
        />
      ) : null}

      <SearchBar
        value={query}
        onChangeText={setQuery}
        placeholder={
          exchangeConnected ? "Поиск коллег, Exchange или email..." : "Поиск коллег или email..."
        }
        onSubmitEditing={() => {
          if (canAddQueryAsEmail) {
            addEmailOrMatch(trimmedQuery);
            setQuery("");
          }
        }}
      />

      <ParticipantColleaguesListBox
        serverUrl={serverUrl}
        visibleUsers={visibleUsers}
        selectedSet={selectedSet}
        hiddenColleagueCount={hiddenColleagueCount}
        showAllColleagues={showAllColleagues}
        hasSearchQuery={Boolean(trimmedQuery)}
        totalFilteredCount={filteredUsers.length}
        hasExternalFallback={canAddQueryAsEmail || galLoading || dedupedGalContacts.length > 0}
        onToggleUser={toggleUser}
        onToggleShowAll={setShowAllColleagues}
      />

      <ParticipantEmailInviteControls
        canAddQueryAsEmail={canAddQueryAsEmail}
        normalizedQueryEmail={normalizedQueryEmail}
        onQuickAddEmail={() => {
          addEmailOrMatch(trimmedQuery);
          setQuery("");
        }}
        showEmailPanel={showEmailPanel}
        exchangeConnected={exchangeConnected}
        emailInput={emailInput}
        emailError={emailError}
        onChangeEmailInput={(txt) => {
          setEmailInput(txt);
          if (emailError) setEmailError(null);
        }}
        onSubmitEmailInput={() => addEmailOrMatch(emailInput)}
      />

      {galLoading || dedupedGalContacts.length > 0 ? (
        <ParticipantGalResultsBox
          galConnected={galConnected}
          galLoading={galLoading}
          galContacts={dedupedGalContacts}
          externalEmails={externalEmails}
          selectedSet={selectedSet}
          userEmailIndex={userEmailIndex}
          onPickContact={(email) => addEmailOrMatch(email, true)}
        />
      ) : null}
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
  miniBtnText: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  selectedList: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  selectedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  selectedRowBorder: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  expandRow: {
    justifyContent: "center",
    minHeight: 34,
    paddingVertical: 5,
    backgroundColor: colors.surfaceSubtle,
  },
  expandText: { color: colors.accent, fontSize: 11.5, fontWeight: "600" },
  selectedMain: { flex: 1, minWidth: 0, gap: 3 },
  selectedName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  selectedBadges: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  extAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.cyanSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  rowActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  rowIconBtn: {
    width: 28,
    height: 28,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  rowIconBtnMod: { backgroundColor: colors.violetSurface },
  organizerRole: { color: colors.textDim, fontSize: 11, fontWeight: "500" },
  optPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  optPillActive: { borderColor: colors.warningBorder, backgroundColor: colors.warningSurface },
  optPillText: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  optPillTextActive: { color: colors.warningText },
}));
