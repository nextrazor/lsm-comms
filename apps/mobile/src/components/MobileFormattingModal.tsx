import { useEffect, useMemo, useState, type ComponentProps } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  formatDateEntityDisplay,
  normalizeSafeHttpUrlInput,
  type TextFormatAction,
} from "../textFormatting";
import { useAppTheme, type ThemePalette } from "../theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

interface FormattingMenuItem {
  action: TextFormatAction;
  label: string;
  hint: string;
  icon?: IoniconName;
  glyph?: string;
  glyphStyle?: "bold" | "italic" | "underline" | "strike" | "upper" | "lower" | "cap";
}

const TELEGRAM_FORMATTING_ITEMS: FormattingMenuItem[] = [
  {
    action: "clear",
    label: "Очистить форматирование",
    hint: "Убрать разметку",
    icon: "close-circle-outline",
  },
  {
    action: "strikethrough",
    label: "Зачёркнутый",
    hint: "~~текст~~",
    glyph: "S",
    glyphStyle: "strike",
  },
  {
    action: "underline",
    label: "Подчёркнутый",
    hint: "__текст__",
    glyph: "U",
    glyphStyle: "underline",
  },
  {
    action: "spoiler",
    label: "Спойлер",
    hint: "||скрытый||",
    icon: "eye-off-outline",
  },
  {
    action: "monospace",
    label: "Моноширинный",
    hint: "`код`",
    icon: "code-slash-outline",
  },
  {
    action: "italic",
    label: "Курсив",
    hint: "*текст*",
    glyph: "I",
    glyphStyle: "italic",
  },
  {
    action: "bold",
    label: "Жирный",
    hint: "**текст**",
    glyph: "B",
    glyphStyle: "bold",
  },
  {
    action: "link",
    label: "Добавить ссылку",
    hint: "[текст](url)",
    icon: "link-outline",
  },
  {
    action: "date",
    label: "Дата",
    hint: "Интерактивная дата",
    icon: "calendar-outline",
  },
  {
    action: "quote",
    label: "Цитата",
    hint: "> цитата",
    icon: "chatbox-ellipses-outline",
  },
  {
    action: "uppercase",
    label: "ЗАГЛАВНЫЕ",
    hint: "ВСЕ БУКВЫ",
    glyph: "AA",
    glyphStyle: "upper",
  },
  {
    action: "lowercase",
    label: "строчные",
    hint: "все буквы",
    glyph: "aa",
    glyphStyle: "lower",
  },
  {
    action: "capitalize",
    label: "С Заглавной",
    hint: "Каждое Слово",
    glyph: "Aa",
    glyphStyle: "cap",
  },
];

function formatLocalDateParts(date: Date): { dateStr: string; timeStr: string } {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    timeStr: `${hh}:${min}`,
  };
}

function parseLocalDateParts(dateStr: string, timeStr: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }
  const dt = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

interface MobileFormattingModalProps {
  visible: boolean;
  initialSubView?: "menu" | "link" | "date";
  selectedText: string;
  onClose: () => void;
  onApplyAction: (action: Exclude<TextFormatAction, "link" | "date">) => void;
  onInsertLink: (url: string, label?: string) => void;
  onInsertDate: (iso: string, label?: string) => void;
}

