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
  onAddMore: (source: "gallery" | "camera" | "files") => void;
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
  const userTouchedPosRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    userTouchedPosRef.current = false;
    setCaption(initialCaption);
    setCaptionPosition(getCachedCaptionPositionPref());
    setSelection({ start: initialCaption.length, end: initialCaption.length });
    let cancelled = false;
    void loadCaptionPositionPref().then((saved) => {
      if (!cancelled && !userTouchedPosRef.current) setCaptionPosition(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [initialCaption, visible]);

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

  const applyFmt = (marker: "**" | "*" | "`") => {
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

  const hasImages = files.some((f) => f.kind === "image");
  const canAddMore = files.length < 10;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={caption !== initialCaption || captionPosition !== "below"}
      title={`Вложения (${files.length}/10)`}
      maxHeight="88%"
      footer={({ requestClose }) => (
        <View style={s.footer}>
          {onOpenRichEditor ? (
            <Btn
              label="Rich-редактор"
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
      )}
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.previewStrip}
        >
          {files.map((item) => (
            <View key={item.id} style={s.previewCard}>
              {item.kind === "image" ? (
                <Image source={{ uri: item.uri }} style={s.previewImg} resizeMode="cover" />
              ) : (
                <View style={s.previewDoc}>
                  <Ionicons
                    name={item.kind === "video" ? "videocam-outline" : "document-outline"}
                    size={26}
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
                <Ionicons name="close" size={14} color="#ffffff" />
              </Pressable>
              <Text style={s.fileName} numberOfLines={1}>
                {item.name}
              </Text>
              {typeof item.sizeBytes === "number" ? (
                <Text style={s.fileSize}>{formatFileSize(item.sizeBytes)}</Text>
              ) : null}
            </View>
          ))}
        </ScrollView>

        {canAddMore ? (
          <View style={s.addRow}>
            <Pressable onPress={() => onAddMore("gallery")} style={s.addBtn}>
              <Ionicons name="images-outline" size={15} color={colors.primary} />
              <Text style={s.addBtnTxt}>Фото/Видео</Text>
            </Pressable>
            <Pressable onPress={() => onAddMore("camera")} style={s.addBtn}>
              <Ionicons name="camera-outline" size={15} color={colors.primary} />
              <Text style={s.addBtnTxt}>Камера</Text>
            </Pressable>
            <Pressable onPress={() => onAddMore("files")} style={s.addBtn}>
              <Ionicons name="document-outline" size={15} color={colors.primary} />
              <Text style={s.addBtnTxt}>Файл</Text>
            </Pressable>
          </View>
        ) : null}

        {hasImages ? (
          <View style={s.qualityBox}>
            <Text style={s.label}>Качество фото</Text>
            <SegmentedTabs<"compressed" | "full">
              options={[
                { id: "compressed", label: "Быстро (сжатие)" },
                { id: "full", label: "Полное разрешение" },
              ]}
              value={compressImages ? "compressed" : "full"}
              onChange={(val) => onChangeCompressImages(val === "compressed")}
            />
          </View>
        ) : null}

        <View style={s.qualityBox}>
          <Text style={s.label}>Положение текста</Text>
          <SegmentedTabs<MessageCaptionPosition>
            options={[
              { id: "below", label: "Под медиа" },
              { id: "above", label: "Перед медиа" },
            ]}
            value={captionPosition}
            onChange={handleChangeCaptionPosition}
          />
        </View>

        <Text style={s.label}>Подпись</Text>
        <View style={s.formatRow}>
          <Pressable onPress={() => applyFmt("**")} style={s.fmtBtn}>
            <Text style={[s.fmtTxt, { fontWeight: "800" }]}>B</Text>
          </Pressable>
          <Pressable onPress={() => applyFmt("*")} style={s.fmtBtn}>
            <Text style={[s.fmtTxt, { fontStyle: "italic" }]}>I</Text>
          </Pressable>
          <Pressable onPress={() => applyFmt("`")} style={s.fmtBtn}>
            <Text style={s.fmtTxt}>{"</>"}</Text>
          </Pressable>
          <Pressable onPress={handleClearFmt} style={s.fmtBtn}>
            <Text style={s.fmtTxt}>Очистить</Text>
          </Pressable>
        </View>
        <TextInput
          value={caption}
          onChangeText={setCaption}
          onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
          placeholder="Добавить подпись к вложениям..."
          placeholderTextColor={colors.textMuted}
          multiline
          maxLength={2000}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => {
            if (files.length > 0) submitCaption();
          }}
          style={s.captionInput}
        />
      </ScrollView>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  previewStrip: { gap: 10, paddingVertical: 4 },
  previewCard: {
    width: 104,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    padding: 6,
    gap: 4,
  },
  previewImg: { width: "100%", height: 84, borderRadius: 8 },
  previewDoc: {
    width: "100%",
    height: 84,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  removeBtn: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.65)",
    alignItems: "center",
    justifyContent: "center",
  },
  fileName: { fontSize: 11, fontWeight: "600", color: c.text },
  fileSize: { fontSize: 10, color: c.textMuted },
  addRow: { flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  addBtnTxt: { fontSize: 12, fontWeight: "600", color: c.primary },
  qualityBox: { marginTop: 12, gap: 6 },
  label: {
    fontSize: 12,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 12,
    marginBottom: 6,
  },
  formatRow: { flexDirection: "row", gap: 6, marginBottom: 6 },
  fmtBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  fmtTxt: { fontSize: 12, fontWeight: "600", color: c.text },
  captionInput: {
    minHeight: 74,
    maxHeight: 160,
    borderRadius: 12,
    backgroundColor: c.inputBg,
    borderWidth: 1,
    borderColor: c.border,
    padding: 12,
    fontSize: 15,
    color: c.text,
    textAlignVertical: "top",
    marginBottom: 12,
  },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
