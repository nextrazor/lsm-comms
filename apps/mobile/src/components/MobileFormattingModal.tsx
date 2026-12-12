import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatDateEntityDisplay,
  normalizeSafeHttpUrlInput,
  type TextFormatAction,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import {
  Btn,
  createThemedStyles,
  ErrorBanner,
  FormField,
  formatLocalDateParts,
  type IoniconName,
  ModalSheet,
} from "../ui";

interface Item {
  action: TextFormatAction;
  label: string;
  hint: string;
  icon?: IoniconName;
  glyph?: string;
  glyphStyle?: "bold" | "italic" | "underline" | "strike" | "upper" | "lower" | "cap";
}
const ITEMS: Item[] = [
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
  { action: "spoiler", label: "Спойлер", hint: "||скрытый||", icon: "eye-off-outline" },
  { action: "monospace", label: "Моноширинный", hint: "`код`", icon: "code-slash-outline" },
  { action: "italic", label: "Курсив", hint: "*текст*", glyph: "I", glyphStyle: "italic" },
  { action: "bold", label: "Жирный", hint: "**текст**", glyph: "B", glyphStyle: "bold" },
  { action: "link", label: "Добавить ссылку", hint: "[текст](url)", icon: "link-outline" },
  { action: "date", label: "Дата", hint: "Интерактивная дата", icon: "calendar-outline" },
  { action: "quote", label: "Цитата", hint: "> цитата", icon: "chatbox-ellipses-outline" },
  { action: "uppercase", label: "ЗАГЛАВНЫЕ", hint: "ВСЕ БУКВЫ", glyph: "AA", glyphStyle: "upper" },
  { action: "lowercase", label: "строчные", hint: "все буквы", glyph: "aa", glyphStyle: "lower" },
  {
    action: "capitalize",
    label: "С Заглавной",
    hint: "Каждое Слово",
    glyph: "Aa",
    glyphStyle: "cap",
  },
];