export function MobileFormattingModal({
  visible,
  initialSubView = "menu",
  selectedText,
  onClose,
  onApplyAction,
  onInsertLink,
  onInsertDate,
}: MobileFormattingModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [subView, setSubView] = useState<"menu" | "link" | "date">("menu");
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("");
  const [dateLabel, setDateLabel] = useState("");
  const [dateError, setDateError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setSubView(initialSubView);
    setLinkLabel(selectedText.trim());
    setLinkUrl("");
    setLinkError(null);

    const nowParts = formatLocalDateParts(new Date());
    setDateStr(nowParts.dateStr);
    setTimeStr(nowParts.timeStr);
    setDateLabel(selectedText.trim());
    setDateError(null);
  }, [visible, initialSubView, selectedText]);

  const applyDatePreset = (offsetMs: number, fixedHour?: number, fixedMinute?: number) => {
    const dt = new Date(Date.now() + offsetMs);
    if (fixedHour !== undefined && fixedMinute !== undefined) {
      dt.setHours(fixedHour, fixedMinute, 0, 0);
    }
    const parts = formatLocalDateParts(dt);
    setDateStr(parts.dateStr);
    setTimeStr(parts.timeStr);
    setDateError(null);
  };

  const parsedDatePreview = useMemo(() => {
    const dt = parseLocalDateParts(dateStr, timeStr);
    if (!dt) return null;
    return formatDateEntityDisplay(dt.toISOString());
  }, [dateStr, timeStr]);

  const handleLinkSubmit = () => {
    const safeUrl = normalizeSafeHttpUrlInput(linkUrl);
    if (!safeUrl) {
      setLinkError("Введите корректную HTTP/HTTPS-ссылку (например, https://example.com)");
      return;
    }
    setLinkError(null);
    onInsertLink(safeUrl, linkLabel.trim() || undefined);
    onClose();
  };

  const handleDateSubmit = () => {
    const dt = parseLocalDateParts(dateStr, timeStr);
    if (!dt) {
      setDateError("Укажите корректную дату (ГГГГ-ММ-ДД) и время (ЧЧ:ММ)");
      return;
    }
    setDateError(null);
    onInsertDate(dt.toISOString(), dateLabel.trim() || undefined);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.card, { paddingBottom: Math.max(insets.bottom, 16) + 4 }]}>
          <View style={styles.header}>
            {subView !== "menu" ? (
              <Pressable
                hitSlop={8}
                style={({ pressed }) => [styles.headerBackBtn, pressed && { opacity: 0.72 }]}
                onPress={() => setSubView("menu")}
              >
                <Ionicons name="arrow-back" size={20} color={colors.text} />
              </Pressable>
            ) : null}
            <Text style={styles.title}>
              {subView === "link"
                ? "Добавить ссылку"
                : subView === "date"
                  ? "Вставить дату"
                  : "Форматирование"}
            </Text>
            <Pressable
              hitSlop={8}
              style={({ pressed }) => [pressed && { opacity: 0.72 }]}
              onPress={onClose}
            >
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          {subView === "menu" ? (
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {TELEGRAM_FORMATTING_ITEMS.map((item) => (
                <Pressable
                  key={item.action}
                  style={({ pressed }) => [styles.menuRow, pressed && { opacity: 0.72 }]}
                  onPress={() => {
                    if (item.action === "link") {
                      setSubView("link");
                      return;
                    }
                    if (item.action === "date") {
                      setSubView("date");
                      return;
                    }
                    onApplyAction(item.action);
                    onClose();
                  }}
                >
                  <View style={styles.iconBox}>
                    {item.icon ? (
                      <Ionicons
                        name={item.icon}
                        size={18}
                        color={item.action === "clear" ? colors.danger : colors.text}
                      />
                    ) : (
                      <Text
                        style={[
                          styles.glyphText,
                          item.glyphStyle === "bold" && { fontWeight: "800" },
                          item.glyphStyle === "italic" && { fontStyle: "italic" },
                          item.glyphStyle === "underline" && { textDecorationLine: "underline" },
                          item.glyphStyle === "strike" && { textDecorationLine: "line-through" },
                        ]}
                      >
                        {item.glyph}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.menuLabel,
                      item.action === "clear" && { color: colors.danger },
                    ]}
                  >
                    {item.label}
                  </Text>
                  <Text style={styles.menuHint}>{item.hint}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : subView === "link" ? (
            <View style={styles.formWrap}>
              {linkError && (
                <View style={styles.errBanner}>
                  <Text style={styles.errText}>{linkError}</Text>
                </View>
              )}
              <Text style={styles.fieldLabel}>Текст ссылки</Text>
              <TextInput
                style={styles.input}
                value={linkLabel}
                onChangeText={setLinkLabel}
                placeholder="Например: Документация"
                placeholderTextColor={colors.textDim}
              />
              <Text style={styles.fieldLabel}>URL</Text>
              <TextInput
                style={styles.input}
                value={linkUrl}
                onChangeText={(val) => {
                  setLinkUrl(val);
                  if (linkError) setLinkError(null);
                }}
                placeholder="https://example.com"
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                autoFocus
              />
              <Pressable
                style={({ pressed }) => [
                  styles.submitBtn,
                  !linkUrl.trim() && { opacity: 0.45 },
                  pressed && { opacity: 0.72 },
                ]}
                disabled={!linkUrl.trim()}
                onPress={handleLinkSubmit}
              >
                <Text style={styles.submitBtnText}>Добавить ссылку</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.formWrap}>
              {dateError && (
                <View style={styles.errBanner}>
                  <Text style={styles.errText}>{dateError}</Text>
                </View>
              )}
              <Text style={styles.fieldLabel}>Быстрый выбор</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.presetsRow}
              >
                <Pressable
                  style={({ pressed }) => [styles.presetChip, pressed && { opacity: 0.72 }]}
                  onPress={() => applyDatePreset(0)}
                >
                  <Text style={styles.presetChipText}>Сейчас</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.presetChip, pressed && { opacity: 0.72 }]}
                  onPress={() => applyDatePreset(60 * 60 * 1000)}
                >
                  <Text style={styles.presetChipText}>Через 1 час</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.presetChip, pressed && { opacity: 0.72 }]}
                  onPress={() => applyDatePreset(24 * 60 * 60 * 1000, 10, 0)}
                >
                  <Text style={styles.presetChipText}>Завтра 10:00</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.presetChip, pressed && { opacity: 0.72 }]}
                  onPress={() => applyDatePreset(7 * 24 * 60 * 60 * 1000, 10, 0)}
                >
                  <Text style={styles.presetChipText}>Через неделю</Text>
                </Pressable>
              </ScrollView>

              <View style={styles.dateRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>Дата (ГГГГ-ММ-ДД)</Text>
                  <TextInput
                    style={styles.input}
                    value={dateStr}
                    onChangeText={(val) => {
                      setDateStr(val);
                      if (dateError) setDateError(null);
                    }}
                    placeholder="2026-12-20"
                    placeholderTextColor={colors.textDim}
                    autoCapitalize="none"
                  />
                </View>
                <View style={{ width: 110 }}>
                  <Text style={styles.fieldLabel}>Время (ЧЧ:ММ)</Text>
                  <TextInput
                    style={styles.input}
                    value={timeStr}
                    onChangeText={(val) => {
                      setTimeStr(val);
                      if (dateError) setDateError(null);
                    }}
                    placeholder="10:00"
                    placeholderTextColor={colors.textDim}
                    autoCapitalize="none"
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Подпись (необязательно)</Text>
              <TextInput
                style={styles.input}
                value={dateLabel}
                onChangeText={setDateLabel}
                placeholder="Например: Дедлайн релиза"
                placeholderTextColor={colors.textDim}
              />

              {parsedDatePreview && (
                <View style={styles.datePreviewBox}>
                  <Ionicons name="time-outline" size={15} color={colors.primary} />
                  <Text style={styles.datePreviewText} numberOfLines={2}>
                    {parsedDatePreview.full}
                    {parsedDatePreview.relative ? ` (${parsedDatePreview.relative})` : ""}
                  </Text>
                </View>
              )}

              <Pressable
                style={({ pressed }) => [styles.submitBtn, pressed && { opacity: 0.72 }]}
                onPress={handleDateSubmit}
              >
                <Text style={styles.submitBtnText}>Вставить дату</Text>
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: "flex-end",
    },
    card: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 16,
      maxHeight: "86%",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 10,
    },
    headerBackBtn: {
      padding: 4,
    },
    title: {
      flex: 1,
      color: colors.text,
      fontSize: 17,
      fontWeight: "700",
    },
    menuRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    iconBox: {
      width: 32,
      height: 32,
      borderRadius: 8,
      backgroundColor: colors.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    glyphText: {
      color: colors.text,
      fontSize: 14,
      fontWeight: "600",
    },
    menuLabel: {
      flex: 1,
      color: colors.text,
      fontSize: 14,
      fontWeight: "500",
    },
    menuHint: {
      color: colors.textMuted,
      fontSize: 11.5,
    },
    formWrap: {
      gap: 8,
      paddingTop: 4,
    },
    errBanner: {
      backgroundColor: colors.dangerSurface,
      borderRadius: 8,
      padding: 8,
    },
    errText: {
      color: colors.dangerText,
      fontSize: 12,
    },
    fieldLabel: {
      color: colors.textMuted,
      fontSize: 11.5,
      fontWeight: "600",
      marginTop: 2,
    },
    input: {
      backgroundColor: colors.surfaceAlt,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
    },
    presetsRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 2,
    },
    presetChip: {
      backgroundColor: colors.primarySurface,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    presetChipText: {
      color: colors.primary,
      fontSize: 12,
      fontWeight: "600",
    },
    dateRow: {
      flexDirection: "row",
      gap: 10,
    },
    datePreviewBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 10,
      padding: 10,
      marginTop: 2,
    },
    datePreviewText: {
      flex: 1,
      color: colors.text,
      fontSize: 12.5,
    },
    submitBtn: {
      marginTop: 8,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 12,
      alignItems: "center",
    },
    submitBtnText: {
      color: "#fff",
      fontSize: 14,
      fontWeight: "700",
    },
  });
