import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeContactDTO,
  formatZonedDateStr,
  formatZonedHM,
  type PublicUser,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import {
  buildUserEmailIndex,
  collectExcludedParticipantEmails,
  dedupeExchangeGalContacts,
  resolveParticipantEmailInput,
} from "../../components/meeting/participantPickerHelpers";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, SearchBar } from "../../ui";

interface AddAttendeesCardProps {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  exchangeConnected?: boolean;
  participantIds: string[];
  extraEmails: string[];
  onChangeParticipants: (nextIds: string[]) => void;
  onChangeExtraEmails?: (emails: string[]) => void;
}

export function SchedulingAddAttendeesCard({
  serverUrl,
  token,
  users,
  availableTags,
  currentUserId,
  exchangeConnected = false,
  participantIds,
  extraEmails,
  onChangeParticipants,
  onChangeExtraEmails,
}: AddAttendeesCardProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [addSearch, setAddSearch] = useState("");
  const [deptOpen, setDeptOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailQuery, setEmailQuery] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [galResults, setGalResults] = useState<ExchangeContactDTO[]>([]);
  const [galBusy, setGalBusy] = useState(false);

  useEffect(() => {
    const q = emailQuery.trim();
    if (!exchangeConnected || !emailOpen || q.length < 2 || !token) {
      setGalResults([]);
      setGalBusy(false);
      return;
    }
    let active = true;
    setGalBusy(true);
    const timer = setTimeout(() => {
      void mobileApi
        .searchExchangeContacts(serverUrl, token, q, 15)
        .then((res) => {
          if (active) setGalResults(res.contacts);
        })
        .catch(() => {
          if (active) setGalResults([]);
        })
        .finally(() => {
          if (active) setGalBusy(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [emailOpen, emailQuery, exchangeConnected, serverUrl, token]);

  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);
  const addableUsers = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    if (!q) return [];
    return users
      .filter((u) => u.id !== currentUserId && u.role !== "ai_agent" && !participantSet.has(u.id))
      .filter((u) =>
        `${u.displayName} ${u.email ?? ""} ${(u.tags ?? []).join(" ")}`.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [addSearch, currentUserId, participantSet, users]);

  const userEmailIndex = useMemo(
    () => buildUserEmailIndex(users.filter((u) => u.id !== currentUserId && u.role !== "ai_agent")),
    [currentUserId, users],
  );

  const organizerEmails = useMemo(
    () => collectExcludedParticipantEmails(users, [currentUserId]),
    [currentUserId, users],
  );

  const galExcludedEmails = useMemo(() => {
    const excluded = collectExcludedParticipantEmails(users, [currentUserId, ...participantIds]);
    for (const email of extraEmails) {
      const clean = email.trim().toLowerCase();
      if (clean) excluded.add(clean);
    }
    return excluded;
  }, [currentUserId, extraEmails, participantIds, users]);

  const visibleColleagueEmails = useMemo(() => {
    const emails = new Set<string>();
    for (const u of addableUsers) {
      if (u.email) {
        const clean = u.email.trim().toLowerCase();
        if (clean) emails.add(clean);
      }
    }
    return emails;
  }, [addableUsers]);

  const dedupedGalResults = useMemo(
    () =>
      dedupeExchangeGalContacts({
        contacts: galResults,
        excludedEmails: galExcludedEmails,
        shownColleagueEmails: visibleColleagueEmails,
      }),
    [galExcludedEmails, galResults, visibleColleagueEmails],
  );

  const addEmail = (raw: string, fromGal = false) => {
    const res = resolveParticipantEmailInput({
      raw,
      fromGal,
      userEmailIndex,
      excludedEmails: organizerEmails,
      selectedIds: participantIds,
      externalEmails: extraEmails,
    });
    if (res.error !== null) {
      setEmailError(res.error);
      return;
    }
    setEmailError(null);
    if (res.nextSelectedIds) onChangeParticipants(res.nextSelectedIds);
    else if (res.nextExternalEmails && onChangeExtraEmails) {
      onChangeExtraEmails(res.nextExternalEmails);
    }
    setEmailQuery("");
    if (fromGal) setGalResults([]);
  };

  return (
    <View style={s.card}>
      <SearchBar
        value={addSearch}
        onChangeText={setAddSearch}
        placeholder="Добавить коллегу по имени, email или тегу..."
      />
      {addableUsers.length > 0 ? (
        <View style={s.dropdown}>
          {addableUsers.map((u) => (
            <Pressable
              key={u.id}
              onPress={() => {
                onChangeParticipants([...participantIds, u.id]);
                setAddSearch("");
              }}
              style={s.dropdownRow}
            >
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={u.displayName}
                size={24}
                fontSize={10}
              />
              <Text style={s.dropdownName} numberOfLines={1}>
                {u.displayName}
              </Text>
              <Ionicons name="add-circle-outline" size={16} color={colors.accent} />
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={s.addToolsRow}>
        {availableTags.length > 0 ? (
          <Btn
            label="+ По отделу"
            icon="pricetag-outline"
            variant={deptOpen ? "primary" : "outline"}
            size="xs"
            onPress={() => setDeptOpen((v) => !v)}
          />
        ) : null}
        {onChangeExtraEmails ? (
          <Btn
            label="+ По email"
            icon="mail-outline"
            variant={emailOpen ? "primary" : "outline"}
            size="xs"
            onPress={() => setEmailOpen((v) => !v)}
          />
        ) : null}
      </View>

      {deptOpen && availableTags.length > 0 ? (
        <View style={s.tagsWrap}>
          {availableTags.slice(0, 12).map((tag) => (
            <Pressable
              key={tag}
              onPress={() => {
                const ids = users
                  .filter(
                    (u) =>
                      u.id !== currentUserId &&
                      u.tags.some((t) => t.toLowerCase() === tag.toLowerCase()),
                  )
                  .map((u) => u.id);
                if (ids.length > 0) {
                  onChangeParticipants(Array.from(new Set([...participantIds, ...ids])));
                }
              }}
              style={s.tagPill}
            >
              <Text style={s.tagPillText}>+{tag}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {emailOpen && onChangeExtraEmails ? (
        <View style={s.gap8}>
          <View style={s.emailInputRow}>
            <SearchBar
              value={emailQuery}
              onChangeText={(txt) => {
                setEmailQuery(txt);
                if (emailError) setEmailError(null);
              }}
              placeholder="Email или поиск в Exchange GAL..."
              style={s.flex1}
            />
            <Btn
              label="Добавить"
              size="xs"
              disabled={!emailQuery.trim()}
              onPress={() => addEmail(emailQuery)}
            />
          </View>
          {emailError ? (
            <Text style={[s.emailErrorText, { color: colors.dangerText }]}>{emailError}</Text>
          ) : null}
          {galBusy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          {dedupedGalResults.length > 0 ? (
            <View style={s.dropdown}>
              {dedupedGalResults.slice(0, 6).map((c) => (
                <Pressable
                  key={c.email.trim().toLowerCase()}
                  onPress={() => addEmail(c.email, true)}
                  style={s.dropdownRow}
                >
                  <Text style={s.dropdownName} numberOfLines={1}>
                    {c.displayName} ({c.email})
                  </Text>
                  <Badge size="xs" tone="cyan" label="GAL" />
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

interface SuggestedSlotsCardProps {
  suggestedSlots: SuggestedTimeSlotDTO[];
  loading: boolean;
  timezone: string;
  dateStr: string;
  timeStr: string;
  showAllSlots: boolean;
  onToggleShowAll: () => void;
  onApplySlot: (slot: SuggestedTimeSlotDTO) => void;
  onFindNextFree: () => void;
  onCreateMeetingFromSlot?: () => void;
}

export function SchedulingSuggestedSlotsCard({
  suggestedSlots,
  loading,
  timezone,
  dateStr,
  timeStr,
  showAllSlots,
  onToggleShowAll,
  onApplySlot,
  onFindNextFree,
  onCreateMeetingFromSlot,
}: SuggestedSlotsCardProps) {
  const s = useStyles();
  const visibleSlots = showAllSlots ? suggestedSlots : suggestedSlots.slice(0, 5);

  return (
    <View style={s.card}>
      <View style={s.rowBetween}>
        <Text style={s.sectionTitle}>Свободные окна ({suggestedSlots.length})</Text>
        <View style={s.rowGap6}>
          <Btn
            label="Автоподбор"
            icon="sparkles"
            variant="success"
            size="xs"
            onPress={onFindNextFree}
          />
          {onCreateMeetingFromSlot ? (
            <Btn label="+ Создать встречу" size="xs" onPress={onCreateMeetingFromSlot} />
          ) : null}
        </View>
      </View>

      {suggestedSlots.length === 0 ? (
        <Text style={s.emptyText}>
          {loading ? "Ищем свободные окна..." : "На этот день нет подходящих слотов."}
        </Text>
      ) : (
        <View style={s.gap6}>
          {visibleSlots.map((slot) => {
            const sHM = formatZonedHM(slot.startAt, timezone);
            const eHM = formatZonedHM(slot.endAt, timezone);
            const crossesMidnight =
              formatZonedDateStr(new Date(slot.endAt), timezone) !==
              formatZonedDateStr(new Date(slot.startAt), timezone);
            const active =
              formatZonedDateStr(new Date(slot.startAt), timezone) === dateStr && sHM === timeStr;
            return (
              <Pressable
                key={slot.startAt}
                onPress={() => onApplySlot(slot)}
                style={[s.slotItem, active && s.slotItemActive]}
              >
                <View style={s.flex1}>
                  <Text style={[s.slotTimeText, TABULAR_NUMS]}>
                    {sHM} – {eHM}
                    {crossesMidnight ? " (+1 д.)" : ""}
                  </Text>
                  <Text style={s.slotMetaText} numberOfLines={1}>
                    {slot.allFree
                      ? slot.withinWorkingHours
                        ? "Рабочие часы · все свободны"
                        : "Вне рабочих часов · свободно"
                      : `Конфликт: ${slot.conflictAttendees.map((c) => c.displayName).join(", ")}`}
                  </Text>
                </View>
                <Badge
                  size="xs"
                  tone={slot.allFree ? "success" : "warning"}
                  label={`${slot.availableCount}/${slot.totalCount}`}
                />
              </Pressable>
            );
          })}
          {suggestedSlots.length > 5 ? (
            <Btn
              label={showAllSlots ? "Свернуть" : `Показать ещё (${suggestedSlots.length - 5})`}
              variant="ghost"
              size="xs"
              onPress={onToggleShowAll}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1, minWidth: 0 },
  gap8: { gap: 8 },
  gap6: { gap: 6 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
    gap: 10,
  },
  dropdown: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    padding: 4,
    gap: 2,
  },
  dropdownRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  dropdownName: { flex: 1, color: colors.text, fontSize: 12.5, fontWeight: "500" },
  addToolsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagPillText: { color: colors.primaryText, fontSize: 11.5, fontWeight: "600" },
  emailInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  emailErrorText: { fontSize: 11.5, fontWeight: "500" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap6: { flexDirection: "row", alignItems: "center", gap: 6 },
  sectionTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  emptyText: { color: colors.textMuted, fontSize: 12, textAlign: "center", paddingVertical: 8 },
  slotItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  slotItemActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  slotTimeText: { color: colors.text, fontSize: 13, fontWeight: "700" },
  slotMetaText: { color: colors.textMuted, fontSize: 11.5 },
}));
