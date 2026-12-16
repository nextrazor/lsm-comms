import {
  type AiMessageSourceDTO,
  type AttachmentDTO,
  type LinkPreviewDTO,
  type MessageFontFamily,
  type MessageFormatDTO,
  type MessageTextAlign,
  resolveRichMessageRenderPlan,
} from "@lsm/shared/client";
import { memo, type ReactNode } from "react";
import { MarkdownMessage } from "./MarkdownMessage";
import { MessageAttachmentsBlock } from "./MessageAttachmentsBlock";

export const MESSAGE_FONT_CLASS: Record<MessageFontFamily, string> = {
  default: "",
  serif: "lsm-font-serif",
  mono: "lsm-font-mono",
  rounded: "lsm-font-rounded",
};

export const MESSAGE_ALIGN_CLASS: Record<MessageTextAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

export interface RichMessageBodyProps {
  content: string;
  attachments: AttachmentDTO[];
  formatting?: MessageFormatDTO | null;
  hideRedundantText?: boolean;
  linkPreviews?: LinkPreviewDTO[];
  sources?: AiMessageSourceDTO[];
  token: string;
  isOutgoing: boolean;
  currentUserName?: string;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onMediaLoad: () => void;
  inlineMetaNode?: ReactNode;
}

/**
 * Renders a message body according to `resolveRichMessageRenderPlan`:
 * - Standard (media top, caption below)
 * - Caption above media (`captionPosition: "above"`)
 * - Rich Text Editor interleaved blocks (text before/after images, custom font & alignment)
 */
export const RichMessageBody = memo(function RichMessageBody({
  content,
  attachments,
  formatting,
  hideRedundantText = false,
  linkPreviews,
  sources,
  token,
  isOutgoing,
  currentUserName,
  onOpenLightbox,
  onMediaLoad,
  inlineMetaNode,
}: RichMessageBodyProps) {
  const plan = resolveRichMessageRenderPlan({
    content,
    attachments,
    formatting,
    hideRedundantText,
  });

  if (plan.segments.length === 0) {
    if (linkPreviews && linkPreviews.length > 0) {
      return (
        <MarkdownMessage
          content=""
          token={token}
          linkPreviews={linkPreviews}
          sources={sources}
          isOutgoing={isOutgoing}
          currentUserName={currentUserName}
        />
      );
    }
    return null;
  }

  let lastTextIdx = -1;
  for (let i = plan.segments.length - 1; i >= 0; i -= 1) {
    if (plan.segments[i]?.kind === "text") {
      lastTextIdx = i;
      break;
    }
  }
  const lastSeg = lastTextIdx >= 0 ? plan.segments[lastTextIdx] : undefined;
  const canInlineMetaOnLastText =
    Boolean(inlineMetaNode) &&
    lastTextIdx === plan.segments.length - 1 &&
    lastSeg?.kind === "text" &&
    lastSeg.align === "left";

  return (
    <div
      data-testid="rich-message-body"
      data-caption-position={plan.captionPosition}
      data-font={plan.font}
      data-align={plan.align}
      className="min-w-0 max-w-full space-y-2"
    >
      {plan.segments.map((seg, idx) => {
        if (seg.kind === "media") {
          return (
            <MessageAttachmentsBlock
              key={seg.key}
              attachments={seg.attachments}
              layout={seg.layout}
              token={token}
              isOutgoing={isOutgoing}
              onOpenLightbox={onOpenLightbox}
              onMediaLoad={onMediaLoad}
            />
          );
        }
        const isLastText = idx === lastTextIdx;
        const textCls = [MESSAGE_FONT_CLASS[seg.font], MESSAGE_ALIGN_CLASS[seg.align]]
          .filter(Boolean)
          .join(" ");
        const mdNode = (
          <MarkdownMessage
            content={seg.content}
            token={token}
            linkPreviews={isLastText ? linkPreviews : undefined}
            sources={isLastText ? sources : undefined}
            isOutgoing={isOutgoing}
            currentUserName={currentUserName}
            className={textCls}
          />
        );
        if (isLastText && canInlineMetaOnLastText) {
          return (
            <div key={seg.key} className="lsm-msg-text-with-meta">
              {mdNode}
              {inlineMetaNode}
            </div>
          );
        }
        return <div key={seg.key}>{mdNode}</div>;
      })}
    </div>
  );
});
