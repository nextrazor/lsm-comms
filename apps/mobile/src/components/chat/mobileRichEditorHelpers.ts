import {
  applyDateFormat,
  applyLinkFormat,
  buildContentFromRichBlocks,
  clearTextFormatting,
  type MessageFontFamily,
  type MessageFormatDTO,
  type MessageMediaLayout,
  type MessageRichBlockDTO,
  type MessageTextAlign,
  normalizeMessageFormat,
  type TextFormatResult,
  toggleBlockquoteFormat,
  toggleCodeBlockFormat,
  toggleExpandableQuoteFormat,
  toggleHeadingFormat,
  toggleInlineFormat,
  toggleListFormat,
} from "@lsm/shared/client";
import type { StagedMediaFile } from "../../screens/chatDetailHelpers";

export const RICH_MEDIA_LAYOUT_OPTIONS: ReadonlyArray<{
  id: MessageMediaLayout;
  label: string;
}> = [
  { id: "auto", label: "Авто" },
  { id: "grid", label: "Сетка" },
  { id: "stack", label: "Стопка" },
];

export function applyMobileRichLink(
  text: string,
  start: number,
  end: number,
  url: string,
  label?: string,
): TextFormatResult | null {
  return applyLinkFormat(text, start, end, url, label);
}

export function applyMobileRichDate(
  text: string,
  start: number,
  end: number,
  iso: string,
  label?: string,
): TextFormatResult | null {
  return applyDateFormat(text, start, end, iso, label);
}

export interface MobileRichTextBlock {
  id: string;
  kind: "text";
  content: string;
}

interface MobileRichMediaBlock {
  id: string;
  kind: "media";
  files: StagedMediaFile[];
  layout: MessageMediaLayout;
}

export type MobileRichBlock = MobileRichTextBlock | MobileRichMediaBlock;

export type MobileRichQuickAction =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "spoiler"
  | "code"
  | "code_block"
  | "heading"
  | "bullet"
  | "ordered"
  | "checklist"
  | "quote"
  | "expandable_quote"
  | "clear";

export const MOBILE_RICH_QUICK_BUTTONS: ReadonlyArray<{
  id: MobileRichQuickAction;
  label: string;
}> = [
  { id: "bold", label: "B" },
  { id: "italic", label: "I" },
  { id: "underline", label: "U" },
  { id: "strike", label: "S" },
  { id: "spoiler", label: "Спойлер" },
  { id: "code", label: "Код" },
  { id: "code_block", label: "</>" },
  { id: "heading", label: "H2" },
  { id: "bullet", label: "• Список" },
  { id: "ordered", label: "1. Список" },
  { id: "checklist", label: "Чеклист" },
  { id: "quote", label: "Цитата" },
  { id: "expandable_quote", label: ">> Цитата" },
  { id: "clear", label: "Очистить" },
];

export function applyMobileRichQuickFormat(
  action: MobileRichQuickAction,
  text: string,
  start: number,
  end: number,
): TextFormatResult {
  switch (action) {
    case "bold":
      return toggleInlineFormat(text, start, end, "**");
    case "italic":
      return toggleInlineFormat(text, start, end, "*");
    case "underline":
      return toggleInlineFormat(text, start, end, "__");
    case "strike":
      return toggleInlineFormat(text, start, end, "~~");
    case "spoiler":
      return toggleInlineFormat(text, start, end, "||");
    case "code":
      return toggleInlineFormat(text, start, end, "`");
    case "code_block":
      return toggleCodeBlockFormat(text, start, end);
    case "heading":
      return toggleHeadingFormat(text, start, end, 2);
    case "bullet":
      return toggleListFormat(text, start, end, "bullet");
    case "ordered":
      return toggleListFormat(text, start, end, "ordered");
    case "checklist":
      return toggleListFormat(text, start, end, "checklist");
    case "quote":
      return toggleBlockquoteFormat(text, start, end);
    case "expandable_quote":
      return toggleExpandableQuoteFormat(text, start, end);
    case "clear":
      return clearTextFormatting(text, start, end);
  }
}

export function compileMobileRichBlocks(
  blocks: readonly MobileRichBlock[],
  font: MessageFontFamily,
  align: MessageTextAlign,
): { flatFiles: StagedMediaFile[]; content: string; formatting: MessageFormatDTO | null } {
  const flatFiles: StagedMediaFile[] = [];
  const dtoBlocks: MessageRichBlockDTO[] = [];
  for (const block of blocks) {
    if (block.kind === "text") {
      if (block.content.trim()) dtoBlocks.push({ type: "text", content: block.content.trim() });
    } else if (block.files.length > 0) {
      const indices: number[] = [];
      for (const f of block.files) {
        indices.push(flatFiles.length);
        flatFiles.push(f);
      }
      dtoBlocks.push({
        type: "media",
        attachmentIndices: indices,
        ...(block.layout !== "auto" ? { layout: block.layout } : {}),
      });
    }
  }
  const content = buildContentFromRichBlocks(dtoBlocks, "");
  const hasMedia = dtoBlocks.some((b) => b.type === "media");
  const singleCaptionAbove =
    dtoBlocks.length === 2 && dtoBlocks[0]?.type === "text" && dtoBlocks[1]?.type === "media";
  const formatting = normalizeMessageFormat({
    font,
    align,
    ...(singleCaptionAbove ? { captionPosition: "above" } : hasMedia ? { blocks: dtoBlocks } : {}),
  });
  return { flatFiles, content, formatting };
}
