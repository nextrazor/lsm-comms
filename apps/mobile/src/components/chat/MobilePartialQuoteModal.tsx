import { Ionicons } from "@expo/vector-icons";
import {
  type ChatMessageDTO,
  extractQuotablePlainText,
  normalizeReplyQuote,
  splitQuotableFragments,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useAppTheme } from "../../theme";
import { Btn, copyText, createThemedStyles, ModalSheet } from "../../ui";

export interface MobilePartialQuoteModalProps {
  message: ChatMessageDTO | null;
  canReply?: boolean;
  onClose: () => void;
  onConfirm: (msg: ChatMessageDTO, quoteText: string) => void;
}

/**
 * Lets Mobile users pick a specific fragment of a message to copy or quote (either by tapping
 * lines/sentences or highlighting/editing a substring directly).
 */
export function MobilePartialQuoteModal({
  message,
  canReply = true,
  onClose,
  onConfirm,
}: MobilePartialQuoteModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const fullText = useMemo(
    () => (message ? extractQuotablePlainText(message.content) : ""),
    [message],
  );
  const fragments = useMemo(() => {
    if (!message) return [];
    const seen = new Map<string, number>();
    return splitQuotableFragments(message.content).map((text, pos) => {
      const count = (seen.get(text) ?? 0) + 1;
      seen.set(text, count);
      return { id: `${text.slice(0, 24)}#${count}`, pos, text };
    });
  }, [message]);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [customQuote, setCustomQuote] = useState("");
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [copiedNotice, setCopiedNotice] = useState(false);

  useEffect(() => {
    if (!message) return;
    setSelectedIndices(fragments.length > 0 ? [0] : []);
    setCustomQuote(fragments[0]?.text ?? fullText);
    setSelection({ start: 0, end: 0 });
    setCopiedNotice(false);
  }, [message, fragments, fullText]);

  const toggleFragment = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = prev.includes(idx)
        ? prev.filter((i) => i !== idx)
        : [...prev, idx].sort((a, b) => a - b);
      const joined = next
        .map((i) => fragments[i]?.text)
        .filter((v): v is string => Boolean(v))
        .join("\n");
      setCustomQuote(joined);
      return next;
    });
  };

  const applySelectionSlice = () => {
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    if (end <= start) return;
    const picked = normalizeReplyQuote(customQuote.slice(start, end));
    if (picked) {
      setCustomQuote(picked);
      setSelectedIndices([]);
    }
  };

  const normalizedQuote = normalizeReplyQuote(customQuote);
  const chosenForCopy =
    selection.end !== selection.start
      ? customQuote.slice(
          Math.min(selection.start, selection.end),
          Math.max(selection.start, selection.end),
        )
      : customQuote.trim();
  const hasRangeSelection = selection.end !== selection.start;

  const handleCopy = () => {
    const textToCopy = chosenForCopy || normalizedQuote;
    if (!textToCopy) return;
    void copyText(textToCopy).then((ok) => {
      if (ok) {
        setCopiedNotice(true);
        setTimeout(onClose, 260);
      }
    });
  };

  return (
    <ModalSheet
      visible={Boolean(message)}
      onClose={onClose}
      title="Выбрать текст"
      maxHeight="86%"
      footer={
        <View style={s.footer}>
          <Btn label="Отмена" variant="ghost" size="sm" onPress={onClose} />
          <Btn
            label={copiedNotice ? "Скопировано" : "Копировать"}
            variant={canReply ? "secondary" : "primary"}
            size="sm"
            disabled={!message || (!chosenForCopy && !normalizedQuote)}
            onPress={handleCopy}
          />
          {canReply ? (
            <Btn
              label="Цитировать"
              variant="primary"
              size="sm"
              disabled={!message || !normalizedQuote}
              onPress={() => {
                if (message && normalizedQuote) {
                  onConfirm(message, normalizedQuote);
                  onClose();
                }
              }}
            />
          ) : null}
        </View>
      }
    >
      {message ? (
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Text style={s.authorLabel}>Автор: {message.senderName}</Text>

          {fragments.length > 1 ? (
            <View style={s.section}>
              <Text style={s.sectionLabel}>Быстрый выбор строк / фраз</Text>
              <View style={s.chipsWrap}>
                {fragments.map((frag) => {
                  const active = selectedIndices.includes(frag.pos);
                  return (
                    <Pressable
                      key={frag.id}
                      onPress={() => toggleFragment(frag.pos)}
                      style={[s.fragChip, active && s.fragChipActive]}
                    >
                      <Ionicons
                        name={active ? "checkmark-circle" : "ellipse-outline"}
                        size={16}
                        color={active ? colors.primary : colors.textMuted}
                      />
                      <Text style={[s.fragText, active && s.fragTextActive]}>{frag.text}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={s.section}>
            <View style={s.editorHeader}>
              <Text style={s.sectionLabel}>Текст цитаты</Text>
              {hasRangeSelection ? (
                <Pressable onPress={applySelectionSlice} style={s.sliceBtn}>
                  <Text style={s.sliceBtnTxt}>Оставить выделенное</Text>
                </Pressable>
              ) : null}
            </View>
            <TextInput
              value={customQuote}
              onChangeText={(v) => {
                setCustomQuote(v);
                setSelectedIndices([]);
              }}
              onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
              multiline
              maxLength={1000}
              placeholder="Выделите или отредактируйте нужный фрагмент..."
              placeholderTextColor={colors.textMuted}
              style={s.quoteInput}
            />
          </View>
        </ScrollView>
      ) : null}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  authorLabel: { fontSize: 12.5, fontWeight: "600", color: c.primary, marginBottom: 10 },
  section: { marginBottom: 12, gap: 6 },
  sectionLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  chipsWrap: { gap: 6 },
  fragChip: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
  },
  fragChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  fragText: { flex: 1, fontSize: 13.5, lineHeight: 19, color: c.text },
  fragTextActive: { color: c.primaryText, fontWeight: "500" },
  editorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sliceBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  sliceBtnTxt: { fontSize: 11.5, fontWeight: "700", color: c.primary },
  quoteInput: {
    minHeight: 84,
    maxHeight: 170,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.inputBg,
    padding: 12,
    fontSize: 14.5,
    lineHeight: 20,
    color: c.text,
    textAlignVertical: "top",
  },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