function parseLocalDateParts(dateStr: string, timeStr: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [
    Number(dm[1]),
    Number(dm[2]),
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
  ];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const dt = new Date(y, mo - 1, d, h, mi, 0, 0);
  return Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== mo - 1 ||
    dt.getDate() !== d
    ? null
    : dt;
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
  const { colors } = useAppTheme();
  const s = useStyles();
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
    const parts = formatLocalDateParts(new Date());
    setDateStr(parts.dateStr);
    setTimeStr(parts.timeStr);
    setDateLabel(selectedText.trim());
    setDateError(null);
  }, [visible, initialSubView, selectedText]);

  const applyDatePreset = (offsetMs: number, fixedH?: number, fixedM?: number) => {
    const dt = new Date(Date.now() + offsetMs);
    if (fixedH !== undefined && fixedM !== undefined) dt.setHours(fixedH, fixedM, 0, 0);
    const p = formatLocalDateParts(dt);
    setDateStr(p.dateStr);
    setTimeStr(p.timeStr);
    setDateError(null);
  };

  const parsedDatePreview = useMemo(() => {
    const dt = parseLocalDateParts(dateStr, timeStr);
    return dt ? formatDateEntityDisplay(dt.toISOString()) : null;
  }, [dateStr, timeStr]);

  const handleLinkSubmit = () => {
    const safeUrl = normalizeSafeHttpUrlInput(linkUrl);
    if (!safeUrl)
      return setLinkError("Введите корректную HTTP/HTTPS-ссылку (например, https://example.com)");
    setLinkError(null);
    onInsertLink(safeUrl, linkLabel.trim() || undefined);
    onClose();
  };

  const handleDateSubmit = () => {
    const dt = parseLocalDateParts(dateStr, timeStr);
    if (!dt) return setDateError("Укажите корректную дату (ГГГГ-ММ-ДД) и время (ЧЧ:ММ)");
    setDateError(null);
    onInsertDate(dt.toISOString(), dateLabel.trim() || undefined);
    onClose();
  };

  const title =
    subView === "link"
      ? "Добавить ссылку"
      : subView === "date"
        ? "Вставить дату"
        : "Форматирование";

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title={title}
      scrollable
      maxHeight="84%"
      headerLeft={
        subView !== "menu" ? (
          <Pressable onPress={() => setSubView("menu")} hitSlop={8} style={s.backBtn}>
            <Ionicons name="arrow-back" size={18} color={colors.text} />
          </Pressable>
        ) : undefined
      }
    >
      {subView === "menu" ? (
        <View style={s.menuList}>
          {ITEMS.map((item) => (
            <Pressable
              key={item.action}
              onPress={() => {
                if (item.action === "link" || item.action === "date") setSubView(item.action);
                else {
                  onApplyAction(item.action);
                  onClose();
                }
              }}
              style={({ pressed }) => [
                s.menuItem,
                pressed && { backgroundColor: colors.surfaceHover },
              ]}
            >
              <View style={s.glyphBox}>
                {item.icon ? (
                  <Ionicons
                    name={item.icon}
                    size={17}
                    color={item.action === "clear" ? colors.danger : colors.text}
                  />
                ) : (
                  <Text
                    style={[
                      s.glyphText,
                      item.glyphStyle === "bold" && { fontWeight: "800" },
                      item.glyphStyle === "italic" && { fontStyle: "italic", fontWeight: "600" },
                      item.glyphStyle === "underline" && { textDecorationLine: "underline" },
                      item.glyphStyle === "strike" && { textDecorationLine: "line-through" },
                    ]}
                  >
                    {item.glyph}
                  </Text>
                )}
              </View>
              <Text style={[s.menuLabel, item.action === "clear" && { color: colors.danger }]}>
                {item.label}
              </Text>
              <Text style={s.menuHint}>{item.hint}</Text>
            </Pressable>
          ))}
        </View>
      ) : subView === "link" ? (
        <View style={s.form}>
          <ErrorBanner message={linkError} onDismiss={() => setLinkError(null)} />
          <FormField
            label="Текст ссылки"
            value={linkLabel}
            onChangeText={setLinkLabel}
            placeholder="Например: Документация"
          />
          <FormField
            label="URL"
            value={linkUrl}
            onChangeText={(v) => {
              setLinkUrl(v);
              if (linkError) setLinkError(null);
            }}
            placeholder="https://example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            autoFocus
          />
          <Btn label="Добавить ссылку" disabled={!linkUrl.trim()} onPress={handleLinkSubmit} />
        </View>
      ) : (
        <View style={s.form}>
          <ErrorBanner message={dateError} onDismiss={() => setDateError(null)} />
          <Text style={s.label}>Быстрый выбор</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.presets}
          >
            {[
              { label: "Сейчас", off: 0 },
              { label: "Через 1 час", off: 3600_000 },
              { label: "Завтра 10:00", off: 86400_000, h: 10, m: 0 },
              { label: "Через неделю", off: 7 * 86400_000, h: 10, m: 0 },
            ].map((p) => (
              <Pressable
                key={p.label}
                style={({ pressed }) => [s.presetChip, pressed && { opacity: 0.72 }]}
                onPress={() => applyDatePreset(p.off, p.h, p.m)}
              >
                <Text style={s.presetText}>{p.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={s.dateRow}>
            <FormField
              label="Дата (ГГГГ-ММ-ДД)"
              containerStyle={{ flex: 1 }}
              value={dateStr}
              onChangeText={(v) => {
                setDateStr(v);
                if (dateError) setDateError(null);
              }}
              placeholder="2026-12-20"
              autoCapitalize="none"
            />
            <FormField
              label="Время (ЧЧ:ММ)"
              containerStyle={{ width: 112 }}
              value={timeStr}
              onChangeText={(v) => {
                setTimeStr(v);
                if (dateError) setDateError(null);
              }}
              placeholder="10:00"
              autoCapitalize="none"
            />
          </View>
          <FormField
            label="Подпись (необязательно)"
            value={dateLabel}
            onChangeText={setDateLabel}
            placeholder="Например: Дедлайн релиза"
          />
          {parsedDatePreview ? (
            <View style={s.previewBox}>
              <Ionicons name="time-outline" size={15} color={colors.primary} />
              <Text style={s.previewText} numberOfLines={2}>
                {parsedDatePreview.full}
                {parsedDatePreview.relative ? ` (${parsedDatePreview.relative})` : ""}
              </Text>
            </View>
          ) : null}
          <Btn label="Вставить дату" onPress={handleDateSubmit} />
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.inputBg,
    alignItems: "center",
    justifyContent: "center",
  },
  menuList: { gap: 2 },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 9,
    borderRadius: 10,
  },
  glyphBox: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: colors.inputBg,
    alignItems: "center",
    justifyContent: "center",
  },
  glyphText: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  menuLabel: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "500" },
  menuHint: { color: colors.textDim, fontSize: 11.5 },
  form: { gap: 10 },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  presets: { gap: 6 },
  presetChip: {
    backgroundColor: colors.inputBg,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  presetText: { color: colors.text, fontSize: 12.5, fontWeight: "500" },
  dateRow: { flexDirection: "row", gap: 10 },
  previewBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.primarySurface,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  previewText: { flex: 1, color: colors.primaryText, fontSize: 12.5, fontWeight: "500" },
}));
