import { Ionicons } from "@expo/vector-icons";
import {
  MESSAGE_FONT_FAMILIES,
  MESSAGE_FONT_LABELS,
  type MessageFontFamily,
  type MessageFormatDTO,
  type MessageTextAlign,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { formatFileSize } from "../../chatUtils";
import { getCachedCaptionPositionPref } from "../../lib/captionPositionPref";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ModalSheet, SegmentedTabs } from "../../ui";
import { MobileMarkdownText } from "../MobileMarkdownText";
import {
  applyMobileRichQuickFormat,
  compileMobileRichBlocks,
  MOBILE_RICH_QUICK_BUTTONS,
  type MobileRichBlock,
  type MobileRichQuickAction,
  type MobileRichTextBlock,
} from "./mobileRichEditorHelpers";

interface MobileRichMessageSubmitPayload {
  content: string;
  files: StagedMediaFile[];
  formatting: MessageFormatDTO | null;
}

export interface MobileRichMessageEditorModalProps {
  visible: boolean;
  initialText: string;
  initialFiles: StagedMediaFile[];
  onPickFiles: (source: "gallery" | "camera" | "files") => Promise<StagedMediaFile[]>;
  onClose: () => void;
  onSend: (payload: MobileRichMessageSubmitPayload) => void;
}

let seq = 0;
const nextId = (p: string) => `${p}-${++seq}`;

