import {
  applyDateFormat,
  applyLinkFormat,
  type ChatMessageDTO,
  clearTextFormatting,
  type TextFormatAction,
  toggleBlockquoteFormat,
  toggleCodeBlockFormat,
  toggleExpandableQuoteFormat,
  toggleHeadingFormat,
  toggleInlineFormat,
  toggleListFormat,
  transformTextCase,
} from "@lsm/shared/client";
import type { getChatDraftData } from "../../chatUtils";

export interface FormatApplyResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface ComposerDraftSnapshot {
  text: string;
  replyTo: ChatMessageDTO | null;
  replyQuote: string | null;
}

export function resolvePostEditComposerState(
  prev: ComposerDraftSnapshot | null,
): ComposerDraftSnapshot {
  return {
    text: prev?.text ?? "",
    replyTo: prev?.replyTo ?? null,
    replyQuote: prev?.replyQuote ?? null,
  };
}

export function buildDraftReplyMessage(
  convId: string,
  draft: ReturnType<typeof getChatDraftData>["replyTo"],
): ChatMessageDTO | null {
  if (!draft) return null;
  return {
    id: draft.id,
    conversationId: convId,
    senderId: null,
    senderName: draft.senderName,
    senderRole: "employee",
    type: "text",
    content: draft.preview,
    replyToId: null,
    pinnedAt: null,
    createdAt: new Date().toISOString(),
  };
}

export function computeComposerFormatResult(
  action: Exclude<TextFormatAction, "link" | "date">,
  text: string,
  selStart: number,
  selEnd: number,
): FormatApplyResult {
  const start = Math.min(selStart, selEnd);
  const end = Math.max(selStart, selEnd);
  if (action === "clear") return clearTextFormatting(text, start, end);
  if (action === "quote") return toggleBlockquoteFormat(text, start, end);
  if (action === "expandable_quote") return toggleExpandableQuoteFormat(text, start, end);
  if (action === "code_block") return toggleCodeBlockFormat(text, start, end);
  if (action === "heading") return toggleHeadingFormat(text, start, end, 2);
  if (action === "bullet_list") return toggleListFormat(text, start, end, "bullet");
  if (action === "ordered_list") return toggleListFormat(text, start, end, "ordered");
  if (action === "checklist") return toggleListFormat(text, start, end, "checklist");
  if (action === "uppercase" || action === "lowercase" || action === "capitalize") {
    const mode = action === "uppercase" ? "upper" : action === "lowercase" ? "lower" : "capitalize";
    return transformTextCase(text, start, end, mode);
  }
  const markerMap = {
    bold: "**",
    italic: "*",
    underline: "__",
    strikethrough: "~~",
    spoiler: "||",
    monospace: "`",
  } as const;
  return toggleInlineFormat(text, start, end, markerMap[action]);
}

export function computeComposerLinkResult(
  text: string,
  selStart: number,
  selEnd: number,
  url: string,
  label?: string,
): FormatApplyResult | null {
  const s = Math.min(selStart, selEnd);
  const e = Math.max(selStart, selEnd);
  return applyLinkFormat(text, s, e, url, label);
}

export function computeSlashButtonToggle(input: {
  text: string;
  isPlushkinBotChat: boolean;
  slashTrigger: { startIndex: number; endIndex: number } | null;
}): FormatApplyResult & { focus: boolean } {
  const { text, isPlushkinBotChat, slashTrigger } = input;
  const trimTarget = isPlushkinBotChat ? "/" : "@Плюшкин /";
  if (slashTrigger) {
    if (text.trim() === trimTarget) {
      return { text: "", selectionStart: 0, selectionEnd: 0, focus: false };
    }
    const before = text.slice(0, slashTrigger.startIndex).trimEnd();
    const after = text.slice(slashTrigger.endIndex).trimStart();
    const next = before && after ? `${before} ${after}` : before || after;
    const caret = before.length;
    return { text: next, selectionStart: caret, selectionEnd: caret, focus: false };
  }
  const next = isPlushkinBotChat
    ? text.trim()
      ? `${text.trimEnd()} /`
      : "/"
    : `${text}${text.length > 0 && !/\s$/.test(text) ? " " : ""}@Плюшкин /`;
  return { text: next, selectionStart: next.length, selectionEnd: next.length, focus: true };
}

export function computeComposerDateResult(
  text: string,
  selStart: number,
  selEnd: number,
  iso: string,
  label?: string,
): FormatApplyResult | null {
  const s = Math.min(selStart, selEnd);
  const e = Math.max(selStart, selEnd);
  return applyDateFormat(text, s, e, iso, label);
}
