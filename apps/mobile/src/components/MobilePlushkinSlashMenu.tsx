import Ionicons from "@expo/vector-icons/Ionicons";
import { PLUSHKIN_SLASH_COMMANDS, type PlushkinSlashCommandDef } from "@lsm/shared/client";
import { useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

const CATEGORY_LABELS: Record<PlushkinSlashCommandDef["category"], string> = {
  mode: "Режимы ответа",
  analysis: "Анализ и код",
  workspace: "Рабочее пространство",
  meeting: "Встреча",
};

const CATEGORY_ORDER: ReadonlyArray<PlushkinSlashCommandDef["category"]> = [
  "mode",
  "analysis",
  "workspace",
  "meeting",
];

export function MobilePlushkinSlashMenu({
  query,
  includeMeeting = false,
  isGroupChat = false,
  onSelect,
  onDismiss,
}: {
  query: string;
  includeMeeting?: boolean;
  isGroupChat?: boolean;
  onSelect: (cmd: PlushkinSlashCommandDef) => void;
  onDismiss?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const items = useMemo(() => {
    const raw = query.trim().toLowerCase();
    const withoutPrefix = raw.replace(/^@?плюшкин\s+/i, "");
    const norm = withoutPrefix.replace(/^\/+/, "");
    const pool = PLUSHKIN_SLASH_COMMANDS.filter((c) => includeMeeting || !c.requiresMeeting);
    if (!norm) return pool;
    return pool.filter(
      (c) =>
        c.command.slice(1).includes(norm) ||
        c.label.toLowerCase().includes(norm) ||
        c.description.toLowerCase().includes(norm) ||
        c.usage.toLowerCase().includes(norm) ||
        (c.aliases ?? []).some((a) => a.slice(1).includes(norm)),
    );
  }, [query, includeMeeting]);

  const groups = useMemo(
    () =>
      CATEGORY_ORDER.map((cat) => ({
        key: cat,
        label: CATEGORY_LABELS[cat],
        entries: items.filter((it) => it.category === cat),
      })).filter((g) => g.entries.length > 0),
    [items],
  );

  if (items.length === 0) return null;

  return (
    <View style={s.wrap}>
      <View style={s.header}>
        <View style={s.headerLeft}>
          <Ionicons name="terminal-outline" size={12} color={colors.primary} />
          <Text style={s.headerText}>
            {isGroupChat ? "КОМАНДЫ (@Плюшкин /...)" : "КОМАНДЫ ПЛЮШКИНА"}
          </Text>
        </View>
        {onDismiss ? (
          <Pressable
            onPress={onDismiss}
            hitSlop={8}
            accessibilityLabel="Закрыть меню команд"
            style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="close" size={15} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={s.scroll} keyboardShouldPersistTaps="handled">
        {groups.map((g) => (
          <View key={g.key} style={s.group}>
            <Text style={s.groupLabel}>{g.label}</Text>
            {g.entries.map((cmd) => (
              <Pressable
                key={cmd.command}
                onPress={() => onSelect(cmd)}
                style={({ pressed }) => [s.row, pressed && { opacity: 0.72 }]}
              >
                <View style={s.rowTop}>
                  <Text style={s.cmd}>{cmd.command}</Text>
                  <Text style={s.label}>{cmd.label}</Text>
                </View>
                <Text style={s.desc} numberOfLines={2}>
                  {cmd.description}
                </Text>
                <View style={s.usagePill}>
                  <Text style={s.usageTxt} numberOfLines={1}>
                    {isGroupChat ? `@Плюшкин ${cmd.usage}` : cmd.usage}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: {
    marginHorizontal: 10,
    marginBottom: 4,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    maxHeight: 240,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    backgroundColor: colors.chipBg,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  headerText: { fontSize: 10, fontWeight: "700", color: colors.textMuted, letterSpacing: 0.6 },
  closeBtn: { padding: 2 },
  scroll: { maxHeight: 204 },
  group: { paddingHorizontal: 8, paddingVertical: 4 },
  groupLabel: {
    fontSize: 10,
    fontWeight: "600",
    color: colors.textDim,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  row: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  cmd: { fontSize: 12.5, fontWeight: "700", color: colors.primary },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.text },
  desc: { fontSize: 11, color: colors.textMuted },
  usagePill: {
    alignSelf: "flex-start",
    marginTop: 2,
    borderRadius: 6,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  usageTxt: { fontSize: 10.5, color: colors.textDim },
}));
