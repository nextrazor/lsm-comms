import { Ionicons } from "@expo/vector-icons";
import {
  MESSAGE_FONT_FAMILIES,
  MESSAGE_FONT_LABELS,
  type MessageFontFamily,
  type MessageFormatDTO,
  type MessageMediaLayout,
  type MessageTextAlign,
  normalizeSafeHttpUrlInput,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { getCachedCaptionPositionPref } from "../../lib/captionPositionPref";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, ModalSheet, SegmentedTabs } from "../../ui";
import {
  MobileRichBlocksEditor,
  MobileRichBlocksPreview,
  MobileRichInlineDateCard,
} from "./MobileRichBlocksBody";
import {
  applyMobileRichDate,
  applyMobileRichLink,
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
  compressImages?: boolean;
  onChangeCompressImages?: (compressed: boolean) => void;
  onPickFiles: (source: "gallery" | "camera" | "files" | "clipboard") => Promise<StagedMediaFile[]>;
  onClose: () => void;
  onSend: (payload: MobileRichMessageSubmitPayload) => void;
}

let seq = 0;
const nextId = (p: string) => `${p}-${++seq}`;

export function MobileRichMessageEditorModal({
  visible,
  initialText,
  initialFiles,
  compressImages = true,
  onChangeCompressImages,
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
  const [selectionByBlockId, setSelectionByBlockId] = useState<
    Record<string, { start: number; end: number }>
  >({});
  const [inlineTool, setInlineTool] = useState<"link" | "date" | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");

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
      const targetId = preferAbove ? firstId : afterId;
      setActiveBlockId(targetId);
      setSelectionByBlockId({ [targetId]: { start: initialText.length, end: initialText.length } });
    } else {
      setBlocks([{ id: firstId, kind: "text", content: initialText }]);
      setActiveBlockId(firstId);
      setSelectionByBlockId({ [firstId]: { start: initialText.length, end: initialText.length } });
    }
    setInlineTool(null);
    setLinkUrl("");
    setLinkLabel("");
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

  const applyTextResult = (
    blockId: string,
    res: { text: string; selectionStart: number; selectionEnd: number } | null,
  ) => {
    if (!res) return;
    setBlocks((prev) =>
      prev.map((b) => (b.id === blockId && b.kind === "text" ? { ...b, content: res.text } : b)),
    );
    setSelectionByBlockId((prev) => ({
      ...prev,
      [blockId]: { start: res.selectionStart, end: res.selectionEnd },
    }));
  };

  const applyQuick = (action: MobileRichQuickAction) => {
    if (!activeTextBlock) return;
    const curSel = selectionByBlockId[activeTextBlock.id] ?? {
      start: activeTextBlock.content.length,
      end: activeTextBlock.content.length,
    };
    const start = Math.min(curSel.start, curSel.end);
    const end = Math.max(curSel.start, curSel.end);
    applyTextResult(
      activeTextBlock.id,
      applyMobileRichQuickFormat(action, activeTextBlock.content, start, end),
    );
  };

  const handleInsertLink = () => {
    if (!activeTextBlock) return;
    const normalized = normalizeSafeHttpUrlInput(linkUrl);
    if (!normalized) return;
    const curSel = selectionByBlockId[activeTextBlock.id] ?? {
      start: activeTextBlock.content.length,
      end: activeTextBlock.content.length,
    };
    applyTextResult(
      activeTextBlock.id,
      applyMobileRichLink(
        activeTextBlock.content,
        Math.min(curSel.start, curSel.end),
        Math.max(curSel.start, curSel.end),
        normalized,
        linkLabel.trim() || undefined,
      ),
    );
    setInlineTool(null);
    setLinkUrl("");
    setLinkLabel("");
  };

  const handleInsertDate = (iso: string, label?: string) => {
    if (!activeTextBlock) return;
    const curSel = selectionByBlockId[activeTextBlock.id] ?? {
      start: activeTextBlock.content.length,
      end: activeTextBlock.content.length,
    };
    applyTextResult(
      activeTextBlock.id,
      applyMobileRichDate(
        activeTextBlock.content,
        Math.min(curSel.start, curSel.end),
        Math.max(curSel.start, curSel.end),
        iso,
        label,
      ),
    );
    setInlineTool(null);
  };

  const addMediaFrom = async (
    source: "gallery" | "camera" | "files" | "clipboard",
    targetBlockId?: string,
  ) => {
    const picked = await onPickFiles(source);
    const slice = picked.slice(0, Math.max(0, 10 - totalFiles));
    if (slice.length === 0) return;
    setBlocks((prev) => {
      if (targetBlockId) {
        return prev.map((b) =>
          b.id === targetBlockId && b.kind === "media"
            ? { ...b, files: [...b.files, ...slice] }
            : b,
        );
      }
      const next: MobileRichBlock[] = [
        ...prev,
        { id: nextId("med"), kind: "media", files: slice, layout: "auto" },
      ];
      if (next.length < 20) next.push({ id: nextId("txt"), kind: "text", content: "" });
      return next;
    });
  };

  const setBlockLayout = (blockId: string, layout: MessageMediaLayout) => {
    setBlocks((prev) =>
      prev.map((b) => (b.id === blockId && b.kind === "media" ? { ...b, layout } : b)),
    );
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
      title="Расширенный редактор"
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
              <Pressable
                onPress={() => setInlineTool((t) => (t === "link" ? null : "link"))}
                style={[s.fmtBtn, inlineTool === "link" && s.chipActive]}
              >
                <Text style={s.fmtTxt}>Ссылка</Text>
              </Pressable>
              <Pressable
                onPress={() => setInlineTool((t) => (t === "date" ? null : "date"))}
                style={[s.fmtBtn, inlineTool === "date" && s.chipActive]}
              >
                <Text style={s.fmtTxt}>Дата</Text>
              </Pressable>
            </ScrollView>

            {inlineTool === "link" ? (
              <View style={s.inlineCard}>
                <TextInput
                  value={linkUrl}
                  onChangeText={setLinkUrl}
                  placeholder="https://example.com"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  style={s.inlineInput}
                />
                <TextInput
                  value={linkLabel}
                  onChangeText={setLinkLabel}
                  placeholder="Подпись ссылки (необязательно)"
                  placeholderTextColor={colors.textMuted}
                  style={s.inlineInput}
                />
                <Btn
                  label="Вставить ссылку"
                  size="sm"
                  disabled={!normalizeSafeHttpUrlInput(linkUrl)}
                  onPress={handleInsertLink}
                />
              </View>
            ) : inlineTool === "date" ? (
              <MobileRichInlineDateCard onInsertDate={handleInsertDate} />
            ) : null}

            <MobileRichBlocksEditor
              blocks={blocks}
              activeBlockId={activeTextBlock?.id ?? null}
              font={font}
              align={align}
              totalFiles={totalFiles}
              onFocusBlock={setActiveBlockId}
              onChangeBlockText={(blockId, val) =>
                setBlocks((prev) =>
                  prev.map((b) =>
                    b.id === blockId && b.kind === "text" ? { ...b, content: val } : b,
                  ),
                )
              }
              onSelectionChange={(blockId, sel) =>
                setSelectionByBlockId((prev) => ({ ...prev, [blockId]: sel }))
              }
              onMoveBlock={moveBlock}
              onDeleteBlock={(blockId) =>
                setBlocks((prev) => {
                  const next = prev.filter((b) => b.id !== blockId);
                  return next.length > 0
                    ? next
                    : [{ id: nextId("txt"), kind: "text", content: "" }];
                })
              }
              onSetBlockLayout={setBlockLayout}
              onRemoveFile={(blockId, fileId) =>
                setBlocks((prev) =>
                  prev
                    .map((b) =>
                      b.id === blockId && b.kind === "media"
                        ? { ...b, files: b.files.filter((f) => f.id !== fileId) }
                        : b,
                    )
                    .filter((b) => b.kind === "text" || b.files.length > 0),
                )
              }
              onAddMedia={(src, blockId) => void addMediaFrom(src, blockId)}
            />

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
                  <Pressable onPress={() => void addMediaFrom("camera")} style={s.addBtn}>
                    <Ionicons name="camera-outline" size={15} color={colors.primary} />
                    <Text style={s.addBtnTxt}>+ Камера</Text>
                  </Pressable>
                  <Pressable onPress={() => void addMediaFrom("files")} style={s.addBtn}>
                    <Ionicons name="document-outline" size={15} color={colors.primary} />
                    <Text style={s.addBtnTxt}>+ Файл</Text>
                  </Pressable>
                  <Pressable onPress={() => void addMediaFrom("clipboard")} style={s.addBtn}>
                    <Ionicons name="clipboard-outline" size={15} color={colors.primary} />
                    <Text style={s.addBtnTxt}>+ Буфер</Text>
                  </Pressable>
                </>
              ) : null}
            </View>

            {onChangeCompressImages ? (
              <View style={s.qualityWrap}>
                <Text style={s.label}>Качество новых фото</Text>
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
          </>
        ) : (
          <MobileRichBlocksPreview blocks={blocks} font={font} align={align} />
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
  rowGap: { gap: 5 },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
  },
  chipActive: { borderColor: c.primary, backgroundColor: c.primarySurface },
  chipTxt: { fontSize: 12, fontWeight: "600", color: c.textSecondary },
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
  qualityWrap: { marginTop: 2, marginBottom: 8 },
  inlineCard: {
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surfaceAlt,
    gap: 8,
  },
  inlineInput: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    backgroundColor: c.surface,
    color: c.text,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13.5,
  },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
}));
