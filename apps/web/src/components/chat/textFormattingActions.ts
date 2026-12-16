import {
  clearTextFormatting,
  type InlineFormatDelimiter,
  type TextFormatAction,
  type TextFormatResult,
  toggleBlockquoteFormat,
  toggleCodeBlockFormat,
  toggleExpandableQuoteFormat,
  toggleHeadingFormat,
  toggleInlineFormat,
  toggleListFormat,
  transformTextCase,
} from "@lsm/shared/client";

const INLINE_MARKERS: Partial<Record<TextFormatAction, InlineFormatDelimiter>> = {
  strikethrough: "~~",
  underline: "__",
  spoiler: "||",
  monospace: "`",
  italic: "*",
  bold: "**",
};

const CASE_TRANSFORMS: Partial<Record<TextFormatAction, "upper" | "lower" | "capitalize">> = {
  uppercase: "upper",
  lowercase: "lower",
  capitalize: "capitalize",
};

export const SHORTCUT_MAP_PLAIN: Record<string, TextFormatAction> = {
  b: "bold",
  i: "italic",
  u: "link",
  e: "monospace",
};

export const SHORTCUT_MAP_SHIFT: Record<string, TextFormatAction> = {
  x: "strikethrough",
  u: "underline",
  p: "spoiler",
  k: "monospace",
  i: "quote",
  q: "expandable_quote",
};

/** Executes any synchronous text-formatting action; returns `null` for dialog actions (`link`/`date`). */
export function runSyncTextFormatAction(
  action: TextFormatAction,
  text: string,
  start: number,
  end: number,
): TextFormatResult | null {
  const inlineMarker = INLINE_MARKERS[action];
  if (inlineMarker) return toggleInlineFormat(text, start, end, inlineMarker);
  const caseMode = CASE_TRANSFORMS[action];
  if (caseMode) return transformTextCase(text, start, end, caseMode);
  if (action === "clear") return clearTextFormatting(text, start, end);
  if (action === "quote") return toggleBlockquoteFormat(text, start, end);
  if (action === "expandable_quote") return toggleExpandableQuoteFormat(text, start, end);
  if (action === "code_block") return toggleCodeBlockFormat(text, start, end);
  if (action === "heading") return toggleHeadingFormat(text, start, end, 2);
  if (action === "bullet_list") return toggleListFormat(text, start, end, "bullet");
  if (action === "ordered_list") return toggleListFormat(text, start, end, "ordered");
  if (action === "checklist") return toggleListFormat(text, start, end, "checklist");
  return null;
}
