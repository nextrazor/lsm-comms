import Ionicons from "@expo/vector-icons/Ionicons";
import type { ExchangeEmailAddressDTO } from "@lsm/shared/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../../theme";
import { copyText, createThemedStyles } from "../../ui";

export interface RecipientsViewerProps {
  fromName: string | null;
  fromEmail: string | null;
  toRecipients: ExchangeEmailAddressDTO[];
  ccRecipients: ExchangeEmailAddressDTO[];
  bccRecipients: ExchangeEmailAddressDTO[];
  onComposeToEmail?: (email: string) => void;
  onCopied?: (msg: string) => void;
}

function formatAddr(r: ExchangeEmailAddressDTO): string {
  return r.name && r.name !== r.email ? `${r.name} <${r.email}>` : r.email;
}

export function RecipientsViewer({
  fromName,
  fromEmail,
  toRecipients,
  ccRecipients,
  bccRecipients,
  onComposeToEmail,
  onCopied,
}: RecipientsViewerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [expanded, setExpanded] = useState(false);

  const totalCount =
    toRecipients.length + ccRecipients.length + bccRecipients.length + (fromEmail ? 1 : 0);

  const handleCopyOne = (email: string) => {
    void copyText(email).then((ok) => {
      if (ok) onCopied?.(`Скопировано: ${email}`);
    });
  };

  const handleCopyAll = () => {
    const all = [
      fromEmail ? `${fromName ? `${fromName} ` : ""}<${fromEmail}>` : "",
      ...toRecipients.map(formatAddr),
      ...ccRecipients.map(formatAddr),
      ...bccRecipients.map(formatAddr),
    ].filter(Boolean);
    void copyText(all.join(", ")).then((ok) => {
      if (ok) onCopied?.("Все адреса скопированы");
    });
  };

  const renderRow = (label: string, items: ExchangeEmailAddressDTO[]) => {
    if (items.length === 0) return null;
    return (
      <View style={s.groupRow}>
        <Text style={s.groupLabel}>{label}:</Text>
        <View style={s.chipsWrap}>
          {items.map((r) => (
            <Pressable
              key={`${label}:${r.email}`}
              onPress={() =>
                onComposeToEmail ? onComposeToEmail(r.email) : handleCopyOne(r.email)
              }
              onLongPress={() => handleCopyOne(r.email)}
              style={s.chip}
            >
              <Text style={s.chipText} numberOfLines={1}>
                {r.name || r.email}
              </Text>
              <Text style={s.chipEmail} numberOfLines={1}>
                {r.name && r.name !== r.email ? `<${r.email}>` : ""}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  };

  const compactSummary = [
    toRecipients.map((r) => r.name || r.email).join(", "),
    ccRecipients.length > 0
      ? `Копия: ${ccRecipients.map((r) => r.name || r.email).join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={s.wrap}>
      <Pressable onPress={() => setExpanded((v) => !v)} style={s.summaryBtn}>
        <Text style={s.summaryText} numberOfLines={expanded ? undefined : 1}>
          {compactSummary ? `Кому: ${compactSummary}` : "Получатели не указаны"}
        </Text>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={14}
          color={colors.textDim}
        />
      </Pressable>

      {expanded ? (
        <View style={s.expandedBox}>
          {fromEmail ? renderRow("От", [{ name: fromName || fromEmail, email: fromEmail }]) : null}
          {renderRow("Кому", toRecipients)}
          {renderRow("Копия", ccRecipients)}
          {renderRow("Скрытая", bccRecipients)}
          {totalCount > 1 ? (
            <Pressable onPress={handleCopyAll} style={s.copyAllBtn}>
              <Ionicons name="copy-outline" size={13} color={colors.accent} />
              <Text style={s.copyAllText}>Копировать все адреса</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: 6 },
  summaryBtn: { flexDirection: "row", alignItems: "center", gap: 6 },
  summaryText: { flex: 1, color: colors.textMuted, fontSize: 12 },
  expandedBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    padding: 8,
    gap: 8,
  },
  groupRow: { gap: 4 },
  groupLabel: {
    color: colors.textDim,
    fontSize: 10.5,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: "100%",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  chipText: { color: colors.text, fontSize: 11.5, fontWeight: "600", flexShrink: 1 },
  chipEmail: { color: colors.textDim, fontSize: 11, flexShrink: 1 },
  copyAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    paddingTop: 2,
  },
  copyAllText: { color: colors.accent, fontSize: 11.5, fontWeight: "700" },
}));
