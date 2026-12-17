import { Ionicons } from "@expo/vector-icons";
import type { ChatMessageDTO, CleanMessagesInput, ConversationMemberDTO } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ErrorBanner, FormField, ModalSheet, SearchBar } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

const LAST_N_PRESETS = [10, 25, 50] as const;

interface CleanMessagesModalProps {
  visible: boolean;
  serverUrl: string;
  members: ConversationMemberDTO[];
  messages?: ChatMessageDTO[];
  isThread?: boolean;
  onClose: () => void;
  onEnterSelectionMode: () => void;
  onClean: (payload: Omit<CleanMessagesInput, "threadRootId">) => Promise<void>;
}

export function CleanMessagesModal({
  visible,
  serverUrl,
  members,
  messages = [],
  isThread = false,
  onClose,
  onEnterSelectionMode,
  onClean,
}: CleanMessagesModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [countInput, setCountInput] = useState("25");
  const [authorSearch, setAuthorSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setCountInput("25");
    setAuthorSearch("");
    setSelectedUserId(null);
    setErr(null);
  }, [visible]);

  const authorOptions = useMemo(() => {
    const map = new Map<
      string,
      { userId: string; displayName: string; avatarUrl: string | null }
    >();
    for (const m of members) {
      map.set(m.userId, {
        userId: m.userId,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl ?? null,
      });
    }
    for (const msg of messages) {
      if (msg.senderId && !map.has(msg.senderId)) {
        map.set(msg.senderId, {
          userId: msg.senderId,
          displayName: msg.senderName,
          avatarUrl: null,
        });
      }
    }
    return Array.from(map.values());
  }, [members, messages]);

  const filteredMembers = useMemo(() => {
    const q = authorSearch.trim().toLowerCase();
    if (!q) return authorOptions;
    return authorOptions.filter((m) => m.displayName.toLowerCase().includes(q));
  }, [authorOptions, authorSearch]);

  const runClean = (
    title: string,
    message: string,
    payload: Omit<CleanMessagesInput, "threadRootId">,
  ) => {
    Alert.alert(title, message, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusy(true);
            setErr(null);
            try {
              await onClean(payload);
              onClose();
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Не удалось удалить сообщения");
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  };

  const parsedCount = Number.parseInt(countInput, 10);
  const countValid = Number.isFinite(parsedCount) && parsedCount >= 1 && parsedCount <= 200;
  const pickedMember = authorOptions.find((m) => m.userId === selectedUserId) ?? null;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title={isThread ? "Очистка обсуждения" : "Очистка сообщений"}
      maxHeight="88%"
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onClose();
            onEnterSelectionMode();
          }}
          style={s.selectCta}
        >
          <Ionicons name="checkmark-done-outline" size={20} color={colors.primary} />
          <View style={s.selectCtaText}>
            <Text style={s.selectCtaTitle}>Выбрать в чате</Text>
            <Text style={s.selectCtaSub}>Отметить конкретные сообщения и удалить их</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        </Pressable>

        <View style={s.section}>
          <Text style={s.sectionTitle}>Удалить последние N сообщений</Text>
          <View style={s.presetRow}>
            {LAST_N_PRESETS.map((n) => {
              const active = countInput === String(n);
              return (
                <Pressable
                  key={n}
                  onPress={() => setCountInput(String(n))}
                  style={[s.presetChip, active && s.presetChipActive]}
                >
                  <Text style={[s.presetTxt, active && s.presetTxtActive]}>{n}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={s.customCountRow}>
            <View style={s.customCountField}>
              <FormField
                label="Количество (1–200)"
                value={countInput}
                onChangeText={setCountInput}
                keyboardType="number-pad"
                maxLength={3}
              />
            </View>
            <Btn
              label="Удалить N"
              variant="secondary"
              size="sm"
              loading={busy}
              disabled={!countValid}
              onPress={() =>
                runClean(
                  "Удалить сообщения?",
                  `Будут удалены последние ${parsedCount} сообщений.`,
                  { mode: "last_n", count: parsedCount },
                )
              }
            />
          </View>
        </View>

        {authorOptions.length > 0 ? (
          <View style={s.section}>
            <Text style={s.sectionTitle}>Удалить сообщения автора</Text>
            <SearchBar
              value={authorSearch}
              onChangeText={setAuthorSearch}
              placeholder="Поиск автора..."
              style={s.authorSearch}
            />
            <ScrollView
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              style={s.memberScroll}
              contentContainerStyle={s.memberList}
            >
              {filteredMembers.slice(0, 30).map((m) => {
                const selected = selectedUserId === m.userId;
                return (
                  <Pressable
                    key={m.userId}
                    onPress={() => setSelectedUserId(selected ? null : m.userId)}
                    style={[s.memberRow, selected && s.memberRowActive]}
                  >
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={m.displayName}
                      avatarUrl={m.avatarUrl}
                      size={30}
                    />
                    <Text style={s.memberName} numberOfLines={1}>
                      {m.displayName}
                    </Text>
                    <Ionicons
                      name={selected ? "radio-button-on" : "radio-button-off"}
                      size={18}
                      color={selected ? colors.primary : colors.textMuted}
                    />
                  </Pressable>
                );
              })}
            </ScrollView>
            {pickedMember ? (
              <Btn
                label={`Удалить все от «${pickedMember.displayName}»`}
                variant="danger"
                size="sm"
                loading={busy}
                onPress={() =>
                  runClean(
                    "Удалить сообщения автора?",
                    `Все сообщения пользователя «${pickedMember.displayName}» будут удалены.`,
                    { mode: "by_user", targetUserId: pickedMember.userId },
                  )
                }
              />
            ) : null}
          </View>
        ) : null}

        <View style={s.dangerZone}>
          <Text style={s.dangerTitle}>Полная очистка</Text>
          <Text style={s.dangerSub}>Удалить всю историю переписки в этом разделе.</Text>
          <Btn
            label="Очистить всё"
            variant="danger"
            loading={busy}
            onPress={() =>
              runClean(
                "Очистить всю историю?",
                "Все сообщения будут удалены без возможности восстановления.",
                { mode: "all" },
              )
            }
          />
        </View>
      </ScrollView>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  selectCta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.primarySurface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    marginBottom: 14,
  },
  selectCtaText: { flex: 1 },
  selectCtaTitle: { fontSize: 14, fontWeight: "700", color: c.primary },
  selectCtaSub: { fontSize: 12, color: c.textSecondary, marginTop: 1 },
  section: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    marginBottom: 12,
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: c.text,
  },
  presetRow: { flexDirection: "row", gap: 8 },
  presetChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  presetChipActive: { backgroundColor: c.primary, borderColor: c.primary },
  presetTxt: { fontSize: 13, fontWeight: "700", color: c.textSecondary },
  presetTxtActive: { color: "#ffffff" },
  customCountRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  customCountField: { flex: 1 },
  authorSearch: { marginBottom: 4 },
  memberScroll: { maxHeight: 200 },
  memberList: { gap: 6 },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 8,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  memberRowActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  memberName: { flex: 1, fontSize: 14, fontWeight: "600", color: c.text },
  dangerZone: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.dangerSurface,
    borderWidth: 1,
    borderColor: c.danger,
    gap: 8,
    marginBottom: 16,
  },
  dangerTitle: { fontSize: 13, fontWeight: "700", color: c.dangerText },
  dangerSub: { fontSize: 12, color: c.dangerText },
}));