export function MobileRichMessageEditorModal({
  visible,
  initialText,
  initialFiles,
  onPickFiles,
  onClose,
  onSend,
}: MobileRichMessageEditorModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [font, setFont] = useState<MessageFontFamily>("default");
  const [align, setAlign] = useState<MessageTextAlign>("left");
  const [blocks, setBlocks] = useState<MobileRichBlock[]>([]);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });

  useEffect(() => {
    if (!visible) return;
    const firstId = nextId("txt");
    if (initialFiles.length > 0) {
      const afterId = nextId("txt");
      const preferAbove = getCachedCaptionPositionPref() === "above";
      setBlocks([
        { id: firstId, kind: "text", content: preferAbove ? initialText : "" },
        { id: nextId("med"), kind: "media", files: initialFiles.slice(0, 10), layout: "auto" },
        { id: afterId, kind: "text", content: preferAbove ? "" : initialText },
      ]);
      setActiveBlockId(preferAbove ? firstId : afterId);
    } else {
      setBlocks([{ id: firstId, kind: "text", content: initialText }]);
      setActiveBlockId(firstId);
    }
    setSelection({ start: initialText.length, end: initialText.length });
    setFont("default");
    setAlign("left");
    setTab("edit");
  }, [visible, initialText, initialFiles]);

  const totalFiles = useMemo(
    () => blocks.reduce((acc, b) => acc + (b.kind === "media" ? b.files.length : 0), 0),
    [blocks],
  );

  const activeTextBlock = useMemo(
    () =>
      blocks.find((b): b is MobileRichTextBlock => b.kind === "text" && b.id === activeBlockId) ??
      blocks.find((b): b is MobileRichTextBlock => b.kind === "text") ??
      null,
    [blocks, activeBlockId],
  );

  const compiled = useMemo(
    () => compileMobileRichBlocks(blocks, font, align),
    [blocks, font, align],
  );

  const applyQuick = (action: MobileRichQuickAction) => {
    if (!activeTextBlock) return;
    const start = Math.min(selection.start, selection.end);
    const end = Math.max(selection.start, selection.end);
    const res = applyMobileRichQuickFormat(action, activeTextBlock.content, start, end);
    setBlocks((prev) =>
      prev.map((b) =>
        b.id === activeTextBlock.id && b.kind === "text" ? { ...b, content: res.text } : b,
      ),
    );
    setSelection({ start: res.selectionStart, end: res.selectionEnd });
  };

  const addMediaFrom = async (source: "gallery" | "camera" | "files") => {
    const picked = await onPickFiles(source);
    const slice = picked.slice(0, Math.max(0, 10 - totalFiles));
    if (slice.length === 0) return;
    setBlocks((prev) => {
      const next: MobileRichBlock[] = [
        ...prev,
        { id: nextId("med"), kind: "media", files: slice, layout: "auto" },
      ];
      if (next.length < 20) next.push({ id: nextId("txt"), kind: "text", content: "" });
      return next;
    });
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    setBlocks((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item!);
      return copy;
    });
  };

  const canSend = compiled.content.length > 0 || compiled.flatFiles.length > 0;
  const isDirty =
    compiled.content !== initialText ||
    compiled.flatFiles.length !== initialFiles.length ||
    font !== "default" ||
    align !== "left";

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      title="Rich Text Editor"
      maxHeight="92%"
      footer={({ requestClose }) => (
        <View style={s.footer}>
          <Btn label="Отмена" variant="ghost" size="sm" onPress={requestClose} />
          <Btn
            label="Отправить"
            variant="primary"
            size="sm"
            disabled={!canSend}
            onPress={() => {
              if (!canSend) return;
              onSend({
                content: compiled.content,
                files: compiled.flatFiles,
                formatting: compiled.formatting,
              });
              onClose();
            }}
          />
        </View>
      )}
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <SegmentedTabs<"edit" | "preview">
          options={[
            { id: "edit", label: "Редактор" },
            { id: "preview", label: "Превью" },
          ]}
          value={tab}
          onChange={setTab}
        />

        <Text style={s.label}>Шрифт</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.rowGap}
        >
          {MESSAGE_FONT_FAMILIES.map((f) => (
            <Pressable
              key={f}
              onPress={() => setFont(f)}
              style={[s.chip, font === f && s.chipActive]}
            >
              <Text style={[s.chipTxt, font === f && s.chipTxtActive]}>
                {MESSAGE_FONT_LABELS[f]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={s.label}>Вёрстка (выравнивание)</Text>
        <SegmentedTabs<MessageTextAlign>
          options={[
            { id: "left", label: "Слева" },
            { id: "center", label: "По центру" },
            { id: "right", label: "Справа" },
          ]}
          value={align}
          onChange={setAlign}
        />

        {tab === "edit" ? (
          <>
            <Text style={s.label}>Форматирование</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={s.rowGap}
            >
              {MOBILE_RICH_QUICK_BUTTONS.map((btn) => (
                <Pressable key={btn.id} onPress={() => applyQuick(btn.id)} style={s.fmtBtn}>
                  <Text style={s.fmtTxt}>{btn.label}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={s.blocksWrap}>
              {blocks.map((block, idx) => (
                <View
                  key={block.id}
                  style={[
                    s.blockCard,
                    block.kind === "text" && activeTextBlock?.id === block.id && s.blockCardActive,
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
                        disabled={idx === 0}
                        onPress={() => moveBlock(idx, -1)}
                        style={s.miniBtn}
                      >
                        <Ionicons
                          name="arrow-up"
                          size={15}
                          color={idx === 0 ? colors.textDim : colors.textSecondary}
                        />
                      </Pressable>
                      <Pressable
                        disabled={idx === blocks.length - 1}
                        onPress={() => moveBlock(idx, 1)}
                        style={s.miniBtn}
                      >
                        <Ionicons
                          name="arrow-down"
                          size={15}
                          color={idx === blocks.length - 1 ? colors.textDim : colors.textSecondary}
                        />
                      </Pressable>
                      <Pressable
                        disabled={blocks.length === 1 && block.kind === "text"}
                        onPress={() =>
                          setBlocks((prev) => {
                            const next = prev.filter((b) => b.id !== block.id);
                            return next.length > 0
                              ? next
                              : [{ id: nextId("txt"), kind: "text", content: "" }];
                          })
                        }
                        style={s.miniBtn}
                      >
                        <Ionicons name="trash-outline" size={15} color={colors.danger} />
                      </Pressable>
                    </View>
                  </View>

                  {block.kind === "text" ? (
                    <TextInput
                      value={block.content}
                      onFocus={() => setActiveBlockId(block.id)}
                      onChangeText={(val) =>
                        setBlocks((prev) =>
                          prev.map((b) =>
                            b.id === block.id && b.kind === "text" ? { ...b, content: val } : b,
                          ),
                        )
                      }
                      onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
                      placeholder="Введите текст с форматированием..."
                      placeholderTextColor={colors.textMuted}
                      multiline
                      maxLength={8000}
                      style={[s.textArea, { textAlign: align }]}
                    />
                  ) : (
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
                            onPress={() =>
                              setBlocks((prev) =>
                                prev
                                  .map((b) =>
                                    b.id === block.id && b.kind === "media"
                                      ? { ...b, files: b.files.filter((f) => f.id !== item.id) }
                                      : b,
                                  )
                                  .filter((b) => b.kind === "text" || b.files.length > 0),
                              )
                            }
                            style={s.removeFileBtn}
                          >
                            <Ionicons name="close" size={13} color="#ffffff" />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ))}
            </View>

            <View style={s.addRow}>
              <Pressable
                onPress={() => {
                  const id = nextId("txt");
                  setBlocks((prev) => [...prev, { id, kind: "text", content: "" }]);
                  setActiveBlockId(id);
                }}
                style={s.addBtn}
              >
                <Ionicons name="text-outline" size={15} color={colors.primary} />
                <Text style={s.addBtnTxt}>+ Текст</Text>
              </Pressable>
              {totalFiles < 10 ? (
                <>
                  <Pressable onPress={() => void addMediaFrom("gallery")} style={s.addBtn}>
                    <Ionicons name="images-outline" size={15} color={colors.primary} />
                    <Text style={s.addBtnTxt}>+ Фото</Text>
                  </Pressable>
                  <Pressable onPress={() => void addMediaFrom("files")} style={s.addBtn}>
                    <Ionicons name="document-outline" size={15} color={colors.primary} />
                    <Text style={s.addBtnTxt}>+ Файл</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </>
        ) : (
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
                <View key={block.id} style={s.previewMediaWrap}>
                  {block.files.map((item) =>
                    item.kind === "image" ? (
                      <Image key={item.id} source={{ uri: item.uri }} style={s.previewImg} />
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
        )}
      </ScrollView>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  label: {
    fontSize: 11.5,
    fontWeight: "700",
    color: c.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 12,
    marginBottom: 6,
  },
  rowGap: { gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
  },
  chipActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  chipTxt: { fontSize: 12.5, fontWeight: "600", color: c.textSecondary },
  chipTxtActive: { color: c.primary },
  fmtBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
  },
  fmtTxt: { fontSize: 12, fontWeight: "600", color: c.text },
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
  addRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12, marginBottom: 10 },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
  },
  addBtnTxt: { fontSize: 12.5, fontWeight: "600", color: c.primary },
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
  previewImg: { width: "100%", height: 170, borderRadius: 10 },
  previewFile: { fontSize: 13, color: c.outgoingText },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
