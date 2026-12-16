import type { MessageFontFamily, MessageTextAlign } from "@lsm/shared/client";
import { FileText } from "lucide-react";
import { MarkdownMessage } from "./MarkdownMessage";
import { MESSAGE_ALIGN_CLASS, MESSAGE_FONT_CLASS } from "./RichMessageBody";
import type { RichEditorBlock } from "./RichMessageEditorTypes";

export function RichMessageEditorPreview({
  blocks,
  font,
  align,
  token,
}: {
  blocks: readonly RichEditorBlock[];
  font: MessageFontFamily;
  align: MessageTextAlign;
  token: string;
}) {
  const isEmpty = blocks.every((b) =>
    b.kind === "text" ? !b.content.trim() : b.files.length === 0,
  );

  return (
    <div
      data-testid="rich-editor-preview"
      className="lsm-scroll flex min-h-0 flex-1 flex-col overflow-y-auto rounded-xl border border-line bg-canvas/80 p-3"
    >
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
        Предпросмотр сообщения
      </div>
      <div className="mt-auto flex justify-end">
        <div className="lsm-bubble-out lsm-bubble-single max-w-full min-w-[180px] space-y-2 px-3 py-2 text-sm leading-[1.45]">
          {isEmpty ? (
            <span className="text-xs italic opacity-70">
              Начните вводить текст или добавьте картинку…
            </span>
          ) : (
            blocks.map((block) => {
              if (block.kind === "text") {
                if (!block.content.trim()) return null;
                const cls = [
                  MESSAGE_FONT_CLASS[block.font ?? font],
                  MESSAGE_ALIGN_CLASS[block.align ?? align],
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <MarkdownMessage
                    key={block.id}
                    content={block.content}
                    token={token}
                    isOutgoing
                    className={cls}
                  />
                );
              }
              if (block.files.length === 0) return null;
              const useGrid =
                block.layout === "grid"
                  ? block.files.length > 1
                  : block.layout === "stack"
                    ? false
                    : block.files.length > 1;
              return (
                <div
                  key={block.id}
                  className={useGrid ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}
                >
                  {block.files.map((item) =>
                    item.isImage && item.previewUrl ? (
                      <img
                        key={item.id}
                        src={item.previewUrl}
                        alt={item.file.name}
                        className={`w-full rounded-xl border border-white/10 object-cover ${useGrid ? "h-32" : "max-h-56"}`}
                      />
                    ) : (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-2.5 py-2 text-xs"
                      >
                        <FileText className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.file.name}</span>
                      </div>
                    ),
                  )}
                </div>
              );
            })
          )}
          <div className="flex justify-end">
            <span className="lsm-msg-meta">сейчас</span>
          </div>
        </div>
      </div>
    </div>
  );
}
