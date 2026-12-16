import {
  buildContentFromRichBlocks,
  type MessageFontFamily,
  type MessageFormatDTO,
  type MessageMediaLayout,
  type MessageRichBlockDTO,
  type MessageTextAlign,
  normalizeMessageFormat,
} from "@lsm/shared/client";
import type { PhotoUploadQuality } from "../../lib/imageUpload";

export interface RichEditorTextBlock {
  id: string;
  kind: "text";
  content: string;
  font?: MessageFontFamily;
  align?: MessageTextAlign;
}

export interface RichEditorMediaFile {
  id: string;
  file: File;
  previewUrl: string | null;
  isImage: boolean;
  isVideo: boolean;
  compressible: boolean;
}

interface RichEditorMediaBlock {
  id: string;
  kind: "media";
  files: RichEditorMediaFile[];
  layout: MessageMediaLayout;
}

export type RichEditorBlock = RichEditorTextBlock | RichEditorMediaBlock;

export interface RichMessageSubmitPayload {
  content: string;
  files: File[];
  photoQuality: PhotoUploadQuality;
  formatting: MessageFormatDTO | null;
}

/** Compiles Rich Text Editor blocks into flat attachments, searchable content and `MessageFormatDTO`. */
export function compileRichEditorBlocks(
  blocks: readonly RichEditorBlock[],
  font: MessageFontFamily,
  align: MessageTextAlign,
): {
  flatFiles: File[];
  dtoBlocks: MessageRichBlockDTO[];
  content: string;
  formatting: MessageFormatDTO | null;
} {
  const flatFiles: File[] = [];
  const dtoBlocks: MessageRichBlockDTO[] = [];
  for (const block of blocks) {
    if (block.kind === "text") {
      if (block.content.trim()) {
        dtoBlocks.push({
          type: "text",
          content: block.content.trim(),
          ...(block.font && block.font !== font ? { font: block.font } : {}),
          ...(block.align && block.align !== align ? { align: block.align } : {}),
        });
      }
    } else if (block.files.length > 0) {
      const indices: number[] = [];
      for (const f of block.files) {
        indices.push(flatFiles.length);
        flatFiles.push(f.file);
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
  const hasInterleavedMedia =
    hasMedia &&
    (dtoBlocks.filter((b) => b.type === "text").length > 1 ||
      dtoBlocks.filter((b) => b.type === "media").length > 1);
  const singleCaptionAbove =
    !hasInterleavedMedia &&
    dtoBlocks.length === 2 &&
    dtoBlocks[0]?.type === "text" &&
    dtoBlocks[1]?.type === "media" &&
    !dtoBlocks[0].font &&
    !dtoBlocks[0].align;
  const needsExplicitBlocks =
    !singleCaptionAbove &&
    (hasMedia || dtoBlocks.some((b) => b.type === "text" && (b.font || b.align)));

  const formatting = normalizeMessageFormat({
    font,
    align,
    ...(singleCaptionAbove
      ? { captionPosition: "above" }
      : needsExplicitBlocks
        ? { blocks: dtoBlocks }
        : {}),
  });

  return { flatFiles, dtoBlocks, content, formatting };
}
