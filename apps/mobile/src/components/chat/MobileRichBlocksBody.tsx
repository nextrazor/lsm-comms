import { Ionicons } from "@expo/vector-icons";
import {
  formatDateEntityDisplay,
  type MessageFontFamily,
  type MessageMediaLayout,
  type MessageTextAlign,
} from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Image, Pressable, Text, TextInput, View } from "react-native";
import { formatFileSize } from "../../chatUtils";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, DateTimeField } from "../../ui";
import { MobileMarkdownText, resolveMobileFontStyle } from "../MobileMarkdownText";
import { type MobileRichBlock, RICH_MEDIA_LAYOUT_OPTIONS } from "./mobileRichEditorHelpers";

export function MobileRichBlocksEditor({
  blocks,
  activeBlockId,
  font,
  align,
  totalFiles,
  onFocusBlock,
  onChangeBlockText,
  onSelectionChange,
  onMoveBlock,
  onDeleteBlock,
  onSetBlockLayout,
  onRemoveFile,
  onAddMedia,
}: {
  blocks: MobileRichBlock[];
  activeBlockId: string | null;
  font: MessageFontFamily;
  align: MessageTextAlign;
  totalFiles: number;
  onFocusBlock: (blockId: string) => void;
  onChangeBlockText: (blockId: string, val: string) => void;
  onSelectionChange: (blockId: string, sel: { start: number; end: number }) => void;
  onMoveBlock: (index: number, delta: -1 | 1) => void;
  onDeleteBlock: (blockId: string) => void;
  onSetBlockLayout: (blockId: string, layout: MessageMediaLayout) => void;
  onRemoveFile: (blockId: string, fileId: string) => void;
  onAddMedia: (source: "gallery" | "camera" | "files" | "clipboard", targetBlockId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  return (
    <View style={s.blocksWrap}>
      {blocks.map((block, idx) => (
        <View
          key={block.id}
          style={[
            s.blockCard,
            block.kind === "text" && activeBlockId === block.id && s.blockCardActive,
          ]}
        >
          <View style={s.blockHead}>
            <Text style={s.blockTitle}>
              {block.kind === "text"
                ? idx === 0 && blocks.some((b) => b.kind === "media")
                  ? "Текст до медиа"
                  : idx > 0 && blocks[idx - 1]?.kind === "media"
                    ? "Текст после медиа"
                    : `Текст #${idx + 1}`
                : `Медиа (${block.files.length})`}
            </Text>
            <View style={s.blockActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Переместить блок вверх"
                disabled={idx === 0}
                onPress={() => onMoveBlock(idx, -1)}
                style={s.miniBtn}
              >
                <Ionicons
                  name="arrow-up"
                  size={15}
                  color={idx === 0 ? colors.textDim : colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Переместить блок вниз"
                disabled={idx === blocks.length - 1}
                onPress={() => onMoveBlock(idx, 1)}
                style={s.miniBtn}
              >
                <Ionicons
                  name="arrow-down"
                  size={15}
                  color={idx === blocks.length - 1 ? colors.textDim : colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Удалить блок"
                disabled={blocks.length === 1 && block.kind === "text"}
                onPress={() => onDeleteBlock(block.id)}
                style={s.miniBtn}
              >
                <Ionicons name="trash-outline" size={15} color={colors.danger} />
              </Pressable>
            </View>
          </View>

          {block.kind === "text" ? (
            <TextInput
              value={block.content}
              onFocus={() => onFocusBlock(block.id)}
              onChangeText={(val) => onChangeBlockText(block.id, val)}
              onSelectionChange={(e) => onSelectionChange(block.id, e.nativeEvent.selection)}
              placeholder="Введите текст с форматированием..."
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={8000}
              style={[s.textArea, { textAlign: align }, resolveMobileFontStyle(font)]}
            />
          ) : (
            <View style={s.mediaBlockBody}>
              <View style={s.layoutRow}>
                {RICH_MEDIA_LAYOUT_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.id}
                    onPress={() => onSetBlockLayout(block.id, opt.id)}
                    style={[s.layoutChip, block.layout === opt.id && s.chipActive]}
                  >
                    <Text style={[s.layoutTxt, block.layout === opt.id && s.chipTxtActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={s.mediaGrid}>
                {block.files.map((item) => (
                  <View key={item.id} style={s.mediaItem}>
                    {item.kind === "image" ? (
                      <Image source={{ uri: item.uri }} style={s.mediaThumb} />
                    ) : (
                      <View style={s.mediaDoc}>
                        <Ionicons name="document-outline" size={22} color={colors.primary} />
                      </View>
                    )}
                    <Text style={s.mediaName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    {typeof item.sizeBytes === "number" ? (
                      <Text style={s.mediaSize}>{formatFileSize(item.sizeBytes)}</Text>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Удалить ${item.name}`}
                      onPress={() => onRemoveFile(block.id, item.id)}
                      style={s.removeFileBtn}
                    >
                      <Ionicons name="close" size={13} color="#ffffff" />
                    </Pressable>
                  </View>
                ))}
              </View>
              {totalFiles < 10 ? (
                <View style={s.blockAddRow}>
                  <Pressable onPress={() => onAddMedia("gallery", block.id)} style={s.blockAddBtn}>
                    <Text style={s.blockAddTxt}>+ Добавить фото</Text>
                  </Pressable>
                  <Pressable onPress={() => onAddMedia("camera", block.id)} style={s.blockAddBtn}>
                    <Text style={s.blockAddTxt}>+ Камера</Text>
                  </Pressable>
                  <Pressable onPress={() => onAddMedia("files", block.id)} style={s.blockAddBtn}>
                    <Text style={s.blockAddTxt}>+ Файл</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onAddMedia("clipboard", block.id)}
                    style={s.blockAddBtn}
                  >
                    <Text style={s.blockAddTxt}>+ Буфер</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

export function MobileRichBlocksPreview({
  blocks,
  font,
  align,
}: {
  blocks: MobileRichBlock[];
  font: MessageFontFamily;
  align: MessageTextAlign;
}) {
  const s = useStyles();
  return (
    <View style={s.previewCard}>
      {blocks.map((block) =>
        block.kind === "text" ? (
          block.content.trim() ? (
            <MobileMarkdownText
              key={block.id}
              content={block.content}
              isOutgoing
              font={font}
              align={align}
            />
          ) : null
        ) : (
          <View
            key={block.id}
            style={[
              s.previewMediaWrap,
              (block.layout === "grid" || (block.layout === "auto" && block.files.length >= 2)) &&
                s.previewMediaGrid,
            ]}
          >
            {block.files.map((item) =>
              item.kind === "image" ? (
                <Image
                  key={item.id}
                  source={{ uri: item.uri }}
                  style={
                    block.layout === "grid" || (block.layout === "auto" && block.files.length >= 2)
                      ? s.previewGridImg
                      : s.previewImg
                  }
                />
              ) : (
                <Text key={item.id} style={s.previewFile}>
                  📎 {item.name}
                </Text>
              ),
            )}
          </View>
        ),
      )}
    </View>
  );
}

export function MobileRichInlineDateCard({
  onInsertDate,
}: {
  onInsertDate: (iso: string, label?: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [selectedDate, setSelectedDate] = useState(() => new Date(Date.now() + 3600_000));
  const [dateLabel, setDateLabel] = useState("");
  const preview = useMemo(
    () => formatDateEntityDisplay(selectedDate.toISOString(), "ru-RU"),
    [selectedDate],
  );

  return (
    <View style={s.inlineDateCard}>
      <View style={s.inlineDatePresets}>
        {[
          { label: "Сейчас", off: 0 },
          { label: "+1 час", off: 3600_000 },
          { label: "+1 день", off: 86400_000 },
        ].map((d) => (
          <Pressable
            key={d.label}
            accessibilityRole="button"
            onPress={() => onInsertDate(new Date(Date.now() + d.off).toISOString())}
            style={s.datePresetChip}
          >
            <Text style={s.datePresetTxt}>{d.label}</Text>
          </Pressable>
        ))}
      </View>
      <DateTimeField
        label="Дата и время"
        mode="datetime"
        value={selectedDate}
        onChange={setSelectedDate}
      />
      <TextInput
        value={dateLabel}
        onChangeText={setDateLabel}
        placeholder="Подпись даты (необязательно)"
        placeholderTextColor={colors.textMuted}
        style={s.dateLabelInput}
      />
      <Text style={s.datePreviewTxt} numberOfLines={1}>
        {preview.full}
        {preview.relative ? ` (${preview.relative})` : ""}
      </Text>
      <Btn
        label="Вставить дату"
        size="sm"
        onPress={() => onInsertDate(selectedDate.toISOString(), dateLabel.trim() || undefined)}
      />
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  blocksWrap: { gap: 10, marginTop: 12 },
  blockCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    padding: 10,
    gap: 8,
  },
  blockCardActive: { borderColor: c.primary },
  blockHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  blockTitle: { fontSize: 12, fontWeight: "700", color: c.textSecondary },
  blockActions: { flexDirection: "row", gap: 6 },
  miniBtn: { padding: 4 },
  textArea: {
    minHeight: 68,
    maxHeight: 150,
    fontSize: 14.5,
    lineHeight: 20,
    color: c.text,
    textAlignVertical: "top",
  },
  mediaBlockBody: { gap: 8 },
  layoutRow: { flexDirection: "row", gap: 6 },
  layoutChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  chipActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  layoutTxt: { fontSize: 11.5, fontWeight: "600", color: c.textSecondary },
  chipTxtActive: { color: c.primary },
  mediaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  mediaItem: { width: 96, gap: 3 },
  mediaThumb: { width: 96, height: 76, borderRadius: 8 },
  mediaDoc: {
    width: 96,
    height: 76,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaName: { fontSize: 11, fontWeight: "600", color: c.text },
  mediaSize: { fontSize: 10, color: c.textMuted },
  removeFileBtn: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.68)",
    alignItems: "center",
    justifyContent: "center",
  },
  blockAddRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  blockAddBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: c.primarySurface,
  },
  blockAddTxt: { fontSize: 11.5, fontWeight: "600", color: c.primary },
  previewCard: {
    marginTop: 14,
    marginBottom: 14,
    borderRadius: 16,
    padding: 12,
    gap: 8,
    backgroundColor: c.outgoingBubble,
    borderWidth: 1,
    borderColor: c.outgoingBubbleBorder,
  },
  previewMediaWrap: { gap: 6 },
  previewMediaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  previewImg: { width: "100%", height: 170, borderRadius: 10 },
  previewGridImg: { width: "48%", height: 112, borderRadius: 8 },
  previewFile: { fontSize: 13, color: c.outgoingText },
  inlineDateCard: {
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    gap: 8,
  },
  inlineDatePresets: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  datePresetChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
  },
  datePresetTxt: { fontSize: 12, fontWeight: "600", color: c.text },
  dateLabelInput: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
    color: c.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13.5,
  },
  datePreviewTxt: { fontSize: 12, color: c.primary, fontWeight: "600" },
}));
