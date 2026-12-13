import { PLUSHKIN_SLASH_COMMANDS, type PlushkinSlashCommandDef } from "@lsm/shared/client";
import { useMemo } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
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
  onSelect,
}: {
  query: string;
  includeMeeting?: boolean;
  onSelect: (cmd: PlushkinSlashCommandDef) => void;
}) {
  const s = useStyles();
  const items = useMemo(() => {
    const norm = query.trim().toLowerCase().replace(/^\/+/, "");
    const pool = PLUSHKIN_SLASH_COMMANDS.filter((c) => includeMeeting || !c.requiresMeeting);
    if (!norm) return pool;
    return pool.filter(
      (c) =>
        c.command.slice(1).includes(norm) ||
        c.label.toLowerCase().includes(norm) ||
        c.description.toLowerCase().includes(norm) ||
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
        <Text style={s.headerText}>КОМАНДЫ ПЛЮШКИНА</Text>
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
                <Text style={s.desc} numberOfLines={1}>
                  {cmd.description}
                </Text>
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
    maxHeight: 220,
    overflow: "hidden",
  },
  header: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
  },
  headerText: { color: colors.textMuted, fontSize: 10, fontWeight: "700", letterSpacing: 0.6 },
  scroll: { maxHeight: 190 },
  group: { paddingVertical: 4, paddingHorizontal: 8 },
  groupLabel: {
    color: colors.textDim,
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 6,
    paddingVertical: 3,
    textTransform: "uppercase",
  },
  row: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  cmd: { color: colors.primary, fontSize: 12.5, fontWeight: "700" },
  label: { color: colors.text, fontSize: 12.5, fontWeight: "600" },
  desc: { color: colors.textMuted, fontSize: 11, marginTop: 1 },
}));
