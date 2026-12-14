import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeContactDTO,
  mergeUniqueRecipients,
  type PublicUser,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { mobileApi } from "../../api";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, ModalSheet, SearchBar, SegmentedTabs } from "../../ui";

type FieldTarget = "to" | "cc" | "bcc";

export interface MailRecipientPickerProps {
  serverUrl: string;
  token: string;
  directoryUsers: PublicUser[];
  toList: string[];
  ccList: string[];
  bccList: string[];
  showCcBcc: boolean;
  onToggleCcBcc: () => void;
  onChangeTo: (next: string[]) => void;
  onChangeCc: (next: string[]) => void;
  onChangeBcc: (next: string[]) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function RecipientRow({
  label,
  emails,
  placeholder,
  suggestions,
  onAdd,
  onRemove,
  query,
  onChangeQuery,
  onOpenPicker,
}: {
  label: string;
  emails: string[];
  placeholder: string;
  suggestions: Array<{ email: string; name: string; isGal?: boolean }>;
  onAdd: (email: string) => void;
  onRemove: (email: string) => void;
  query: string;
  onChangeQuery: (q: string) => void;
  onOpenPicker: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const commitTyped = () => {
    const tokens = query
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter((t) => EMAIL_RE.test(t));
    if (tokens.length > 0) {
      for (const t of tokens) onAdd(t);
      onChangeQuery("");
    }
  };

  return (
    <View style={s.fieldRow}>
      <View style={s.fieldTop}>
        <Text style={s.fieldLabel}>{label}</Text>
        <View style={s.chipsWrap}>
          {emails.map((email) => (
            <View key={email} style={s.chip}>
              <Text style={s.chipText} numberOfLines={1}>
                {email}
              </Text>
              <Pressable hitSlop={6} onPress={() => onRemove(email)}>
                <Ionicons name="close" size={13} color={colors.textDim} />
              </Pressable>
            </View>
          ))}
        </View>
        <Pressable onPress={onOpenPicker} hitSlop={8} accessibilityLabel="Выбрать из контактов">
          <Ionicons name="person-add-outline" size={17} color={colors.accent} />
        </Pressable>
      </View>

      <View style={s.inputRow}>
        <TextInput
          value={query}
          onChangeText={(txt) => {
            if (/[\s,;]$/.test(txt)) {
              const cand = txt.trim().replace(/[,;]+$/, "");
              if (EMAIL_RE.test(cand)) {
                onAdd(cand);
                onChangeQuery("");
                return;
              }
            }
            onChangeQuery(txt);
          }}
          onSubmitEditing={commitTyped}
          placeholder={placeholder}
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          keyboardType="email-address"
          style={s.input}
        />
        {EMAIL_RE.test(query.trim()) ? <Btn label="+" size="xs" onPress={commitTyped} /> : null}
      </View>

      {suggestions.length > 0 ? (
        <View style={s.dropdown}>
          {suggestions.map((sg) => (
            <Pressable
              key={sg.email}
              onPress={() => {
                onAdd(sg.email);
                onChangeQuery("");
              }}
              style={s.dropRow}
            >
              <Text style={s.dropName} numberOfLines={1}>
                {sg.name ? `${sg.name} (${sg.email})` : sg.email}
              </Text>
              {sg.isGal ? <Badge size="xs" tone="cyan" label="GAL" /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function MailRecipientPicker({
  serverUrl,
  token,
  directoryUsers,
  toList,
  ccList,
  bccList,
  showCcBcc,
  onToggleCcBcc,
  onChangeTo,
  onChangeCc,
  onChangeBcc,
}: MailRecipientPickerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const [queries, setQueries] = useState<Record<FieldTarget, string>>({ to: "", cc: "", bcc: "" });
  const [activeField, setActiveField] = useState<FieldTarget>("to");
  const [galContacts, setGalContacts] = useState<ExchangeContactDTO[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<FieldTarget>("to");
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerTag, setPickerTag] = useState<string | null>(null);
  const [pickerSelected, setPickerSelected] = useState<Set<string>>(() => new Set());
  const [galBusy, setGalBusy] = useState(false);

  const activeQuery = (pickerOpen ? pickerSearch : queries[activeField]).trim();

  useEffect(() => {
    if (!token || activeQuery.length < 2) {
      setGalContacts([]);
      return;
    }
    let active = true;
    setGalBusy(true);
    const timer = setTimeout(() => {
      void mobileApi
        .searchExchangeContacts(serverUrl, token, activeQuery, 20)
        .then((res) => {
          if (active) setGalContacts(res.contacts);
        })
        .catch(() => {
          if (active) setGalContacts([]);
        })
        .finally(() => {
          if (active) setGalBusy(false);
        });
    }, 240);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeQuery, serverUrl, token]);

  const buildSuggestions = (field: FieldTarget) => {
    const q = queries[field].trim().toLowerCase();
    if (!q) return [];
    const existing = new Set(
      (field === "to" ? toList : field === "cc" ? ccList : bccList).map((x) => x.toLowerCase()),
    );
    const out: Array<{ email: string; name: string; isGal?: boolean }> = [];
    for (const u of directoryUsers) {
      if (!u.email) continue;
      if (existing.has(u.email.toLowerCase())) continue;
      if (`${u.displayName} ${u.email}`.toLowerCase().includes(q)) {
        out.push({ email: u.email, name: u.displayName });
      }
      if (out.length >= 6) break;
    }
    for (const c of galContacts) {
      if (existing.has(c.email.toLowerCase())) continue;
      if (out.some((x) => x.email.toLowerCase() === c.email.toLowerCase())) continue;
      if (`${c.displayName} ${c.email}`.toLowerCase().includes(q)) {
        out.push({ email: c.email, name: c.displayName, isGal: true });
      }
      if (out.length >= 8) break;
    }
    return out;
  };

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const u of directoryUsers) {
      for (const t of u.tags) set.add(t);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "ru"));
  }, [directoryUsers]);

  const pickerEntries = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const list: Array<{ key: string; name: string; email: string; sub?: string; isGal?: boolean }> =
      [];
    for (const u of directoryUsers) {
      if (!u.email) continue;
      if (pickerTag && !u.tags.includes(pickerTag)) continue;
      if (q && !`${u.displayName} ${u.email} ${u.tags.join(" ")}`.toLowerCase().includes(q))
        continue;
      list.push({
        key: `u-${u.id}`,
        name: u.displayName,
        email: u.email,
        sub: u.tags.slice(0, 2).join(", "),
      });
    }
    if (!pickerTag) {
      for (const c of galContacts) {
        if (list.some((x) => x.email.toLowerCase() === c.email.toLowerCase())) continue;
        if (q && !`${c.displayName} ${c.email}`.toLowerCase().includes(q)) continue;
        list.push({
          key: `g-${c.email}`,
          name: c.displayName,
          email: c.email,
          sub: c.department || c.jobTitle || undefined,
          isGal: true,
        });
      }
    }
    return list;
  }, [directoryUsers, galContacts, pickerSearch, pickerTag]);

  const applyToField = (target: FieldTarget, emails: string[]) => {
    if (target === "to") onChangeTo(mergeUniqueRecipients(toList, emails));
    else if (target === "cc") onChangeCc(mergeUniqueRecipients(ccList, emails));
    else onChangeBcc(mergeUniqueRecipients(bccList, emails));
  };

  const openContactModal = (target: FieldTarget) => {
    setPickerTarget(target);
    setPickerSelected(new Set());
    setPickerSearch("");
    setPickerTag(null);
    setPickerOpen(true);
  };

  return (
    <View style={s.root}>
      <RecipientRow
        label="Кому"
        emails={toList}
        placeholder="Введите email или имя..."
        suggestions={buildSuggestions("to")}
        query={queries.to}
        onChangeQuery={(q) => {
          setActiveField("to");
          setQueries((cur) => ({ ...cur, to: q }));
        }}
        onAdd={(e) => onChangeTo(mergeUniqueRecipients(toList, [e]))}
        onRemove={(e) => onChangeTo(toList.filter((x) => x !== e))}
        onOpenPicker={() => openContactModal("to")}
      />

      {!showCcBcc ? (
        <Pressable onPress={onToggleCcBcc} style={s.ccToggle}>
          <Text style={s.ccToggleText}>+ Копия / Скрытая</Text>
        </Pressable>
      ) : (
        <>
          <RecipientRow
            label="Копия"
            emails={ccList}
            placeholder="Добавить копию..."
            suggestions={buildSuggestions("cc")}
            query={queries.cc}
            onChangeQuery={(q) => {
              setActiveField("cc");
              setQueries((cur) => ({ ...cur, cc: q }));
            }}
            onAdd={(e) => onChangeCc(mergeUniqueRecipients(ccList, [e]))}
            onRemove={(e) => onChangeCc(ccList.filter((x) => x !== e))}
            onOpenPicker={() => openContactModal("cc")}
          />
          <RecipientRow
            label="Скрытая"
            emails={bccList}
            placeholder="Добавить скрытую копию..."
            suggestions={buildSuggestions("bcc")}
            query={queries.bcc}
            onChangeQuery={(q) => {
              setActiveField("bcc");
              setQueries((cur) => ({ ...cur, bcc: q }));
            }}
            onAdd={(e) => onChangeBcc(mergeUniqueRecipients(bccList, [e]))}
            onRemove={(e) => onChangeBcc(bccList.filter((x) => x !== e))}
            onOpenPicker={() => openContactModal("bcc")}
          />
        </>
      )}

      <ModalSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Выбор получателей"
        footer={
          <Btn
            label={`Добавить (${pickerSelected.size})`}
            disabled={pickerSelected.size === 0}
            onPress={() => {
              applyToField(pickerTarget, [...pickerSelected]);
              setPickerOpen(false);
            }}
            fullWidth
          />
        }
      >
        <View style={s.pickerBody}>
          <SegmentedTabs
            value={pickerTarget}
            onChange={(v) => setPickerTarget(v as FieldTarget)}
            options={[
              { id: "to", label: "Кому" },
              { id: "cc", label: "Копия" },
              { id: "bcc", label: "Скрытая" },
            ]}
          />
          <SearchBar
            value={pickerSearch}
            onChangeText={setPickerSearch}
            placeholder="Поиск по коллегам и Exchange GAL..."
          />
          {availableTags.length > 0 ? (
            <View style={s.tagsWrap}>
              {availableTags.slice(0, 10).map((tag) => {
                const active = pickerTag === tag;
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setPickerTag(active ? null : tag)}
                    style={[s.tagChip, active && s.tagChipActive]}
                  >
                    <Text style={[s.tagText, active && s.tagTextActive]}>#{tag}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {galBusy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          {pickerEntries.map((item) => {
            const checked = pickerSelected.has(item.email);
            return (
              <Pressable
                key={item.key}
                onPress={() =>
                  setPickerSelected((cur) => {
                    const next = new Set(cur);
                    if (next.has(item.email)) next.delete(item.email);
                    else next.add(item.email);
                    return next;
                  })
                }
                style={[s.pickRow, checked && s.pickRowActive]}
              >
                <Ionicons
                  name={checked ? "checkbox" : "square-outline"}
                  size={19}
                  color={checked ? colors.accent : colors.textDim}
                />
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={item.name}
                  size={28}
                  fontSize={11}
                />
                <View style={s.flex1}>
                  <Text style={s.pickName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={s.pickSub} numberOfLines={1}>
                    {item.email}
                    {item.sub ? ` · ${item.sub}` : ""}
                  </Text>
                </View>
                {item.isGal ? <Badge size="xs" tone="cyan" label="GAL" /> : null}
              </Pressable>
            );
          })}
        </View>
      </ModalSheet>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 8 },
  flex1: { flex: 1, minWidth: 0 },
  fieldRow: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 9,
    gap: 6,
  },
  fieldTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  fieldLabel: { color: colors.textDim, fontSize: 12, fontWeight: "700", minWidth: 56 },
  chipsWrap: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 5 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: "100%",
  },
  chipText: { color: colors.text, fontSize: 11.5, fontWeight: "600", flexShrink: 1 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  input: { flex: 1, color: colors.text, fontSize: 13.5, paddingVertical: 3 },
  dropdown: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 4,
    gap: 2,
  },
  dropRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  dropName: { flex: 1, color: colors.text, fontSize: 12.5 },
  ccToggle: { alignSelf: "flex-start" },
  ccToggleText: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  pickerBody: { gap: 10 },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  tagChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  tagText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  tagTextActive: { color: colors.accent, fontWeight: "700" },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
    padding: 8,
  },
  pickRowActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  pickName: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  pickSub: { color: colors.textDim, fontSize: 11.5 },
}));
