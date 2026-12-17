import { Ionicons } from "@expo/vector-icons";
import {
  clearTextFormatting,
  type MessageCaptionPosition,
  type MessageFormatDTO,
  normalizeMessageFormat,
  toggleInlineFormat,
} from "@lsm/shared/client";
import { useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { formatFileSize } from "../../chatUtils";
import {
  getCachedCaptionPositionPref,
  loadCaptionPositionPref,
  saveCaptionPositionPref,
} from "../../lib/captionPositionPref";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ModalSheet, SegmentedTabs } from "../../ui";

interface AttachmentComposerModalProps {
  visible: boolean;
  files: StagedMediaFile[];
  initialCaption: string;
  compressImages: boolean;
  onChangeCompressImages: (val: boolean) => void;
  onRemoveFile: (id: string) => void;
  onAddMore: (source: "gallery" | "camera" | "files" | "clipboard") => void;
  onOpenRichEditor?: (caption: string, files: StagedMediaFile[]) => void;
  onSend: (caption: string, formatting: MessageFormatDTO | null) => void;
  onClose: () => void;
}

export function AttachmentComposerModal({
  visible,
  files,
  initialCaption,
  compressImages,
  onChangeCompressImages,
  onRemoveFile,
  onAddMore,
  onOpenRichEditor,
  onSend,
  onClose,
}: AttachmentComposerModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [caption, setCaption] = useState(initialCaption);
  const [captionPosition, setCaptionPosition] = useState<MessageCaptionPosition>(() =>
    getCachedCaptionPositionPref(),
  );
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const initialPosRef = useRef<MessageCaptionPosition>(captionPosition);
  const initialCountRef = useRef<number>(files.length);
  const userTouchedPosRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    const cachedPos = getCachedCaptionPositionPref();
    initialPosRef.current = cachedPos;
    initialCountRef.current = files.length;
    userTouchedPosRef.current = false;
    setCaption(initialCaption);
    setCaptionPosition(cachedPos);
    setFocusedId(files[0]?.id ?? null);
    setSelection({ start: initialCaption.length, end: initialCaption.length });
    let cancelled = false;
    void loadCaptionPositionPref().then((saved) => {
      if (!cancelled && !userTouchedPosRef.current) {
        initialPosRef.current = saved;
        setCaptionPosition(saved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialCaption, visible, files]);

  const handleChangeCaptionPosition = (next: MessageCaptionPosition) => {
    userTouchedPosRef.current = true;
    setCaptionPosition(next);
    void saveCaptionPositionPref(next);
  };

  const submitCaption = () => {
    const trimmed = caption.trim();
    const formatting = trimmed ? normalizeMessageFormat({ captionPosition }) : null;
    onSend(trimmed, formatting);
  };

  const applyFmt = (marker: "**" | "*" | "__" | "~~" | "||" | "`") => {
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const res = toggleInlineFormat(caption, start, end, marker);
    setCaption(res.text);
    setSelection({ start: res.selectionStart, end: res.selectionEnd });
  };

  const handleClearFmt = () => {
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const res = clearTextFormatting(caption, start, end);
    setCaption(res.text);
    setSelection({ start: res.selectionStart, end: res.selectionEnd });
  };

  const heroFile = files.find((f) => f.id === focusedId) ?? files[0] ?? null;
  const hasImages = files.some((f) => f.kind === "image");
  const canAddMore = files.length < 10;
  const isDirty =
    caption !== initialCaption ||
    captionPosition !== initialPosRef.current ||
    files.length !== initialCountRef.current;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title={`Вложения (${files.length}/10)`}
      maxHeight="90%"
      footer={({ requestClose }) => (
        <View style={s.footerCol}>
          <View style={s.captionHeader}>
            <Text style={s.label}>Подпись</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              style={s.formatScroll}
              contentContainerStyle={s.formatRow}
            >
              {(
                [
                  { marker: "**", label: "B", a11y: "Жирный", textStyle: { fontWeight: "800" } },
                  { marker: "*", label: "I", a11y: "Курсив", textStyle: { fontStyle: "italic" } },
                  {
                    marker: "__",
                    label: "U",
                    a11y: "Подчёркнутый",
                    textStyle: { textDecorationLine: "underline" },
                  },
                  {
                    marker: "~~",
                    label: "S",
                    a11y: "Зачёркнутый",
                    textStyle: { textDecorationLine: "line-through" },
                  },
                  { marker: "||", label: "Спойлер", a11y: "Спойлер" },
                  { marker: "`", label: "</>", a11y: "Моноширинный" },
                ] as const
              ).map((item) => (
                <Pressable
                  key={item.marker}
                  accessibilityRole="button"
                  accessibilityLabel={item.a11y}
                  onPress={() => applyFmt(item.marker)}
                  style={s.fmtBtn}
                >
                  <Text style={[s.fmtTxt, "textStyle" in item ? item.textStyle : undefined]}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Очистить форматирование"
                onPress={handleClearFmt}
                style={s.fmtBtn}
              >
                <Text style={[s.fmtTxt, { color: colors.textMuted }]}>Очист.</Text>
              </Pressable>
            </ScrollView>
          </View>
          <TextInput
            value={caption}
            onChangeText={setCaption}
            onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
            placeholder="Добавить подпись к вложениям..."
            placeholderTextColor={colors.textMuted}
            multiline
            maxLength={2000}
            style={s.captionInput}
          />
          <View style={s.footer}>
            {onOpenRichEditor ? (
              <Btn
                label="Редактор"
                accessibilityLabel="Открыть расширенный редактор"
                variant="secondary"
                size="sm"
                onPress={() => onOpenRichEditor(caption, files)}
              />
            ) : null}
            <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
            <Btn
              label={`Отправить (${files.length})`}
              variant="primary"
              size="sm"
              disabled={files.length === 0}
              onPress={submitCaption}
            />
          </View>
        </View>
      )}
    >
      <ScrollView showsVerticalScrollIndicator keyboardShouldPersistTaps="handled">
        {heroFile ? (
          <View style={s.heroBox}>
            {heroFile.kind === "image" ? (
              <Image source={{ uri: heroFile.uri }} style={s.heroImg} resizeMode="contain" />
            ) : (
              <View style={s.heroDoc}>
                <Ionicons
                  name={heroFile.kind === "video" ? "videocam-outline" : "document-outline"}
                  size={38}
                  color={colors.primary}
                />
                <Text style={s.heroDocName} numberOfLines={2}>
                  {heroFile.name}
                </Text>
                {typeof heroFile.sizeBytes === "number" ? (
                  <Text style={s.fileSize}>{formatFileSize(heroFile.sizeBytes)}</Text>
                ) : null}
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Удалить ${heroFile.name}`}
              onPress={() => onRemoveFile(heroFile.id)}
              style={s.heroRemoveBtn}
            >
              <Ionicons name="trash-outline" size={16} color="#ffffff" />
            </Pressable>
          </View>
        ) : null}

        {files.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.previewStrip}
          >
            {files.map((item) => {
              const active = heroFile?.id === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setFocusedId(item.id)}
                  style={[s.previewCard, active && s.previewCardActive]}
                >
                  {item.kind === "image" ? (
                    <Image source={{ uri: item.uri }} style={s.previewImg} resizeMode="cover" />
                  ) : (
                    <View style={s.previewDoc}>
                      <Ionicons
                        name={item.kind === "video" ? "videocam-outline" : "document-outline"}
                        size={20}
                        color={colors.primary}
                      />
                    </View>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Удалить ${item.name}`}
                    onPress={() => onRemoveFile(item.id)}
                    style={s.removeBtn}
                  >
                    <Ionicons name="close" size={12} color="#ffffff" />
                  </Pressable>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {canAddMore ? (
          <View style={s.addRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Добавить фото или видео"
              onPress={() => onAddMore("gallery")}
              style={s.addBtn}
            >
              <Ionicons name="images-outline" size={14} color={colors.primary} />
              <Text style={s.addBtnTxt} numberOfLines={1}>
                Фото
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Сделать фото или видео"
              onPress={() => onAddMore("camera")}
              style={s.addBtn}
            >
              <Ionicons name="camera-outline" size={14} color={colors.primary} />
              <Text style={s.addBtnTxt} numberOfLines={1}>
                Камера
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Добавить файл"
              onPress={() => onAddMore("files")}
              style={s.addBtn}
            >
              <Ionicons name="document-outline" size={14} color={colors.primary} />
              <Text style={s.addBtnTxt} numberOfLines={1}>
                Файл
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Добавить из буфера"
              onPress={() => onAddMore("clipboard")}
              style={s.addBtn}
            >
              <Ionicons name="clipboard-outline" size={14} color={colors.primary} />
              <Text style={s.addBtnTxt} numberOfLines={1}>
                Буфер
              </Text>
            </Pressable>
          </View>
        ) : null}

        {hasImages ? (
          <View style={s.qualityBox}>
            <Text style={s.label}>Качество новых фото</Text>
            <SegmentedTabs<"compressed" | "full">
              options={[
                { id: "compressed", label: "Быстро (сжатие)" },
                { id: "full", label: "Полное разрешение" },
              ]}
              value={compressImages ? "compressed" : "full"}
              onChange={(val) => onChangeCompressImages(val === "compressed")}
            />
            <Text style={s.helperTxt}>Применяется при добавлении фото из галереи или камеры</Text>
          </View>
        ) : null}

        <View style={s.qualityBox}>
          <Text style={s.label}>Положение подписи</Text>
          <SegmentedTabs<MessageCaptionPosition>
            options={[
              { id: "below", label: "Под медиа" },
              { id: "above", label: "Перед медиа" },
            ]}
            value={captionPosition}
            onChange={handleChangeCaptionPosition}
          />
        </View>
      </ScrollView>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  heroBox: {
    position: "relative",
    width: "100%",
    height: 96,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    marginBottom: 4,
  },
  heroImg: { width: "100%", height: "100%" },
  heroDoc: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
    gap: 6,
  },
  heroDocName: { fontSize: 13.5, fontWeight: "600", color: c.text, textAlign: "center" },
  heroRemoveBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  previewStrip: { gap: 8, paddingVertical: 4 },
  previewCard: {
    width: 72,
    height: 58,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1.5,
    borderColor: c.surfaceBorder,
    overflow: "hidden",
  },
  previewCardActive: { borderColor: c.primary },
  previewImg: { width: "100%", height: "100%" },
  previewDoc: {
    width: "100%",
    height: "100%",
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  removeBtn: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(0,0,0,0.68)",
    alignItems: "center",
    justifyContent: "center",
  },
  fileSize: { fontSize: 11, color: c.textMuted },
  addRow: { flexDirection: "row", gap: 6, marginTop: 4 },
  addBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  addBtnTxt: { fontSize: 11.5, fontWeight: "600", color: c.primary },
  qualityBox: { marginTop: 5, gap: 4 },
  helperTxt: { fontSize: 11, color: c.textMuted },
  label: {
    fontSize: 11.5,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  footerCol: { gap: 8 },
  captionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  formatScroll: { flexShrink: 1 },
  formatRow: { flexDirection: "row", gap: 6 },
  fmtBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  fmtTxt: { fontSize: 12, fontWeight: "600", color: c.text },
  captionInput: {
    minHeight: 44,
    maxHeight: 92,
    borderRadius: 12,
    backgroundColor: c.inputBg,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14.5,
    color: c.text,
    textAlignVertical: "top",
  },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
